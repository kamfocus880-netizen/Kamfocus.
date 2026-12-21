import express from "express";
import { createECDH, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  env: { adminEmails: "", adminPhones: "", expoAccessToken: "", feedNotifyIntervalMinutes: "", vapidPublicKey: "", vapidPrivateKey: "", vapidSubject: "mailto:kamfocus880@gmail.com" },
  db: null as unknown,
}));
vi.mock("../server/_core/env", () => ({ ENV: mocks.env }));
vi.mock("../server/db", () => ({ getDb: vi.fn(async () => mocks.db) }));

import {
  APP_RELEASE_SETTING_KEY,
  CURRENT_APP_VERSION,
  CURRENT_APP_VERSION_CODE,
  UPDATE_SNOOZE_MS,
  appUpdatePushText,
  compareSemver,
  defaultAppUpdateInfo,
  isAppUpdateAvailable,
  isSafeApkUrl,
  isUpdateSnoozed,
  newestAppUpdateInfo,
  parseAppUpdateInfo,
} from "../shared/app-update";
import { base64UrlEncode, generateVapidKeys } from "../server/services/web-push";
import { sendPushToAllUsers } from "../server/services/push-notifications";
import { publishAppUpdate, readAppRelease } from "../server/services/app-release";
import { pushSubscriptions, pushTokens } from "../drizzle/schema";

