import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";

// PGlite (Postgres en mémoire) n’est pas une dépendance du projet : ces tests s’exécutent seulement s’il est installé localement.
const PGLITE = "@electric-sql/pglite";
const PGLITE_DRIZZLE = "drizzle-orm/pglite";
const pgliteModule = await import(/* @vite-ignore */ PGLITE).catch(() => null);
const drizzleModule = pgliteModule ? await import(/* @vite-ignore */ PGLITE_DRIZZLE).catch(() => null) : null;
const PGlite = pgliteModule?.PGlite;
const drizzle = drizzleModule?.drizzle;

const holder: { db: unknown } = { db: null };
vi.mock("../server/db", async (importOriginal) => {
  const original = await importOriginal<typeof import("../server/db")>();
  return { ...original, getDb: async () => holder.db };
});

import {
  activateCreatorSubscription,
  cancelCreatorRequest,
  createProOrder,
  getAdEligibility,
  getCreatorStatusForUser,
  listCreatorSubscriptionsForAdmin,
  listProOrders,
  loadMonetizationSettings,
  renewCreatorForUser,
  requestCreatorSubscription,
  revokeCreatorSubscription,
  saveMonetizationSettings,
  updateProOrderStatus,
} from "../server/services/monetization";
import { shouldShowAdsInApp } from "../shared/monetization";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let pg: any;

async function q<T = Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
  return (await pg.query(query, params)).rows as T[];
}

async function newUser(name: string): Promise<number> {
  const rows = await q<{ id: number }>(`INSERT INTO users ("openId", name) VALUES ($1, $2) RETURNING id`, ["test-" + name + "-" + Math.random(), name]);
  return rows[0]!.id;
}

async function balance(userId: number): Promise<number> {
  const rows = await q<{ b: number }>(`SELECT "balanceCredits" AS b FROM wallets WHERE "userId" = $1`, [userId]);
  return rows[0]?.b ?? 0;
}

async function showAds(userId: number): Promise<boolean> {
  return shouldShowAdsInApp({ authenticated: true, ...(await getAdEligibility(userId)) });
}

beforeAll(async () => {
  if (!PGlite) return;
  pg = new PGlite();
  await pg.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;");
  const dir = path.join(root, "supabase/migrations");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const text = readFileSync(path.join(dir, file), "utf8");
    if (/cron\./i.test(text)) continue;
    try { await pg.exec(text); } catch (error) { throw new Error(file + ": " + (error as Error).message); }
  }
  holder.db = drizzle(pg);
}, 60_000);

