import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
vi.mock("../server/db", () => ({ getDb: vi.fn() }));
import { ENV } from "../server/_core/env";
import { getDb } from "../server/db";
import type { TrpcContext } from "../server/_core/context";
import { appRouter } from "../server/routers";
import { auditLogs, moovPaymentRequests, transactions, wallets } from "../drizzle/schema";
import { createMoovReferenceDigest, REPLACED_REASON, reviewMoov, startMoovPayment, submitMoovPayment } from "../server/services/moov-payments";
import { buildMoovDialUri, buildMoovUssd, moovAmountSchema, paymentReferenceSchema } from "../shared/payments";

const requestId = "08b3e51f-d968-4ec9-902f-12b943e3e0a7";
const requestKey = "77a2fd88-5c46-4806-bda9-ef08a78889e6";
const transactionReference = "MOOV-20261122-ABC123";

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
  const tx = {
    select: () => {
      const value = selects.shift() ?? [];
      const chain = {
        from: () => chain,
        where: () => chain,
        limit: () => chain,
        for: () => chain,
        then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(value).then(resolve),
      };
      return chain;
    },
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
    transaction: async (operation: (input: unknown) => unknown) => operation(tx),
  } as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>);
  return { updates, inserts };
}

beforeEach(() => {
  vi.clearAllMocks();
  ENV.moovEnabled = true;
  ENV.moovRecipient = "63123456";
});

describe("Moov Money payment contract", () => {
  it("builds the exact user-provided USSD string and encodes the hash in the dial URI", () => {
    expect(buildMoovUssd(580)).toBe("*800*1*30471361*580#");
    expect(buildMoovDialUri(580)).toBe("tel:*800*1*30471361*580%23");
    expect(moovAmountSchema.safeParse(100).success).toBe(true);
    expect(moovAmountSchema.safeParse(50_000).success).toBe(true);
    expect(moovAmountSchema.safeParse(99).success).toBe(false);
    expect(moovAmountSchema.safeParse(50_001).success).toBe(false);
  });

  it("normalizes Moov references for duplicate detection and rejects phone-like references", () => {
    expect(paymentReferenceSchema.parse(" moov-abc123 ")).toBe("MOOV-ABC123");
    expect(createMoovReferenceDigest(" moov-abc123 ")).toBe(createMoovReferenceDigest("MOOV-ABC123"));
    expect(createMoovReferenceDigest("MOOV-ABC123")).not.toBe(createMoovReferenceDigest("MOOV-ABC124"));
    expect(paymentReferenceSchema.safeParse("23512345678").success).toBe(false);
  });
});

