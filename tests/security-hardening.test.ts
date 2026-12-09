import { afterEach, describe, expect, it } from "vitest";
import express from "express";
import { request as httpRequest, type Server } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import {
  buildContentSecurityPolicy,
  clientIp,
  collectInlineScriptHashes,
  createApiRateLimit,
  createSecurityHeaders,
  GENERIC_SERVER_ERROR,
  MAX_BATCH_PROCEDURES,
  publicInternalMessage,
  RateLimiter,
  redactForLog,
  trpcProcedures,
  withTimeout,
} from "../server/_core/security";
import { isPublicMediaKey, registerStorageProxy } from "../server/_core/storageProxy";
import { publicProcedure, router } from "../server/_core/trpc";
import { queryRetryDelay, shouldRetryQuery } from "../lib/query-retry";
import { TRPCError } from "@trpc/server";

let server: Server | null = null;
afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = null;
});

async function listen(app: express.Express): Promise<string> {
  return new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const address = server!.address();
      resolve(`http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`);
    });
  });
}

describe("clientIp", () => {
  it("prefers CF-Connecting-IP over a forged X-Forwarded-For", () => {
    expect(clientIp({ headers: { "cf-connecting-ip": "81.107.0.110", "x-forwarded-for": "192.0.2.44, 81.107.0.110, 172.71.1.1, 10.0.0.5" } })).toBe("81.107.0.110");
  });
  it("falls back to the rightmost X-Forwarded-For entry, then the socket", () => {
    expect(clientIp({ headers: { "x-forwarded-for": "10.0.0.1, 203.0.113.9" } })).toBe("203.0.113.9");
    expect(clientIp({ headers: {}, socket: { remoteAddress: "::ffff:127.0.0.1" } })).toBe("127.0.0.1");
  });
  it("ignores values that are not IP addresses", () => {
    expect(clientIp({ headers: { "cf-connecting-ip": "evil<script>", "x-forwarded-for": "not-an-ip" }, socket: { remoteAddress: "198.51.100.7" } })).toBe("198.51.100.7");
    expect(clientIp(undefined)).toBe("unknown");
  });
});

describe("RateLimiter", () => {
  it("blocks after the limit and resets after the window", () => {
    const limiter = new RateLimiter(2, 1000);
    expect(limiter.hit("a", 1, 0).allowed).toBe(true);
    expect(limiter.hit("a", 1, 10).allowed).toBe(true);
    const third = limiter.hit("a", 1, 20);
    expect(third.allowed).toBe(false);
    expect(third.retryAfterSeconds).toBe(1);
    expect(limiter.hit("b", 1, 20).allowed).toBe(true);
    expect(limiter.hit("a", 1, 1001).allowed).toBe(true);
  });
  it("never grows without bound", () => {
    const limiter = new RateLimiter(1, 60_000, 10);
    for (let i = 0; i < 100; i += 1) limiter.hit(`k${i}`, 1, 0);
    expect((limiter as unknown as { hits: Map<string, unknown> }).hits.size).toBeLessThanOrEqual(10);
  });
});

describe("API rate limit middleware", () => {
  it("parses batched tRPC paths", () => {
    expect(trpcProcedures("/auth.me,auth.refresh")).toEqual(["auth.me", "auth.refresh"]);
    expect(trpcProcedures("/auth.me%2Cmedia.createVideo")).toEqual(["auth.me", "media.createVideo"]);
  });

  it("returns a tRPC-shaped 429 for sensitive auth calls and keeps other calls working", async () => {
    const app = express();
    app.use("/api", createApiRateLimit({
      global: new RateLimiter(1000, 60_000),
      rules: [{ name: "auth", match: (p) => p === "auth.refresh", limiter: new RateLimiter(2, 60_000) }],
      keyFor: () => "same-client",
    }));
    app.use("/api", (_req, res) => { res.json({ ok: true }); });
    const base = await listen(app);
    expect((await fetch(`${base}/api/trpc/auth.refresh`, { method: "POST" })).status).toBe(200);
    expect((await fetch(`${base}/api/trpc/auth.refresh`, { method: "POST" })).status).toBe(200);
    const blocked = await fetch(`${base}/api/trpc/auth.refresh?batch=1`, { method: "POST" });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBeTruthy();
    const body = await blocked.json() as Array<{ error: { json: { data: { code: string } } } }>;
    expect(Array.isArray(body)).toBe(true);
    expect(body[0]!.error.json.data.code).toBe("TOO_MANY_REQUESTS");
    expect((await fetch(`${base}/api/trpc/auth.me`)).status).toBe(200);
  });

  it("rejects oversized batches", async () => {
    const app = express();
    app.use("/api", createApiRateLimit({ keyFor: () => "x" }));
    app.use("/api", (_req, res) => { res.json({ ok: true }); });
    const base = await listen(app);
    const names = Array.from({ length: MAX_BATCH_PROCEDURES + 1 }, () => "auth.me").join(",");
    expect((await fetch(`${base}/api/trpc/${names}?batch=1`)).status).toBe(400);
  });
});

