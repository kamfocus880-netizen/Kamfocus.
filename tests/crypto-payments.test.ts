import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { ENV } from "../server/_core/env";
import { getDb } from "../server/db";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import { auditLogs, cryptoPaymentProofs, cryptoPaymentRequests, transactions, wallets } from "../drizzle/schema";
import { reviewCryptoPayment, startCryptoPayment, submitCryptoPaymentProof } from "../server/services/crypto-payments";
import {
  CRYPTO_CREDITS_PER_TOKEN,
  CRYPTO_MAX_AMOUNT_MICRO,
  CRYPTO_MIN_AMOUNT_MICRO,
  cryptoCreditsForAmount,
  cryptoTxHashSchema,
  formatCryptoAmount,
  parseCryptoAmount,
} from "../shared/crypto-payments";

vi.mock("../server/db", () => ({ getDb: vi.fn() }));
vi.mock("../server/storage", () => ({
  storagePut: vi.fn(async (key: string) => ({ key })),
  storageGetSignedUrl: vi.fn(async () => "https://private.example/proof"),
}));

const requestId = "08b3e51f-d968-4ec9-902f-12b943e3e0a7";
const requestKey = "77a2fd88-5c46-4806-bda9-ef08a78889e6";
const txHash = `0x${"a".repeat(64)}`;

