import { Platform } from "react-native";
import { getTRPCProxyClient } from "@/lib/trpc";

/**
 * Web Push on kamfocus.com: service worker /sw.js + PushManager subscription sent to the server.
 * Works with the browser closed on Android (Chrome, Edge, Firefox, Samsung Internet) and desktop;
 * on iPhone/iPad only once the site is added to the home screen (iOS 16.4+).
 */
export type WebPushState = "unsupported" | "needs-install" | "server-off" | "denied" | "off" | "on";

function hasWindow(): boolean {
  return Platform.OS === "web" && typeof window !== "undefined" && typeof navigator !== "undefined";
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

function subscriptionInput(subscription: PushSubscription, locale?: string) {
  const json = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  return { endpoint: json.endpoint ?? subscription.endpoint, keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" }, locale };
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
  const subscription = Notification.permission === "granted" ? await currentSubscription() : null;
  return subscription ? "on" : "off";
}

/** Asks for permission (must follow a tap), subscribes and sends the subscription to the server. */
export async function enableWebPush(locale?: string): Promise<WebPushState> {
  if (!webPushSupported()) return isIosBrowser() && !isStandalone() ? "needs-install" : "unsupported";
  const config = await getTRPCProxyClient().notifications.webPushConfig.query();
  if (!config.enabled || !config.publicKey) return "server-off";
  const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "off";
  const reg = await registerPushServiceWorker();
  if (!reg) return "unsupported";
  const ready = await navigator.serviceWorker.ready;
  let subscription = await ready.pushManager.getSubscription();
  const key = urlBase64ToUint8Array(config.publicKey);
  if (subscription) {
    // An old subscription made with another VAPID key cannot receive our messages.
    const existing = subscription.options?.applicationServerKey;
    const same = existing ? new Uint8Array(existing).every((byte, index) => byte === key[index]) : true;
    if (!same) { await subscription.unsubscribe().catch(() => false); subscription = null; }
  }
  subscription ??= await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await getTRPCProxyClient().notifications.subscribeWebPush.mutate(subscriptionInput(subscription, locale));
  return "on";
}

export async function disableWebPush(): Promise<WebPushState> {
  const subscription = await currentSubscription().catch(() => null);
  if (subscription) {
    await getTRPCProxyClient().notifications.unsubscribeWebPush.mutate({ endpoint: subscription.endpoint }).catch(() => undefined);
    await subscription.unsubscribe().catch(() => false);
  }
  return "off";
}

/** After login: registers the worker and re-links an existing subscription to this account (no prompt). */
export async function syncWebPushSubscription(locale?: string): Promise<void> {
  if (!webPushSupported()) return;
  await registerPushServiceWorker();
  if (Notification.permission !== "granted") return;
  const subscription = await currentSubscription().catch(() => null);
  if (!subscription) return;
  await getTRPCProxyClient().notifications.subscribeWebPush.mutate(subscriptionInput(subscription, locale)).catch(() => undefined);
}
