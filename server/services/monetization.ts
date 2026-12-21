import { sql } from "drizzle-orm";
import { getDb } from "../db";
import { appSettings } from "../../drizzle/schema";
import {
  DEFAULT_PRO_WHATSAPP,
  MONETIZATION_SETTING_KEYS,
  readMonetizationSettings,
  type CreatorPaymentMethod,
  type MonetizationSettings,
  type ProOrderInput,
  type ProOrderStatus,
} from "../../shared/monetization";

type Row = Record<string, unknown>;

function rowsOf(result: unknown): Row[] {
  if (Array.isArray(result)) return result as Row[];
  return ((result as { rows?: Row[] } | null)?.rows ?? []) as Row[];
}

const DB_UNAVAILABLE = "La base de données est momentanément indisponible. Réessayez dans un moment.";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error(DB_UNAVAILABLE);
  return db;
}

let tablesReady: Promise<void> | null = null;

/** Crée les tables de monétisation si besoin (comme les tables de parrainage). */
export async function ensureMonetizationTables(): Promise<void> {
  if (tablesReady) return tablesReady;
  tablesReady = (async () => {
    const db = await getDb();
    if (!db) return;
    const existing = rowsOf(await db.execute(sql`
      SELECT to_regclass('public.creator_subscriptions') AS c, to_regclass('public.pro_orders') AS p
    `));
    if (existing[0]?.c && existing[0]?.p) return;
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS creator_subscriptions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        status VARCHAR(16) NOT NULL DEFAULT 'requested',
        payment_method VARCHAR(16) NOT NULL,
        payment_reference VARCHAR(80),
        price_xaf INTEGER NOT NULL,
        credits INTEGER NOT NULL,
        days INTEGER NOT NULL,
        renewal BOOLEAN NOT NULL DEFAULT FALSE,
        periods INTEGER NOT NULL DEFAULT 0,
        starts_at TIMESTAMP,
        expires_at TIMESTAMP,
        reviewed_by_user_id INTEGER,
        reviewed_at TIMESTAMP,
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS creator_subscriptions_user_idx ON creator_subscriptions(user_id, status)`);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS creator_subscriptions_status_idx ON creator_subscriptions(status, created_at)`);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS pro_orders (
        id SERIAL PRIMARY KEY,
        name VARCHAR(80) NOT NULL,
        contact VARCHAR(60) NOT NULL,
        service VARCHAR(32) NOT NULL,
        budget VARCHAR(32) NOT NULL,
        brief TEXT NOT NULL,
        status VARCHAR(16) NOT NULL DEFAULT 'nouveau',
        created_at TIMESTAMP NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMP NOT NULL DEFAULT NOW()
      )
    `);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS pro_orders_status_idx ON pro_orders(status, created_at)`);
  })().catch((error) => {
    tablesReady = null;
    throw error;
  });
  return tablesReady;
}

export async function loadMonetizationSettings(): Promise<MonetizationSettings> {
  const db = await getDb();
  if (!db) return readMonetizationSettings({ [MONETIZATION_SETTING_KEYS.proWhatsapp]: DEFAULT_PRO_WHATSAPP });
  const rows = rowsOf(await db.execute(sql`SELECT key, value FROM app_settings`));
  const map: Record<string, string> = {};
  for (const row of rows) map[String(row.key)] = String(row.value ?? "");
  // Tant que l’Admin n’a rien enregistré, le WhatsApp pro par défaut est celui d’Abdoulaye.
  if (map[MONETIZATION_SETTING_KEYS.proWhatsapp] === undefined) map[MONETIZATION_SETTING_KEYS.proWhatsapp] = DEFAULT_PRO_WHATSAPP;
  return readMonetizationSettings(map);
}

export async function saveMonetizationSettings(values: Partial<Record<keyof typeof MONETIZATION_SETTING_KEYS, string>>): Promise<MonetizationSettings> {
  const db = await requireDb();
  const now = new Date();
  for (const [name, value] of Object.entries(values)) {
    const key = MONETIZATION_SETTING_KEYS[name as keyof typeof MONETIZATION_SETTING_KEYS];
    if (!key || value === undefined) continue;
    await db.insert(appSettings).values({ key, value, updatedAt: now })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: now } });
  }
  return loadMonetizationSettings();
}

