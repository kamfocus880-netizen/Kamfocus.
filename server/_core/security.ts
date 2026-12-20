import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isIP } from "node:net";
import path from "node:path";
import type { NextFunction, Request, RequestHandler, Response } from "express";

type HeaderBag = Record<string, unknown> | undefined;

function headerValue(headers: HeaderBag, name: string): string {
  const raw = headers?.[name];
  if (Array.isArray(raw)) return raw.join(",");
  return typeof raw === "string" ? raw : "";
}

function normalizeIp(value: string): string | null {
  const trimmed = value.trim().replace(/^\[|\]$/g, "");
  if (!trimmed) return null;
  const withoutV4Mapped = trimmed.startsWith("::ffff:") && isIP(trimmed.slice(7)) === 4 ? trimmed.slice(7) : trimmed;
  return isIP(withoutV4Mapped) ? withoutV4Mapped : null;
}

/**
 * Adresse IP du client pour les limites de débit.
 * Render passe par Cloudflare, qui écrase CF-Connecting-IP (une valeur forgée est refusée par Cloudflare).
 * X-Forwarded-For garde les valeurs envoyées par le client (la plus à gauche est falsifiable) : on ne le lit
 * qu'en repli (développement local), en prenant l'entrée la plus à droite.
 */
export function clientIp(req: { headers?: HeaderBag; socket?: { remoteAddress?: string } } | undefined): string {
  const fromCloudflare = normalizeIp(headerValue(req?.headers, "cf-connecting-ip"))
    ?? normalizeIp(headerValue(req?.headers, "true-client-ip"));
  if (fromCloudflare) return fromCloudflare;
  const forwarded = headerValue(req?.headers, "x-forwarded-for").split(",").map((part) => part.trim()).filter(Boolean);
  const rightmost = forwarded.length ? normalizeIp(forwarded[forwarded.length - 1]!) : null;
  if (rightmost) return rightmost;
  return normalizeIp(req?.socket?.remoteAddress ?? "") ?? "unknown";
}

/** Compteur à fenêtre fixe en mémoire (une seule instance Render). */
export class RateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private readonly maxKeys = 50_000,
  ) {}

  hit(key: string, cost = 1, now = Date.now()): { allowed: boolean; retryAfterSeconds: number } {
    let entry = this.hits.get(key);
    if (!entry || entry.resetAt <= now) {
      if (this.hits.size >= this.maxKeys) this.prune(now);
      entry = { count: 0, resetAt: now + this.windowMs };
      this.hits.set(key, entry);
    }
    entry.count += cost;
    const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return { allowed: entry.count <= this.limit, retryAfterSeconds };
  }

  private prune(now: number): void {
    for (const [key, entry] of this.hits) if (entry.resetAt <= now) this.hits.delete(key);
    // Toujours plein (attaque distribuée) : on repart à zéro plutôt que de grossir sans fin.
    if (this.hits.size >= this.maxKeys) this.hits.clear();
  }

  reset(): void {
    this.hits.clear();
  }
}

export type RateRule = { name: string; match: (procedure: string) => boolean; limiter: RateLimiter };

export const MAX_BATCH_PROCEDURES = 20;

export function defaultRateRules(): RateRule[] {
  return [
    {
      name: "auth",
      match: (p) => /^auth\.(exchangeSupabase|refresh|simpleSignup|passkey\w*|verify\w*)$/.test(p) || p === "account.linkEmail",
      limiter: new RateLimiter(60, 10 * 60_000),
    },
    { name: "generation", match: (p) => p.startsWith("media."), limiter: new RateLimiter(30, 10 * 60_000) },
    {
      name: "payment",
      match: (p) => /^wallet\.(start|submit|request|accept|cancel)\w*$/.test(p) || /^profile\.uploadAvatar$/.test(p),
      limiter: new RateLimiter(40, 10 * 60_000),
    },
    { name: "share", match: (p) => p === "shares.create", limiter: new RateLimiter(60, 10 * 60_000) },
    { name: "community", match: (p) => /^community\.(addComment|react)$/.test(p), limiter: new RateLimiter(120, 10 * 60_000) },
    // Pages vues : un visiteur normal reste très en dessous ; au-delà, les vues sont simplement refusées.
    { name: "visit", match: (p) => p === "analytics.trackVisit", limiter: new RateLimiter(150, 10 * 60_000) },
  ];
}

/** Noms des procédures d'une requête tRPC (/api/trpc/a.b,c.d). */
export function trpcProcedures(pathAfterPrefix: string): string[] {
  let decoded = pathAfterPrefix;
  try { decoded = decodeURIComponent(pathAfterPrefix); } catch { /* garde la valeur brute */ }
  return decoded.replace(/^\/+/, "").split(",").map((p) => p.trim()).filter(Boolean);
}

function tooManyRequests(req: Request, res: Response, procedures: number, retryAfterSeconds: number, message: string, httpStatus = 429): void {
  const code = httpStatus === 429 ? "TOO_MANY_REQUESTS" : "BAD_REQUEST";
  const error = { error: { json: { message, code: httpStatus === 429 ? -32029 : -32600, data: { code, httpStatus } } } };
  if (httpStatus === 429) res.setHeader("Retry-After", String(retryAfterSeconds));
  res.status(httpStatus).json(req.query?.batch === "1" ? Array.from({ length: Math.max(1, procedures) }, () => error) : error);
}

