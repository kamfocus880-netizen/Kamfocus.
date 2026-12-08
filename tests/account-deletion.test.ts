import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: null as unknown,
  removed: [] as string[],
  deleteUser: vi.fn(async (_subject: string) => ({ error: null as unknown })),
}));
vi.mock("../server/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/db")>()),
  getDb: vi.fn(async () => mocks.db),
}));
vi.mock("../server/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/storage")>()),
  storageListRecursive: vi.fn(async (prefix: string) => (prefix === "kam-focus/7" ? ["kam-focus/7/p1/video.mp4"] : [])),
  storageRemove: vi.fn(async (keys: string[]) => { mocks.removed.push(...keys); return keys.length; }),
  supabaseAdminClient: vi.fn(() => ({ auth: { admin: { deleteUser: mocks.deleteUser } } })),
}));

import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";

function chain(result: unknown) {
  const calls: Record<string, unknown[][]> = {};
  const target: Record<string, unknown> = {};
  for (const method of ["from", "where", "values", "limit", "set"]) {
    target[method] = (...args: unknown[]) => { (calls[method] ??= []).push(args); return target; };
  }
  target.then = (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
  target.calls = calls;
  return target as Record<string, unknown> & { calls: Record<string, unknown[][]> };
}

const context = (role: "user" | "admin" = "user", email = "member@example.com"): TrpcContext => ({
  user: { id: 7, openId: "u", name: "Membre", email, phone: null, loginMethod: "supabase-email", role, createdAt: new Date(0), updatedAt: new Date(0), lastSignedIn: new Date(0) } as TrpcContext["user"],
  authSessionId: "s", isVerified: true, email, phoneVerified: false,
  req: { protocol: "https", headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"],
});

/** Select results in the order deleteAccount reads them. */
function database(overrides: Record<number, unknown[]> = {}) {
  const base: unknown[][] = [
    [{ id: 7 }], [], [], [], [], // user, active jobs, 3 open payment checks
    [{ subject: "supabase-uuid" }], [{ avatarKey: "avatars/7/avatar_x.png" }], // identity, profile
    [{ key: "kam-focus/7/p1/cover.png" }], [{ id: "post-1", key: "kam-focus/community/post-1.png" }], // projects, posts
    [{ id: "a1" }], [], [{ id: "c1" }], // airtel, moov, crypto request ids
    [{ key: "kam-focus/payment-proofs/7/a1/p.png" }], [{ key: "kam-focus/payment-proofs/crypto/7/c1/p.png" }], // proofs
  ];
  const select = vi.fn();
  base.forEach((rows, index) => select.mockReturnValueOnce(chain(overrides[index] ?? rows)));
  const tx = { delete: vi.fn(() => chain(undefined)), update: vi.fn(() => chain(undefined)), insert: vi.fn(() => chain(undefined)) };
  const updateChain = chain(undefined);
  tx.update.mockReturnValue(updateChain);
  const insertChain = chain(undefined);
  tx.insert.mockReturnValue(insertChain);
  const db = { select, transaction: vi.fn(async (run: (value: typeof tx) => Promise<void>) => run(tx)) };
  return { db, tx, updateChain, insertChain };
}

beforeEach(() => { vi.clearAllMocks(); mocks.removed.length = 0; mocks.deleteUser.mockResolvedValue({ error: null }); });

describe("account.delete", () => {
  it("exige la confirmation SUPPRIMER exacte", async () => {
    const { db } = database();
    mocks.db = db;
    await expect(appRouter.createCaller(context()).account.delete({ confirmation: "supprimer" as never })).rejects.toBeTruthy();
    expect(db.select).not.toHaveBeenCalled();
  });

  it("refuse un compte administrateur, par rôle ou par e-mail admin", async () => {
    const { db } = database();
    mocks.db = db;
    await expect(appRouter.createCaller(context("admin")).account.delete({ confirmation: "SUPPRIMER" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.transaction).not.toHaveBeenCalled();
    expect(mocks.deleteUser).not.toHaveBeenCalled();
  });

  it("refuse tant qu’une création est en cours", async () => {
    const { db } = database({ 1: [{ id: "job" }] });
    mocks.db = db;
    await expect(appRouter.createCaller(context()).account.delete({ confirmation: "SUPPRIMER" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("refuse tant qu’un paiement attend la vérification", async () => {
    const { db } = database({ 3: [{ id: "m1" }] });
    mocks.db = db;
    await expect(appRouter.createCaller(context()).account.delete({ confirmation: "SUPPRIMER" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it("supprime les données, anonymise le compte, retire les fichiers puis l’identité Supabase", async () => {
    const { db, tx, updateChain, insertChain } = database();
    mocks.db = db;
    const result = await appRouter.createCaller(context()).account.delete({ confirmation: "SUPPRIMER" });
    expect(result).toMatchObject({ success: true, authUserDeleted: true });
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(tx.delete.mock.calls.length).toBeGreaterThanOrEqual(18);
    const anonymized = updateChain.calls.set[0][0] as Record<string, unknown>;
    expect(anonymized).toMatchObject({ name: null, email: null, phone: null, loginMethod: "deleted", role: "user" });
    expect(String(anonymized.openId)).toMatch(/^deleted:/);
    expect(insertChain.calls.values[0][0]).toMatchObject({ action: "account.deleted", targetId: "7" });
    expect(mocks.removed).toEqual(expect.arrayContaining([
      "kam-focus/7/p1/cover.png", "kam-focus/community/post-1.png", "avatars/7/avatar_x.png",
      "kam-focus/payment-proofs/7/a1/p.png", "kam-focus/payment-proofs/crypto/7/c1/p.png", "kam-focus/7/p1/video.mp4",
    ]));
    expect(mocks.deleteUser).toHaveBeenCalledWith("supabase-uuid");
  });

  it("réussit quand même si l’identité Supabase ne peut pas être supprimée", async () => {
    mocks.deleteUser.mockResolvedValueOnce({ error: { message: "boom" } });
    mocks.db = database().db;
    const result = await appRouter.createCaller(context()).account.delete({ confirmation: "SUPPRIMER" });
    expect(result).toMatchObject({ success: true, authUserDeleted: false });
  });
});
