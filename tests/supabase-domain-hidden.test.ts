import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { readFileSync } from "node:fs";

const mocks = vi.hoisted(() => ({
  signed: vi.fn(async (key: string) => `https://uobhydbjafycccreplkr.supabase.co/storage/v1/object/sign/media/${key}?token=FRESH`),
}));
vi.mock("../server/_core/env", () => ({
  ENV: { sessionJwtSecret: "test-secret-for-media-links", cookieSecret: "", publicOrigin: "https://kamfocus.com", googleWebClientId: "" },
}));
vi.mock("../server/storage", async () => {
  const actual = await vi.importActual<typeof import("../server/storage")>("../server/storage");
  return { ...actual, storageGetSignedUrl: mocks.signed };
});

import { createMediaLinkToken, mediaLinkFor, officialMediaOrigin, verifyMediaLinkToken } from "../server/services/media-link";
import { registerStorageProxy } from "../server/_core/storageProxy";
import { buildContentSecurityPolicy } from "../server/_core/security";
import { createGoogleNonce, googleButtonLocale } from "../shared/google-identity";
import { webcrypto } from "node:crypto";

describe("liens média kamfocus.com/m/<jeton>", () => {
  it("n’expose jamais l’adresse supabase.co", () => {
    const link = mediaLinkFor("kam-focus/1/p/v.mp4")!;
    expect(link).toMatch(/^https:\/\/kamfocus\.com\/m\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(link).not.toMatch(/supabase|onrender/i);
  });
  it("accepte seulement un jeton intact et non expiré", () => {
    const token = createMediaLinkToken("kam-focus/1/p/v.mp4", 1_000_000);
    expect(verifyMediaLinkToken(token, 1_000_000 + 60_000)).toBe("kam-focus/1/p/v.mp4");
    expect(verifyMediaLinkToken(token, 1_000_000 + 4 * 3600_000)).toBeNull();
    const [body, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ k: "autre/fichier.mp4", e: 9_999_999_999 })).toString("base64url");
    expect(verifyMediaLinkToken(`${forged}.${sig}`, 1_000_000)).toBeNull();
    expect(verifyMediaLinkToken(`${body}.${sig}x`, 1_000_000)).toBeNull();
    expect(verifyMediaLinkToken("", 1_000_000)).toBeNull();
  });
  it("refuse les chemins dangereux et les domaines techniques", () => {
    expect(mediaLinkFor("../secret")).toBeNull();
    expect(mediaLinkFor("/abs/path")).toBeNull();
    expect(officialMediaOrigin("https://kam-focus.onrender.com")).toBeNull();
    expect(officialMediaOrigin("https://uobhydbjafycccreplkr.supabase.co")).toBeNull();
    expect(officialMediaOrigin("")).toBeNull();
    expect(officialMediaOrigin("https://kamfocus.com")).toBe("https://kamfocus.com");
  });
});

describe("GET /m/:jeton", () => {
  let server: Server; let base = "";
  beforeAll(async () => {
    const app = express();
    registerStorageProxy(app);
    await new Promise<void>((resolve) => { server = app.listen(0, "127.0.0.1", () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => { server.close(); });

  it("redirige vers un lien signé frais sans suivre de cache", async () => {
    const res = await fetch(`${base}${new URL(mediaLinkFor("kam-focus/1/p/v.mp4")!).pathname}`, { redirect: "manual" });
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/storage/v1/object/sign/media/kam-focus/1/p/v.mp4?token=FRESH");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(mocks.signed).toHaveBeenCalledWith("kam-focus/1/p/v.mp4");
  });
  it("répond 404 pour un jeton invalide ou modifié, sans appeler le stockage", async () => {
    mocks.signed.mockClear();
    const token = createMediaLinkToken("kam-focus/1/p/v.mp4");
    for (const bad of ["abc", "abc.def", `${token}x`]) {
      const res = await fetch(`${base}/m/${bad}`, { redirect: "manual" });
      expect(res.status).toBe(404);
    }
    expect(mocks.signed).not.toHaveBeenCalled();
  });
});

describe("Google Identity Services (écran Google = kamfocus.com)", () => {
  it("fabrique un nonce : valeur brute pour Supabase, SHA-256 hex pour Google", async () => {
    const a = await createGoogleNonce(webcrypto as never);
    const b = await createGoogleNonce(webcrypto as never);
    expect(a.raw).toMatch(/^[0-9a-f]{64}$/);
    expect(a.hashed).toMatch(/^[0-9a-f]{64}$/);
    expect(a.raw).not.toBe(b.raw);
    const digest = await webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(a.raw));
    expect(Buffer.from(digest).toString("hex")).toBe(a.hashed);
  });
  it("choisit la langue du bouton", () => {
    expect(googleButtonLocale("ar")).toBe("ar");
    expect(googleButtonLocale("bn-BD")).toBe("bn");
    expect(googleButtonLocale("zz")).toBe("fr");
  });
  it("la politique de sécurité autorise seulement le script, le cadre et le style de Google", () => {
    const csp = buildContentSecurityPolicy([]);
    expect(csp).toContain("https://accounts.google.com/gsi/client");
    expect(csp).toContain("frame-src 'self' https://accounts.google.com/gsi/");
    expect(csp).toContain("style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style");
    expect(csp).not.toMatch(/script-src[^;]*https:\s*(;|$)/);
  });
  it("le bouton utilise signInWithIdToken avec le nonce brut", () => {
    const source = readFileSync(new URL("../lib/google-identity.ts", import.meta.url), "utf8");
    expect(source).toContain('signInWithIdToken({ provider: "google", token: credential, nonce: rawNonce })');
  });
});