describe("security headers and CSP", () => {
  it("hashes inline scripts of the web export", () => {
    const root = mkdtempSync(path.join(tmpdir(), "kam-csp-"));
    mkdirSync(path.join(root, "auth"));
    const inline = "globalThis.__EXPO_ROUTER_HYDRATE__=true;";
    writeFileSync(path.join(root, "index.html"), `<html><script type="module">${inline}</script><script src="/_expo/a.js" defer></script></html>`);
    writeFileSync(path.join(root, "auth", "callback.html"), `<script type="module">${inline}</script>`);
    const hashes = collectInlineScriptHashes(root);
    expect(hashes).toEqual([`'sha256-${createHash("sha256").update(inline).digest("base64")}'`]);
    const csp = buildContentSecurityPolicy(hashes);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toMatch(/script-src 'self' 'sha256-/);
  });

  it("sends HSTS, nosniff, frame protection and CSP on public hosts", async () => {
    const app = express();
    app.use(createSecurityHeaders(buildContentSecurityPolicy([])));
    app.get("/", (_req, res) => { res.send("ok"); });
    const base = await listen(app);
    const headers = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const url = new URL(base);
      const req = httpRequest({ host: url.hostname, port: url.port, path: "/", headers: { host: "kamfocus.com" } }, (res) => { res.resume(); resolve(res.headers); });
      req.on("error", reject);
      req.end();
    });
    expect(String(headers["strict-transport-security"])).toContain("max-age=31536000");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(String(headers["content-security-policy"])).toContain("upgrade-insecure-requests");
    const local = await fetch(base);
    expect(local.headers.get("strict-transport-security")).toBeNull();
  });
});

describe("error hygiene", () => {
  it("masks technical internal messages but keeps friendly French ones", () => {
    expect(publicInternalMessage('relation "wallets" does not exist')).toBe(GENERIC_SERVER_ERROR);
    expect(publicInternalMessage("connect ECONNREFUSED 10.0.0.1:6543")).toBe(GENERIC_SERVER_ERROR);
    expect(publicInternalMessage("Cannot read properties of undefined (reading 'id')")).toBe(GENERIC_SERVER_ERROR);
    expect(publicInternalMessage("ok", { name: "PostgresError" })).toBe(GENERIC_SERVER_ERROR);
    expect(publicInternalMessage("Solde de crédits insuffisant pour cette génération.")).toBe("Solde de crédits insuffisant pour cette génération.");
  });

  it("redacts secrets from logs", () => {
    const line = redactForLog(new Error("postgresql://u:p@host:6543/db Bearer abc.def.ghi https://x.test/?key=AIzaSECRETSECRETSECRET1234 eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig"));
    expect(line).not.toContain("u:p@host");
    expect(line).not.toContain("abc.def.ghi");
    expect(line).not.toContain("AIzaSECRET");
    expect(line).not.toContain("eyJhbGciOiJIUzI1NiJ9");
  });

  it("tRPC never returns a stack trace or SQL details", async () => {
    const testRouter = router({
      boom: publicProcedure.query(() => { throw new Error('duplicate key value violates unique constraint "x"'); }),
      friendly: publicProcedure.query(() => { throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Votre solde est insuffisant." }); }),
    });
    const app = express();
    app.use("/api/trpc", createExpressMiddleware({ router: testRouter, createContext: () => ({}) as never }));
    const base = await listen(app);
    const boom = await (await fetch(`${base}/api/trpc/boom`)).json() as { error: { json: { message: string; data: Record<string, unknown> } } };
    expect(boom.error.json.message).toBe(GENERIC_SERVER_ERROR);
    expect(boom.error.json.data.stack).toBeUndefined();
    const friendly = await (await fetch(`${base}/api/trpc/friendly`)).json() as { error: { json: { message: string } } };
    expect(friendly.error.json.message).toBe("Votre solde est insuffisant.");
  });

  it("withTimeout rejects slow promises", async () => {
    await expect(withTimeout(new Promise(() => undefined), 10, "trop lent")).rejects.toThrow("trop lent");
    await expect(withTimeout(Promise.resolve(3), 1000)).resolves.toBe(3);
  });
});

describe("public media proxy", () => {
  it("only exposes profile photos", () => {
    expect(isPublicMediaKey("avatars/12/avatar_1a2b3c4d.jpg")).toBe(true);
    expect(isPublicMediaKey("kam-focus/payment-proofs/12/req/file.jpg")).toBe(false);
    expect(isPublicMediaKey("kam-focus/12/project/job.mp4")).toBe(false);
    expect(isPublicMediaKey("avatars/../kam-focus/payment-proofs/1/a.jpg")).toBe(false);
    expect(isPublicMediaKey("avatars/12/sub/a.jpg")).toBe(false);
  });

  it("answers 404 for private keys without touching storage", async () => {
    const app = express();
    registerStorageProxy(app);
    const base = await listen(app);
    const response = await fetch(`${base}/media/kam-focus/payment-proofs/1/abc/receipt.jpg`, { redirect: "manual" });
    expect(response.status).toBe(404);
  });
});

describe("client query retry", () => {
  it("does not retry refusals and retries network errors twice", () => {
    expect(shouldRetryQuery(0, { data: { code: "UNAUTHORIZED" } })).toBe(false);
    expect(shouldRetryQuery(0, { data: { code: "TOO_MANY_REQUESTS" } })).toBe(false);
    expect(shouldRetryQuery(0, new TypeError("Failed to fetch"))).toBe(true);
    expect(shouldRetryQuery(1, { data: { code: "INTERNAL_SERVER_ERROR" } })).toBe(true);
    expect(shouldRetryQuery(2, new TypeError("Failed to fetch"))).toBe(false);
    expect(queryRetryDelay(0)).toBe(1000);
    expect(queryRetryDelay(10)).toBe(8000);
  });
});
