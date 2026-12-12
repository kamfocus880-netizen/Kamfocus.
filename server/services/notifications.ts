import { and, desc, eq, gte, inArray, isNull, ne, or, sql } from "drizzle-orm";
import {
  airtelPaymentRequests,
  cryptoPaymentRequests,
  moovPaymentRequests,
  notifications,
  pushTokens,
  userProfiles,
  users,
} from "../../drizzle/schema";
import { getDb } from "../db";
import { ENV } from "../_core/env";
import { routeToWebUrl, sendWebPushToUsers } from "./push-notifications";

/**
 * In-app + Expo push notifications. Every public helper here is best effort: it never throws,
 * so a notification problem can never block a payment, a generation or a publication.
 */

export type NotificationType =
  | "payment_started"
  | "credit_received"
  | "payment_rejected"
  | "generation_started"
  | "generation_ready"
  | "generation_failed"
  | "feed_post"
  | "admin_alert";

export type NotificationInput = {
  type: NotificationType;
  title: string;
  body: string;
  /** Small JSON for the app: `route` tells the app which screen to open. */
  data?: Record<string, unknown>;
  /** Same key for the same user = stored and pushed only once. */
  dedupeKey?: string;
};

/** Preference group of each type (Profil > Notifications). Admin alerts are never optional. */
export type NotificationGroup = "payments" | "generation" | "feed";
const TYPE_GROUP: Partial<Record<NotificationType, NotificationGroup>> = {
  payment_started: "payments",
  credit_received: "payments",
  payment_rejected: "payments",
  generation_started: "generation",
  generation_ready: "generation",
  generation_failed: "generation",
  feed_post: "feed",
};
export function notificationGroupFor(type: NotificationType): NotificationGroup | null {
  return TYPE_GROUP[type] ?? null;
}

export type PaymentOperator = "airtel" | "moov" | "crypto";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_CHUNK = 100;
const EXPO_TOKEN_RE = /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/;
const OPERATOR_LABEL: Record<PaymentOperator, string> = { airtel: "Airtel Money", moov: "Moov Money", crypto: "USDT" };
const KIND_LABEL: Record<string, string> = { image: "photo", video: "vidéo", music: "musique" };

function clip(value: string, max: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function logFailure(scope: string, error: unknown) {
  console.warn(`[Notifications] ${scope} : ${error instanceof Error ? error.name : "erreur"}`);
}

/** Runs a notification task without ever waiting for it or letting it throw. */
export function fireAndForget(scope: string, task: () => Promise<unknown>): void {
  void Promise.resolve().then(task).catch((error) => logFailure(scope, error));
}

export function isExpoPushToken(token: string): boolean {
  return EXPO_TOKEN_RE.test(token);
}

export function feedNotifyIntervalMs(raw = ENV.feedNotifyIntervalMinutes): number {
  const minutes = Number(String(raw ?? "").trim() || "180");
  if (!Number.isFinite(minutes) || minutes < 0) return 180 * 60_000;
  return Math.min(minutes, 7 * 24 * 60) * 60_000;
}

function adminEmailList(): string[] {
  return String(ENV.adminEmails ?? "").split(",").map((email) => email.trim().toLowerCase()).filter(Boolean);
}

/** Admin alerts can always be delivered in the app when the database and an admin exist. */
export function adminInAppDeliveryConfigured(): boolean {
  return adminEmailList().length > 0 || Boolean(String(ENV.adminPhones ?? "").trim());
}

// ---------------------------------------------------------------- Expo push

type ExpoMessage = { to: string; title: string; body: string; data?: Record<string, unknown>; sound: "default"; channelId: string; priority: "high" };

export async function sendExpoPush(messages: ExpoMessage[]): Promise<{ sent: number; invalidTokens: string[] }> {
  let sent = 0;
  const invalidTokens: string[] = [];
  for (let index = 0; index < messages.length; index += EXPO_CHUNK) {
    const chunk = messages.slice(index, index + EXPO_CHUNK);
    const headers: Record<string, string> = { accept: "application/json", "content-type": "application/json" };
    const accessToken = String(ENV.expoAccessToken ?? "").trim();
    if (accessToken) headers.authorization = `Bearer ${accessToken}`;
    try {
      const response = await fetch(EXPO_PUSH_URL, { method: "POST", headers, body: JSON.stringify(chunk), signal: AbortSignal.timeout(15_000) });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        console.warn(`[Notifications] Expo push a répondu HTTP ${response.status}.`);
        continue;
      }
      const result = await response.json().catch(() => null) as { data?: Array<{ status?: string; details?: { error?: string } }> } | null;
      (result?.data ?? []).forEach((ticket, position) => {
        if (ticket?.status === "ok") sent += 1;
        else if (ticket?.details?.error === "DeviceNotRegistered" && chunk[position]) invalidTokens.push(chunk[position].to);
      });
    } catch (error) {
      logFailure("envoi push Expo", error);
    }
  }
  return { sent, invalidTokens };
}

