import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV } from "../server/_core/env";
import { getDb } from "../server/db";
import { cryptoPaidAtIsAcceptable } from "../server/services/crypto-chain";
import { pollPendingCryptoConfirmations, settleSubmittedCrypto } from "../server/services/crypto-payments";
import { USDT_TRC20_CONTRACT } from "../shared/crypto-payments";

vi.mock("../server/db", () => ({ getDb: vi.fn() }));

const address = `T${"9".repeat(33)}`;
const requestId = "08b3e51f-d968-4ec9-902f-12b943e3e0a7";
const txHash = "ab".repeat(32);
const now = new Date("2026-12-07T12:00:00.000Z");

function request(overrides: Record<string, unknown> = {}) {
  return {
    id: requestId,
    userId: 7,
    network: "trc20",
    receiveAddress: address,
    amountMicroUnits: 1_000_000,
    quotedCredits: 606,
    transactionHash: txHash,
    createdAt: now,
    submittedAt: now,
    status: "submitted",
    ...overrides,
  };
}

function mockDb(selects: unknown[][]) {
  const updates: { value: Record<string, unknown> }[] = [];
  const inserts: { value: Record<string, unknown> }[] = [];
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
  const update = () => ({
    set: (value: Record<string, unknown>) => {
      updates.push({ value });
      return { where: () => Promise.resolve() };
    },
  });
  const insert = () => ({
    values: (value: Record<string, unknown>) => {
      inserts.push({ value });
      return { onConflictDoNothing: () => Promise.resolve() };
    },
  });
  const tx = { select: makeSelect, update, insert };
  vi.mocked(getDb).mockResolvedValue({
    select: makeSelect,
    update,
    transaction: async (operation: (input: typeof tx) => unknown) => operation(tx),
  } as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>);
  return { updates, inserts };
}

function tronBody(overrides: Record<string, unknown> = {}) {
  return {
    hash: txHash,
    contractRet: "SUCCESS",
    confirmed: true,
    timestamp: now.getTime(),
    trc20TransferInfo: [{
      symbol: "USDT",
      contract_address: USDT_TRC20_CONTRACT,
      to_address: address,
      amount_str: "1000000",
      decimals: 6,
    }],
    ...overrides,
  };
}

function stubFetch(body: unknown, status = 200) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  ENV.usdtTrc20Address = address;
  ENV.usdtBep20Address = "";
  ENV.binancePayId = "";
  ENV.cryptoAutoApprove = "";
  ENV.cryptoAutoVerify = false;
  ENV.autoApproveDailyCap = "";
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("crédit automatique USDT", () => {
  it("crédite un transfert TRC20 confirmé, récent et suffisant", async () => {
    stubFetch(tronBody());
    const db = mockDb([
      [request()],
      [{ value: 0 }],
      [],
      [{ userId: 7, balanceCredits: 10 }],
      [],
    ]);
    await settleSubmittedCrypto(request());
    expect(db.inserts.some((row) => row.value.action === "crypto.payment_auto_approved")).toBe(true);
    expect(db.updates.some((row) => row.value.status === "approved" && row.value.autoApproved === true)).toBe(true);
    expect(db.inserts.some((row) => row.value.kind === "credit" && row.value.amountCredits === 606)).toBe(true);
  });

  it("laisse un écart de montant dans la file Admin", async () => {
    stubFetch(tronBody({ trc20TransferInfo: [{ contract_address: USDT_TRC20_CONTRACT, to_address: address, amount_str: "100000", decimals: 6 }] }));
    const db = mockDb([]);
    await settleSubmittedCrypto(request());
    expect(db.inserts).toHaveLength(0);
    expect(db.updates[0]?.value.chainStatus).toBe("mismatch");
    expect(String(db.updates[0]?.value.autoApproveReason)).toContain("inférieur");
  });

  it("réessaie tant que les confirmations manquent", async () => {
    stubFetch({});
    const db = mockDb([]);
    await settleSubmittedCrypto(request());
    expect(db.updates[0]?.value.chainStatus).toBe("pending");
    expect(db.inserts).toHaveLength(0);
  });

  it("abandonne une confirmation trop longue et la laisse à l’Admin", async () => {
    stubFetch({});
    const db = mockDb([]);
    const submittedAt = new Date(now.getTime() - 3 * 60 * 60 * 1000);
    await settleSubmittedCrypto(request({ submittedAt }));
    expect(db.updates[0]?.value.chainStatus).toBe("unavailable");
    expect(String(db.updates[0]?.value.autoApproveReason)).toContain("2 heures");
  });

  it("n’appelle pas l’explorateur si Binance Pay est choisi", async () => {
    const fetchMock = stubFetch(tronBody());
    const db = mockDb([]);
    await settleSubmittedCrypto(request({ network: "binance_pay" }));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(String(db.updates[0]?.value.autoApproveReason)).toContain("Binance Pay");
    expect(db.inserts).toHaveLength(0);
  });

  it("garde la file Admin quand l’explorateur est injoignable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const db = mockDb([]);
    await settleSubmittedCrypto(request());
    expect(db.updates[0]?.value.chainStatus).toBe("unavailable");
    expect(String(db.updates[0]?.value.chainDetail)).toContain("injoignable");
    expect(db.inserts).toHaveLength(0);
  });

  it("enregistre le contrôle sans créditer quand l’approbation automatique est coupée", async () => {
    ENV.cryptoAutoApprove = "false";
    ENV.cryptoAutoVerify = true;
    stubFetch(tronBody());
    const db = mockDb([]);
    await settleSubmittedCrypto(request());
    expect(db.updates[0]?.value.chainStatus).toBe("matched");
    expect(String(db.updates[0]?.value.autoApproveReason)).toContain("désactivé");
    expect(db.inserts).toHaveLength(0);
  });

  it("n’interroge rien quand les deux interrupteurs sont coupés", async () => {
    ENV.cryptoAutoApprove = "false";
    ENV.cryptoAutoVerify = false;
    const fetchMock = stubFetch(tronBody());
    const db = mockDb([]);
    await settleSubmittedCrypto(request());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.updates).toHaveLength(0);
  });

  it("refuse un transfert plus vieux que la demande", async () => {
    stubFetch(tronBody({ timestamp: now.getTime() - 3 * 60 * 60 * 1000 }));
    const db = mockDb([]);
    await settleSubmittedCrypto(request());
    expect(db.updates[0]?.value.chainStatus).toBe("unavailable");
    expect(String(db.updates[0]?.value.autoApproveReason)).toContain("2 heures");
    expect(db.inserts).toHaveLength(0);
    expect(cryptoPaidAtIsAcceptable(now.getTime() - 3 * 60 * 60 * 1000, now, now)).toBe(false);
    expect(cryptoPaidAtIsAcceptable(now.getTime() - 30 * 60 * 1000, now, now)).toBe(true);
  });

  it("relit les demandes encore en attente de confirmations", async () => {
    stubFetch(tronBody());
    const db = mockDb([
      [request({ chainStatus: "pending" })],
      [request()],
      [{ value: 0 }],
      [],
      [{ userId: 7, balanceCredits: 0 }],
      [],
    ]);
    await pollPendingCryptoConfirmations();
    expect(db.inserts.some((row) => row.value.action === "crypto.payment_auto_approved")).toBe(true);
  });
});
