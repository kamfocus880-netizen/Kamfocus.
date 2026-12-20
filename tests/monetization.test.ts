import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Server } from "node:http";
import { registerWebAssets } from "../server/_core/web-assets";
import { registerMonetizationRoutes } from "../server/_core/monetization-routes";
import { RateLimiter } from "../server/_core/security";
import {
  DEFAULT_PRO_WHATSAPP,
  QUICK_STARTER_PACKS_XAF,
  isLowCredit,
  normalizeAdsenseClientId,
  normalizeSponsorUrl,
  normalizeWhatsappNumber,
  publicMonetizationConfig,
  readMonetizationSettings,
  shouldShowAdsInApp,
  validateProOrder,
} from "../shared/monetization";
import { checkMobileTopUp } from "../shared/credit-topup";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(root, "public");

describe("Monétisation : réglages publics", () => {
  it("laisse AdSense vide par défaut et garde le WhatsApp pro fourni", () => {
    const settings = readMonetizationSettings({ pro_whatsapp_number: DEFAULT_PRO_WHATSAPP });
    expect(settings.adsenseClientId).toBe("");
    expect(settings.sponsorEnabled).toBe(false);
    const pub = publicMonetizationConfig(settings);
    expect(pub.adsenseClientId).toBeNull();
    expect(pub.sponsor).toBeNull();
    expect(pub.proWhatsapp).toBe("23566698848");
    expect(pub.creatorPlan).toEqual({ priceXaf: 5000, credits: 5500, days: 30 });
    expect(pub.quickPacksXaf).toEqual([500, 1000, 2500, 5000, 10000]);
  });

  it("valide l’identifiant AdSense et refuse les valeurs dangereuses", () => {
    expect(normalizeAdsenseClientId("")).toBe("");
    expect(normalizeAdsenseClientId("ca-pub-1234567890123456")).toBe("ca-pub-1234567890123456");
    expect(normalizeAdsenseClientId("pub-1234567890123456")).toBe("ca-pub-1234567890123456");
    expect(normalizeAdsenseClientId("ca-pub-123")).toBeNull();
    expect(normalizeAdsenseClientId("<script>")).toBeNull();
    expect(readMonetizationSettings({ adsense_client_id: "javascript:alert(1)" }).adsenseClientId).toBe("");
  });

  it("normalise le WhatsApp et les liens sponsor", () => {
    expect(normalizeWhatsappNumber("+235 66 69 88 48")).toBe("23566698848");
    expect(normalizeWhatsappNumber("")).toBe("");
    expect(normalizeWhatsappNumber("abc")).toBeNull();
    expect(normalizeSponsorUrl("https://exemple.com/offre")).toBe("https://exemple.com/offre");
    expect(normalizeSponsorUrl("/commander-pro")).toBe("/commander-pro");
    expect(normalizeSponsorUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeSponsorUrl("http://exemple.com")).toBeNull();
  });

  it("n’affiche la bannière sponsor que si elle est activée et renseignée", () => {
    expect(publicMonetizationConfig(readMonetizationSettings({ sponsor_banner_enabled: "true" })).sponsor).toBeNull();
    const shown = publicMonetizationConfig(readMonetizationSettings({ sponsor_banner_enabled: "true", sponsor_banner_title: "Boutique", sponsor_banner_url: "https://exemple.com" })).sponsor;
    expect(shown).toEqual({ title: "Boutique", text: "", url: "https://exemple.com/", cta: "Découvrir" });
    expect(publicMonetizationConfig(readMonetizationSettings({ sponsor_banner_enabled: "false", sponsor_banner_title: "Boutique" })).sponsor).toBeNull();
  });

  it("lit un prix de Pack Créateur configuré et ignore les valeurs invalides", () => {
    expect(readMonetizationSettings({ creator_plan_price_xaf: "6000", creator_plan_credits: "7000", creator_plan_days: "31" })).toMatchObject({ creatorPriceXaf: 6000, creatorCredits: 7000, creatorDays: 31 });
    expect(readMonetizationSettings({ creator_plan_price_xaf: "abc", creator_plan_days: "0" })).toMatchObject({ creatorPriceXaf: 5000, creatorDays: 30 });
  });
});