/** Expo push (APK) to these users. Returns the number of accepted messages. */
export async function sendExpoPushToUsers(userIds: number[], input: { title: string; body: string; data?: Record<string, unknown> }): Promise<number> {
  if (userIds.length === 0) return 0;
  const db = await getDb();
  if (!db) return 0;
  const rows = await db.select({ token: pushTokens.token }).from(pushTokens).where(inArray(pushTokens.userId, userIds));
  if (rows.length === 0) return 0;
  const { sent, invalidTokens } = await sendExpoPush(rows.map(({ token }) => ({
    to: token, title: input.title, body: clip(input.body, 240), data: input.data, sound: "default", channelId: "default", priority: "high",
  })));
  if (invalidTokens.length) await db.delete(pushTokens).where(inArray(pushTokens.token, invalidTokens));
  return sent;
}

/** Off-app push: Expo (APK) and Web Push (kamfocus.com, browser closed). Each channel fails on its own. */
async function pushToUsers(userIds: number[], input: NotificationInput): Promise<void> {
  if (userIds.length === 0) return;
  const data = { ...(input.data ?? {}), type: input.type };
  const jobId = typeof input.data?.jobId === "string" ? input.data.jobId : "";
  await Promise.all([
    sendExpoPushToUsers(userIds, { title: input.title, body: input.body, data }).catch((error) => logFailure("push Expo", error)),
    sendWebPushToUsers(userIds, {
      title: input.title,
      body: input.body,
      url: routeToWebUrl(input.data?.route),
      tag: jobId ? "kf-gen-" + jobId : "kf-" + input.type,
      data,
    }).catch((error) => logFailure("Web Push", error)),
  ]);
}

// ---------------------------------------------------------------- storage

