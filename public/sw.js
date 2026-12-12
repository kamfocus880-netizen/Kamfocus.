/* Kam Focus — service worker des notifications push hors de l’application.
 * Pas de cache hors ligne : il affiche seulement les notifications et ouvre la bonne page au toucher. */
const ORIGIN = self.location.origin;
const DEFAULT_ICON = "/apple-touch-icon.png";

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

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_error) {
    data = { body: event.data ? event.data.text() : "" };
  }
  const title = typeof data.title === "string" && data.title ? data.title : "Kam Focus";
  const options = {
    body: typeof data.body === "string" ? data.body : "",
    icon: sameOriginPath(data.icon || DEFAULT_ICON),
    tag: typeof data.tag === "string" && data.tag ? data.tag : undefined,
    renotify: Boolean(data.tag),
    lang: typeof data.lang === "string" ? data.lang : "fr",
    dir: data.lang === "ar" ? "rtl" : "auto",
    timestamp: Date.now(),
    data: { url: sameOriginPath(data.url) },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/", ORIGIN).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin !== ORIGIN) continue;
      try {
        const focused = await client.focus();
        if (focused && "navigate" in focused && focused.url !== target) await focused.navigate(target);
        return;
      } catch (_error) {
        // Fenêtre inutilisable : on en ouvre une nouvelle.
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});