describe("Publicité : zéro pub pour les acheteurs et les Créateurs", () => {
  it("affiche seulement aux comptes gratuits n’ayant jamais acheté", () => {
    expect(shouldShowAdsInApp({ authenticated: true, hasPurchasedCredits: false, creatorActive: false })).toBe(true);
  });
  it("masque dès qu’un achat de crédits est validé", () => {
    expect(shouldShowAdsInApp({ authenticated: true, hasPurchasedCredits: true, creatorActive: false })).toBe(false);
  });
  it("masque pour un Pack Créateur actif", () => {
    expect(shouldShowAdsInApp({ authenticated: true, hasPurchasedCredits: false, creatorActive: true })).toBe(false);
    expect(shouldShowAdsInApp({ authenticated: true, hasPurchasedCredits: true, creatorActive: true })).toBe(false);
  });
  it("n’affiche rien sans compte connecté dans l’application", () => {
    expect(shouldShowAdsInApp({ authenticated: false, hasPurchasedCredits: false, creatorActive: false })).toBe(false);
  });
  it("le serveur considère un pack Créateur déjà activé comme un achat et vérifie les paiements validés", () => {
    const source = readFileSync(path.join(root, "server/services/monetization.ts"), "utf8");
    for (const table of ["airtel_payment_requests", "moov_payment_requests", "crypto_payment_requests"]) expect(source).toContain(table);
    expect(source).toContain("status = 'approved'");
    expect(source).toContain("periods > 0");
  });
});

describe("Packs rapides et solde bas", () => {
  it("chaque pack rapide est un montant Mobile Money valide", () => {
    for (const pack of QUICK_STARTER_PACKS_XAF) {
      const checked = checkMobileTopUp(String(pack));
      expect(checked.ok).toBe(true);
      if (checked.ok) expect(checked.credits).toBe(pack);
    }
  });
  it("garde la recharge libre existante de 100 à 50 000 FCFA", () => {
    expect(checkMobileTopUp("100").ok).toBe(true);
    expect(checkMobileTopUp("50000").ok).toBe(true);
  });
  it("signale un solde sous 100 crédits ou sous le coût de la création", () => {
    expect(isLowCredit(undefined, 150)).toBe(false);
    expect(isLowCredit(99, 0)).toBe(true);
    expect(isLowCredit(120, 150)).toBe(true);
    expect(isLowCredit(150, 150)).toBe(false);
    expect(isLowCredit(1023, 150)).toBe(false);
  });
});

describe("Commandes pro : validation", () => {
  const valid = { name: "Amina", contact: "+235 66 00 00 00", service: "pub_video", budget: "a_discuter", brief: "Une pub vidéo pour ma boutique." };
  it("accepte une demande complète", () => {
    const result = validateProOrder(valid);
    expect(result.ok).toBe(true);
  });
  it("refuse les champs manquants ou invalides", () => {
    expect(validateProOrder(null).ok).toBe(false);
    expect(validateProOrder({ ...valid, name: "A" }).ok).toBe(false);
    expect(validateProOrder({ ...valid, contact: "12" }).ok).toBe(false);
    expect(validateProOrder({ ...valid, service: "autre" }).ok).toBe(false);
    expect(validateProOrder({ ...valid, budget: "gratuit" }).ok).toBe(false);
    expect(validateProOrder({ ...valid, brief: "court" }).ok).toBe(false);
  });
  it("refuse le champ piège anti-robot rempli", () => {
    expect(validateProOrder({ ...valid, website: "http://spam" }).ok).toBe(false);
  });
});

describe("Routes publiques de monétisation", () => {
  let server: Server;
  let base: string;
  const saved: unknown[] = [];

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    registerMonetizationRoutes(app, {
      loadConfig: async () => readMonetizationSettings({ pro_whatsapp_number: DEFAULT_PRO_WHATSAPP }),
      saveOrder: async (order) => { saved.push(order); return { id: saved.length }; },
      limiter: new RateLimiter(5, 60 * 60_000),
    });
    server = await new Promise<Server>((resolve) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Adresse de test invalide");
    base = "http://127.0.0.1:" + address.port;
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });

  it("GET /api/monetization-config renvoie les valeurs publiques sûres", async () => {
    const response = await fetch(base + "/api/monetization-config");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ adsenseClientId: null, sponsor: null, proWhatsapp: "23566698848" });
    expect(body.paymentMethodsBadge).toBe("Airtel Money · Moov Money · USDT · dès 500 FCFA");
  });

  const post = (body: unknown) => fetch(base + "/api/pro-orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  it("POST /api/pro-orders enregistre une demande valide", async () => {
    const response = await post({ name: "Amina", contact: "+235 66 00 00 00", service: "clip_musical", budget: "10000_25000", brief: "Un clip pour ma nouvelle chanson." });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ ok: true, id: 1 });
    expect(saved).toHaveLength(1);
  });

  it("POST /api/pro-orders refuse une demande invalide sans rien enregistrer", async () => {
    const response = await post({ name: "", contact: "x", service: "pub_video", brief: "trop court" });
    expect(response.status).toBe(400);
    expect(saved).toHaveLength(1);
  });

  it("POST /api/pro-orders limite le nombre de demandes par adresse", async () => {
    const body = { name: "Amina", contact: "+235 66 00 00 00", service: "pack_visuels", budget: "a_discuter", brief: "Un pack de visuels pour Instagram." };
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await post(body)).status);
    expect(statuses.slice(0, 3)).toEqual([201, 201, 201]);
    expect(statuses[statuses.length - 1]).toBe(429);
  });
});

