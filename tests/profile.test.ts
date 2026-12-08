import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../server/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/db")>()),
  getDb: vi.fn(async () => mocks.db),
}));
vi.mock("../server/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../server/storage")>()),
  storagePut: vi.fn(async (key: string) => ({ key: key.replace(".", "_abc12345."), url: "/media/x" })),
  storageRemove: vi.fn(async (keys: string[]) => keys.length),
}));

import { storagePut, storageRemove } from "../server/storage";
import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";
import { decodeAvatar, hasAvatarSignature, normalizeDisplayName } from "../server/services/profile";

function chain(result: unknown) {
  const calls: Record<string, unknown[][]> = {};
  const target: Record<string, unknown> = {};
  for (const method of ["from", "where", "values", "onConflictDoUpdate", "returning", "orderBy", "limit", "set", "groupBy"]) {
    target[method] = (...args: unknown[]) => { (calls[method] ??= []).push(args); return target; };
  }
  target.then = (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
  target.calls = calls;
  return target as Record<string, unknown> & { calls: Record<string, unknown[][]> };
}

const context = (): TrpcContext => ({
  user: { id: 7, openId: "u", name: null, email: "member@example.com", phone: null, loginMethod: "supabase-email", role: "user", createdAt: new Date(0), updatedAt: new Date(0), lastSignedIn: new Date(0) } as TrpcContext["user"],
  authSessionId: "s", isVerified: true, email: "member@example.com", phoneVerified: false,
  req: { protocol: "https", headers: {} } as TrpcContext["req"], res: {} as TrpcContext["res"],
});
const PNG = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(32)]);

beforeEach(() => { vi.clearAllMocks(); mocks.db = null; });

describe("profil : nom affiché", () => {
  it("nettoie et borne le nom", () => {
    expect(normalizeDisplayName("  Abdou \n  Habib  ")).toBe("Abdou Habib");
    expect(normalizeDisplayName("<b>x</b>")).toBe("b x /b");
    expect(normalizeDisplayName("   ")).toBeNull();
    expect(normalizeDisplayName("a".repeat(61))).toBeNull();
  });

  it("profile.updateName enregistre le nom nettoyé pour le compte connecté", async () => {
    const update = chain([{ id: 7 }]);
    mocks.db = { update: vi.fn(() => update) };
    const result = await appRouter.createCaller(context()).profile.updateName({ displayName: "  Abdoulaye  Habib " });
    expect(result).toEqual({ displayName: "Abdoulaye Habib" });
    expect(update.calls.set[0][0]).toMatchObject({ name: "Abdoulaye Habib" });
  });

  it("profile.updateName refuse un nom vide sans toucher la base", async () => {
    mocks.db = { update: vi.fn() };
    await expect(appRouter.createCaller(context()).profile.updateName({ displayName: "   " })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((mocks.db as { update: ReturnType<typeof vi.fn> }).update).not.toHaveBeenCalled();
  });

  it("exige un compte connecté et vérifié", async () => {
    const anonymous = { ...context(), user: null, isVerified: false, email: null };
    await expect(appRouter.createCaller(anonymous).profile.updateName({ displayName: "Test" })).rejects.toBeTruthy();
  });
});

describe("profil : préférences de notifications", () => {
  it("n’enregistre que les types fournis et renvoie l’état complet", async () => {
    const insert = chain([{ payments: true, generation: false, feed: true }]);
    mocks.db = { insert: vi.fn(() => insert) };
    const result = await appRouter.createCaller(context()).profile.setNotificationPrefs({ generation: false });
    expect(result).toEqual({ payments: true, generation: false, feed: true });
    const conflict = insert.calls.onConflictDoUpdate[0][0] as { set: Record<string, unknown> };
    expect(conflict.set).toMatchObject({ notifyGeneration: false });
    expect(conflict.set).not.toHaveProperty("notifyPayments");
    expect(conflict.set).not.toHaveProperty("notifyFeed");
    expect(insert.calls.values[0][0]).toMatchObject({ userId: 7, notifyGeneration: false });
  });

  it("refuse une valeur qui n’est pas un booléen", async () => {
    mocks.db = { insert: vi.fn() };
    await expect(appRouter.createCaller(context()).profile.setNotificationPrefs({ feed: "non" as never })).rejects.toBeTruthy();
  });
});

describe("profil : photo", () => {
  it("vérifie la signature et le type de l’image", () => {
    expect(hasAvatarSignature(PNG, "image/png")).toBe(true);
    expect(hasAvatarSignature(PNG, "image/jpeg")).toBe(false);
    expect(() => decodeAvatar(PNG.toString("base64"), "image/jpeg")).toThrow();
    expect(() => decodeAvatar("%%%%", "image/png")).toThrow();
    expect(decodeAvatar(PNG.toString("base64"), "image/png").length).toBe(PNG.length);
  });

  it("enregistre la photo sous avatars/<id>/ et supprime l’ancienne", async () => {
    const select = chain([{ avatarKey: "avatars/7/avatar_old.png" }]);
    const insert = chain(undefined);
    mocks.db = { select: vi.fn(() => select), insert: vi.fn(() => insert) };
    const result = await appRouter.createCaller(context()).profile.uploadAvatar({ contentType: "image/png", dataBase64: PNG.toString("base64") });
    expect(vi.mocked(storagePut).mock.calls[0][0]).toBe("avatars/7/avatar.png");
    expect(result.avatarUrl).toBe("/media/avatars/7/avatar_abc12345.png");
    expect(insert.calls.onConflictDoUpdate[0][0]).toMatchObject({ set: { avatarKey: "avatars/7/avatar_abc12345.png" } });
    expect(storageRemove).toHaveBeenCalledWith(["avatars/7/avatar_old.png"]);
  });

  it("refuse une image dont le contenu ne correspond pas au type", async () => {
    mocks.db = { select: vi.fn(), insert: vi.fn() };
    await expect(appRouter.createCaller(context()).profile.uploadAvatar({ contentType: "image/jpeg", dataBase64: PNG.toString("base64") })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(storagePut).not.toHaveBeenCalled();
  });
});

describe("profil : historique du portefeuille", () => {
  it("fusionne les demandes de paiement (toutes méthodes) par date décroissante", async () => {
    const day = (n: number) => new Date(Date.UTC(2026, 11, n));
    const selects = [
      chain([{ id: "a1", amount: 1000, credits: 1000, status: "approved", createdAt: day(1) }]),
      chain([{ id: "m1", amount: 2000, credits: 2000, status: "initiated", createdAt: day(3) }]),
      chain([{ id: "c1", amount: 1_650_000, credits: 1000, status: "submitted", createdAt: day(2) }]),
      chain([{ id: 5, kind: "reserve", amountCredits: -300, createdAt: day(4) }, { id: 4, kind: "credit", amountCredits: 1000, createdAt: day(1) }]),
    ];
    const select = vi.fn();
    selects.forEach((item) => select.mockReturnValueOnce(item));
    mocks.db = { select };
    const result = await appRouter.createCaller(context()).wallet.history();
    expect(result.payments.map((item) => `${item.operator}:${item.id}`)).toEqual(["moov:m1", "crypto:c1", "airtel:a1"]);
    expect(result.payments[1]).toMatchObject({ unit: "USDT_MICRO", status: "submitted" });
    expect(result.transactions).toEqual([
      { id: 5, kind: "reserve", amountCredits: -300, createdAt: day(4) },
      { id: 4, kind: "credit", amountCredits: 1000, createdAt: day(1) },
    ]);
  });
});