describe.skipIf(!pgliteModule || !drizzleModule)("Monétisation : base Postgres (PGlite)", () => {
  it("crée les tables et renvoie le WhatsApp pro par défaut", async () => {
    const settings = await loadMonetizationSettings();
    expect(settings.proWhatsapp).toBe("23566698848");
    expect(settings.adsenseClientId).toBe("");
  });

  it("enregistre les réglages Admin, y compris l’effacement du WhatsApp", async () => {
    await saveMonetizationSettings({ sponsorEnabled: "true", sponsorTitle: "Boutique", sponsorUrl: "https://exemple.com/" });
    let settings = await loadMonetizationSettings();
    expect(settings.sponsorEnabled).toBe(true);
    expect(settings.sponsorTitle).toBe("Boutique");
    await saveMonetizationSettings({ proWhatsapp: "" });
    settings = await loadMonetizationSettings();
    expect(settings.proWhatsapp).toBe("");
    await saveMonetizationSettings({ proWhatsapp: "23566698848", creatorPriceXaf: "5000" });
    expect((await loadMonetizationSettings()).proWhatsapp).toBe("23566698848");
  });

  it("publicité : compte gratuit oui, après achat validé non, Pack Créateur actif non", async () => {
    const free = await newUser("gratuit");
    expect(await showAds(free)).toBe(true);

    const buyer = await newUser("acheteur");
    await pg.query(`INSERT INTO moov_payment_requests (id, "requestKey", "userId", "amountXaf", "quotedCredits", status) VALUES ($1, $2, $3, 500, 500, 'initiated')`, ["m-" + buyer, "k-" + buyer, buyer]);
    expect(await showAds(buyer)).toBe(true); // paiement seulement commencé : toujours gratuit
    await pg.query(`UPDATE moov_payment_requests SET status = 'approved' WHERE "userId" = $1`, [buyer]);
    expect(await showAds(buyer)).toBe(false);

    const airtel = await newUser("airtel");
    await pg.query(`INSERT INTO airtel_payment_requests (id, "requestKey", "userId", "amountXaf", status) VALUES ($1, $2, $3, 1000, 'approved')`, ["a-" + airtel, "ak-" + airtel, airtel]);
    expect(await showAds(airtel)).toBe(false);

    const crypto = await newUser("crypto");
    await pg.query(`INSERT INTO crypto_payment_requests (id, "requestKey", "userId", "amountMicroUnits", "quotedCredits", status) VALUES ($1, $2, $3, 1000000, 606, 'approved')`, ["c-" + crypto, "ck-" + crypto, crypto]);
    expect(await showAds(crypto)).toBe(false);
  });

  it("Pack Créateur : demande, activation unique avec crédits, renouvellement, révocation", async () => {
    const admin = await newUser("admin");
    const user = await newUser("createur");
    expect(await showAds(user)).toBe(true);
    const request = await requestCreatorSubscription({ userId: user, paymentMethod: "airtel", paymentReference: "REF123" });
    expect(request.status).toBe("requested");
    expect(request.priceXaf).toBe(5000);
    await expect(requestCreatorSubscription({ userId: user, paymentMethod: "moov" })).rejects.toThrow(/déjà en attente/);
    expect((await getCreatorStatusForUser(user)).pending?.id).toBe(request.id);
    expect((await listCreatorSubscriptionsForAdmin("pending")).some((s) => s.id === request.id)).toBe(true);

    const activated = await activateCreatorSubscription({ id: request.id, adminUserId: admin });
    expect(activated.credited).toBe(5500);
    expect(activated.subscription.active).toBe(true);
    expect(await balance(user)).toBe(5500);
    const again = await activateCreatorSubscription({ id: request.id, adminUserId: admin });
    expect(again.replayed).toBe(true);
    expect(await balance(user)).toBe(5500);
    expect(await showAds(user)).toBe(false);
    const status = await getCreatorStatusForUser(user);
    expect(status.active?.id).toBe(request.id);
    const firstEnd = new Date(status.active!.expiresAt!).getTime();

    const renewed = await renewCreatorForUser({ userId: user, adminUserId: admin, paymentMethod: "moov" });
    expect(renewed.credited).toBe(5500);
    expect(await balance(user)).toBe(11000);
    const afterRenew = await getCreatorStatusForUser(user);
    expect(new Date(afterRenew.active!.expiresAt!).getTime()).toBeGreaterThan(firstEnd + 29 * 86_400_000);

    await revokeCreatorSubscription({ id: afterRenew.active!.id, adminUserId: admin });
    const afterRevoke = await getCreatorStatusForUser(user);
    expect(afterRevoke.active).toBeNull();
    // A déjà payé un pack : toujours aucune publicité.
    expect(await showAds(user)).toBe(false);
  });

  it("Pack Créateur : annulation par l’utilisateur et refus par l’Admin", async () => {
    const admin = await newUser("admin2");
    const user = await newUser("annule");
    const req1 = await requestCreatorSubscription({ userId: user, paymentMethod: "usdt" });
    await cancelCreatorRequest(user, req1.id);
    expect((await getCreatorStatusForUser(user)).pending).toBeNull();
    const req2 = await requestCreatorSubscription({ userId: user, paymentMethod: "usdt" });
    const rejected = await revokeCreatorSubscription({ id: req2.id, adminUserId: admin, reject: true });
    expect(rejected.status).toBe("rejected");
    expect(await balance(user)).toBe(0);
  });

  it("commandes pro : création, liste et changement de statut", async () => {
    const created = await createProOrder({ name: "Boutique", contact: "+235 66 00 00 00", service: "pub_video", budget: "10000_25000", brief: "Une pub vidéo pour notre boutique." });
    expect(created.id).toBeGreaterThan(0);
    let orders = await listProOrders("nouveau");
    expect(orders.find((o) => o.id === created.id)?.status).toBe("nouveau");
    const updated = await updateProOrderStatus(created.id, "en_cours");
    expect(updated?.status).toBe("en_cours");
    orders = await listProOrders("all");
    expect(orders.find((o) => o.id === created.id)?.status).toBe("en_cours");
    expect(await updateProOrderStatus(999_999, "termine")).toBeNull();
  });
});