describe("Page /commander-pro, sitemap et robots", () => {
  let directory: string;
  let server: Server;
  let base: string;

  beforeAll(async () => {
    directory = mkdtempSync(path.join(tmpdir(), "kamfocus-commander-pro-"));
    writeFileSync(path.join(directory, "index.html"), "<!doctype html><html lang=\"fr\"><head><title>Kam Focus</title></head><body></body></html>");
    writeFileSync(path.join(directory, "routes.json"), JSON.stringify({ routes: [{ path: "/" }] }));
    for (const file of ["robots.txt", "sitemap.xml", "commander-pro.html", "commander-pro.js", "monetization-slot.js", "faq.html"]) cpSync(path.join(publicDir, file), path.join(directory, file));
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

  it("sert /commander-pro en HTML avec formulaire, services et bouton WhatsApp", async () => {
    const response = await fetch(base + "/commander-pro");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    const html = await response.text();
    expect(html).toContain("<title>Commander une pub / un clip pro — Kam Focus</title>");
    expect(html).toContain('<link rel="canonical" href="https://kamfocus.com/commander-pro">');
    for (const needle of ['id="kf-pro-order"', 'name="name"', 'name="contact"', 'value="pub_video"', 'value="clip_musical"', 'value="pack_visuels"', 'value="musique_sur_mesure"', 'name="budget"', 'name="brief"', 'href="https://wa.me/23566698848"', 'data-kf-monetization', '/commander-pro.js']) {
      expect(html).toContain(needle);
    }
    expect(html).toContain("#D4AF37");
    expect(html).toContain("#08090D");
    expect(html).not.toContain("aggregateRating");
  });

  it("sert les scripts de la page et de l’emplacement sponsor", async () => {
    for (const file of ["/commander-pro.js", "/monetization-slot.js"]) {
      const response = await fetch(base + file);
      expect(response.status).toBe(200);
    }
    const slot = await (await fetch(base + "/monetization-slot.js")).text();
    expect(slot).toContain("/api/monetization-config");
    expect(slot).toContain("ca-pub-");
  });

  it("ajoute /commander-pro au sitemap et l’autorise dans robots.txt", async () => {
    const xml = await (await fetch(base + "/sitemap.xml")).text();
    expect(xml).toContain("<loc>https://kamfocus.com/commander-pro</loc>");
    const robots = await (await fetch(base + "/robots.txt")).text();
    expect(robots).toContain("Allow: /commander-pro\n");
    expect(robots).toContain("Disallow: /credits\n");
  });

  it("place l’appel « Commander pro », le badge Mobile Money et l’emplacement sponsor sur les 4 pages SEO", () => {
    for (const file of ["generateur-video-ia.html", "generateur-photo-ia.html", "generateur-musique-ia.html", "faq.html"]) {
      const html = readFileSync(path.join(publicDir, file), "utf8");
      expect(html).toContain('href="/commander-pro"');
      expect(html).toContain("Airtel Money · Moov Money · USDT · dès 500 FCFA");
      expect(html).toContain("data-kf-monetization");
      expect(html).toContain('/monetization-slot.js');
    }
    const dockerfile = readFileSync(path.join(root, "Dockerfile"), "utf8");
    for (const file of ["commander-pro.html", "commander-pro.js", "monetization-slot.js"]) {
      expect(existsSync(path.join(publicDir, file))).toBe(true);
      expect(dockerfile).toContain("/app/public/" + file);
    }
  });
});
