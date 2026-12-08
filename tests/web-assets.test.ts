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
