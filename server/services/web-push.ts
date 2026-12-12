import { createECDH, createHmac, createPrivateKey, createCipheriv, randomBytes, sign } from "node:crypto";

/**
 * Web Push sans dépendance : chiffrement « aes128gcm » (RFC 8188 / RFC 8291) et
 * authentification VAPID (RFC 8292, JWT ES256). Utilisé par push-notifications.ts.
 */

export type WebPushSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };
export type VapidKeys = { publicKey: string; privateKey: string; subject: string };
export type WebPushResult = { ok: boolean; status: number; gone: boolean; error?: string };

export function base64UrlEncode(buffer: Buffer | Uint8Array): string {
  return Buffer.from(buffer).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

export function base64UrlDecode(value: string): Buffer {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

/** Valid P-256 public key (65 bytes, uncompressed) and private key (32 bytes), in base64url. */
export function isValidVapidKeyPair(publicKey: string, privateKey: string): boolean {
  try {
    const pub = base64UrlDecode(publicKey);
    const priv = base64UrlDecode(privateKey);
    if (pub.length !== 65 || pub[0] !== 4 || priv.length !== 32) return false;
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(priv);
    return ecdh.getPublicKey().equals(pub);
  } catch {
    return false;
  }
}

export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { publicKey: base64UrlEncode(ecdh.getPublicKey()), privateKey: base64UrlEncode(ecdh.getPrivateKey()) };
}

function hmac(key: Buffer, data: Buffer): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

/** VAPID JWT (ES256) for the push service origin, valid 12 h. */
export function createVapidJwt(audience: string, vapid: VapidKeys, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const pub = base64UrlDecode(vapid.publicKey);
  const key = createPrivateKey({
    key: { kty: "EC", crv: "P-256", d: vapid.privateKey, x: base64UrlEncode(pub.subarray(1, 33)), y: base64UrlEncode(pub.subarray(33, 65)) },
    format: "jwk",
  });
  const header = base64UrlEncode(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = base64UrlEncode(Buffer.from(JSON.stringify({ aud: audience, exp: nowSeconds + 12 * 3600, sub: vapid.subject })));
  const unsigned = header + "." + claims;
  const signature = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return unsigned + "." + base64UrlEncode(signature);
}

/** Encrypts one push message for a subscription (single aes128gcm record). */
export function encryptWebPushPayload(
  payload: Buffer,
  subscription: WebPushSubscription,
  options: { salt?: Buffer; senderPrivateKey?: Buffer } = {},
): Buffer {
  const uaPublic = base64UrlDecode(subscription.keys.p256dh);
  const authSecret = base64UrlDecode(subscription.keys.auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error("Clés d’abonnement push invalides.");
  const sender = createECDH("prime256v1");
  if (options.senderPrivateKey) sender.setPrivateKey(options.senderPrivateKey);
  else sender.generateKeys();
  const asPublic = sender.getPublicKey();
  const ecdhSecret = sender.computeSecret(uaPublic);
  const prkKey = hmac(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]);
  const ikm = hmac(prkKey, keyInfo);
  const salt = options.salt ?? randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: aes128gcm\0"), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: nonce\0"), Buffer.from([1])])).subarray(0, 12);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const encrypted = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, encrypted]);
}

/** Push services that may receive our requests (prevents using the server to call arbitrary URLs). */
const PUSH_HOST_RE = /(^|\.)(fcm\.googleapis\.com|android\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/i;

export function isAllowedPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && PUSH_HOST_RE.test(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Sends one Web Push message. Never throws. 404/410 mean the subscription is gone for good. */
export async function sendWebPush(
  subscription: WebPushSubscription,
  payload: string,
  vapid: VapidKeys,
  options: { ttlSeconds?: number; urgency?: "very-low" | "low" | "normal" | "high"; topic?: string } = {},
): Promise<WebPushResult> {
  try {
    if (!isAllowedPushEndpoint(subscription.endpoint)) return { ok: false, status: 0, gone: true, error: "endpoint refusé" };
    const url = new URL(subscription.endpoint);
    const body = encryptWebPushPayload(Buffer.from(payload, "utf8"), subscription);
    const jwt = createVapidJwt(url.origin, vapid);
    const headers: Record<string, string> = {
      TTL: String(options.ttlSeconds ?? 24 * 3600),
      Urgency: options.urgency ?? "high",
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      Authorization: "vapid t=" + jwt + ", k=" + vapid.publicKey,
    };
    if (options.topic) headers.Topic = options.topic.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
    const response = await fetch(subscription.endpoint, { method: "POST", headers, body: new Uint8Array(body), signal: AbortSignal.timeout(15_000) });
    await response.body?.cancel().catch(() => undefined);
    const gone = response.status === 404 || response.status === 410;
    return response.ok ? { ok: true, status: response.status, gone: false } : { ok: false, status: response.status, gone, error: "HTTP " + response.status };
  } catch (error) {
    return { ok: false, status: 0, gone: false, error: error instanceof Error ? error.name : "erreur" };
  }
}
