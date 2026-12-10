/**
 * Détection des navigateurs intégrés (WhatsApp, Facebook, Instagram…). Google bloque la connexion
 * OAuth dans ces fenêtres (erreur « disallowed_useragent ») et les Passkeys y sont peu fiables.
 * Code pur, sans dépendance : testé dans tests/in-app-browser.test.ts.
 */
export type InAppBrowserKind =
  | "whatsapp" | "facebook" | "instagram" | "messenger" | "tiktok" | "snapchat"
  | "linkedin" | "line" | "twitter" | "telegram" | "webview";

export type BrowserEnvironment = {
  inApp: boolean;
  kind: InAppBrowserKind | null;
  ios: boolean;
  android: boolean;
};

const KNOWN: Array<[InAppBrowserKind, RegExp]> = [
  ["messenger", /\bFB_IAB\/MESSENGER|MessengerForiOS|MessengerLite|\bOrca-Android|\bFBAN\/Messenger/i],
  ["facebook", /\bFBAN\b|\bFBAV\b|\bFB_IAB\b|\bFBIOS\b|\bFB4A\b|\bFBSV\b/i],
  ["instagram", /\bInstagram\b/i],
  ["tiktok", /\bmusical_ly\b|\bBytedanceWebview\b|\bTikTok\b|\bTT[Ww]ebView\b|\bBytedance\b/i],
  ["snapchat", /\bSnapchat\b/i],
  ["linkedin", /\bLinkedInApp\b/i],
  ["line", /\bLine\/\d/i],
  ["twitter", /\bTwitter(?:Android|iPhone)?\b/i],
  ["telegram", /\bTelegram(?:Bot)?\b/i],
  ["whatsapp", /\bWhatsApp\b/i],
];

export function detectBrowserEnvironment(userAgent: string | null | undefined): BrowserEnvironment {
  const ua = typeof userAgent === "string" ? userAgent.slice(0, 600) : "";
  const ios = /\b(iPhone|iPad|iPod)\b/.test(ua) || (/\bMacintosh\b/.test(ua) && /\bMobile\//.test(ua));
  const android = /\bAndroid\b/i.test(ua);
  for (const [kind, pattern] of KNOWN) {
    if (pattern.test(ua)) return { inApp: true, kind, ios, android };
  }
  // WebView iOS générique : moteur WebKit mais sans le jeton « Safari/ » (Safari, Chrome, Firefox et Edge l’ont tous).
  if (ios && /\bAppleWebKit\b/.test(ua) && !/\bSafari\//.test(ua)) return { inApp: true, kind: "webview", ios, android };
  // WebView Android générique : jeton « ; wv) » ou « Version/x.x Chrome/… Mobile » sans Safari.
  if (android && /;\s*wv\)/i.test(ua)) return { inApp: true, kind: "webview", ios, android };
  return { inApp: false, kind: null, ios, android };
}

/** Lien intent:// qui ouvre la page dans Chrome sur Android. Renvoie null si l’URL n’est pas en https. */
export function androidChromeIntentUrl(pageUrl: string): string | null {
  let url: URL;
  try { url = new URL(pageUrl); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url.toString())};end`;
}

/** L’adresse canonique à copier : toujours l’origine publique, page de connexion. */
export function canonicalLoginUrl(origin: string | null | undefined): string {
  const fallback = "https://kamfocus.com";
  let base = fallback;
  try {
    const url = new URL(origin || fallback);
    if (url.protocol === "https:" && !/(^|\.)onrender\.com$/i.test(url.hostname) && !/^www\./i.test(url.hostname)) base = url.origin;
  } catch { /* garde l’adresse par défaut */ }
  return `${base}/login`;
}
