import { and, desc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  InsertUser,
  appSettings,
  auditLogs,
  generationJobs,
  projects,
  transactions,
  users,
  wallets,
} from "../drizzle/schema";
import { ENV } from "./_core/env";
import { databaseConfigError } from "./_core/features";
import { createAuditFingerprint } from "./services/audit-fingerprint";

const DB_UNAVAILABLE = "La base de données n’est pas disponible : DATABASE_URL est absent ou la connexion Postgres a échoué.";

let client: ReturnType<typeof postgres> | null = null;
let _db: ReturnType<typeof drizzle> | null = null;
let missingLogged = false;

/** Lazily create Drizzle so local tooling can run without a database connection. */
export async function getDb() {
  if (_db) return _db;
  const reason = databaseConfigError();
  if (reason) {
    if (!missingLogged) {
      console.warn(`[Database] ${reason}`);
      missingLogged = true;
    }
    return null;
  }
  try {
    client = postgres(ENV.databaseUrl.trim(), {
      max: 10,
      prepare: false,
      connect_timeout: 15,
      idle_timeout: 20,
    });
    _db = drizzle(client);
    return _db;
  } catch (error) {
    const message = error instanceof Error ? error.message : "erreur inconnue";
    console.error(`[Database] Impossible de préparer Postgres : ${message.replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://***")}`);
    client = null;
    _db = null;
    return null;
  }
}

/** Ferme le pool Postgres (arrêt propre). */
export async function closeDb(): Promise<void> {
  const current = client;
  client = null;
  _db = null;
  if (!current) return;
  try {
    await current.end({ timeout: 5 });
  } catch {
    // Arrêt en cours : rien d’autre à faire.
  }
}

export class InsufficientCreditsError extends Error {
  constructor() {
    super("Solde de crédits insuffisant pour cette génération.");
    this.name = "InsufficientCreditsError";
  }
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) throw new Error(DB_UNAVAILABLE);

  const values: InsertUser = { openId: user.openId };
  const updateSet: Record<string, unknown> = {};
  // The manual auth flow stores only a keyed phone digest; never sync the raw number here.
  const textFields = ["name", "email", "loginMethod"] as const;
  type TextField = (typeof textFields)[number];
  const assignNullable = (field: TextField) => {
    const value = user[field];
    if (value === undefined) return;
    const normalized = value ?? null;
    values[field] = normalized;
    updateSet[field] = normalized;
  };
  textFields.forEach(assignNullable);
  if (user.lastSignedIn !== undefined) {
    values.lastSignedIn = user.lastSignedIn;
    updateSet.lastSignedIn = user.lastSignedIn;
  }
  if (user.role !== undefined) {
    values.role = user.role;
    updateSet.role = user.role;
  }
  values.lastSignedIn ??= new Date();
  if (Object.keys(updateSet).length === 0) updateSet.lastSignedIn = new Date();
  await db.insert(users).values(values).onConflictDoUpdate({ target: users.openId, set: updateSet });
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result[0];
}

export async function getWalletSummary(userId: number) {
  const db = await getDb();
  if (!db) throw new Error(DB_UNAVAILABLE);
  await db.insert(wallets).values({ userId, balanceCredits: 0 }).onConflictDoNothing({ target: wallets.userId });
  const [wallet] = await db.select({ balanceCredits: wallets.balanceCredits }).from(wallets).where(eq(wallets.userId, userId)).limit(1);
  return { balanceCredits: wallet?.balanceCredits ?? 0 };
}

export async function listUserProjects(userId: number) {
  const db = await getDb();
  if (!db) throw new Error(DB_UNAVAILABLE);
  return db.select({
    project: projects,
    progressPercent: generationJobs.progressPercent,
    progressLabel: generationJobs.progressLabel,
  }).from(projects).leftJoin(generationJobs, and(
    eq(generationJobs.projectId, projects.id),
    eq(generationJobs.userId, userId),
  )).where(eq(projects.userId, userId)).orderBy(desc(projects.createdAt)).limit(100);
}

export async function getUserJob(userId: number, jobId: string) {
  const db = await getDb();
  if (!db) throw new Error(DB_UNAVAILABLE);
  const [job] = await db.select().from(generationJobs).where(and(eq(generationJobs.userId, userId), eq(generationJobs.id, jobId))).limit(1);
  return job;
}

export async function findProjectByFingerprint(fingerprint: string) {
  const db = await getDb();
  if (!db) throw new Error(DB_UNAVAILABLE);
  const [project] = await db.select().from(projects).where(eq(projects.fingerprint, fingerprint)).limit(1);
  if (!project) return undefined;
  const [creator] = await db.select({ id: users.id }).from(users).where(eq(users.id, project.userId)).limit(1);
  return { project, creatorId: creator?.id ?? project.userId };
}

export async function writeAuditLog(input: {
  actorUserId: number | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  metadata?: string | null;
}) {
  const db = await getDb();
  if (!db) throw new Error(DB_UNAVAILABLE);
  await db.insert(auditLogs).values(input);
}

