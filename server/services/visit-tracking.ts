/**
 * Suivi des visites du site (statistiques Admin), respectueux de la vie privée :
 * - pas de cookie, pas d’adresse IP stockée ;
 * - empreinte visiteur = HMAC(secret serveur, jour UTC + IP + navigateur), tronquée : elle change chaque jour
 *   et ne permet pas de retrouver l’adresse ;
 * - pays / région / ville déduits côté serveur (en-tête Cloudflare CF-IPCountry si présent, sinon base DB-IP hors ligne) ;
 * - les robots sont ignorés ; les visites de plus de 400 jours sont supprimées automatiquement.
 */
import { createHmac, randomBytes } from "node:crypto";
import { lt } from "drizzle-orm";
import { pageVisits } from "../../drizzle/schema";
import { getDb } from "../db";
import { ENV } from "../_core/env";
import { lookupIpLocation } from "./geoip";

export const VISIT_RETENTION_DAYS = 400;
const fallbackSecret = randomBytes(32).toString("hex");

export type VisitInput = {
  path: string;
  referrer?: string | null;
  timezone?: string | null;
  language?: string | null;
  screenWidth?: number | null;
};

export type ParsedAgent = { deviceType: "mobile" | "tablet" | "desktop"; browser: string; os: string; isBot: boolean };

const BOT_PATTERN = /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|whatsapp|telegram|discord|preview|headless|lighthouse|pagespeed|curl|wget|python|axios|node-fetch|go-http|java\/|httpclient|monitor|uptime|render/i;

/** Analyse simple du User-Agent (aucune bibliothèque, aucune empreinte fine). */
export function parseUserAgent(raw: string | undefined | null): ParsedAgent {
  const ua = (raw ?? "").slice(0, 400);
  const isBot = !ua || BOT_PATTERN.test(ua);
  const tablet = /ipad|tablet|(android(?!.*mobile))/i.test(ua);
  const mobile = !tablet && /mobi|iphone|ipod|android|windows phone/i.test(ua);
  const os = /windows nt/i.test(ua) ? "Windows"
    : /iphone|ipad|ipod/i.test(ua) ? "iOS"
      : /android/i.test(ua) ? "Android"
        : /mac os x|macintosh/i.test(ua) ? "macOS"
          : /cros/i.test(ua) ? "ChromeOS"
            : /linux/i.test(ua) ? "Linux" : "Autre";
  const browser = /edg\//i.test(ua) ? "Edge"
    : /opr\/|opera/i.test(ua) ? "Opera"
      : /samsungbrowser/i.test(ua) ? "Samsung Internet"
        : /fban|fbav|instagram/i.test(ua) ? "Facebook/Instagram"
          : /firefox|fxios/i.test(ua) ? "Firefox"
            : /crios|chrome\//i.test(ua) ? "Chrome"
              : /safari/i.test(ua) ? "Safari" : "Autre";
  return { deviceType: tablet ? "tablet" : mobile ? "mobile" : "desktop", browser, os, isBot };
}

/** Chemin de page nettoyé : sans requête ni fragment, identifiants remplacés, 160 caractères max. Null si refusé. */
export function normalizeVisitPath(raw: string): string | null {
  if (typeof raw !== "string") return null;
  let value = raw.trim().split(/[?#]/)[0] ?? "";
  try { value = decodeURIComponent(value); } catch { /* valeur brute */ }
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  value = value
    .replace(/\/\([^/]*\)/g, "") // groupes expo-router
    .replace(/\/{2,}/g, "/")
    .split("/")
    .map((segment) => /^\d{2,}$/.test(segment) || /^[0-9a-f-]{16,}$/i.test(segment) ? ":id" : segment)
    .join("/");
  if (value.length > 1) value = value.replace(/\/$/, "");
  if (!/^[\p{L}\p{N}/:._~-]*$/u.test(value)) return null;
  return value.slice(0, 160) || "/";
}

/** Domaine du site d’origine (sans chemin) ; null si interne, absent ou invalide. */
export function referrerHost(raw: string | null | undefined, ownHosts: string[]): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (!host || ownHosts.some((own) => host === own || host.endsWith(`.${own}`))) return null;
    return host.slice(0, 120);
  } catch {
    return null;
  }
}