/** Stores the notification for each user (deduplicated) and pushes it to the newly notified ones. */
export async function deliverToUsers(userIds: number[], input: NotificationInput): Promise<number[]> {
  let unique = [...new Set(userIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (unique.length === 0) return [];
  const db = await getDb();
  if (!db) return [];
  const group = notificationGroupFor(input.type);
  if (group) {
    // Users who switched this type off in their profile get neither the in-app item nor the push.
    const column = group === "payments" ? userProfiles.notifyPayments : group === "generation" ? userProfiles.notifyGeneration : userProfiles.notifyFeed;
    const muted = await db.select({ userId: userProfiles.userId }).from(userProfiles)
      .where(and(inArray(userProfiles.userId, unique), eq(column, false)));
    if (muted.length) {
      const mutedIds = new Set(muted.map((row) => row.userId));
      unique = unique.filter((id) => !mutedIds.has(id));
      if (unique.length === 0) return [];
    }
  }
  const title = clip(input.title, 200);
  const body = clip(input.body, 2_000);
  const data = input.data ? JSON.stringify(input.data).slice(0, 4_000) : null;
  const dedupeKey = input.dedupeKey ? input.dedupeKey.slice(0, 160) : null;
  const inserted = await db.insert(notifications)
    .values(unique.map((userId) => ({ userId, type: input.type, title, body, data, dedupeKey })))
    .onConflictDoNothing()
    .returning({ userId: notifications.userId });
  const notified = inserted.map((row) => row.userId);
  await pushToUsers(notified, { ...input, title, body });
  return notified;
}

export async function notifyUser(userId: number, input: NotificationInput): Promise<void> {
  try {
    await deliverToUsers([userId], input);
  } catch (error) {
    logFailure(`notification ${input.type}`, error);
  }
}

export async function listAdminUserIds(): Promise<number[]> {
  const db = await getDb();
  if (!db) return [];
  const emails = adminEmailList();
  const rows = await db.select({ id: users.id }).from(users).where(emails.length
    ? or(eq(users.role, "admin"), inArray(sql`lower(${users.email})`, emails))
    : eq(users.role, "admin"));
  return rows.map((row) => row.id);
}

/** In-app + push alert to every admin account. Returns how many admins received it. */
export async function notifyAdmins(input: { title: string; body: string; data?: Record<string, unknown>; dedupeKey?: string }): Promise<number> {
  try {
    const adminIds = await listAdminUserIds();
    const notified = await deliverToUsers(adminIds, { type: "admin_alert", ...input, data: { route: "/admin", ...(input.data ?? {}) } });
    return notified.length;
  } catch (error) {
    logFailure("alerte administrateur", error);
    return 0;
  }
}

// ---------------------------------------------------------------- user API

export async function listUserNotifications(userId: number, limit = 50) {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select().from(notifications).where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt), desc(notifications.id)).limit(Math.min(Math.max(limit, 1), 100));
  return rows.map((row) => {
    let data: Record<string, unknown> | null = null;
    try { data = row.data ? JSON.parse(row.data) as Record<string, unknown> : null; } catch { data = null; }
    return { id: row.id, type: row.type, title: row.title, body: row.body, data, readAt: row.readAt, createdAt: row.createdAt };
  });
}

export async function countUnreadNotifications(userId: number): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const [row] = await db.select({ value: sql<number>`count(*)` }).from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return Number(row?.value ?? 0);
}

export async function markNotificationsRead(userId: number, ids?: number[]): Promise<{ success: true }> {
  const db = await getDb();
  if (!db) return { success: true };
  const conditions = [eq(notifications.userId, userId), isNull(notifications.readAt)];
  if (ids && ids.length) conditions.push(inArray(notifications.id, ids.slice(0, 200)));
  await db.update(notifications).set({ readAt: new Date() }).where(and(...conditions));
  return { success: true };
}

export async function registerPushToken(userId: number, token: string, platform: string): Promise<{ success: true }> {
  if (!isExpoPushToken(token)) throw new Error("Jeton de notification invalide.");
  const db = await getDb();
  if (!db) throw new Error("La base de données n’est pas disponible.");
  const now = new Date();
  await db.insert(pushTokens).values({ token, userId, platform: platform.slice(0, 16), createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: pushTokens.token, set: { userId, platform: platform.slice(0, 16), updatedAt: now } });
  return { success: true };
}

export async function removePushToken(userId: number, token: string): Promise<{ success: true }> {
  const db = await getDb();
  if (!db) return { success: true };
  await db.delete(pushTokens).where(and(eq(pushTokens.token, token), eq(pushTokens.userId, userId)));
  return { success: true };
}

// ---------------------------------------------------------------- business events

function creditsLabel(credits: number): string {
  return `${credits} crédit${Math.abs(credits) > 1 ? "s" : ""}`;
}

/**
 * French texts stored for members. The app translates them when it displays them
 * (lib/localization/core.ts, localizeStoredText): keep every sentence in the en/ar/bn catalogs.
 */