describe("Moov payment server state (memory only)", () => {
  it("creates a server-priced request and audit entry without touching the wallet", async () => {
    const db = mockDb([[{ id: 7 }], [], [{ value: 0 }], [{ value: 0 }]]);
    const result = await startMoovPayment({ userId: 7, amountXaf: 580, expectedCredits: 580, requestKey });
    expect(result).toMatchObject({ amountXaf: 580, quotedCredits: 580 });
    const request = db.inserts.find((entry) => entry.table === moovPaymentRequests)?.value;
    expect(request).toMatchObject({ userId: 7, amountXaf: 580, quotedCredits: 580, status: "initiated" });
    expect(db.inserts.some((entry) => entry.table === auditLogs)).toBe(true);
    expect(db.inserts.some((entry) => entry.table === wallets || entry.table === transactions)).toBe(false);
  });

  it("rejects client-chosen credit amounts that differ from the fixed rate", async () => {
    const db = mockDb([]);
    await expect(startMoovPayment({ userId: 7, amountXaf: 580, expectedCredits: 581, requestKey }))
      .rejects.toMatchObject({ kind: "conflict" });
    expect(db.inserts).toHaveLength(0);
  });

  it("blocks a second active Moov request for the same account", async () => {
    const db = mockDb([[{ id: 7 }], [], [{ value: 1 }]]);
    await expect(startMoovPayment({ userId: 7, amountXaf: 580, expectedCredits: 580, requestKey }))
      .rejects.toMatchObject({ kind: "rate_limit" });
    expect(db.inserts).toHaveLength(0);
  });

  it("returns the stored status for an idempotent retry instead of restarting a submitted payment", async () => {
    const createdAt = new Date("2026-11-22T10:00:00Z");
    const submittedAt = new Date("2026-11-22T10:05:00Z");
    mockDb([[{ id: 7 }], [{
      id: requestId,
      userId: 7,
      amountXaf: 580,
      quotedCredits: 580,
      status: "submitted",
      transactionReference,
      createdAt,
      submittedAt,
    }]]);
    await expect(startMoovPayment({ userId: 7, amountXaf: 580, expectedCredits: 580, requestKey }))
      .resolves.toMatchObject({ status: "submitted", transactionReference, createdAt, submittedAt });
  });

  it("stores a submitted transaction reference but never credits the wallet", async () => {
    const db = mockDb([[
      { id: requestId, userId: 7, amountXaf: 580, quotedCredits: 580, status: "initiated", transactionReference: null },
    ]]);
    await expect(submitMoovPayment({ userId: 7, requestId, transactionReference: "moov-20261122-abc123" }))
      .resolves.toEqual({ success: true });
    expect(db.updates.find((entry) => entry.table === moovPaymentRequests)?.value).toMatchObject({
      status: "submitted",
      transactionReference: transactionReference,
      transactionReferenceHash: createMoovReferenceDigest(transactionReference),
    });
    expect(db.inserts.some((entry) => entry.table === wallets || entry.table === transactions)).toBe(false);
  });

  it("requires an explicit manual Moov verification and exact amount/reference before crediting", async () => {
    const request = {
      id: requestId,
      userId: 7,
      amountXaf: 580,
      quotedCredits: 580,
      status: "submitted",
      transactionReference,
      transactionReferenceHash: createMoovReferenceDigest(transactionReference),
    };
    const denied = mockDb([[request]]);
    await expect(reviewMoov({
      requestId, decision: "approved", confirmedAmountXaf: 580, expectedCredits: 580,
      expectedReference: transactionReference, adminUserId: 9,
    })).rejects.toMatchObject({ kind: "invalid" });
    expect(denied.updates.some((entry) => entry.table === wallets)).toBe(false);

    const approved = mockDb([[request], [], [{ userId: 7, balanceCredits: 20 }], []]);
    await expect(reviewMoov({
      requestId, decision: "approved", confirmedAmountXaf: 580, expectedCredits: 580,
      expectedReference: transactionReference, verifiedInMoov: true, adminUserId: 9,
    })).resolves.toEqual({ success: true, credited: 580 });
    expect(approved.updates.find((entry) => entry.table === wallets)?.value.balanceCredits).toBe(600);
    expect(approved.inserts.find((entry) => entry.table === transactions)?.value.idempotencyKey).toBe(`moov:${requestId}`);
  });

  it("does not credit a duplicate reference or apply an approval twice", async () => {
    const request = {
      id: requestId,
      userId: 7,
      amountXaf: 580,
      quotedCredits: 580,
      status: "submitted",
      transactionReference,
      transactionReferenceHash: createMoovReferenceDigest(transactionReference),
    };
    const duplicate = mockDb([[request], [{ id: "another-request" }]]);
    await expect(reviewMoov({
      requestId, decision: "approved", confirmedAmountXaf: 580, expectedCredits: 580,
      expectedReference: transactionReference, verifiedInMoov: true, adminUserId: 9,
    })).rejects.toMatchObject({ kind: "conflict" });
    expect(duplicate.updates.some((entry) => entry.table === wallets)).toBe(false);

    const replay = mockDb([[
      { ...request, status: "approved" },
    ]]);
    await expect(reviewMoov({
      requestId, decision: "approved", confirmedAmountXaf: 580, expectedCredits: 580,
      expectedReference: transactionReference, verifiedInMoov: true, adminUserId: 9,
    })).resolves.toEqual({ success: true, credited: 0 });
    expect(replay.updates).toHaveLength(0);
  });

  it("rejects anonymous callers and keeps Moov review Admin-only", async () => {
    const anonymous = appRouter.createCaller(makeContext());
    await expect(anonymous.wallet.moovRequests()).rejects.toMatchObject({ code: "UNAUTHORIZED" } satisfies Partial<TRPCError>);

    const member = appRouter.createCaller(makeContext({ role: "user", verified: true }));
    await expect(member.admin.moovRequests()).rejects.toMatchObject({ code: "FORBIDDEN" } satisfies Partial<TRPCError>);
    await expect(member.admin.reviewMoov({ requestId, decision: "rejected" }))
      .rejects.toMatchObject({ code: "FORBIDDEN" } satisfies Partial<TRPCError>);
    await expect(member.wallet.startMoovPayment({ amountXaf: 99, expectedCredits: 1, requestKey }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" } satisfies Partial<TRPCError>);
  });
});

describe("Moov Money — montant manuel : une demande impayée peut être remplacée", () => {
  const oldId = "1b3e51f0-d968-4ec9-902f-12b943e3e0a7";

  it("remplace une demande Moov seulement démarrée (sans capture) par le nouveau montant saisi", async () => {
    const db = mockDb([[{ id: 7 }], [], [{ value: 1 }], [{ id: oldId, status: "initiated" }], [], [{ value: 1 }]]);
    const result = await startMoovPayment({ userId: 7, amountXaf: 250, expectedCredits: 250, requestKey });
    expect(result).toMatchObject({ amountXaf: 250, quotedCredits: 250, status: "initiated" });
    expect(db.updates.find((entry) => entry.table === moovPaymentRequests)?.value).toMatchObject({ status: "rejected", autoApproveReason: REPLACED_REASON });
    expect(db.inserts.find((entry) => entry.table === moovPaymentRequests)?.value).toMatchObject({ amountXaf: 250, status: "initiated" });
  });

  it("ne remplace pas une demande dont la capture a déjà été envoyée", async () => {
    const db = mockDb([[{ id: 7 }], [], [{ value: 1 }], [{ id: oldId, status: "initiated" }], [{ requestId: oldId }]]);
    await expect(startMoovPayment({ userId: 7, amountXaf: 250, expectedCredits: 250, requestKey }))
      .rejects.toMatchObject({ kind: "rate_limit" });
    expect(db.updates).toHaveLength(0);
    expect(db.inserts).toHaveLength(0);
  });

  it("ne remplace jamais une demande déjà soumise à vérification", async () => {
    const db = mockDb([[{ id: 7 }], [], [{ value: 1 }], [{ id: oldId, status: "submitted" }]]);
    await expect(startMoovPayment({ userId: 7, amountXaf: 250, expectedCredits: 250, requestKey }))
      .rejects.toMatchObject({ kind: "rate_limit" });
    expect(db.updates).toHaveLength(0);
  });

  it("accepte les bornes 100 et 50 000 FCFA et refuse 99 et 50 001 FCFA côté serveur", async () => {
    for (const amount of [100, 50_000]) {
      mockDb([[{ id: 7 }], [], [{ value: 0 }], [{ value: 0 }]]);
      await expect(startMoovPayment({ userId: 7, amountXaf: amount, expectedCredits: amount, requestKey })).resolves.toMatchObject({ amountXaf: amount });
    }
    for (const amount of [99, 50_001]) {
      mockDb([]);
      await expect(startMoovPayment({ userId: 7, amountXaf: amount, expectedCredits: amount, requestKey })).rejects.toMatchObject({ kind: "invalid" });
    }
  });
});
