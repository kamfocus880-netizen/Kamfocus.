/* Kam Focus — service worker des notifications push hors de l’application.
 * Notifications avec son système réel, vibration, actions rapides (Télécharger l’app / Inviter des amis)
 * et réabonnement automatique lors d’une rotation navigateur. */
const ORIGIN = self.location.origin;
const DEFAULT_ICON = "/icon-192.png";
const DEFAULT_BADGE = "/icon-192.png";

self.addEventListener("install", () => { self.skipWaiting(); });
self.addEventListener("activate", (event) => { event.waitUntil(self.clients.claim()); });

function sameOriginPath(raw) {
  try {
    const url = new URL(raw || "/", ORIGIN);
    return url.origin === ORIGIN ? url.pathname + url.search : "/";
  } catch (_error) {
    return "/";
  }
}

function normalizeActions(raw) {
  if (!Array.isArray(raw)) return undefined;
  const cleaned = raw
    .filter((item) => item && typeof item.action === "string" && typeof item.title === "string")
    .slice(0, 2)
    .map((item) => ({ action: item.action.slice(0, 40), title: item.title.slice(0, 40) }));
  return cleaned.length > 0 ? cleaned : undefined;
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_error) {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = typeof data.title === "string" && data.title ? data.title : "Kam Focus";
  const actions = normalizeActions(data.actions);
  const options = {
    body: typeof data.body === "string" ? data.body : "",
    icon: sameOriginPath(data.icon || DEFAULT_ICON),
    badge: sameOriginPath(data.badge || DEFAULT_BADGE),
    tag: typeof data.tag === "string" && data.tag ? data.tag : "kamfocus-alert",
    renotify: true,
    silent: false,
    vibrate: [200, 100, 200],
    requireInteraction: false,
    lang: typeof data.lang === "string" ? data.lang : "fr",
    dir: data.lang === "ar" ? "rtl" : "auto",
    timestamp: Date.now(),
    ...(actions ? { actions } : {}),
    data: {
      url: sameOriginPath(data.url),
      ...(data.data && typeof data.data === "object" ? data.data : {}),
    },
  };
  event.waitUntil((async () => {
    await self.registration.showNotification(title, options);
    // Notify open Kam Focus tabs so they can play the real in-app notification chime.
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin !== ORIGIN) continue;
      try {
        client.postMessage({ type: "kamfocus:push-received", title, body: options.body, url: options.data.url });
      } catch (_error) { /* ignore */ }
    }
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let path = (event.notification.data && event.notification.data.url) || "/";
  if (event.action === "download-app") path = "/?action=download-app";
  else if (event.action === "invite") path = "/?action=invite";
  const target = new URL(sameOriginPath(path), ORIGIN).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin !== ORIGIN) continue;
      try {
        const focused = await client.focus();
        if (focused && "navigate" in focused) {
          await focused.navigate(target);
        }
        return;
      } catch (_error) {
        // Fenêtre inutilisable : on en ouvre une nouvelle.
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});

function urlBase64ToUint8Array(value) {
  const padded = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/* Automatic re-subscription when the browser rotates push credentials so notifications never turn off on their own. */
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil((async () => {
    try {
      let key = event.oldSubscription && event.oldSubscription.options
        ? event.oldSubscription.options.applicationServerKey
        : null;
      if (!key) {
        const resp = await fetch("/api/push/public-key");
        if (resp.ok) {
          const cfg = await resp.json();
          if (cfg && cfg.enabled && cfg.publicKey) key = urlBase64ToUint8Array(cfg.publicKey);
        }
      }
      if (!key) return;
      await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    } catch (_error) {
      // Next app open will also re-sync automatically.
    }
  })());
});