/** Vrai si le compte a au moins un paiement de crédits validé (Airtel, Moov ou USDT) ou un pack Créateur activé. */
export async function hasPurchasedCredits(userId: number): Promise<boolean> {
  const db = await requireDb();
  await ensureMonetizationTables();
  const rows = rowsOf(await db.execute(sql`
    SELECT (
      EXISTS (SELECT 1 FROM airtel_payment_requests WHERE "userId" = ${userId} AND status = 'approved')
      OR EXISTS (SELECT 1 FROM moov_payment_requests WHERE "userId" = ${userId} AND status = 'approved')
      OR EXISTS (SELECT 1 FROM crypto_payment_requests WHERE "userId" = ${userId} AND status = 'approved')
      OR EXISTS (SELECT 1 FROM creator_subscriptions WHERE user_id = ${userId} AND periods > 0)
    ) AS purchased
  `));
  return rows[0]?.purchased === true;
}

export async function isCreatorActive(userId: number): Promise<boolean> {
  const db = await requireDb();
  await ensureMonetizationTables();
  const rows = rowsOf(await db.execute(sql`
    SELECT 1 FROM creator_subscriptions
    WHERE user_id = ${userId} AND status = 'active' AND expires_at > NOW() LIMIT 1
  `));
  return rows.length > 0;
}

export async function getAdEligibility(userId: number) {
  const [purchased, creatorActive] = await Promise.all([hasPurchasedCredits(userId), isCreatorActive(userId)]);
  return { hasPurchasedCredits: purchased, creatorActive };
}

export type CreatorSubscriptionView = {
  id: number;
  userId: number;
  status: string;
  paymentMethod: string;
  paymentReference: string | null;
  priceXaf: number;
  credits: number;
  days: number;
  renewal: boolean;
  periods: number;
  startsAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  userName?: string | null;
  active: boolean;
};

