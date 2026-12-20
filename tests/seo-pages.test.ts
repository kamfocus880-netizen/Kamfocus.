import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Server } from "node:http";
import { registerWebAssets } from "../server/_core/web-assets";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(root, "public");
const SEO_ROUTES = ["/generateur-video-ia", "/generateur-photo-ia", "/generateur-musique-ia", "/faq"] as const;
const SEO_FILES = ["generateur-video-ia.html", "generateur-photo-ia.html", "generateur-musique-ia.html", "faq.html"];

let directory: string;
let server: Server;
let base: string;

type FaqQuestion = { name: string; acceptedAnswer: { text: string } };
type LdNode = { "@type": string | string[]; mainEntity?: FaqQuestion[] };

function jsonLdBlocks(html: string): { "@graph": LdNode[] }[] {
  return [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => JSON.parse(m[1] ?? ""));
}

function decode(text: string): string {
  return text.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

beforeAll(async () => {
  directory = mkdtempSync(path.join(tmpdir(), "kamfocus-seo-pages-"));
  // Comme le Dockerfile : l’export Expo, puis les fichiers publics recopiés par-dessus.
  writeFileSync(path.join(directory, "index.html"), "<!doctype html><html lang=\"fr\"><head><title>Kam Focus</title></head><body></body></html>");
  writeFileSync(path.join(directory, "routes.json"), JSON.stringify({ routes: [{ path: "/" }] }));
  for (const file of ["robots.txt", "sitemap.xml", ...SEO_FILES]) cpSync(path.join(publicDir, file), path.join(directory, file));
  const app = express();
  expect(registerWebAssets(app, directory)).toBe(true);
  server = await new Promise<Server>((resolve) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Adresse de test invalide");
  base = "http://127.0.0.1:" + address.port;
});

afterAll(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  if (directory) rmSync(directory, { recursive: true, force: true });
});

describe("Pages publiques SEO", () => {
  for (const route of SEO_ROUTES) {
    it("sert " + route + " en HTML avec titre, description, canonique et JSON-LD valide", async () => {
      const response = await fetch(base + route);
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
      const html = await response.text();
      expect(html).toMatch(/<html lang="fr">/);
      expect(html).toMatch(/<title>[^<]*Kam Focus[^<]*<\/title>/);
      expect(html).toMatch(/<meta name="description" content="[^"]{50,}">/);
      expect(html).toContain('<link rel="canonical" href="https://kamfocus.com' + route + '">');
      expect(html).toContain('<meta property="og:image" content="https://kamfocus.com/icon-512.png">');
      expect(html).toContain('<meta name="twitter:card" content="summary">');
      expect(html).toMatch(/<h1>[^<]+<\/h1>/);
      const blocks = jsonLdBlocks(html);
      expect(blocks.length).toBeGreaterThan(0);
      const graph = blocks.flatMap((block) => block["@graph"]);
      expect(graph.map((node) => node["@type"])).toEqual(expect.arrayContaining(["BreadcrumbList", "FAQPage"]));
      // Chaque question/réponse du JSON-LD est visible sur la page.
      const faq = graph.find((node) => node["@type"] === "FAQPage")!;
      const visible = decode(html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, ""));
      expect(faq.mainEntity!.length).toBeGreaterThan(0);
      for (const question of faq.mainEntity!) {
        expect(visible).toContain(question.name);
        expect(visible).toContain(question.acceptedAnswer.text);
      }
      expect(html).not.toContain("aggregateRating");
      // Liens internes vers les autres pages SEO.
      for (const other of SEO_ROUTES) expect(html).toContain('href="' + other + '"');
      expect(html).toContain('href="/login"');
    });
  }

  it("garde les pages dans public/ pour qu’elles soient recopiées après l’export Expo (Dockerfile)", () => {
    const dockerfile = readFileSync(path.join(root, "Dockerfile"), "utf8");
    for (const file of SEO_FILES) {
      expect(existsSync(path.join(publicDir, file))).toBe(true);
      expect(dockerfile).toContain("/app/public/" + file);
    }
  });
});

describe("sitemap.xml et robots.txt (SEO)", () => {
  it("liste l’accueil, la connexion, les pages légales et les 4 pages SEO avec lastmod 2026-12-19", async () => {
    const response = await fetch(base + "/sitemap.xml");
    expect(response.status).toBe(200);
    const xml = await response.text();
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    for (const route of ["/", "/login", "/privacy", "/terms", "/data-deletion", ...SEO_ROUTES]) {
      expect(locs).toContain("https://kamfocus.com" + route);
    }
    expect(new Set(locs).size).toBe(locs.length);
    expect(xml.match(/<lastmod>2026-12-(19|20)<\/lastmod>/g)).toHaveLength(locs.length);
    expect(xml.trim().startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect((xml.match(/<url>/g) ?? []).length).toBe((xml.match(/<\/url>/g) ?? []).length);
    expect(xml.trim().endsWith("</urlset>")).toBe(true);
  });

  it("autorise les pages SEO et garde les pages privées interdites", async () => {
    const robots = await (await fetch(base + "/robots.txt")).text();
    for (const route of SEO_ROUTES) expect(robots).toContain("Allow: " + route + "\n");
    for (const route of ["/api/", "/media/", "/admin", "/settings", "/auth/", "/credits", "/photos", "/videos", "/projects", "/profile"]) {
      expect(robots).toContain("Disallow: " + route + "\n");
    }
    expect(robots).toContain("Sitemap: https://kamfocus.com/sitemap.xml");
  });
});

describe("Page d’accueil : balises sociales et données structurées", () => {
  it("déclare twitter:card, og:image, JSON-LD Organization/WebSite/WebApplication et les liens SEO", () => {
    const source = readFileSync(path.join(root, "app/+html.tsx"), "utf8");
    for (const needle of ['name="twitter:card"', 'name="twitter:title"', 'name="twitter:description"', 'property="og:image"', '"Organization"', '"WebSite"', '"WebApplication"', 'href="/generateur-video-ia"', 'href="/faq"']) {
      expect(source).toContain(needle);
    }
    expect(source).not.toContain("aggregateRating");
    const built = path.join(root, "web-dist", "index.html");
    if (!existsSync(built)) return;
    const html = readFileSync(built, "utf8");
    if (!html.includes("kf-structured-data")) return; // export web antérieur à cette modification
    expect(html).toContain('<meta name="twitter:card" content="summary"/>');
    const types = jsonLdBlocks(html).flatMap((b) => b["@graph"]).flatMap((n) => n["@type"]);
    expect(types).toEqual(expect.arrayContaining(["Organization", "WebSite", "WebApplication", "SoftwareApplication"]));
    expect(html).toContain('href="/generateur-musique-ia"');
  });
});
