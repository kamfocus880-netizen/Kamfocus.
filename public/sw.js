/* Kam Focus — service worker rapide (cache mobile 3G/4G + notifications push hors-app avec son réel).
 * - Assets statiques hashés & icônes : cache-first instantané.
 * - Pages HTML (navigation) : network-first avec secours cache rapide (3,5 s) sur réseau lent ou hors ligne.
 * - Notifications push : son système réel, vibration, actions rapides (Télécharger l’app, Inviter, Confirmer email). */
const ORIGIN = self.location.origin;
const STATIC_CACHE = "kamfocus-static-v2";
const SHELL_CACHE = "kamfocus-shell-v2";
const DEFAULT_ICON = "/icon-192.png";
const DEFAULT_BADGE = "/icon-192.png";
const NAV_TIMEOUT_MS = 3500;
const SEO_PAGE_PATHS = new Set(["/generateur-video-ia", "/generateur-photo-ia", "/generateur-musique-ia", "/faq", "/generateur-video-ia.html", "/generateur-photo-ia.html", "/generateur-musique-ia.html", "/faq.html"]);

self.addEventListener("install", () => { self.skipWaiting(); });
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key !== STATIC_CACHE && key !== SHELL_CACHE)
        .map((key) => caches.delete(key)),
    );
    await self.clients.claim();
  })());
});

function isCacheableStatic(url) {
  if (url.origin !== ORIGIN) return false;
  const p = url.pathname;
  if (p.startsWith("/api/") || p.startsWith("/m/") || p.startsWith("/s/") || p === "/sw.js") return false;
  if (p.startsWith("/_expo/static/")) return true;
  return /\.(?:js|css|png|jpg|jpeg|webp|svg|ico|woff2?|ttf|json)$/i.test(p);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  let url;
  try { url = new URL(req.url); } catch (_error) { return; }
  if (url.origin !== ORIGIN) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/m/") || url.pathname.startsWith("/s/") || url.pathname === "/sw.js") {
    return;
  }

  // 1. Static hashed JS/CSS/fonts/icons: Cache-First for instant mobile loading.
  if (isCacheableStatic(url)) {
    event.respondWith((async () => {
      const cache = await caches.open(STATIC_CACHE);
      const cached = await cache.match(req);
      if (cached) return cached;
      try {
        const res = await fetch(req);
        if (res && res.ok && res.type === "basic") {
          cache.put(req, res.clone()).catch(() => undefined);
        }
        return res;
      } catch (err) {
        if (cached) return cached;
        throw err;
      }
    })());
    return;
  }

  // 2. HTML navigation: Network-First with fast 3.5s fallback to cached shell on slow 3G/offline.
  if (req.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      // Pages publiques SEO (HTML statique) : jamais utilisées comme secours de l’application, et inversement.
      const isSeoPage = SEO_PAGE_PATHS.has(url.pathname.replace(/\/+$/, "") || "/");
      const cached = (await cache.match(req)) || (isSeoPage ? undefined : await cache.match("/"));
      const networkPromise = fetch(req).then((res) => {
        if (res && res.ok && res.type === "basic") {
          cache.put(req, res.clone()).catch(() => undefined);
          if (!isSeoPage) cache.put("/", res.clone()).catch(() => undefined);
        }
        return res;
      });
      if (!cached) return networkPromise;
      // En ligne : toujours la dernière version publiée (jamais une ancienne barre de navigation en cache).
      // Le cache ne sert de secours que hors ligne.
      if (self.navigator.onLine !== false) {
        try {
          return await networkPromise;
        } catch (_error) {
          return cached;
        }
      }
      const timeoutPromise = new Promise((resolve) => setTimeout(() => resolve(cached), NAV_TIMEOUT_MS));
      try {
        return await Promise.race([networkPromise, timeoutPromise]);
      } catch (_error) {
        return cached;
      }
    })());
  }
});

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
  else if (event.action === "verify-email") path = "/?action=verify-email";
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