export const MEMBER_NOTIFICATION_TEXT = {
  paymentStarted: (operator: PaymentOperator, amountLabel: string, credits: number) => ({
    title: "Paiement lancé",
    body: `Votre paiement ${OPERATOR_LABEL[operator]} de ${amountLabel} (${creditsLabel(credits)}) est enregistré. Envoyez la preuve pour recevoir vos crédits.`,
  }),
  creditReceived: (credits: number, source: PaymentOperator | "bonus") => ({
    title: `Crédit reçu : ${creditsLabel(credits)}`,
    body: `${creditsLabel(credits)} ont été ajoutés à votre solde grâce à ${source === "bonus" ? "un bonus de l’Administration" : `votre paiement ${OPERATOR_LABEL[source]}`}.`,
  }),
  paymentRejected: (operator: PaymentOperator) => ({
    title: "Paiement refusé",
    body: `Votre paiement ${OPERATOR_LABEL[operator]} n’a pas pu être validé. Vérifiez la preuve envoyée ou contactez l’Administration.`,
  }),
  generationStarted: (kind: string, creditCost: number) => ({
    title: "Génération lancée",
    body: `Votre ${KIND_LABEL[kind] ?? "création"} est en préparation${creditCost > 0 ? ` (${creditsLabel(creditCost)} réservés)` : ""}. Nous vous prévenons dès qu’elle est prête.`,
  }),
  generationReady: (kind: string) => ({
    title: "Votre résultat est prêt",
    body: `Votre ${KIND_LABEL[kind] ?? "création"} est terminée. Ouvrez vos projets pour la voir.`,
  }),
  generationFailed: (kind: string, refundedCredits?: number) => ({
    title: "La génération a échoué",
    body: `Votre ${KIND_LABEL[kind] ?? "création"} n’a pas abouti.${refundedCredits && refundedCredits > 0 ? ` ${creditsLabel(refundedCredits)} ont été remboursés.` : ""}`,
  }),
  feedPost: (preview: string) => ({
    title: "Nouvelle publication sur le fil",
    body: preview || "L’Administration a publié une nouveauté. Ouvrez le fil pour la voir.",
  }),
};

/** A user started an Airtel, Moov or USDT payment. */
export function notifyPaymentStarted(input: { userId: number; operator: PaymentOperator; requestId: string; credits: number; amountLabel: string }): void {
  fireAndForget("paiement lancé", async () => {
    const operator = OPERATOR_LABEL[input.operator];
    await notifyUser(input.userId, {
      type: "payment_started",
      ...MEMBER_NOTIFICATION_TEXT.paymentStarted(input.operator, input.amountLabel, input.credits),
      data: { route: "/credits", operator: input.operator, requestId: input.requestId },
      dedupeKey: `payment_started:${input.requestId}`,
    });
    await notifyAdmins({
      title: "Nouveau paiement lancé",
      body: `Compte n°${input.userId} : ${operator}, ${input.amountLabel} pour ${creditsLabel(input.credits)}.`,
      data: { operator: input.operator, requestId: input.requestId },
      dedupeKey: `admin:payment_started:${input.requestId}`,
    });
  });
}

/** Credits were added to a wallet (automatic approval, Admin review or bonus). */
export function notifyCreditReceived(input: { userId: number; credits: number; requestId: string; source: PaymentOperator | "bonus"; automatic?: boolean }): void {
  if (!(input.credits > 0)) return;
  fireAndForget("crédit reçu", async () => {
    await notifyUser(input.userId, {
      type: "credit_received",
      ...MEMBER_NOTIFICATION_TEXT.creditReceived(input.credits, input.source),
      data: { route: "/credits", source: input.source, requestId: input.requestId },
      dedupeKey: `credit:${input.source}:${input.requestId}`,
    });
    await notifyAdmins({
      title: input.automatic ? "Crédit accordé automatiquement" : "Crédit accordé",
      body: `Compte n°${input.userId} : +${creditsLabel(input.credits)} (${input.source === "bonus" ? "bonus" : OPERATOR_LABEL[input.source]}).`,
      data: { source: input.source, requestId: input.requestId },
      dedupeKey: `admin:credit:${input.source}:${input.requestId}`,
    });
  });
}

const PAYMENT_TABLES = {
  airtel: airtelPaymentRequests,
  moov: moovPaymentRequests,
  crypto: cryptoPaymentRequests,
} as const;

async function loadPaymentRequest(operator: PaymentOperator, requestId: string) {
  const db = await getDb();
  if (!db) return null;
  const table = PAYMENT_TABLES[operator];
  const [row] = await db.select({ userId: table.userId, quotedCredits: table.quotedCredits, status: table.status })
    .from(table).where(eq(table.id, requestId)).limit(1);
  return row ?? null;
}

