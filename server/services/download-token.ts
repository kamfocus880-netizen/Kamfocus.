import { createHmac, timingSafeEqual } from "node:crypto";
import { ENV } from "../_core/env";

/**
 * Jeton court (HMAC) qui autorise le téléchargement d’UN fichier du stockage privé pendant 2 heures.
 * Il est délivré seulement après contrôle d’identité (créations de l’utilisateur, publications du fil)
 * et consommé par GET /api/download/:jeton, qui répond avec « Content-Disposition: attachment ».
 */
export const DOWNLOAD_PATH_PREFIX = "/api/download/";
const TOKEN_SECONDS = 2 * 60 * 60;

export type DownloadClaims = { key: string; fileName: string; contentType: string };

function secret(): string {
  const value = ENV.sessionJwtSecret || ENV.cookieSecret;
  if (!value) throw new Error("Le téléchargement n’est pas configuré.");
  return value;
}

function sign(body: string): string {
  return createHmac("sha256", secret()).update(`kam-focus-download:${body}`).digest("base64url");
}

export function safeDownloadName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "").slice(0, 120);
  return cleaned || "kam-focus";
}

export function createDownloadToken(claims: DownloadClaims, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ k: claims.key, n: safeDownloadName(claims.fileName), t: claims.contentType, e: Math.floor(now / 1000) + TOKEN_SECONDS })).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function downloadPathFor(claims: DownloadClaims): string | null {
  try {
    return `${DOWNLOAD_PATH_PREFIX}${createDownloadToken(claims)}`;
  } catch {
    return null;
  }
}

export function verifyDownloadToken(token: string, now = Date.now()): DownloadClaims | null {
  const [body, signature, extra] = token.split(".");
  if (!body || !signature || extra !== undefined || token.length > 1_500) return null;
  let expected: string;
  try { expected = sign(body); } catch { return null; }
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { k?: unknown; n?: unknown; t?: unknown; e?: unknown };
    if (typeof data.k !== "string" || typeof data.n !== "string" || typeof data.t !== "string" || typeof data.e !== "number") return null;
    if (data.e * 1000 < now) return null;
    if (!data.k || data.k.includes("..") || data.k.includes("\\") || data.k.startsWith("avatars/")) return null;
    return { key: data.k, fileName: safeDownloadName(data.n), contentType: data.t };
  } catch {
    return null;
  }
}

export function contentDisposition(fileName: string): string {
  const safe = safeDownloadName(fileName);
  return `attachment; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}
