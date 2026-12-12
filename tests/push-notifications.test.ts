import { createDecipheriv, createECDH, createHmac, createPublicKey, randomBytes, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  env: { adminEmails: "", adminPhones: "", expoAccessToken: "", feedNotifyIntervalMinutes: "", vapidPublicKey: "", vapidPrivateKey: "", vapidSubject: "mailto:kamfocus880@gmail.com" },
  db: null as unknown,
}));
vi.mock("../server/_core/env", () => ({ ENV: mocks.env }));
vi.mock("../server/db", () => ({ getDb: vi.fn(async () => mocks.db) }));

import {
  base64UrlDecode,
  base64UrlEncode,
  createVapidJwt,
  encryptWebPushPayload,
  generateVapidKeys,
  isAllowedPushEndpoint,
  isValidVapidKeyPair,
} from "../server/services/web-push";
import {
  getPushPublicKey,
  removeWebPushSubscription,
  routeToWebUrl,
  saveWebPushSubscription,
  sendPushToUser,
  sendTestPush,
  sendWebPushToUsers,
} from "../server/services/push-notifications";
import { deliverToUsers } from "../server/services/notifications";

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

/** Browser side of RFC 8291: decrypts what the server sent. */
function makeBrowser() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/abc123", keys: { p256dh: base64UrlEncode(ecdh.getPublicKey()), auth: base64UrlEncode(auth) } };
  const decrypt = (body: Buffer): string => {
    const hmac = (key: Buffer, data: Buffer) => createHmac("sha256", key).update(data).digest();
    const salt = body.subarray(0, 16);
    expect(body.readUInt32BE(16)).toBe(4096);
    const idLength = body[20];
    const asPublic = body.subarray(21, 21 + idLength);
    const secret = ecdh.computeSecret(asPublic);
    const ikm = hmac(hmac(auth, secret), Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), asPublic, Buffer.from([1])]));
    const prk = hmac(salt, ikm);
    const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01", "binary")).subarray(0, 16);
    const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01", "binary")).subarray(0, 12);
    const data = body.subarray(21 + idLength);
    const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
    decipher.setAuthTag(data.subarray(data.length - 16));
    const plain = Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]);
    expect(plain[plain.length - 1]).toBe(2);
    return plain.subarray(0, plain.length - 1).toString("utf8");
  };
  return { subscription, decrypt };
}

const keys = generateVapidKeys();

beforeEach(() => {
  vi.unstubAllGlobals();
  mocks.env.vapidPublicKey = keys.publicKey;
  mocks.env.vapidPrivateKey = keys.privateKey;
});
afterEach(() => { mocks.db = null; });

describe("Web Push (VAPID + aes128gcm)", () => {
  it("valide la configuration VAPID et expose seulement la clé publique", () => {
    expect(isValidVapidKeyPair(keys.publicKey, keys.privateKey)).toBe(true);
    expect(isValidVapidKeyPair(keys.publicKey, generateVapidKeys().privateKey)).toBe(false);
    expect(getPushPublicKey()).toEqual({ enabled: true, publicKey: keys.publicKey });
    mocks.env.vapidPrivateKey = "";
    expect(getPushPublicKey()).toEqual({ enabled: false, publicKey: null });
  });

  it("signe un JWT ES256 vérifiable avec la clé publique", () => {
    const jwt = createVapidJwt("https://fcm.googleapis.com", { ...keys, subject: "mailto:kamfocus880@gmail.com" }, 1_000);
    const [header, claims, signature] = jwt.split(".");
    expect(JSON.parse(base64UrlDecode(header).toString())).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(base64UrlDecode(claims).toString())).toEqual({ aud: "https://fcm.googleapis.com", exp: 1_000 + 12 * 3600, sub: "mailto:kamfocus880@gmail.com" });
    const pub = base64UrlDecode(keys.publicKey);
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: base64UrlEncode(pub.subarray(1, 33)), y: base64UrlEncode(pub.subarray(33)) }, format: "jwk" });
    expect(verify("sha256", Buffer.from(header + "." + claims), { key, dsaEncoding: "ieee-p1363" }, base64UrlDecode(signature))).toBe(true);
  });

  it("chiffre un message que le navigateur sait déchiffrer (RFC 8291)", () => {
    const browser = makeBrowser();
    const body = encryptWebPushPayload(Buffer.from('{"title":"Prêt"}'), browser.subscription);
    expect(browser.decrypt(body)).toBe('{"title":"Prêt"}');
  });

  it("n’accepte que les services push connus", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/x")).toBe(true);
    expect(isAllowedPushEndpoint("https://web.push.apple.com/abc")).toBe(true);
    expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(true);
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/x")).toBe(false);
    expect(isAllowedPushEndpoint("https://evil.example.com/fcm.googleapis.com")).toBe(false);
    expect(isAllowedPushEndpoint("https://169.254.169.254/latest")).toBe(false);
  });

  it("convertit les routes de l’app en adresses web", () => {
    expect(routeToWebUrl("/(tabs)/projects")).toBe("/projects");
    expect(routeToWebUrl("/credits")).toBe("/credits");
    expect(routeToWebUrl("javascript:alert(1)")).toBe("/");
  });
});

