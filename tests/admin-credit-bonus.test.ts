import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../server/db", () => ({ getDb: vi.fn() }));
import { getDb } from "../server/db";
import { auditLogs, transactions, users, wallets } from "../drizzle/schema";
import { AdminCreditBonusError, grantAdminCreditBonus } from "../server/services/admin-credit-bonus";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";

const requestKey = "12345678-1234-4123-8123-123456789012";
const input = { adminUserId: 3, targetUserId: 7, credits: 250, reason: " Support adjustment ", requestKey };

function mockDb(options: { user?: boolean; balance?: number; ledger?: Record<string, unknown> } = {}) {
  let balance = options.balance ?? 100;
  let ledger = options.ledger;
  const writes: { table: unknown; value: Record<string, unknown> }[] = [];
  const db = {
    transaction: async (fn: (tx: unknown) => unknown) => fn(tx),
  };
  const tx = {
    select: () => {
      let table: unknown;
      const chain: Record<string, unknown> = {
        from: (value: unknown) => { table = value; return chain; },
        where: () => chain,
        limit: () => chain,
        for: () => chain,
        then: (resolve: (value: unknown[]) => unknown, reject?: (error: unknown) => unknown) => {
          const rows = table === users ? (options.user === false ? [] : [{ id: input.targetUserId }])
            : table === wallets ? [{ userId: input.targetUserId, balanceCredits: balance }]
              : table === transactions ? (ledger ? [ledger] : []) : [];
          return Promise.resolve(rows).then(resolve, reject);
        },
      };
      return chain;
    },
    insert: (table: unknown) => ({
      values: (value: Record<string, unknown>) => {
        writes.push({ table, value });
        if (table === transactions) ledger = value;
        return { onConflictDoNothing: () => Promise.resolve(), onConflictDoUpdate: () => Promise.resolve() };
      },
    }),
    update: (table: unknown) => ({
      set: (value: Record<string, unknown>) => {
        writes.push({ table, value });
        if (table === wallets) balance = value.balanceCredits as number;
        return { where: () => Promise.resolve() };
      },
    }),
  };
  vi.mocked(getDb).mockResolvedValue(db as unknown as NonNullable<Awaited<ReturnType<typeof getDb>>>);
  return { writes, get balance() { return balance; } };
}

beforeEach(() => vi.clearAllMocks());

function makeUserContext(): TrpcContext {
  return {
    user: { id: 17, openId: "test-user", name: null, email: null, phone: null, loginMethod: "manual", role: "user", createdAt: new Date(0), updatedAt: new Date(0), lastSignedIn: new Date(0) } as TrpcContext["user"],
    authSessionId: null,
    isVerified: true,
    email: "member@example.com",
    phoneVerified: false,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

describe("grantAdminCreditBonus", () => {
  it("keeps the route limited to a verified Admin", async () => {
    const caller = appRouter.createCaller(makeUserContext());
    await expect(caller.admin.grantCreditBonus(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(getDb).not.toHaveBeenCalled();
  });

  it("atomically credits, records the ledger entry and writes a non-sensitive audit event", async () => {
    const db = mockDb();
    await expect(grantAdminCreditBonus(input)).resolves.toEqual({ credited: 250, replayed: false, balanceCredits: 350 });
    expect(db.balance).toBe(350);
    expect(db.writes.map((write) => write.table)).toEqual([wallets, wallets, transactions, auditLogs]);
    expect(db.writes[2].value).toMatchObject({ userId: 7, kind: "credit", amountCredits: 250, idempotencyKey: `admin_bonus:${requestKey}`, referenceId: requestKey, metadata: JSON.stringify({ type: "admin_bonus", adminUserId: 3, reason: "Support adjustment" }) });
    expect(db.writes[3].value).toMatchObject({ actorUserId: 3, action: "admin.credit_bonus", targetType: "user", targetId: "7" });
    expect(String(db.writes[3].value.metadata)).not.toContain("phone");
  });

  it("replays an identical request without a second balance change", async () => {
    const db = mockDb({ ledger: { userId: 7, kind: "credit", amountCredits: 250, idempotencyKey: `admin_bonus:${requestKey}`, referenceId: requestKey, metadata: JSON.stringify({ type: "admin_bonus", adminUserId: 3, reason: "Support adjustment" }) } });
    await expect(grantAdminCreditBonus(input)).resolves.toEqual({ credited: 0, replayed: true, balanceCredits: 100 });
    expect(db.balance).toBe(100);
    expect(db.writes).toHaveLength(1); // idempotent wallet creation/upsert only
    expect(db.writes[0].table).toBe(wallets);
  });

  it("rejects reuse of a request key with different content", async () => {
    mockDb({ ledger: { userId: 7, kind: "credit", amountCredits: 250, idempotencyKey: `admin_bonus:${requestKey}`, referenceId: requestKey, metadata: JSON.stringify({ type: "admin_bonus", adminUserId: 3, reason: "different reason" }) } });
    await expect(grantAdminCreditBonus(input)).rejects.toMatchObject({ kind: "conflict" });
  });

  it("rejects a missing target", async () => {
    mockDb({ user: false });
    await expect(grantAdminCreditBonus(input)).rejects.toMatchObject({ kind: "not_found" });
  });

  it("rejects signed MySQL integer overflow without writes", async () => {
    const db = mockDb({ balance: 2_147_483_600 });
    await expect(grantAdminCreditBonus(input)).rejects.toMatchObject({ kind: "invalid" });
    expect(db.writes).toHaveLength(1); // no balance update, ledger entry, or audit event
    expect(db.writes[0].table).toBe(wallets);
  });

  it.each([
    { ...input, adminUserId: 0 }, { ...input, targetUserId: Number.MAX_SAFE_INTEGER + 1 },
    { ...input, credits: 0 }, { ...input, credits: 100_001 }, { ...input, credits: 1.5 },
    { ...input, reason: "  " }, { ...input, reason: "r".repeat(121) }, { ...input, requestKey: "not-a-uuid" },
  ])("validates inputs before database access %#", async (invalidInput) => {
    await expect(grantAdminCreditBonus(invalidInput)).rejects.toBeInstanceOf(AdminCreditBonusError);
    await expect(grantAdminCreditBonus(invalidInput)).rejects.toMatchObject({ kind: "invalid" });
    expect(getDb).not.toHaveBeenCalled();
  });
});
