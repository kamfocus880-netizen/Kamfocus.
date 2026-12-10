import type { NextFunction, Request, Response } from "express";

/**
 * Les Passkeys sont liées à kamfocus.com : toute page ouverte sur www.kamfocus.com ou sur l’adresse
 * technique *.onrender.com est renvoyée (301) vers l’adresse officielle. Jamais pour /api, /media ni les
 * retours de connexion /auth/, afin de ne casser ni la santé du service, ni une connexion déjà commencée.
 */
const KEEP_PATHS = /^\/(api|media|auth|\.well-known)(\/|$)/;

function hostOnly(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase().replace(/:\d+$/, "");
}

export function canonicalRedirectTarget(
  method: string,
  host: string | undefined,
  originalUrl: string,
  publicOrigin: string | undefined,
): string | null {
  if (method !== "GET" && method !== "HEAD") return null;
  let origin: URL;
  try { origin = new URL((publicOrigin ?? "").trim()); } catch { return null; }
  if (origin.protocol !== "https:" || /\.onrender\.com$/i.test(origin.hostname)) return null;
  const canonical = origin.hostname.toLowerCase();
  const requested = hostOnly(host);
  if (!requested || requested === canonical) return null;
  const legacy = requested === `www.${canonical}` || requested === "kam-focus.onrender.com";
  if (!legacy) return null;
  const path = originalUrl.startsWith("/") && !originalUrl.startsWith("//") ? originalUrl : "/";
  if (KEEP_PATHS.test(path)) return null;
  return `${origin.origin}${path}`;
}

export function createCanonicalHostRedirect(publicOrigin = process.env.KAM_FOCUS_PUBLIC_ORIGIN || process.env.EXPO_PUBLIC_APP_URL) {
  return (req: Request, res: Response, next: NextFunction) => {
    const target = canonicalRedirectTarget(req.method, req.headers.host, req.originalUrl, publicOrigin);
    if (!target) return next();
    res.redirect(301, target);
  };
}