function makeContext(options: { role?: "user" | "admin"; verified?: boolean } = {}): TrpcContext {
  const user = options.role ? {
    id: 37,
    openId: "opaque-test-user",
    name: null,
    email: null,
    phone: null,
    loginMethod: "manual",
    role: options.role,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    lastSignedIn: new Date(0),
  } as TrpcContext["user"] : null;
  return {
    user,
    authSessionId: null,
    isVerified: options.verified ?? false,
    email: options.verified ? (options.role === "admin" ? "kamfocus880@gmail.com" : "member@example.com") : null,
    phoneVerified: false,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

function mockDb(selects: unknown[][]) {
  const updates: { table: unknown; value: Record<string, unknown> }[] = [];
  const inserts: { table: unknown; value: Record<string, unknown> }[] = [];
  const makeSelect = () => {
    const value = selects.shift() ?? [];
    const chain = {
      from: () => chain,
      leftJoin: () => chain,
      where: () => chain,
      orderBy: () => chain,
      limit: () => chain,
      for: () => chain,
      then: (resolve: (result: unknown[]) => unknown) => Promise.resolve(value).then(resolve),
    };
    return chain;
  };
  const tx = {
    select: makeSelect,
    update: (table: unknown) => ({
      set: (value: Record<string, unknown>) => {
        updates.push({ table, value });
        return { where: () => Promise.resolve() };
      },
    }),
    insert: (table: unknown) => ({
      values: (value: Record<string, unknown>) => {
        inserts.push({ table, value });
        return { onConflictDoNothing: () => Promise.resolve(), onConflictDoUpdate: () => Promise.resolve() };
      },
    }),
  };
  vi.mocked(getDb).mockResolvedValue({
    select: makeSelect,
    transaction: async (operation: (input: unknown) => unknown) => operation(tx),
  } as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>);
  return { updates, inserts };
}

beforeEach(() => {
  vi.clearAllMocks();
  ENV.usdtBep20Address = `0x${"ab".repeat(20)}`;
  ENV.usdtTrc20Address = "";
  ENV.binancePayId = "";
  ENV.usdtFcfaRate = "";
  ENV.cryptoAutoVerify = false;
  ENV.cryptoAutoApprove = "false";
});

describe("tarification crypto BSC", () => {
  it("applique le tarif convenu avec des entiers, sans flottants", () => {
    expect(CRYPTO_CREDITS_PER_TOKEN).toBe(606);
    expect(parseCryptoAmount("1")).toBe(1_000_000);
    expect(cryptoCreditsForAmount(1_000_000)).toBe(606);
    expect(parseCryptoAmount("0,5")).toBe(500_000);
    expect(cryptoCreditsForAmount(500_000)).toBe(303);
    expect(parseCryptoAmount("0.001651")).toBe(1_651);
    expect(cryptoCreditsForAmount(1_651)).toBe(1);
  });

  it("normalise les montants affichés et respecte les bornes", () => {
    expect(CRYPTO_MIN_AMOUNT_MICRO).toBe(1_651);
    expect(parseCryptoAmount("0,001651")).toBe(CRYPTO_MIN_AMOUNT_MICRO);
    expect(formatCryptoAmount(1_250_000)).toBe("1.25");
    expect(() => parseCryptoAmount("0.001650")).toThrow();
    expect(() => parseCryptoAmount("1650.165017")).toThrow();
    expect(parseCryptoAmount("1650.165016")).toBe(CRYPTO_MAX_AMOUNT_MICRO);
  });

  it.each(["1.0000001", "1e2", "-1", ".5", "1.", "1,2.3", ""]) (
    "rejette une saisie décimale ambiguë ou invalide : %s",
    (value) => expect(() => parseCryptoAmount(value)).toThrow(),
  );

  it("valide et normalise les TXID EVM de 32 octets", () => {
    const uppercaseTxid = `0x${"A".repeat(64)}`;
    expect(cryptoTxHashSchema.parse(uppercaseTxid)).toBe(txHash);
    expect(cryptoTxHashSchema.safeParse("0x1234").success).toBe(false);
    expect(cryptoTxHashSchema.safeParse(`0x${"g".repeat(64)}`).success).toBe(false);
  });
});

describe("cycle de vie crypto (base simulée en mémoire)", () => {
  const request = {
    id: requestId, userId: 7, amountMicroUnits: 1_000_000, quotedCredits: 606,
    status: "submitted", transactionHash: txHash,
  };

  it("crée une demande au tarif serveur sans toucher au portefeuille ni au registre", async () => {
    const db = mockDb([[{ id: 7 }], [], [{ value: 0 }]]);
    const result = await startCryptoPayment({ userId: 7, amountMicroUnits: 1_000_000, expectedCredits: 606, requestKey });
    expect(result).toMatchObject({ amountMicroUnits: 1_000_000, quotedCredits: 606, status: "initiated" });
    expect(db.inserts.find(row => row.table === cryptoPaymentRequests)?.value).toMatchObject({ userId: 7, amountMicroUnits: 1_000_000, quotedCredits: 606 });
    expect(db.inserts.some(row => row.table === wallets || row.table === transactions)).toBe(false);
    expect(db.inserts.some(row => row.table === auditLogs)).toBe(true);
  });

  it("refuse un montant de crédits choisi par le client qui ne correspond pas au taux", async () => {
    const db = mockDb([]);
    await expect(startCryptoPayment({ userId: 7, amountMicroUnits: 1_000_000, expectedCredits: 701, requestKey }))
      .rejects.toMatchObject({ kind: "conflict" });
    expect(db.inserts).toHaveLength(0);
  });

  it("refuse un TXID ou une capture mal formés avant tout accès base/stockage", async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00]).toString("base64");
    await expect(submitCryptoPaymentProof({ userId: 7, requestId, transactionHash: "0x123", contentType: "image/jpeg", dataBase64: jpeg }))
      .rejects.toMatchObject({ kind: "invalid" });
    await expect(submitCryptoPaymentProof({ userId: 7, requestId, transactionHash: txHash, contentType: "image/png", dataBase64: jpeg }))
      .rejects.toMatchObject({ kind: "invalid" });
    expect(getDb).not.toHaveBeenCalled();
  });

  it("enregistre TXID et preuve soumis sans créditer le portefeuille", async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00]).toString("base64");
    const db = mockDb([[{ ...request, status: "initiated", transactionHash: null }], [{ ...request, status: "initiated", transactionHash: null }]]);
    await expect(submitCryptoPaymentProof({ userId: 7, requestId, transactionHash: txHash, contentType: "image/jpeg", dataBase64: jpeg }))
      .resolves.toEqual({ success: true });
    expect(db.inserts.some(row => row.table === cryptoPaymentProofs)).toBe(true);
    expect(db.updates.find(row => row.table === cryptoPaymentRequests)?.value).toMatchObject({ status: "submitted", transactionHash: txHash });
    expect(db.inserts.some(row => row.table === wallets || row.table === transactions)).toBe(false);
  });

  it("refuse une approbation sans vérification indépendante et sans concordance exacte", async () => {
    const db = mockDb([[request]]);
    await expect(reviewCryptoPayment({ requestId, decision: "approved", verifiedTransactionHash: txHash, verifiedAmountMicroUnits: 999_999, verifiedOnChain: true, adminUserId: 9 }))
      .rejects.toMatchObject({ kind: "invalid" });
    expect(db.updates.some(row => row.table === wallets)).toBe(false);
    expect(db.inserts.some(row => row.table === transactions)).toBe(false);
  });

  it("refuse une transaction déjà liée à une autre demande sans toucher au solde", async () => {
    const db = mockDb([[request], [{ id: "another-request" }]]);
    await expect(reviewCryptoPayment({ requestId, decision: "approved", verifiedTransactionHash: txHash, verifiedAmountMicroUnits: 1_000_000, verifiedOnChain: true, adminUserId: 9 }))
      .rejects.toMatchObject({ kind: "conflict" });
    expect(db.updates.some(row => row.table === wallets)).toBe(false);
  });

  it("refuse d’approuver un écart déjà détecté sur la chaîne", async () => {
    const db = mockDb([[{ ...request, chainStatus: "mismatch" }]]);
    await expect(reviewCryptoPayment({ requestId, decision: "approved", verifiedTransactionHash: txHash, verifiedAmountMicroUnits: 1_000_000, verifiedOnChain: true, adminUserId: 9 }))
      .rejects.toMatchObject({ kind: "invalid" });
    expect(db.updates.some(row => row.table === wallets)).toBe(false);
  });

  it("crédite une fois après concordance complète et enregistre un ledger idempotent", async () => {
    const db = mockDb([[request], [{ id: requestId }], [{ userId: 7, balanceCredits: 20 }], []]);
    await expect(reviewCryptoPayment({ requestId, decision: "approved", verifiedTransactionHash: txHash, verifiedAmountMicroUnits: 1_000_000, verifiedOnChain: true, adminUserId: 9 }))
      .resolves.toEqual({ success: true, credited: 606 });
    expect(db.updates.find(row => row.table === wallets)?.value).toMatchObject({ balanceCredits: 626 });
    expect(db.inserts.find(row => row.table === transactions)?.value).toMatchObject({ userId: 7, kind: "credit", amountCredits: 606, idempotencyKey: `crypto:${requestId}` });
    expect(db.updates.find(row => row.table === cryptoPaymentRequests)?.value).toMatchObject({ status: "approved", reviewedByUserId: 9 });
  });

  it("une approbation répétée ne crédite pas une deuxième fois", async () => {
    const db = mockDb([[{ ...request, status: "approved" }]]);
    await expect(reviewCryptoPayment({ requestId, decision: "approved", verifiedTransactionHash: txHash, verifiedAmountMicroUnits: 1_000_000, verifiedOnChain: true, adminUserId: 9 }))
      .resolves.toEqual({ success: true, credited: 0 });
    expect(db.updates).toHaveLength(0);
    expect(db.inserts).toHaveLength(0);
  });

  it("un refus ne modifie jamais le portefeuille et un rejeu reste sans effet", async () => {
    const db = mockDb([[request]]);
    await expect(reviewCryptoPayment({ requestId, decision: "rejected", adminUserId: 9 })).resolves.toEqual({ success: true, credited: 0 });
    expect(db.updates.find(row => row.table === cryptoPaymentRequests)?.value).toMatchObject({ status: "rejected" });
    expect(db.updates.some(row => row.table === wallets)).toBe(false);
    expect(db.inserts.some(row => row.table === transactions)).toBe(false);
    const replay = mockDb([[{ ...request, status: "rejected" }]]);
    await expect(reviewCryptoPayment({ requestId, decision: "rejected", adminUserId: 9 })).resolves.toEqual({ success: true, credited: 0 });
    expect(replay.updates).toHaveLength(0);
  });
});

describe("protections des routes crypto", () => {
  it("refuse les demandes crypto Wallet anonymes et les opérations Admin aux non-admins", async () => {
    const anonymous = appRouter.createCaller(makeContext());
    await expect(anonymous.wallet.cryptoRequests()).rejects.toMatchObject({ code: "UNAUTHORIZED" } satisfies Partial<TRPCError>);
    const member = appRouter.createCaller(makeContext({ role: "user", verified: true }));
    await expect(member.admin.cryptoRequests({ filter: "pending" })).rejects.toMatchObject({ code: "FORBIDDEN" } satisfies Partial<TRPCError>);
    await expect(member.admin.cryptoProof({ requestId })).rejects.toMatchObject({ code: "FORBIDDEN" } satisfies Partial<TRPCError>);
    await expect(member.admin.reviewCrypto({ requestId, decision: "rejected" })).rejects.toMatchObject({ code: "FORBIDDEN" } satisfies Partial<TRPCError>);
  });
});
