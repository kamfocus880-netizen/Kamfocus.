import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { registerWebAssets } from "../server/_core/web-assets";

let directory: string;
let server: Server;
let base: string;
beforeAll(async () => {
  directory = mkdtempSync(path.join(tmpdir(), "kamfocus-web-test-"));
  mkdirSync(path.join(directory, "_expo/static/js"), { recursive: true });
  writeFileSync(path.join(directory, "index.html"), "<!doctype html><title>Kam Focus</title><main>Accueil</main>");
  writeFileSync(path.join(directory, "credits.html"), "<!doctype html><title>Crédits</title><main>500 crédits pour 580 FCFA</main>");
  writeFileSync(path.join(directory, "routes.json"), JSON.stringify({ routes: [{ path: "/" }, { path: "/credits" }, { path: "/videos" }] }));
  writeFileSync(path.join(directory, "_expo/static/js/entry-test.js"), "console.log('site');");
  writeFileSync(path.join(directory, ".env"), "NOT_PUBLIC=true");
  const app = express();
  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  expect(registerWebAssets(app, directory)).toBe(true);
  server = await new Promise<Server>((resolve) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Adresse de test invalide");
  base = `http://127.0.0.1:${address.port}`;
});
afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  if (directory) rmSync(directory, { recursive: true, force: true });
});

describe("Production web files (local fixtures only)", () => {
  it("serves the actual home and credits pages without caching HTML", async () => {
    for (const [route, text] of [["/", "Accueil"], ["/credits", "500 crédits pour 580 FCFA"]]) {
      const response = await fetch(base + route);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(await response.text()).toContain(text);
    }
  });
  it("supports a declared deep link and returns the real manifest", async () => {
    const page = await fetch(base + "/videos");
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Kam Focus");
    const manifest = await fetch(base + "/routes.json");
    expect((await manifest.json()).routes).toHaveLength(3);
  });
  it("serves the actual JavaScript with immutable caching", async () => {
    const response = await fetch(base + "/_expo/static/js/entry-test.js");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("immutable");
    expect(await response.text()).toBe("console.log('site');");
  });
  it("does not mask missing API endpoints or static files with a successful page", async () => {
    for (const route of ["/api/missing", "/_expo/static/js/missing.js", "/assets/missing.png", "/unknown-page"]) {
      const response = await fetch(base + route);
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain("<title>Kam Focus</title>");
    }
    expect((await fetch(base + "/api/health")).status).toBe(200);
  });
  it("does not expose dotfiles and refuses an absent export", async () => {
    const response = await fetch(base + "/.env");
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("NOT_PUBLIC");
    expect(registerWebAssets(express(), path.join(directory, "absent"))).toBe(false);
  });
});

describe("robots.txt and sitemap.xml", () => {
  it("are served with the right content types and are not swallowed by the page fallback", async () => {
    const { cpSync } = await import("node:fs");
    const publicDir = new URL("../public/", import.meta.url).pathname;
    const dir = mkdtempSync(path.join(tmpdir(), "kamfocus-seo-test-"));
    writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>Accueil</title>");
    writeFileSync(path.join(dir, "routes.json"), JSON.stringify({ routes: [{ path: "/" }] }));
    cpSync(path.join(publicDir, "robots.txt"), path.join(dir, "robots.txt"));
    cpSync(path.join(publicDir, "sitemap.xml"), path.join(dir, "sitemap.xml"));
    const app = express();
    expect(registerWebAssets(app, dir)).toBe(true);
    const srv = await new Promise<Server>((resolve) => { const l = app.listen(0, "127.0.0.1", () => resolve(l)); });
    const addr = srv.address();
    const url = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
    try {
      const robots = await fetch(`${url}/robots.txt`);
      expect(robots.status).toBe(200);
      expect(robots.headers.get("content-type")).toMatch(/^text\/plain/);
      const robotsText = await robots.text();
      expect(robotsText).toContain("Sitemap: https://kamfocus.com/sitemap.xml");
      expect(robotsText).toContain("Disallow: /api/");
      const sitemap = await fetch(`${url}/sitemap.xml`);
      expect(sitemap.status).toBe(200);
      expect(sitemap.headers.get("content-type")).toMatch(/^application\/xml/);
      const xml = await sitemap.text();
      for (const loc of ["https://kamfocus.com/", "https://kamfocus.com/login", "https://kamfocus.com/privacy", "https://kamfocus.com/terms"]) {
        expect(xml).toContain(`<loc>${loc}</loc>`);
      }
      expect(xml).toContain("<lastmod>2026-12-09</lastmod>");
      expect(xml).not.toContain("/admin");
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