function iso(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function toSubscription(row: Row): CreatorSubscriptionView {
  const status = String(row.status);
  const expiresAt = iso(row.expires_at);
  return {
    id: Number(row.id),
    userId: Number(row.user_id),
    status,
    paymentMethod: String(row.payment_method),
    paymentReference: row.payment_reference ? String(row.payment_reference) : null,
    priceXaf: Number(row.price_xaf),
    credits: Number(row.credits),
    days: Number(row.days),
    renewal: row.renewal === true,
    periods: Number(row.periods ?? 0),
    startsAt: iso(row.starts_at),
    expiresAt,
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    userName: row.user_name === undefined ? undefined : row.user_name === null ? null : String(row.user_name),
    active: status === "active" && expiresAt !== null && new Date(expiresAt).getTime() > Date.now(),
  };
}

export class CreatorSubscriptionError extends Error {}

export async function getCreatorStatusForUser(userId: number) {
  const db = await requireDb();
  await ensureMonetizationTables();
  const settings = await loadMonetizationSettings();
  const rows = rowsOf(await db.execute(sql`
    SELECT * FROM creator_subscriptions WHERE user_id = ${userId} ORDER BY created_at DESC, id DESC LIMIT 20
  `)).map(toSubscription);
  const active = rows.find((row) => row.active) ?? null;
  const pending = rows.find((row) => row.status === "requested") ?? null;
  const last = rows[0] ?? null;
  return {
    plan: { priceXaf: settings.creatorPriceXaf, credits: settings.creatorCredits, days: settings.creatorDays },
    active,
    pending,
    last,
  };
}

export async function requestCreatorSubscription(input: { userId: number; paymentMethod: CreatorPaymentMethod; paymentReference?: string | null }) {
  const db = await requireDb();
  await ensureMonetizationTables();
  const settings = await loadMonetizationSettings();
  const reference = (input.paymentReference ?? "").trim().slice(0, 80) || null;
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(742001, ${input.userId})`);
    const pending = rowsOf(await tx.execute(sql`
      SELECT id FROM creator_subscriptions WHERE user_id = ${input.userId} AND status = 'requested' LIMIT 1
    `));
    if (pending.length) throw new CreatorSubscriptionError("Une demande de Pack Créateur est déjà en attente de vérification.");
    const recent = rowsOf(await tx.execute(sql`
      SELECT COUNT(*)::int AS n FROM creator_subscriptions WHERE user_id = ${input.userId} AND created_at > NOW() - INTERVAL '1 day'
    `));
    if (Number(recent[0]?.n ?? 0) >= 5) throw new CreatorSubscriptionError("Trop de demandes aujourd’hui. Réessayez demain.");
    const active = rowsOf(await tx.execute(sql`
      SELECT 1 FROM creator_subscriptions WHERE user_id = ${input.userId} AND status = 'active' AND expires_at > NOW() LIMIT 1
    `));
    const inserted = rowsOf(await tx.execute(sql`
      INSERT INTO creator_subscriptions (user_id, status, payment_method, payment_reference, price_xaf, credits, days, renewal)
      VALUES (${input.userId}, 'requested', ${input.paymentMethod}, ${reference}, ${settings.creatorPriceXaf}, ${settings.creatorCredits}, ${settings.creatorDays}, ${active.length > 0})
      RETURNING *
    `));
    return toSubscription(inserted[0]!);
  });
}

export async function cancelCreatorRequest(userId: number, id: number) {
  const db = await requireDb();
  await ensureMonetizationTables();
  await db.execute(sql`
    UPDATE creator_subscriptions SET status = 'rejected', updated_at = NOW()
    WHERE id = ${id} AND user_id = ${userId} AND status = 'requested'
  `);
  return getCreatorStatusForUser(userId);
}

export async function listCreatorSubscriptionsForAdmin(filter: "pending" | "active" | "all" = "all") {
  const db = await requireDb();
  await ensureMonetizationTables();
  const where = filter === "pending" ? sql`WHERE s.status = 'requested'`
    : filter === "active" ? sql`WHERE s.status = 'active' AND s.expires_at > NOW()` : sql``;
  const rows = rowsOf(await db.execute(sql`
    SELECT s.*, u.name AS user_name FROM creator_subscriptions s LEFT JOIN users u ON u.id = s.user_id
    ${where} ORDER BY (s.status = 'requested') DESC, s.created_at DESC LIMIT 200
  `));
  return rows.map(toSubscription);
}

/**
 * Active (ou renouvelle) un pack Créateur : prolonge l’abonnement de `days` jours à partir de la fin en cours
 * (ou de maintenant) et ajoute les crédits du pack UNE seule fois par demande (clé d’idempotence).
 */
export async function activateCreatorSubscription(input: { id: number; adminUserId: number }) {
  const db = await requireDb();
  await ensureMonetizationTables();
  return db.transaction(async (tx) => {
    const found = rowsOf(await tx.execute(sql`SELECT * FROM creator_subscriptions WHERE id = ${input.id} FOR UPDATE`));
    const row = found[0];
    if (!row) throw new CreatorSubscriptionError("Demande introuvable.");
    const userId = Number(row.user_id);
    await tx.execute(sql`SELECT pg_advisory_xact_lock(742001, ${userId})`);
    if (String(row.status) === "active" && Number(row.periods) > 0) {
      return { subscription: toSubscription(row), credited: 0, replayed: true, balanceCredits: null as number | null };
    }
    if (String(row.status) !== "requested") throw new CreatorSubscriptionError("Seule une demande en attente peut être activée.");
    const days = Number(row.days);
    const credits = Number(row.credits);
    const current = rowsOf(await tx.execute(sql`
      SELECT MAX(expires_at) AS until FROM creator_subscriptions WHERE user_id = ${userId} AND status = 'active' AND expires_at > NOW()
    `));
    const base = current[0]?.until ? new Date(String(current[0].until)) : new Date();
    const start = base.getTime() > Date.now() ? base : new Date();
    const expires = new Date(start.getTime() + days * 24 * 60 * 60 * 1000);
    await tx.execute(sql`
      UPDATE creator_subscriptions SET status = 'revoked', updated_at = NOW()
      WHERE user_id = ${userId} AND status = 'active' AND id <> ${input.id}
    `);
    const updated = rowsOf(await tx.execute(sql`
      UPDATE creator_subscriptions SET status = 'active', periods = periods + 1, starts_at = NOW(),
        expires_at = ${expires.toISOString()}::timestamp, reviewed_by_user_id = ${input.adminUserId}, reviewed_at = NOW(), updated_at = NOW()
      WHERE id = ${input.id} RETURNING *
    `));
    let credited = 0;
    let balanceCredits: number | null = null;
    if (credits > 0) {
      const key = "creator_subscription:" + input.id;
      const existing = rowsOf(await tx.execute(sql`SELECT id FROM transactions WHERE "idempotencyKey" = ${key} LIMIT 1`));
      await tx.execute(sql`INSERT INTO wallets ("userId", "balanceCredits") VALUES (${userId}, 0) ON CONFLICT ("userId") DO NOTHING`);
      const wallet = rowsOf(await tx.execute(sql`SELECT "balanceCredits" FROM wallets WHERE "userId" = ${userId} FOR UPDATE`));
      balanceCredits = Number(wallet[0]?.balanceCredits ?? 0);
      if (!existing.length) {
        const next = balanceCredits + credits;
        if (next > 2_147_483_647) throw new CreatorSubscriptionError("Le solde dépasserait la limite.");
        await tx.execute(sql`UPDATE wallets SET "balanceCredits" = ${next} WHERE "userId" = ${userId}`);
        await tx.execute(sql`
          INSERT INTO transactions ("userId", kind, "amountCredits", "idempotencyKey", "referenceId", metadata)
          VALUES (${userId}, 'credit', ${credits}, ${key}, ${String(input.id)}, ${JSON.stringify({ provider: "creator_subscription", subscriptionId: input.id })})
        `);
        credited = credits;
        balanceCredits = next;
      }
    }
    return { subscription: toSubscription(updated[0]!), credited, replayed: false, balanceCredits };
  });
}

/** Renouvellement direct par l’Admin (paiement reçu hors demande) : nouvelle période + crédits du pack. */
export async function renewCreatorForUser(input: { userId: number; adminUserId: number; paymentMethod: CreatorPaymentMethod }) {
  const db = await requireDb();
  await ensureMonetizationTables();
  const settings = await loadMonetizationSettings();
  const user = rowsOf(await db.execute(sql`SELECT id FROM users WHERE id = ${input.userId} LIMIT 1`));
  if (!user.length) throw new CreatorSubscriptionError("Compte introuvable.");
  const inserted = rowsOf(await db.execute(sql`
    INSERT INTO creator_subscriptions (user_id, status, payment_method, price_xaf, credits, days, renewal)
    VALUES (${input.userId}, 'requested', ${input.paymentMethod}, ${settings.creatorPriceXaf}, ${settings.creatorCredits}, ${settings.creatorDays}, TRUE)
    RETURNING id
  `));
  return activateCreatorSubscription({ id: Number(inserted[0]!.id), adminUserId: input.adminUserId });
}

export async function revokeCreatorSubscription(input: { id: number; adminUserId: number; reject?: boolean }) {
  const db = await requireDb();
  await ensureMonetizationTables();
  const status = input.reject ? "rejected" : "revoked";
  const rows = rowsOf(await db.execute(sql`
    UPDATE creator_subscriptions SET status = ${status}, reviewed_by_user_id = ${input.adminUserId}, reviewed_at = NOW(), updated_at = NOW()
    WHERE id = ${input.id} AND status IN ('requested', 'active') RETURNING *
  `));
  if (!rows.length) throw new CreatorSubscriptionError("Cette demande ne peut plus être modifiée.");
  return toSubscription(rows[0]!);
}

export type ProOrderView = {
  id: number; name: string; contact: string; service: string; budget: string; brief: string; status: string; createdAt: string;
};

function toProOrder(row: Row): ProOrderView {
  return {
    id: Number(row.id), name: String(row.name), contact: String(row.contact), service: String(row.service),
    budget: String(row.budget), brief: String(row.brief), status: String(row.status), createdAt: iso(row.created_at) ?? "",
  };
}

export async function createProOrder(input: ProOrderInput): Promise<{ id: number }> {
  const db = await requireDb();
  await ensureMonetizationTables();
  const rows = rowsOf(await db.execute(sql`
    INSERT INTO pro_orders (name, contact, service, budget, brief)
    VALUES (${input.name}, ${input.contact}, ${input.service}, ${input.budget}, ${input.brief}) RETURNING id
  `));
  return { id: Number(rows[0]!.id) };
}

export async function listProOrders(status?: ProOrderStatus | "all") {
  const db = await requireDb();
  await ensureMonetizationTables();
  const where = status && status !== "all" ? sql`WHERE status = ${status}` : sql``;
  const rows = rowsOf(await db.execute(sql`SELECT * FROM pro_orders ${where} ORDER BY (status = 'nouveau') DESC, created_at DESC LIMIT 300`));
  return rows.map(toProOrder);
}

export async function updateProOrderStatus(id: number, status: ProOrderStatus) {
  const db = await requireDb();
  await ensureMonetizationTables();
  const rows = rowsOf(await db.execute(sql`UPDATE pro_orders SET status = ${status}, updated_at = NOW() WHERE id = ${id} RETURNING *`));
  return rows[0] ? toProOrder(rows[0]) : null;
}
