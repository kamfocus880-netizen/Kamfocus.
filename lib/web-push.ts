import { Platform } from "react-native";
import { getTRPCProxyClient } from "@/lib/trpc";
import { playNotificationSound } from "@/lib/notification-sound";

/**
 * Web Push on kamfocus.com: service worker /sw.js + PushManager subscription sent to the server.
 * Works with the browser closed on Android (Chrome, Edge, Firefox, Samsung Internet) and desktop;
 * on iPhone/iPad only once the site is added to the home screen (iOS 16.4+).
 *
 * Persistence rule: once enabled by the user, notifications stay enabled across reloads, logouts
 * and SW updates until the user explicitly turns them off in Profile.
 */
export type WebPushState = "unsupported" | "needs-install" | "server-off" | "denied" | "off" | "on";

export const PUSH_WANTED_KEY = "kamfocus_push_wanted";
export const PUSH_DISABLED_KEY = "kamfocus_push_disabled";
export const PUSH_SNOOZED_SESSION_KEY = "kamfocus_push_snoozed";

function hasWindow(): boolean {
  return Platform.OS === "web" && typeof window !== "undefined" && typeof navigator !== "undefined";
}

export function isPushExplicitlyDisabled(): boolean {
  if (!hasWindow()) return false;
  try { return window.localStorage.getItem(PUSH_DISABLED_KEY) === "1"; } catch { return false; }
}

export function isPushWanted(): boolean {
  if (!hasWindow()) return false;
  try { return window.localStorage.getItem(PUSH_WANTED_KEY) === "1"; } catch { return false; }
}

export function markPushWanted(): void {
  if (!hasWindow()) return;
  try {
    window.localStorage.setItem(PUSH_WANTED_KEY, "1");
    window.localStorage.removeItem(PUSH_DISABLED_KEY);
  } catch { /* ignore */ }
}

export function markPushExplicitlyDisabled(): void {
  if (!hasWindow()) return;
  try {
    window.localStorage.setItem(PUSH_DISABLED_KEY, "1");
    window.localStorage.removeItem(PUSH_WANTED_KEY);
  } catch { /* ignore */ }
}

export function isIosBrowser(): boolean {
  if (!hasWindow()) return false;
  const ua = navigator.userAgent || "";
  return /iPad|iPhone|iPod/.test(ua) || (ua.includes("Macintosh") && (navigator.maxTouchPoints ?? 0) > 1);
}

function isStandalone(): boolean {
  if (!hasWindow()) return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return Boolean(nav.standalone) || Boolean(window.matchMedia?.("(display-mode: standalone)").matches);
}

export function webPushSupported(): boolean {
  return hasWindow() && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export function urlBase64ToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const padded = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

let registration: Promise<ServiceWorkerRegistration | null> | null = null;

/** Registers /sw.js once (silently ignored when the browser has no service worker). */
export function registerPushServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!webPushSupported() && !(hasWindow() && "serviceWorker" in navigator)) return Promise.resolve(null);
  registration ??= navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => null);
  return registration;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await registerPushServiceWorker();
  return reg ? reg.pushManager.getSubscription() : null;
}

function subscriptionInput(subscription: PushSubscription, locale?: string, welcome?: boolean) {
  const json = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  return {
    endpoint: json.endpoint ?? subscription.endpoint,
    keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
    locale,
    ...(welcome ? { welcome: true } : {}),
  };
}

export async function getWebPushState(): Promise<WebPushState> {
  if (!webPushSupported()) return isIosBrowser() && !isStandalone() ? "needs-install" : "unsupported";
  try {
    const config = await getTRPCProxyClient().notifications.webPushConfig.query();
    if (!config.enabled || !config.publicKey) return "server-off";
  } catch {
    return "server-off";
  }
  if (Notification.permission === "denied") return "denied";
  if (isPushExplicitlyDisabled()) return "off";
  const subscription = Notification.permission === "granted" ? await currentSubscription() : null;
  return subscription ? "on" : "off";
}

async function ensureBrowserSubscription(publicKey: string): Promise<PushSubscription | null> {
  const reg = await registerPushServiceWorker();
  if (!reg) return null;
  const ready = await navigator.serviceWorker.ready;
  let subscription = await ready.pushManager.getSubscription();
  const key = urlBase64ToUint8Array(publicKey);
  if (subscription) {
    const existing = subscription.options?.applicationServerKey;
    const same = existing ? new Uint8Array(existing).every((byte, index) => byte === key[index]) : true;
    if (!same) {
      await subscription.unsubscribe().catch(() => false);
      subscription = null;
    }
  }
  subscription ??= await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  return subscription;
}

/** Asks for permission (must follow a tap), subscribes, plays real chime and persists preference. */
export async function enableWebPush(
  locale?: string,
  options: { sendWelcome?: boolean; authenticated?: boolean } = {},
): Promise<WebPushState> {
  if (!webPushSupported()) return isIosBrowser() && !isStandalone() ? "needs-install" : "unsupported";
  const config = await getTRPCProxyClient().notifications.webPushConfig.query();
  if (!config.enabled || !config.publicKey) return "server-off";
  const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "off";
  const subscription = await ensureBrowserSubscription(config.publicKey);
  if (!subscription) return "unsupported";
  markPushWanted();
  playNotificationSound();
  const sendWelcome = options.sendWelcome !== false;
  if (options.authenticated !== false) {
    await getTRPCProxyClient().notifications.subscribeWebPush
      .mutate(subscriptionInput(subscription, locale, sendWelcome))
      .catch(() => undefined);
  } else if (sendWelcome) {
    try {
      const ready = await navigator.serviceWorker.ready;
      await ready.showNotification("Notifications Kam Focus activées", {
        body: "Téléchargez l’app Android Kam Focus et invitez vos amis pour gagner +50 crédits !",
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        tag: "kf-welcome-local",
        silent: false,
        data: { url: "/?action=download-app" },
        actions: [
          { action: "download-app", title: "Télécharger l’app" },
          { action: "invite", title: "Inviter des amis" },
        ],
      } as NotificationOptions);
    } catch { /* ignore */ }
  }
  return "on";
}

/** Explicitly disables Web Push — ONLY called when the user turns off the switch in Profile. */
export async function disableWebPush(): Promise<WebPushState> {
  markPushExplicitlyDisabled();
  const subscription = await currentSubscription().catch(() => null);
  if (subscription) {
    await getTRPCProxyClient().notifications.unsubscribeWebPush.mutate({ endpoint: subscription.endpoint }).catch(() => undefined);
    await subscription.unsubscribe().catch(() => false);
  }
  return "off";
}

/** Silently keeps an enabled push subscription active & linked to this account across reloads and returns. */
export async function syncWebPushSubscription(locale?: string): Promise<void> {
  if (!webPushSupported()) return;
  await registerPushServiceWorker();
  if (isPushExplicitlyDisabled()) return;
  if (Notification.permission !== "granted") return;
  try {
    const config = await getTRPCProxyClient().notifications.webPushConfig.query();
    if (!config.enabled || !config.publicKey) return;
    const subscription = await ensureBrowserSubscription(config.publicKey);
    if (!subscription) return;
    markPushWanted();
    await getTRPCProxyClient().notifications.subscribeWebPush.mutate(subscriptionInput(subscription, locale, false)).catch(() => undefined);
  } catch {
    // Silent retry on next open/focus.
  }
}