/** After an Admin decision: credit received, or payment refused. */
export function notifyPaymentReviewed(input: { operator: PaymentOperator; requestId: string; decision: "approved" | "rejected"; credited: number }): void {
  fireAndForget("décision de paiement", async () => {
    const request = await loadPaymentRequest(input.operator, input.requestId);
    if (!request) return;
    if (input.decision === "approved") {
      if (input.credited > 0) notifyCreditReceived({ userId: request.userId, credits: input.credited, requestId: input.requestId, source: input.operator });
      return;
    }
    if (request.status !== "rejected") return;
    await notifyUser(request.userId, {
      type: "payment_rejected",
      ...MEMBER_NOTIFICATION_TEXT.paymentRejected(input.operator),
      data: { route: "/credits", operator: input.operator, requestId: input.requestId },
      dedupeKey: `payment_rejected:${input.requestId}`,
    });
  });
}

/** A proof (receipt or TxID) was sent and is waiting for an Admin. Nothing is sent if it was already credited. */
export function notifyProofWaitingForAdmin(input: { operator: PaymentOperator; requestId: string }): void {
  fireAndForget("preuve à vérifier", async () => {
    const request = await loadPaymentRequest(input.operator, input.requestId);
    if (!request || request.status === "approved" || request.status === "rejected") return;
    await notifyAdmins({
      title: "Preuve de paiement à vérifier",
      body: `Compte n°${request.userId} : une preuve ${OPERATOR_LABEL[input.operator]} attend votre vérification.`,
      data: { operator: input.operator, requestId: input.requestId },
      dedupeKey: `admin:proof:${input.requestId}`,
    });
  });
}

export function notifyGenerationStarted(input: { userId: number; jobId: string; projectId: string; kind: string; creditCost: number }): void {
  fireAndForget("génération lancée", () => notifyUser(input.userId, {
    type: "generation_started",
    ...MEMBER_NOTIFICATION_TEXT.generationStarted(input.kind, input.creditCost),
    data: { route: "/(tabs)/projects", jobId: input.jobId, projectId: input.projectId, kind: input.kind },
    dedupeKey: `generation_started:${input.jobId}`,
  }));
}

export function notifyGenerationFinished(input: { userId: number; jobId: string; projectId: string; kind: string; success: boolean; refundedCredits?: number }): void {
  fireAndForget("génération terminée", () => notifyUser(input.userId, input.success
    ? {
      type: "generation_ready",
      ...MEMBER_NOTIFICATION_TEXT.generationReady(input.kind),
      data: { route: "/(tabs)/projects", jobId: input.jobId, projectId: input.projectId, kind: input.kind },
      dedupeKey: `generation_done:${input.jobId}`,
    }
    : {
      type: "generation_failed",
      ...MEMBER_NOTIFICATION_TEXT.generationFailed(input.kind, input.refundedCredits),
      data: { route: "/(tabs)/projects", jobId: input.jobId, projectId: input.projectId, kind: input.kind },
      dedupeKey: `generation_done:${input.jobId}`,
    }));
}

/**
 * New post on the feed: every account except the author, with a throttle so one user gets at most
 * one "new post" notification per KAM_FOCUS_FEED_NOTIFY_MINUTES (default 180 min).
 */
export function notifyFeedPost(input: { postId: string; authorUserId: number; preview: string }): void {
  fireAndForget("nouvelle publication", async () => {
    const db = await getDb();
    if (!db) return;
    const since = new Date(Date.now() - feedNotifyIntervalMs());
    const recent = db.select({ userId: notifications.userId }).from(notifications)
      .where(and(eq(notifications.type, "feed_post"), gte(notifications.createdAt, since)));
    const rows = await db.select({ id: users.id }).from(users)
      .where(and(ne(users.id, input.authorUserId), sql`${users.id} not in (${recent})`));
    const preview = clip(input.preview, 140);
    await deliverToUsers(rows.map((row) => row.id), {
      type: "feed_post",
      ...MEMBER_NOTIFICATION_TEXT.feedPost(preview),
      data: { route: "/(tabs)", postId: input.postId },
      dedupeKey: `feed:${input.postId}`,
    });
  });
}
