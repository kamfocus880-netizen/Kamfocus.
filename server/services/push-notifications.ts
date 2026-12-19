import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { pushSubscriptions } from "../../drizzle/schema";
import { getDb } from "../db";
import { ENV } from "../_core/env";
import { localizeStoredText, resolveAppLocale } from "../../lib/localization/core";
import { isAllowedPushEndpoint, isValidVapidKeyPair, sendWebPush, type VapidKeys } from "./web-push";

/**
 * Notifications push hors de l’application (téléphone ou ordinateur, application fermée) :
 * - Web Push (VAPID) pour kamfocus.com : Chrome/Edge/Firefox Android et ordinateur, Safari iOS 16.4+ (site ajouté à l’écran d’accueil) ;
 * - jetons Expo pour l’APK (table push_tokens, voir notifications.ts).
 * Rien ici ne lève d’erreur vers une génération ou un paiement.
 */

export type PushAction = { action: string; title: string };
export type PushPayload = { title: string; body: string; url?: string; tag?: string; icon?: string; actions?: PushAction[]; data?: Record<string, unknown> };

const DEFAULT_ICON = "/apple-touch-icon.png";
const MAX_FAILURES = 5;
/** App routes (expo-router) → web addresses that exist in public/routes.json. */
const ROUTE_URL: Record<string, string> = {
  "/(tabs)": "/",
  "/(tabs)/projects": "/projects",
  "/credits": "/credits",
  "/admin": "/admin",
  "/profile": "/profile",
  "/(tabs)/profile": "/profile",
};

export function routeToWebUrl(route: unknown): string {
  return typeof route === "string" && ROUTE_URL[route] ? ROUTE_URL[route] : "/";
}

export function vapidConfig(): VapidKeys | null {
  const publicKey = String(ENV.vapidPublicKey ?? "").trim();
  const privateKey = String(ENV.vapidPrivateKey ?? "").trim();
  if (!publicKey || !privateKey || !isValidVapidKeyPair(publicKey, privateKey)) return null;
  const subject = String(ENV.vapidSubject ?? "").trim() || "mailto:kamfocus880@gmail.com";
  return { publicKey, privateKey, subject };
}

export function getPushPublicKey(): { enabled: boolean; publicKey: string | null } {
  const vapid = vapidConfig();
  return { enabled: Boolean(vapid), publicKey: vapid?.publicKey ?? null };
}

function clip(value: string, max: number): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

function safeLocale(locale?: string | null): string | null {
  return locale ? resolveAppLocale(locale) : null;
}

export async function getWebPushStatus(userId: number) {
  const config = getPushPublicKey();
  const db = await getDb();
  let webSubscriptions = 0;
  if (db) {
    const [row] = await db.select({ value: sql<number>`count(*)` }).from(pushSubscriptions)
      .where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.kind, "web"), isNull(pushSubscriptions.disabledAt)));
    webSubscriptions = Number(row?.value ?? 0);
  }
  return { ...config, webSubscriptions };
}

export async function saveWebPushSubscription(
  userId: number,
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  userAgent?: string | null,
  locale?: string | null,
): Promise<{ success: true }> {
  if (!isAllowedPushEndpoint(subscription.endpoint)) throw new Error("Service de notification non reconnu.");
  if (!/^[A-Za-z0-9_-]{80,140}$/.test(subscription.keys.p256dh) || !/^[A-Za-z0-9_-]{16,64}$/.test(subscription.keys.auth)) {
    throw new Error("Clés de notification invalides.");
  }
  const db = await getDb();
  if (!db) throw new Error("La base de données n’est pas disponible.");
  const now = new Date();
  const values = {
    userId,
    kind: "web" as const,
    endpoint: subscription.endpoint.slice(0, 2000),
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth,
    userAgent: userAgent ? clip(userAgent, 300) : null,
    locale: safeLocale(locale),
    failureCount: 0,
    lastError: null,
    disabledAt: null,
    updatedAt: now,
  };
  await db.insert(pushSubscriptions).values({ ...values, createdAt: now })
    .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: values });
  return { success: true };
}

export async function removeWebPushSubscription(userId: number, endpoint: string): Promise<{ success: true }> {
  const db = await getDb();
  if (!db) return { success: true };
  await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
  return { success: true };
}

/** Expo tokens (APK) keep using the push_tokens table already read by notifications.ts. */
export async function saveExpoPushToken(userId: number, token: string, platform: string) {
  const { registerPushToken } = await import("./notifications");
  return registerPushToken(userId, token, platform);
}

export async function removeExpoPushToken(userId: number, token: string) {
  const { removePushToken } = await import("./notifications");
  return removePushToken(userId, token);
}

/**
 * Sends a Web Push message to every active browser subscription of these users. Expired
 * subscriptions (HTTP 404/410) are deleted; repeated failures disable the subscription.
 * Returns the number of messages accepted by the push services.
 */
