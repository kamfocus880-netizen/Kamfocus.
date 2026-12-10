import { createHmac, timingSafeEqual } from "node:crypto";
import { ENV } from "../_core/env";
import { sharePublicOrigin } from "../../shared/share-links";

/**
 * Lien média sur le domaine officiel (kamfocus.com/m/<jeton>) à la place du lien signé Supabase
 * (uobhydbjafycccreplkr.supabase.co/storage/…). Le jeton (HMAC, 3 h) désigne UN fichier ; GET /m/:jeton
 * le valide puis redirige (307) vers un lien signé Supabase tout neuf. Aucun octet ne transite par le serveur.
 */
export const MEDIA_LINK_PREFIX = "/m/";
const TOKEN_SECONDS = 3 * 60 * 60;

function secret(): string {
  const value = ENV.sessionJwtSecret || ENV.cookieSecret;
  if (!value) throw new Error("Les liens média ne sont pas configurés.");
  return value;
}

function sign(body: string): string {
  return createHmac("sha256", secret()).update(`kam-focus-media-link:${body}`).digest("base64url");
}

function isSafeKey(key: unknown): key is string {
  return typeof key === "string" && key.length > 0 && key.length <= 600 && !key.includes("..") && !key.includes("\\") && !key.includes("\0") && !key.startsWith("/");
}

export function createMediaLinkToken(key: string, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ k: key, e: Math.floor(now / 1000) + TOKEN_SECONDS })).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function verifyMediaLinkToken(token: string, now = Date.now()): string | null {
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined || token.length > 1_200) return null;
  let expected: string;
  try { expected = sign(body); } catch { return null; }
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { k?: unknown; e?: unknown };
    if (!isSafeKey(data.k) || typeof data.e !== "number" || data.e * 1000 < now) return null;
    return data.k;
  } catch {
    return null;
  }
}

/** Adresse officielle (https, jamais *.supabase.co ni *.onrender.com) ou null si le site n’a pas d’adresse configurée. */
export function officialMediaOrigin(configured: string | null | undefined = ENV.publicOrigin): string | null {
  const value = (configured ?? "").trim();
  if (!value) return null;
  const origin = sharePublicOrigin(value);
  try {
    return new URL(value).origin === origin ? origin : null;
  } catch {
    return null;
  }
}

/** https://kamfocus.com/m/<jeton>, ou null quand le domaine officiel n’est pas configuré (tests, local). */
export function mediaLinkFor(key: string, origin: string | null = officialMediaOrigin()): string | null {
  if (!origin || !isSafeKey(key)) return null;
  try {
    return `${origin}${MEDIA_LINK_PREFIX}${createMediaLinkToken(key)}`;
  } catch {
    return null;
  }
}