/** Limites de débit par IP : globale sur /api, plus des limites strictes pour auth, générations, paiements. */
export function createApiRateLimit(options: {
  global?: RateLimiter;
  rules?: RateRule[];
  keyFor?: (req: Request) => string;
} = {}): RequestHandler {
  const global = options.global ?? new RateLimiter(900, 5 * 60_000);
  const rules = options.rules ?? defaultRateRules();
  const keyFor = options.keyFor ?? ((req: Request) => clientIp(req));
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === "OPTIONS") { next(); return; }
    const key = keyFor(req);
    const isTrpc = req.path.startsWith("/trpc/") || req.baseUrl.endsWith("/trpc");
    const procedures = isTrpc ? trpcProcedures(req.baseUrl.endsWith("/trpc") ? req.path : req.path.slice("/trpc".length)) : [];
    if (procedures.length > MAX_BATCH_PROCEDURES) {
      tooManyRequests(req, res, procedures.length, 1, "Trop de requêtes groupées.", 400);
      return;
    }
    const globalHit = global.hit(key, Math.max(1, procedures.length));
    if (!globalHit.allowed) {
      tooManyRequests(req, res, procedures.length, globalHit.retryAfterSeconds, "Trop de requêtes. Réessayez dans un moment.");
      return;
    }
    for (const rule of rules) {
      const count = procedures.filter((p) => rule.match(p)).length;
      if (!count) continue;
      const result = rule.limiter.hit(`${rule.name}:${key}`, count);
      if (!result.allowed) {
        tooManyRequests(req, res, procedures.length, result.retryAfterSeconds, "Trop de tentatives. Réessayez dans quelques minutes.");
        return;
      }
    }
    next();
  };
}

/** sha256 de chaque script inline des pages exportées (ex. globalThis.__EXPO_ROUTER_HYDRATE__=true;). */
export function collectInlineScriptHashes(webRoot: string): string[] {
  const hashes = new Set<string>();
  if (!existsSync(webRoot)) return [];
  const stack = [webRoot];
  let files = 0;
  while (stack.length && files < 2_000) {
    const dir = stack.pop()!;
    for (const name of readdirSync(dir)) {
      if (name === "_expo" || name === "assets" || name.startsWith(".")) continue;
      const full = path.join(dir, name);
      const info = statSync(full);
      if (info.isDirectory()) { stack.push(full); continue; }
      if (!name.endsWith(".html")) continue;
      files += 1;
      const html = readFileSync(full, "utf8");
      for (const match of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
        const body = match[1] ?? "";
        if (!body) continue;
        hashes.add(`'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
      }
    }
  }
  return [...hashes].sort();
}

export function buildContentSecurityPolicy(scriptHashes: string[]): string {
  return [
    "default-src 'self'",
    // Google Identity Services (bouton « Continuer avec Google » d’origine kamfocus.com) : script, cadre et feuille de style de Google uniquement.
    `script-src 'self' ${scriptHashes.join(" ")} https://accounts.google.com/gsi/client https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.googleadservices.com https://adservice.google.com`.replace(/\s+/g, " "),
    "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https: wss:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    // Lecteurs intégrés du fil (liens partagés par l’Admin) : uniquement ces plateformes.
    "frame-src 'self' https://accounts.google.com/gsi/ https://www.youtube-nocookie.com https://www.youtube.com https://www.tiktok.com https://www.instagram.com https://www.facebook.com https://web.facebook.com https://www.snapchat.com https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://www.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

function isLocalHost(host: string | undefined): boolean {
  const name = (host ?? "").toLowerCase().replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  return !name || name === "localhost" || name.endsWith(".localhost") || name === "127.0.0.1" || name === "::1";
}

/** En-têtes de sécurité (équivalent helmet, sans dépendance). */
export function createSecurityHeaders(contentSecurityPolicy: string): RequestHandler {
  return (req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), interest-cohort=()");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
    res.setHeader("Origin-Agent-Cluster", "?1");
    if (!isLocalHost(req.headers.host)) {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
      res.setHeader("Content-Security-Policy", `${contentSecurityPolicy}; upgrade-insecure-requests`);
    } else {
      res.setHeader("Content-Security-Policy", contentSecurityPolicy);
    }
    next();
  };
}

const TECHNICAL_ERROR = /postgres|\bsql\b|relation "|column "|syntax error|duplicate key|violates|constraint|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed|TypeError|ReferenceError|RangeError|SyntaxError|Cannot read|is not a function|undefined|\bnull\b|\n\s+at |https?:\/\/|eyJ[A-Za-z0-9_-]{10,}|api[_-]?key|secret|token|password/i;

export const GENERIC_SERVER_ERROR = "Une erreur est survenue. Réessayez dans un moment.";

/** Message public d'une erreur interne : les messages techniques (SQL, réseau, secrets) sont masqués. */
export function publicInternalMessage(message: string, cause?: unknown): string {
  const causeName = cause && typeof cause === "object" ? (cause as { name?: unknown }).name : undefined;
  if (causeName === "PostgresError") return GENERIC_SERVER_ERROR;
  if (!message || message.length > 400 || TECHNICAL_ERROR.test(message)) return GENERIC_SERVER_ERROR;
  return message;
}

/** Retire URL de base, jetons JWT et clés des messages avant de les journaliser. */
export function redactForLog(value: unknown): string {
  const message = value instanceof Error ? `${value.name}: ${value.message}` : String(value);
  return message
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://***")
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[jwt]")
    .replace(/([?&](?:key|token|access_token|apikey)=)[^&\s]+/gi, "$1***")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1***")
    .replace(/\b(sk|hf|AIza)[A-Za-z0-9_-]{16,}/g, "[secret]")
    .slice(0, 500);
}

/** Exécute une promesse avec un délai maximum. */
export async function withTimeout<T>(promise: Promise<T>, ms: number, message = "délai dépassé"): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
