import { isRtlLocale, resolveAppLocale, translateUiText, type AppLocale } from "../../lib/localization/core";
import { SHARE_PATH_PREFIX, type ShareKind } from "../../shared/share-links";

/**
 * Page de partage publique (https://kamfocus.com/s/<id>) : balises Open Graph et Twitter pour l’aperçu dans
 * WhatsApp, Facebook, etc., lecteur, bouton Télécharger et invitation « Créer le vôtre ». Page HTML autonome
 * (sans l’application) ; le texte suit la langue du navigateur (français, anglais, arabe, bengali).
 */
export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]!);
}

export function shareLocale(query: unknown, acceptLanguage: string | undefined): AppLocale {
  if (typeof query === "string" && /^(fr|en|ar|bn)$/i.test(query)) return resolveAppLocale(query);
  for (const part of (acceptLanguage ?? "").split(",")) {
    const code = part.split(";")[0]?.trim().toLowerCase().split("-")[0];
    if (code === "fr" || code === "en" || code === "ar" || code === "bn") return code;
  }
  return "fr";
}

function titleFor(kind: ShareKind, locale: AppLocale): string {
  return translateUiText(kind === "video" ? "Regardez cette vidéo sur Kam Focus" : kind === "music" ? "Écoutez cette musique sur Kam Focus" : "Regardez cette photo sur Kam Focus", locale);
}

export type SharePageInput = {
  id: string;
  kind: ShareKind;
  contentType: string;
  description: string | null;
  origin: string;
  locale: AppLocale;
};

const STYLE = `
:root{color-scheme:dark}*{box-sizing:border-box}
body{margin:0;min-height:100vh;background:#08090D;color:#F8F6F1;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans","Noto Sans Arabic","Noto Sans Bengali",sans-serif;display:flex;flex-direction:column;align-items:center}
header{width:100%;max-width:560px;padding:16px 18px 6px;font-weight:800;letter-spacing:.4px;color:#F3D37A;font-size:18px;letter-spacing:1.2px}
main{width:100%;max-width:560px;padding:8px 18px 28px;display:flex;flex-direction:column;gap:14px}
h1{font-size:20px;line-height:1.3;margin:6px 0 0}
p{margin:0;line-height:1.5;color:#A7AEBC;overflow-wrap:anywhere}
.stage{position:relative;border-radius:18px;overflow:hidden;background:#05060A;display:flex;align-items:center;justify-content:center;min-height:200px}
.stage video,.stage img{display:block;width:100%;max-height:72vh;object-fit:contain;background:#05060A}
.stage audio{width:100%;padding:12px;background:#0F1118}
.music{background:linear-gradient(135deg,#161924,#3A2F14);flex-direction:column;padding-top:0}
.music img{max-height:300px}
.play{position:absolute;inset:0;margin:auto;width:76px;height:76px;border:0;border-radius:50%;background:rgba(212,175,55,.95);color:#0B0B0F;font-size:0;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 6px 24px rgba(0,0,0,.35)}
.play::before{content:"";margin-inline-start:6px;border-style:solid;border-width:15px 0 15px 25px;border-color:transparent transparent transparent #0B0B0F}
[dir=rtl] .play::before{margin-inline-start:0;margin-inline-end:6px}
.play[hidden]{display:none}
.actions{display:flex;flex-direction:column;gap:10px}
.btn{display:flex;align-items:center;justify-content:center;min-height:52px;padding:12px 18px;border-radius:15px;font-size:16px;font-weight:800;text-decoration:none;text-align:center;border:1px solid rgba(212,175,55,.28)}
.btn.primary{background:linear-gradient(135deg,#F3D37A,#D4AF37 55%,#B88928);border-color:#D4AF37;color:#0B0B0F}
.btn.secondary{background:#161924;color:#F3D37A}
.notfound{text-align:center;padding:48px 8px}
`.replace(/\n/g, "");

function layout(locale: AppLocale, head: string, body: string): string {
  const dir = isRtlLocale(locale) ? "rtl" : "ltr";
  return `<!doctype html><html lang="${locale}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="theme-color" content="#08090D"><link rel="icon" href="/favicon.ico">${head}<style>${STYLE}</style></head><body><header>Kam Focus</header>${body}<script src="/share-player.js" defer></script></body></html>`;
}