/** Minimal drizzle double: every select resolves with the next queued result, writes are recorded. */
function fakeDb(selects: unknown[][]) {
  const writes: Array<{ op: string; table: unknown; args: unknown[] }> = [];
  const queue = [...selects];
  const chain = (result: unknown, op: string, table?: unknown) => {
    const target: Record<string, unknown> = {};
    for (const method of ["from", "where", "values", "onConflictDoNothing", "onConflictDoUpdate", "returning", "orderBy", "limit", "set"]) {
      target[method] = (...args: unknown[]) => {
        if (op !== "select") writes.push({ op: op + "." + method, table, args });
        if (op === "select" && method === "from") (target as { table?: unknown }).table = args[0];
        return target;
      };
    }
    target.then = (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
    return target;
  };
  return {
    writes,
    select: () => chain(queue.shift() ?? [], "select"),
    insert: (table: unknown) => chain(undefined, "insert", table),
    update: (table: unknown) => chain(undefined, "update", table),
    delete: (table: unknown) => chain(undefined, "delete", table),
  };
}

const keys = generateVapidKeys();
const browser = createECDH("prime256v1");
browser.generateKeys();
const p256dh = base64UrlEncode(browser.getPublicKey());
const auth = base64UrlEncode(randomBytes(16));

beforeEach(() => {
  mocks.env.vapidPublicKey = keys.publicKey;
  mocks.env.vapidPrivateKey = keys.privateKey;
});
afterEach(() => { mocks.db = null; vi.unstubAllGlobals(); });

describe("comparaison des versions", () => {
  it("compare les versions semver, préfixe v ignoré", () => {
    expect(compareSemver("1.0.24", "1.0.23")).toBe(1);
    expect(compareSemver("1.0.9", "1.0.10")).toBe(-1);
    expect(compareSemver("v2.0.0", "2.0.0")).toBe(0);
    expect(compareSemver("1.10.0", "1.9.9")).toBe(1);
  });
  it("le versionCode fait foi quand il est connu, sinon semver", () => {
    const latest = { latestVersion: "1.0.24", latestVersionCode: 10024 };
    expect(isAppUpdateAvailable({ currentVersion: "1.0.23", currentVersionCode: 10023, latest })).toBe(true);
    expect(isAppUpdateAvailable({ currentVersion: "1.0.24", currentVersionCode: 10024, latest })).toBe(false);
    expect(isAppUpdateAvailable({ currentVersion: "1.0.25", currentVersionCode: 10025, latest })).toBe(false);
    // même nom de version mais build plus récent : mise à jour
    expect(isAppUpdateAvailable({ currentVersion: "1.0.24", currentVersionCode: 10023, latest })).toBe(true);
    expect(isAppUpdateAvailable({ currentVersion: "1.0.23", currentVersionCode: null, latest })).toBe(true);
    expect(isAppUpdateAvailable({ currentVersion: "1.0.24", currentVersionCode: null, latest })).toBe(false);
    expect(isAppUpdateAvailable({ currentVersion: null, currentVersionCode: null, latest })).toBe(false);
    expect(isAppUpdateAvailable({ currentVersion: "1.0.23", currentVersionCode: 10023, latest: null })).toBe(false);
  });
  it("valide la valeur stockée et l’adresse de l’APK", () => {
    expect(parseAppUpdateInfo("{oops")).toBeNull();
    expect(parseAppUpdateInfo({ latestVersion: "1.0", latestVersionCode: 3 })).toBeNull();
    expect(parseAppUpdateInfo({ latestVersion: "1.0.30", latestVersionCode: -1 })).toBeNull();
    const parsed = parseAppUpdateInfo(JSON.stringify({ latestVersion: "v1.0.30", latestVersionCode: 10030, apkUrl: "javascript:alert(1)", releaseNotes: " Notes ", mandatory: true }));
    expect(parsed).toMatchObject({ latestVersion: "1.0.30", latestVersionCode: 10030, apkUrl: "https://kamfocus.com/kamfocus.apk", releaseNotes: "Notes", mandatory: true });
    expect(isSafeApkUrl("/kamfocus.apk")).toBe(true);
    expect(isSafeApkUrl("//evil.example/x.apk")).toBe(false);
    expect(isSafeApkUrl("http://kamfocus.com/kamfocus.apk")).toBe(false);
  });
  it("garde la version la plus récente entre la base et le serveur", () => {
    const builtIn = defaultAppUpdateInfo();
    const older = { ...builtIn, latestVersion: "1.0.23", latestVersionCode: 10023 };
    expect(newestAppUpdateInfo(older, builtIn).latestVersionCode).toBe(CURRENT_APP_VERSION_CODE);
    const newer = { ...builtIn, latestVersion: "1.0.30", latestVersionCode: 10030 };
    expect(newestAppUpdateInfo(newer, builtIn)).toBe(newer);
  });
  it("« Plus tard » masque 6 h une mise à jour facultative, jamais une obligatoire", () => {
    const now = 1_000_000_000;
    expect(isUpdateSnoozed({ mandatory: false, snoozedVersionCode: 10030, snoozedAt: now - 1000, latestVersionCode: 10030, now })).toBe(true);
    expect(isUpdateSnoozed({ mandatory: false, snoozedVersionCode: 10030, snoozedAt: now - UPDATE_SNOOZE_MS - 1, latestVersionCode: 10030, now })).toBe(false);
    expect(isUpdateSnoozed({ mandatory: false, snoozedVersionCode: 10029, snoozedAt: now - 1000, latestVersionCode: 10030, now })).toBe(false);
    expect(isUpdateSnoozed({ mandatory: true, snoozedVersionCode: 10030, snoozedAt: now - 1000, latestVersionCode: 10030, now })).toBe(false);
  });
  it("texte de notification en français", () => {
    expect(appUpdatePushText({ latestVersion: "1.0.25", releaseNotes: "Vidéos plus rapides", mandatory: false }))
      .toEqual({ title: "Nouvelle mise à jour Kam Focus v1.0.25 disponible", body: "Vidéos plus rapides" });
    expect(appUpdatePushText({ latestVersion: "1.0.25", releaseNotes: "", mandatory: true }).body).toMatch(/^Mise à jour obligatoire\./);
  });
});

describe("GET /api/app-version (readAppRelease)", () => {
  it("répond avec la version embarquée sans base", async () => {
    mocks.db = null;
    const release = await readAppRelease();
    expect(release).toMatchObject({ latestVersion: CURRENT_APP_VERSION, latestVersionCode: CURRENT_APP_VERSION_CODE, apkUrl: "https://kamfocus.com/kamfocus.apk" });
    expect(CURRENT_APP_VERSION).toBe("1.0.27");
    expect(CURRENT_APP_VERSION_CODE).toBe(10027);
  });
  it("lit android_app_release dans app_settings", async () => {
    mocks.db = fakeDb([[{ value: JSON.stringify({ latestVersion: "1.0.31", latestVersionCode: 10031, releaseNotes: "x", mandatory: true }) }]]);
    expect(await readAppRelease()).toMatchObject({ latestVersion: "1.0.31", latestVersionCode: 10031, mandatory: true });
  });
  it("route Express : 200 + Cache-Control no-store", async () => {
    mocks.db = null;
    const app = express();
    app.get("/api/app-version", async (_req, res) => { res.setHeader("Cache-Control", "no-store"); res.json(await readAppRelease()); });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
    try {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/app-version`);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toMatchObject({ latestVersion: "1.0.27", latestVersionCode: 10027 });
    } finally {
      server.close();
    }
  });
  it("le serveur déclare bien la route publique", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("../server/_core/index.ts", import.meta.url), "utf8");
    expect(source).toContain('app.get("/api/app-version"');
    expect(source).toContain('"Cache-Control", "no-store"');
  });
});

describe("sendPushToAllUsers", () => {
  it("envoie à tous les abonnements Web Push et Expo, supprime les expirés (410 / DeviceNotRegistered)", async () => {
    const db = fakeDb([
      [
        { id: 1, endpoint: "https://fcm.googleapis.com/fcm/send/ok", p256dh, auth, locale: "fr", failureCount: 0 },
        { id: 2, endpoint: "https://fcm.googleapis.com/fcm/send/gone", p256dh, auth, locale: "en", failureCount: 0 },
        { id: 3, endpoint: "https://fcm.googleapis.com/fcm/send/fail", p256dh, auth, locale: "fr", failureCount: 0 },
      ],
      [{ token: "ExponentPushToken[a]" }, { token: "ExponentPushToken[b]" }],
      [{ token: "ExponentPushToken[a]" }],
    ]);
    mocks.db = db;
    const fetchMock = vi.fn(async (url: string, init?: { body?: unknown }) => {
      if (url.includes("/gone")) return new Response("", { status: 410 });
      if (url.includes("/fail")) return new Response("", { status: 500 });
      if (url.includes("exp.host")) {
        const messages = JSON.parse(String(init?.body)) as Array<{ to: string; title: string }>;
        expect(messages[0].title).toBe("Nouvelle mise à jour Kam Focus v1.0.25 disponible");
        return Response.json({ data: messages.map((m) => m.to.endsWith("[b]") ? { status: "error", details: { error: "DeviceNotRegistered" } } : { status: "ok" }) });
      }
      return new Response("", { status: 201 });
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await sendPushToAllUsers({ title: "Nouvelle mise à jour Kam Focus v1.0.25 disponible", body: "Notes", url: "/kamfocus.apk", tag: "kf-app-update-10025" });
    expect(result).toEqual({ totalSubscriptions: 5, sent: 2, failed: 3, pruned: 2 });
    const deletes = db.writes.filter((w) => w.op === "delete.where").map((w) => w.table);
    expect(deletes).toContain(pushSubscriptions);
    expect(deletes).toContain(pushTokens);
    expect(db.writes.some((w) => w.op === "update.set")).toBe(true);
  });
  it("ne lève jamais sans base", async () => {
    mocks.db = null;
    expect(await sendPushToAllUsers({ title: "t", body: "b" })).toEqual({ totalSubscriptions: 0, sent: 0, failed: 0, pruned: 0 });
  });
});

describe("admin.publishAppUpdate", () => {
  it("enregistre la version dans app_settings et notifie tout le monde", async () => {
    const db = fakeDb([[{ id: 9, endpoint: "https://fcm.googleapis.com/fcm/send/x", p256dh, auth, locale: "fr", failureCount: 0 }], [], []]);
    mocks.db = db;
    const fetchMock = vi.fn(async () => new Response("", { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const now = new Date("2026-12-13T08:00:00.000Z");
    const result = await publishAppUpdate({ latestVersion: "1.0.25", latestVersionCode: 10025, releaseNotes: "Corrections", mandatory: true }, now);
    expect(result.release).toEqual({ latestVersion: "1.0.25", latestVersionCode: 10025, apkUrl: "https://kamfocus.com/kamfocus.apk", releaseNotes: "Corrections", mandatory: true, publishedAt: now.toISOString() });
    expect(result.notified).toBe(true);
    expect(result.broadcast).toEqual({ totalSubscriptions: 1, sent: 1, failed: 0, pruned: 0 });
    const insert = db.writes.find((w) => w.op === "insert.values");
    expect(insert?.args[0]).toMatchObject({ key: APP_RELEASE_SETTING_KEY });
    expect(JSON.parse((insert?.args[0] as { value: string }).value)).toMatchObject({ latestVersion: "1.0.25", latestVersionCode: 10025 });
    expect(db.writes.some((w) => w.op === "insert.onConflictDoUpdate")).toBe(true);
  });
  it("sans notification quand notifyUsers est faux, et refuse une version invalide", async () => {
    mocks.db = fakeDb([]);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await publishAppUpdate({ latestVersion: "1.0.27", latestVersionCode: 10027, releaseNotes: "", mandatory: false, notifyUsers: false });
    expect(result.notified).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(publishAppUpdate({ latestVersion: "abc", latestVersionCode: 1, releaseNotes: "", mandatory: false })).rejects.toThrow();
  });
  it("la mutation est réservée à l’Admin", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("../server/routers.ts", import.meta.url), "utf8");
    expect(source).toMatch(/publishAppUpdate: adminProcedure/);
    expect(source).toMatch(/appRelease: adminProcedure/);
  });
});