function ownHosts(): string[] {
  const hosts = ["kamfocus.com", "kam-focus.onrender.com", "localhost"];
  try { if (ENV.publicOrigin) hosts.push(new URL(ENV.publicOrigin).hostname.replace(/^www\./, "")); } catch { /* ignoré */ }
  return hosts;
}

/** Empreinte quotidienne non réversible (32 caractères hexadécimaux). */
export function dailyVisitorHash(ip: string, userAgent: string, day: string): string {
  const secret = ENV.phoneIndexSecret || ENV.sessionJwtSecret || ENV.cookieSecret || fallbackSecret;
  return createHmac("sha256", secret).update(`visit|${day}|${ip}|${userAgent.slice(0, 400)}`).digest("hex").slice(0, 32);
}

function cleanText(value: string | null | undefined, max: number, pattern: RegExp): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, max);
  return trimmed && pattern.test(trimmed) ? trimmed : null;
}

/** Pays fourni par Cloudflare, s’il existe (XX = inconnu, T1 = Tor). */
export function headerCountry(value: string | string[] | undefined): string | null {
  const raw = (Array.isArray(value) ? value[0] : value)?.trim().toUpperCase() ?? "";
  return /^[A-Z]{2}$/.test(raw) && raw !== "XX" && raw !== "T1" ? raw : null;
}

const recent = new Map<string, number>();
let lastPrune = 0;

/** Enregistre une page vue. Ne lève jamais d’erreur côté visiteur : renvoie simplement false si ignorée. */
export async function recordVisit(options: {
  ip: string;
  userAgent: string | undefined;
  cfCountry?: string | string[];
  userId: number | null;
  input: VisitInput;
  now?: Date;
}): Promise<boolean> {
  const path = normalizeVisitPath(options.input.path);
  if (!path || path.startsWith("/admin") || path.startsWith("/api") || path.startsWith("/dev")) return false;
  const agent = parseUserAgent(options.userAgent);
  if (agent.isBot) return false;
  const now = options.now ?? new Date();
  const day = now.toISOString().slice(0, 10);
  const visitorHash = dailyVisitorHash(options.ip, options.userAgent ?? "", day);

  // Même visiteur + même page en moins de 15 s : une seule vue (rechargements, doubles rendus).
  const dedupeKey = `${visitorHash}|${path}`;
  const seen = recent.get(dedupeKey);
  if (seen && now.getTime() - seen < 15_000) return false;
  if (recent.size > 20_000) recent.clear();
  recent.set(dedupeKey, now.getTime());

  const db = await getDb();
  if (!db) return false;
  const geo = lookupIpLocation(options.ip);
  const country = headerCountry(options.cfCountry) ?? geo?.country ?? null;
  const sameCountry = !geo?.country || geo.country === country;
  const width = Number(options.input.screenWidth);
  await db.insert(pageVisits).values({
    createdAt: now,
    path,
    referrerHost: referrerHost(options.input.referrer, ownHosts()),
    visitorHash,
    userId: options.userId,
    country,
    region: sameCountry ? geo?.region ?? null : null,
    city: sameCountry ? geo?.city ?? null : null,
    clientTimezone: cleanText(options.input.timezone, 64, /^[A-Za-z0-9_+\-/]+$/),
    deviceType: agent.deviceType,
    browser: agent.browser,
    os: agent.os,
    language: cleanText(options.input.language, 16, /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/),
    screenWidth: Number.isInteger(width) && width > 0 && width < 20_000 ? width : null,
  });

  if (now.getTime() - lastPrune > 6 * 3600_000) {
    lastPrune = now.getTime();
    const cutoff = new Date(now.getTime() - VISIT_RETENTION_DAYS * 86_400_000);
    void db.delete(pageVisits).where(lt(pageVisits.createdAt, cutoff)).catch(() => undefined);
  }
  return true;
}

/** Tests uniquement. */
export function resetVisitDedupe(): void {
  recent.clear();
  lastPrune = 0;
}