export async function sendWebPushToUsers(userIds: number[], payload: PushPayload): Promise<number> {
  const vapid = vapidConfig();
  const ids = [...new Set(userIds.filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!vapid || ids.length === 0) return 0;
  const db = await getDb();
  if (!db) return 0;
  const rows = await db.select({
    id: pushSubscriptions.id,
    endpoint: pushSubscriptions.endpoint,
    p256dh: pushSubscriptions.p256dh,
    auth: pushSubscriptions.auth,
    locale: pushSubscriptions.locale,
    failureCount: pushSubscriptions.failureCount,
  }).from(pushSubscriptions)
    .where(and(inArray(pushSubscriptions.userId, ids), eq(pushSubscriptions.kind, "web"), isNull(pushSubscriptions.disabledAt)));
  if (rows.length === 0) return 0;
  let sent = 0;
  const gone: number[] = [];
  await Promise.all(rows.map(async (row) => {
    if (!row.endpoint || !row.p256dh || !row.auth) return;
    const locale = resolveAppLocale(row.locale ?? "fr");
    const message = JSON.stringify({
      title: clip(localizeStoredText(payload.title, locale), 120),
      body: clip(localizeStoredText(payload.body, locale), 240),
      url: payload.url ?? "/",
      tag: payload.tag,
      icon: payload.icon ?? DEFAULT_ICON,
      lang: locale,
      ...(payload.actions?.length ? { actions: payload.actions.map((a) => ({ action: a.action, title: clip(localizeStoredText(a.title, locale), 40) })) } : {}),
      data: payload.data ?? {},
    });
    const result = await sendWebPush({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, message, vapid, { topic: payload.tag });
    if (result.ok) {
      sent += 1;
      if (row.failureCount > 0) {
        await db.update(pushSubscriptions).set({ failureCount: 0, lastError: null, lastSuccessAt: new Date() }).where(eq(pushSubscriptions.id, row.id));
      }
      return;
    }
    if (result.gone) { gone.push(row.id); return; }
    const failures = row.failureCount + 1;
    // Never auto-disable a subscription on transient failures; only 404/410 (gone) removes it.
    await db.update(pushSubscriptions).set({
      failureCount: failures,
      lastError: clip(result.error ?? "erreur", 300),
    }).where(eq(pushSubscriptions.id, row.id));
  }));
  if (gone.length) await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone));
  return sent;
}

/** Web Push + Expo push to one user (without storing an in-app notification). Never throws. */
export async function sendPushToUser(userId: number, payload: PushPayload): Promise<{ web: number; expo: number }> {
  let web = 0;
  let expo = 0;
  try {
    web = await sendWebPushToUsers([userId], payload);
  } catch (error) {
    console.warn("[Push] Web Push : " + (error instanceof Error ? error.name : "erreur"));
  }
  try {
    const { sendExpoPushToUsers } = await import("./notifications");
    expo = await sendExpoPushToUsers([userId], { title: payload.title, body: payload.body, data: { ...(payload.data ?? {}), url: payload.url } });
  } catch (error) {
    console.warn("[Push] Expo : " + (error instanceof Error ? error.name : "erreur"));
  }
  return { web, expo };
}

const lastTest = new Map<number, number>();
const lastWelcome = new Map<number, number>();
export const TEST_PUSH_TEXT = {
  title: "Notification de test",
  body: "Les notifications Kam Focus fonctionnent, même quand l’application est fermée.",
};

/** Welcome push sent once when a user enables notifications: promotes Android app download + Invite friends. */
export async function sendWelcomeEngagementPush(userId: number, now = Date.now()): Promise<{ web: number; expo: number; throttled: boolean }> {
  const previous = lastWelcome.get(userId) ?? 0;
  if (now - previous < 12 * 60 * 60_000) return { web: 0, expo: 0, throttled: true };
  lastWelcome.set(userId, now);
  const result = await sendPushToUser(userId, {
    title: "Notifications Kam Focus activées",
    body: "Téléchargez l’app Android Kam Focus et invitez vos amis pour gagner +50 crédits par inscription !",
    url: "/?action=download-app",
    tag: "kf-welcome-engagement",
    actions: [
      { action: "download-app", title: "Télécharger l’app" },
      { action: "invite", title: "Inviter des amis" },
    ],
    data: { route: "/(tabs)", type: "welcome_engagement" },
  });
  return { ...result, throttled: false };
}

/** "Tester une notification" button: at most one test every 20 s per account. */
export async function sendTestPush(userId: number, now = Date.now()): Promise<{ web: number; expo: number; throttled: boolean }> {
  const previous = lastTest.get(userId) ?? 0;
  if (now - previous < 20_000) return { web: 0, expo: 0, throttled: true };
  lastTest.set(userId, now);
  const result = await sendPushToUser(userId, {
    ...TEST_PUSH_TEXT,
    url: "/profile",
    tag: "kf-test",
    actions: [
      { action: "download-app", title: "Télécharger l’app" },
      { action: "invite", title: "Inviter des amis" },
    ],
    data: { route: "/(tabs)/profile", type: "test" },
  });
  return { ...result, throttled: false };
}