export async function createProjectAndJob(input: {
  projectId: string;
  jobId: string;
  userId: number;
  kind: "image" | "video" | "music";
  prompt: string;
    provider: string;
    model: string;
    fingerprint: string;
    requestPayload: string;
    prepareRequestPayload?: () => Promise<string>;
    creditCost?: number;
  }) {
  const db = await getDb();
  if (!db) throw new Error(DB_UNAVAILABLE);
  const creditCost = input.creditCost ?? 0;
  if (!Number.isInteger(creditCost) || creditCost < 0) throw new Error("Coût de crédits invalide.");
  const auditTimestamp = new Date();
  const auditAppVersion = ENV.appVersion;
  const auditFingerprint = createAuditFingerprint(input.userId, auditTimestamp, auditAppVersion);

  await db.transaction(async (tx) => {
    if (creditCost > 0) {
      await tx.insert(wallets).values({ userId: input.userId, balanceCredits: 0 }).onConflictDoNothing({ target: wallets.userId });
      const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, input.userId)).limit(1).for("update");
      if (!wallet || wallet.balanceCredits < creditCost) throw new InsufficientCreditsError();
      await tx.update(wallets).set({ balanceCredits: sql`${wallets.balanceCredits} - ${creditCost}` }).where(eq(wallets.userId, input.userId));
      await tx.insert(transactions).values({
        userId: input.userId,
        kind: "reserve",
        amountCredits: -creditCost,
        idempotencyKey: `reserve:${input.jobId}`,
        referenceId: input.projectId,
        metadata: JSON.stringify({ model: input.model }),
      });
    }
    // Photos are persisted only after the wallet check; any upload failure rolls
    // back the reservation and leaves no queued job for the worker to consume.
    const requestPayload = input.prepareRequestPayload
      ? await input.prepareRequestPayload()
      : input.requestPayload;
    await tx.insert(projects).values({
      id: input.projectId,
      userId: input.userId,
      kind: input.kind,
      title: input.prompt.trim().slice(0, 120),
      prompt: input.prompt,
      provider: input.provider,
      model: input.model,
      status: "queued",
      fingerprint: input.fingerprint,
      creditsSpent: creditCost,
      createdAt: auditTimestamp,
      metadata: JSON.stringify({
        fingerprint: input.fingerprint,
        fingerprintVersion: 1,
        auditFingerprint,
        auditTimestamp: auditTimestamp.toISOString(),
        auditAppVersion,
      }),
    });
    await tx.insert(generationJobs).values({
      id: input.jobId,
      projectId: input.projectId,
      userId: input.userId,
      status: "queued",
      attempts: 0,
      progressPercent: 0,
      progressLabel: "Votre demande attend son tour.",
      requestPayload,
    });
  });
}

export async function listAdminAuditProjects(limit = 50) {
  const db = await getDb();
  if (!db) throw new Error(DB_UNAVAILABLE);
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
  return db.select({
    id: projects.id,
    userId: projects.userId,
    kind: projects.kind,
    title: projects.title,
    status: projects.status,
    provider: projects.provider,
    model: projects.model,
    createdAt: projects.createdAt,
    metadata: projects.metadata,
  }).from(projects).orderBy(desc(projects.createdAt)).limit(safeLimit);
}

export async function refundCreditsForJob(userId: number, jobId: string, projectId: string, amount: number) {
  if (amount <= 0) return;
  const db = await getDb();
  if (!db) throw new Error(DB_UNAVAILABLE);
  await db.transaction(async (tx) => {
    const idempotencyKey = `refund:${jobId}`;
    const [existing] = await tx.select({ id: transactions.id }).from(transactions).where(eq(transactions.idempotencyKey, idempotencyKey)).limit(1);
    if (existing) return;
    const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, userId)).limit(1).for("update");
    if (!wallet) throw new Error("Portefeuille absent lors du remboursement.");
    await tx.update(wallets).set({ balanceCredits: sql`${wallets.balanceCredits} + ${amount}` }).where(eq(wallets.userId, userId));
    await tx.insert(transactions).values({
      userId,
      kind: "refund",
      amountCredits: amount,
      idempotencyKey,
      referenceId: projectId,
      metadata: JSON.stringify({ jobId, reason: "generation_failed" }),
    });
  });
}

export const DEFAULT_APP_SETTINGS: ReadonlyArray<readonly [string, string]> = [
  ["credit_unit_fcfa", "1"],
  ["default_video_resolution", "360p"],
  ["video_segment_min_seconds", "8"],
  ["video_segment_max_seconds", "15"],
  ["moov_default_enabled", "true"],
  ["usdt_fcfa_rate", "606"],
];

/** Inserts missing operator defaults. Existing rows are left untouched. Returns false when Postgres is not configured. */
export async function ensureAppSettings(): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  for (const [key, value] of DEFAULT_APP_SETTINGS) {
    await db.insert(appSettings).values({ key, value }).onConflictDoNothing({ target: appSettings.key });
  }
  return true;
}

export async function readAppSettings(): Promise<Record<string, string>> {
  const db = await getDb();
  if (!db) return {};
  const rows = await db.select({ key: appSettings.key, value: appSettings.value }).from(appSettings);
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

export async function getProjectForUser(userId: number, projectId: string) {
  const db = await getDb();
  if (!db) throw new Error(DB_UNAVAILABLE);
  const [project] = await db.select().from(projects).where(and(eq(projects.userId, userId), eq(projects.id, projectId))).limit(1);
  return project;
}