export function renderSharePage(input: SharePageInput): string {
  const { id, kind, contentType, locale, origin } = input;
  const base = `${origin}${SHARE_PATH_PREFIX}${id}`;
  const mediaUrl = `${base}/media`;
  const posterUrl = `${base}/poster.jpg`;
  const title = titleFor(kind, locale);
  const description = (input.description ? input.description.replace(/\s+/g, " ").slice(0, 200) : translateUiText("Créez vos photos, vidéos et musiques avec Kam Focus.", locale));
  const e = escapeHtml;
  const tags = [
    `<title>${e(title)} — Kam Focus</title>`,
    `<meta name="description" content="${e(description)}">`,
    `<link rel="canonical" href="${e(base)}">`,
    `<meta property="og:site_name" content="Kam Focus">`,
    `<meta property="og:title" content="${e(title)}">`,
    `<meta property="og:description" content="${e(description)}">`,
    `<meta property="og:url" content="${e(base)}">`,
    `<meta property="og:type" content="${kind === "video" ? "video.other" : kind === "music" ? "music.song" : "website"}">`,
    `<meta property="og:image" content="${e(posterUrl)}">`,
    `<meta property="og:image:secure_url" content="${e(posterUrl)}">`,
    `<meta property="og:image:type" content="image/jpeg">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${e(title)}">`,
    `<meta name="twitter:description" content="${e(description)}">`,
    `<meta name="twitter:image" content="${e(posterUrl)}">`,
  ];
  if (kind === "video") {
    tags.push(
      `<meta property="og:video" content="${e(mediaUrl)}">`,
      `<meta property="og:video:url" content="${e(mediaUrl)}">`,
      `<meta property="og:video:secure_url" content="${e(mediaUrl)}">`,
      `<meta property="og:video:type" content="${e(contentType)}">`,
    );
  } else if (kind === "music") {
    tags.push(
      `<meta property="og:audio" content="${e(mediaUrl)}">`,
      `<meta property="og:audio:secure_url" content="${e(mediaUrl)}">`,
      `<meta property="og:audio:type" content="${e(contentType)}">`,
    );
  }
  const play = translateUiText("Lire", locale);
  const stage = kind === "video"
    ? `<div class="stage" data-stage><video controls playsinline preload="metadata" poster="${e(posterUrl)}" src="${e(mediaUrl)}"></video><button class="play" type="button" data-play aria-label="${e(play)}">${e(play)}</button></div>`
    : kind === "music"
      ? `<div class="stage music" data-stage><img src="${e(posterUrl)}" alt="Kam Focus"><audio controls preload="metadata" src="${e(mediaUrl)}"></audio></div>`
      : `<div class="stage"><img src="${e(mediaUrl)}" alt="${e(title)}"></div>`;
  const body = `<main><h1>${e(title)}</h1>${input.description ? `<p>${e(description)}</p>` : ""}${stage}<div class="actions"><a class="btn secondary" href="${e(`${SHARE_PATH_PREFIX}${id}/media?download=1`)}" download>${e(translateUiText("Télécharger", locale))}</a><a class="btn primary" href="/?utm_source=share&amp;utm_medium=link">${e(translateUiText("Créer le vôtre sur Kam Focus", locale))}</a></div></main>`;
  return layout(locale, tags.join(""), body);
}

export function renderUnavailablePage(locale: AppLocale): string {
  const message = translateUiText("Ce lien de partage n’est plus disponible.", locale);
  const body = `<main class="notfound"><h1>${escapeHtml(message)}</h1><div class="actions"><a class="btn primary" href="/">${escapeHtml(translateUiText("Créer le vôtre sur Kam Focus", locale))}</a></div></main>`;
  return layout(locale, `<title>Kam Focus</title>`, body);
}

/** Script de la page de partage : le bouton ▶ lance la lecture et disparaît. Les commandes natives restent disponibles. */
export const SHARE_PLAYER_SCRIPT = `(function(){var s=document.querySelector('[data-stage]');if(!s)return;var m=s.querySelector('video,audio');var b=s.querySelector('[data-play]');if(!m||!b)return;b.addEventListener('click',function(){var p=m.play();if(p&&p.catch)p.catch(function(){m.setAttribute('controls','')});});m.addEventListener('play',function(){b.hidden=true;});m.addEventListener('pause',function(){if(!m.ended)return;b.hidden=false;});m.addEventListener('ended',function(){b.hidden=false;});})();`;