export type BroadcastResult = { totalSubscriptions: number; sent: number; failed: number; pruned: number };

const BROADCAST_BATCH = 50;

async function inBatches<T>(items: T[], size: number, worker: (item: T) => Promise<void>): Promise<void> {
  for (let index = 0; index < items.length; index += size) {
    await Promise.all(items.slice(index, index + size).map(worker));
  }
}

/**
 * Notification envoyée à TOUS les appareils inscrits (annonce Admin, ex. nouvelle version de l’APK) :
 * abonnements Web Push actifs (push_subscriptions) + jetons Expo de l’APK (push_tokens et push_subscriptions « expo »).
 * Envoi en lots parallèles ; les abonnements expirés (404/410, DeviceNotRegistered) sont supprimés. Ne lève jamais d’erreur.
 */
export async function sendPushToAllUsers(payload: PushPayload): Promise<BroadcastResult> {
  const result: BroadcastResult = { totalSubscriptions: 0, sent: 0, failed: 0, pruned: 0 };
  let db: Awaited<ReturnType<typeof getDb>>;
  try {
    db = await getDb();
  } catch {
    return result;
  }
  if (!db) return result;
  const vapid = vapidConfig();

  // --- Web Push (navigateurs, kamfocus.com)
  try {
    const rows = await db.select({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
      locale: pushSubscriptions.locale,
      failureCount: pushSubscriptions.failureCount,
    }).from(pushSubscriptions).where(and(eq(pushSubscriptions.kind, "web"), isNull(pushSubscriptions.disabledAt)));
    const usable = rows.filter((row) => row.endpoint && row.p256dh && row.auth);
    result.totalSubscriptions += usable.length;
    if (!vapid) {
      result.failed += usable.length;
    } else {
      const gone: number[] = [];
      await inBatches(usable, BROADCAST_BATCH, async (row) => {
        const locale = resolveAppLocale(row.locale ?? "fr");
        const message = JSON.stringify({
          title: clip(localizeStoredText(payload.title, locale), 120),
          body: clip(localizeStoredText(payload.body, locale), 240),
          url: payload.url ?? "/",
          tag: payload.tag,
          icon: payload.icon ?? DEFAULT_ICON,
          lang: locale,
          ...(payload.actions?.length ? { actions: payload.actions.map((a) => ({ action: a.action, title: clip(localizeStoredText(a.title, locale), 40) })) } : {}),
          data: payload.data ?? {},
        });
        try {
          const sent = await sendWebPush({ endpoint: row.endpoint as string, keys: { p256dh: row.p256dh as string, auth: row.auth as string } }, message, vapid, { topic: payload.tag });
          if (sent.ok) { result.sent += 1; return; }
          result.failed += 1;
          if (sent.gone) { gone.push(row.id); return; }
          const failures = row.failureCount + 1;
          await db!.update(pushSubscriptions).set({
            failureCount: failures,
            lastError: clip(sent.error ?? "erreur", 300),
          }).where(eq(pushSubscriptions.id, row.id));
        } catch {
          result.failed += 1;
        }
      });
      if (gone.length) {
        await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone));
        result.pruned += gone.length;
      }
    }
  } catch (error) {
    console.warn("[Push] diffusion Web Push : " + (error instanceof Error ? error.name : "erreur"));
  }

  // --- Expo (APK Android)
  try {
    const { pushTokens } = await import("../../drizzle/schema");
    const { sendExpoPush } = await import("./notifications");
    const [legacy, structured] = await Promise.all([
      db.select({ token: pushTokens.token }).from(pushTokens),
      db.select({ token: pushSubscriptions.expoPushToken }).from(pushSubscriptions)
        .where(and(eq(pushSubscriptions.kind, "expo"), isNull(pushSubscriptions.disabledAt))),
    ]);
    const tokens = [...new Set([...legacy, ...structured].map((row) => row.token).filter((token): token is string => typeof token === "string" && token.length > 0))];
    result.totalSubscriptions += tokens.length;
    if (tokens.length) {
      const expo = await sendExpoPush(tokens.map((to) => ({
        to,
        title: clip(payload.title, 120),
        body: clip(payload.body, 240),
        data: { ...(payload.data ?? {}), url: payload.url },
        sound: "default" as const,
        channelId: "default",
        priority: "high" as const,
      })));
      result.sent += expo.sent;
      result.failed += Math.max(0, tokens.length - expo.sent);
      if (expo.invalidTokens.length) {
        await db.delete(pushTokens).where(inArray(pushTokens.token, expo.invalidTokens));
        await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.expoPushToken, expo.invalidTokens));
        result.pruned += expo.invalidTokens.length;
      }
    }
  } catch (error) {
    console.warn("[Push] diffusion Expo : " + (error instanceof Error ? error.name : "erreur"));
  }
  return result;
}

