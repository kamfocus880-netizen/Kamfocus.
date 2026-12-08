import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  env: { adminEmails: "boss@example.com", adminPhones: "", expoAccessToken: "", feedNotifyIntervalMinutes: "" },
  db: null as unknown,
}));
vi.mock("../server/_core/env", () => ({ ENV: mocks.env }));
vi.mock("../server/db", () => ({ getDb: vi.fn(async () => mocks.db) }));

import {
  deliverToUsers,
  feedNotifyIntervalMs,
  isExpoPushToken,
  notificationGroupFor,
  notifyAdmins,
  notifyUser,
  sendExpoPush,
} from "../server/services/notifications";

/** Minimal awaitable Drizzle-like chain. */
function chain(result: unknown) {
  const calls: Record<string, unknown[][]> = {};
  const target: Record<string, unknown> = {};
  for (const method of ["from", "where", "values", "onConflictDoNothing", "onConflictDoUpdate", "returning", "orderBy", "limit", "set"]) {
    target[method] = (...args: unknown[]) => { (calls[method] ??= []).push(args); return target; };
  }
  target.then = (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
  target.calls = calls;
  return target as Record<string, unknown> & { calls: Record<string, unknown[][]> };
}

const TOKEN_A = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaa]";
const TOKEN_B = "ExponentPushToken[bbbbbbbbbbbbbbbbbbbb]";

beforeEach(() => {
  vi.unstubAllGlobals();
  mocks.env.expoAccessToken = "";
  mocks.env.feedNotifyIntervalMinutes = "";
});
afterEach(() => { mocks.db = null; });

describe("service de notifications", () => {
  it("reconnaît les jetons Expo et borne l’intervalle du fil", () => {
    expect(isExpoPushToken(TOKEN_A)).toBe(true);
    expect(isExpoPushToken("ExpoPushToken[x]")).toBe(false);
    expect(isExpoPushToken("fcm-token")).toBe(false);
    expect(feedNotifyIntervalMs("")).toBe(180 * 60_000);
    expect(feedNotifyIntervalMs("30")).toBe(30 * 60_000);
    expect(feedNotifyIntervalMs("-5")).toBe(180 * 60_000);
  });

  it("envoie à Expo par lots et signale les appareils désinscrits", async () => {
    mocks.env.expoAccessToken = "expo-test-token";
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ status: "ok" }, { status: "error", details: { error: "DeviceNotRegistered" } }] })));
    vi.stubGlobal("fetch", fetchMock);
    const result = await sendExpoPush([TOKEN_A, TOKEN_B].map((to) => ({ to, title: "T", body: "B", sound: "default" as const, channelId: "default", priority: "high" as const })));
    expect(result).toEqual({ sent: 1, invalidTokens: [TOKEN_B] });
    expect(fetchMock.mock.calls[0][0]).toBe("https://exp.host/--/api/v2/push/send");
    expect(fetchMock.mock.calls[0][1].headers.authorization).toBe("Bearer expo-test-token");
  });

  it("enregistre la notification puis pousse uniquement aux nouveaux destinataires, et retire les jetons morts", async () => {
    const insert = chain([{ userId: 7 }]);
    const select = chain([{ token: TOKEN_A }]);
    const del = chain(undefined);
    mocks.db = { insert: vi.fn(() => insert), select: vi.fn().mockReturnValueOnce(chain([])).mockReturnValue(select), delete: vi.fn(() => del) };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [{ status: "error", details: { error: "DeviceNotRegistered" } }] })));
    vi.stubGlobal("fetch", fetchMock);
    const notified = await deliverToUsers([7, 7, 8, -1], { type: "credit_received", title: "Crédit reçu : 5 crédits", body: "Merci", data: { route: "/credits" }, dedupeKey: "credit:airtel:r1" });
    expect(notified).toEqual([7]);
    const rows = insert.calls.values[0][0] as Array<Record<string, unknown>>;
    expect(rows.map((row) => row.userId)).toEqual([7, 8]);
    expect(rows[0]).toMatchObject({ type: "credit_received", dedupeKey: "credit:airtel:r1", data: JSON.stringify({ route: "/credits" }) });
    const pushed = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(pushed[0]).toMatchObject({ to: TOKEN_A, title: "Crédit reçu : 5 crédits", data: { route: "/credits", type: "credit_received" } });
    expect((mocks.db as { delete: ReturnType<typeof vi.fn> }).delete).toHaveBeenCalledTimes(1);
  });

  it("ne notifie pas (ni in-app ni push) un compte qui a coupé ce type, mais garde les alertes Admin", async () => {
    const muted = chain([{ userId: 7 }]);
    const insert = chain([{ userId: 8 }]);
    const tokens = chain([]);
    mocks.db = { select: vi.fn().mockReturnValueOnce(muted).mockReturnValueOnce(tokens), insert: vi.fn(() => insert) };
    vi.stubGlobal("fetch", vi.fn());
    const notified = await deliverToUsers([7, 8], { type: "generation_ready", title: "Prêt", body: "OK" });
    expect(notified).toEqual([8]);
    expect((insert.calls.values[0][0] as Array<{ userId: number }>).map((row) => row.userId)).toEqual([8]);

    const allMuted = chain([{ userId: 7 }]);
    const insertNever = vi.fn();
    mocks.db = { select: vi.fn(() => allMuted), insert: insertNever };
    await expect(deliverToUsers([7], { type: "credit_received", title: "Crédit", body: "OK" })).resolves.toEqual([]);
    expect(insertNever).not.toHaveBeenCalled();
    expect(notificationGroupFor("credit_received")).toBe("payments");
    expect(notificationGroupFor("feed_post")).toBe("feed");
    expect(notificationGroupFor("admin_alert")).toBeNull();
  });

  it("ne bloque jamais l’appelant : base absente ou en erreur", async () => {
    mocks.db = null;
    await expect(notifyUser(1, { type: "generation_ready", title: "Prêt", body: "OK" })).resolves.toBeUndefined();
    mocks.db = { insert: vi.fn(() => { throw new Error("db down"); }) };
    await expect(notifyUser(1, { type: "generation_ready", title: "Prêt", body: "OK" })).resolves.toBeUndefined();
    await expect(notifyAdmins({ title: "Alerte", body: "Détail" })).resolves.toBe(0);
  });

  it("envoie les alertes Admin aux comptes admin trouvés, sans push si aucun jeton", async () => {
    const adminSelect = chain([{ id: 1 }, { id: 2 }]);
    const tokenSelect = chain([]);
    const insert = chain([{ userId: 1 }, { userId: 2 }]);
    mocks.db = { select: vi.fn().mockReturnValueOnce(adminSelect).mockReturnValueOnce(tokenSelect), insert: vi.fn(() => insert) };
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(notifyAdmins({ title: "Nouveau paiement lancé", body: "Compte n°3" })).resolves.toBe(2);
    const rows = insert.calls.values[0][0] as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ type: "admin_alert", title: "Nouveau paiement lancé" });
    expect(JSON.parse(String(rows[0].data))).toMatchObject({ route: "/admin" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