describe("abonnements et envoi", () => {
  it("enregistre puis supprime un abonnement navigateur", async () => {
    const browser = makeBrowser();
    const insert = chain(undefined);
    const del = chain(undefined);
    mocks.db = { insert: vi.fn(() => insert), delete: vi.fn(() => del) };
    await saveWebPushSubscription(7, browser.subscription, "Mozilla/5.0 Android", "ar-TD");
    const values = insert.calls.values[0][0] as Record<string, unknown>;
    expect(values).toMatchObject({ userId: 7, kind: "web", endpoint: browser.subscription.endpoint, locale: "ar", disabledAt: null });
    expect(insert.calls.onConflictDoUpdate).toHaveLength(1);
    await removeWebPushSubscription(7, browser.subscription.endpoint);
    expect(del.calls.where).toHaveLength(1);
    await expect(saveWebPushSubscription(7, { ...browser.subscription, endpoint: "https://attacker.example/x" })).rejects.toThrow();
  });

  it("envoie le message chiffré avec VAPID et supprime les abonnements expirés (410)", async () => {
    const ok = makeBrowser();
    const gone = makeBrowser();
    gone.subscription.endpoint = "https://fcm.googleapis.com/fcm/send/gone";
    const rows = [
      { id: 1, endpoint: ok.subscription.endpoint, p256dh: ok.subscription.keys.p256dh, auth: ok.subscription.keys.auth, locale: "fr", failureCount: 0 },
      { id: 2, endpoint: gone.subscription.endpoint, p256dh: gone.subscription.keys.p256dh, auth: gone.subscription.keys.auth, locale: "fr", failureCount: 0 },
    ];
    const del = chain(undefined);
    mocks.db = { select: vi.fn(() => chain(rows)), delete: vi.fn(() => del), update: vi.fn(() => chain(undefined)) };
    const fetchMock = vi.fn(async (url: string) => new Response(null, { status: url.endsWith("/gone") ? 410 : 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const sent = await sendWebPushToUsers([5], { title: "Votre résultat est prêt", body: "Votre vidéo est terminée.", url: "/projects", tag: "kf-gen-1" });
    expect(sent).toBe(1);
    const [url, init] = fetchMock.mock.calls.find((call) => call[0] === ok.subscription.endpoint)! as unknown as [string, RequestInit & { headers: Record<string, string>; body: Uint8Array }];
    expect(url).toBe(ok.subscription.endpoint);
    expect(init.headers["Content-Encoding"]).toBe("aes128gcm");
    expect(init.headers.Authorization).toMatch(new RegExp("^vapid t=[^.]+\\.[^.]+\\.[^,]+, k=" + keys.publicKey + "$"));
    const message = JSON.parse(ok.decrypt(Buffer.from(init.body)));
    expect(message).toMatchObject({ title: "Votre résultat est prêt", url: "/projects", icon: "/apple-touch-icon.png", tag: "kf-gen-1" });
    expect(mocks.db && (mocks.db as { delete: ReturnType<typeof vi.fn> }).delete).toHaveBeenCalledTimes(1);
  });

  it("ne fait rien (et ne lit pas la base) sans clés VAPID", async () => {
    mocks.env.vapidPublicKey = "";
    const select = vi.fn();
    mocks.db = { select };
    expect(await sendWebPushToUsers([1], { title: "T", body: "B" })).toBe(0);
    expect(select).not.toHaveBeenCalled();
  });

  it("Web Push + Expo pour un utilisateur, et le test est limité dans le temps", async () => {
    const browser = makeBrowser();
    const webRow = { id: 3, endpoint: browser.subscription.endpoint, p256dh: browser.subscription.keys.p256dh, auth: browser.subscription.keys.auth, locale: "en", failureCount: 0 };
    let selectCount = 0;
    mocks.db = {
      select: vi.fn(() => chain(selectCount++ % 2 === 0 ? [webRow] : [{ token: "ExponentPushToken[aaaaaaaaaaaaaaaaaaaa]" }])),
      delete: vi.fn(() => chain(undefined)),
      update: vi.fn(() => chain(undefined)),
    };
    const fetchMock = vi.fn(async (url: string) => url.includes("exp.host")
      ? new Response(JSON.stringify({ data: [{ status: "ok" }] }))
      : new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await sendPushToUser(9, { title: "Notification de test", body: "x" })).toEqual({ web: 1, expo: 1 });
    selectCount = 0;
    const first = await sendTestPush(11, 1_000_000);
    expect(first.throttled).toBe(false);
    expect((await sendTestPush(11, 1_005_000)).throttled).toBe(true);
    // Localized for an English subscription.
    const webCall = fetchMock.mock.calls.filter((call) => !String(call[0]).includes("exp.host")).at(-1) as unknown as [string, { body: Uint8Array }];
    expect(JSON.parse(browser.decrypt(Buffer.from(webCall[1].body))).title).toBe("Test notification");
  });

  it("une génération terminée déclenche aussi le Web Push, avec lien vers les projets", async () => {
    const browser = makeBrowser();
    const webRow = { id: 4, endpoint: browser.subscription.endpoint, p256dh: browser.subscription.keys.p256dh, auth: browser.subscription.keys.auth, locale: "fr", failureCount: 0 };
    const selects = [[], [], [webRow]]; // muted users, expo tokens, web subscriptions
    mocks.db = {
      select: vi.fn(() => chain(selects.length > 1 && selects[0].length === 0 ? selects.shift() : selects[0])),
      insert: vi.fn(() => chain([{ userId: 21 }])),
      delete: vi.fn(() => chain(undefined)),
      update: vi.fn(() => chain(undefined)),
    };
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    await deliverToUsers([21], { type: "generation_ready", title: "Votre résultat est prêt", body: "Votre vidéo est terminée. Ouvrez vos projets pour la voir.", data: { route: "/(tabs)/projects", jobId: "job-1" } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const init = (fetchMock.mock.calls[0] as unknown as [string, { body: Uint8Array }])[1];
    expect(JSON.parse(browser.decrypt(Buffer.from(init.body)))).toMatchObject({ url: "/projects", tag: "kf-gen-job-1" });
  });
});

describe("service worker et manifeste", () => {
  it("public/sw.js gère push et notificationclick ; manifest.json est valide", () => {
    const sw = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
    expect(sw).toContain('addEventListener("push"');
    expect(sw).toContain('addEventListener("notificationclick"');
    expect(sw).toContain("showNotification");
    const manifest = JSON.parse(readFileSync(new URL("../public/manifest.json", import.meta.url), "utf8"));
    expect(manifest).toMatchObject({ name: "Kam Focus", display: "standalone", start_url: "/" });
    expect(manifest.icons.some((icon: { sizes: string }) => icon.sizes === "512x512")).toBe(true);
  });
});
