/**
 * Liens partagés dans le fil : reconnaissance de la plateforme (YouTube, TikTok, Instagram, Facebook,
 * Snapchat) et adresse de lecture intégrée. Code pur, utilisé par le serveur (à la publication) et par
 * l’application (pour contrôler l’adresse avant de l’afficher dans un cadre).
 */
export const SOCIAL_PLATFORMS = ["youtube", "tiktok", "instagram", "facebook", "snapchat"] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];
/** `image` et `video` : fichier direct ; `web` : page quelconque (carte avec aperçu). */
export type LinkPlatform = SocialPlatform | "image" | "video" | "web";

export const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram: "Instagram",
  facebook: "Facebook",
  snapchat: "Snapchat",
};

export type ParsedSocialLink = {
  platform: LinkPlatform;
  /** Adresse https nettoyée (sans mot de passe). */
  url: string;
  /** Adresse du lecteur intégré, ou null quand la plateforme ne permet pas l’intégration. */
  embedUrl: string | null;
  /** Largeur / hauteur du lecteur. */
  aspect: number;
  /** Vrai si la plateforme lance la lecture muette toute seule dans le cadre. */
  autoplay: boolean;
  /** Vrai pour un lien court (vm.tiktok.com, fb.watch…) à suivre côté serveur avant d’intégrer. */
  needsResolve: boolean;
};

const IMAGE_EXTENSION = /\.(?:jpe?g|png|webp|gif|avif)$/i;
const VIDEO_EXTENSION = /\.(?:mp4|webm|mov|m4v)$/i;

function hostIs(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function youtubeId(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  const valid = (value: string | null | undefined) => (value && /^[A-Za-z0-9_-]{6,20}$/.test(value) ? value : null);
  if (host === "youtu.be") return valid(url.pathname.split("/")[1]);
  if (!hostIs(host, "youtube.com") && !hostIs(host, "youtube-nocookie.com")) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (["shorts", "embed", "live", "v"].includes(parts[0] ?? "")) return valid(parts[1]);
  if (parts[0] === "watch") return valid(url.searchParams.get("v"));
  return null;
}

function tiktokId(url: URL): string | null {
  const match = /\/(?:video|photo|v)\/(\d{8,25})(?:\/|$)/.exec(url.pathname);
  if (match) return match[1] ?? null;
  const player = /^\/(?:player\/v1|embed(?:\/v2)?)\/(\d{8,25})/.exec(url.pathname);
  return player?.[1] ?? null;
}

function instagramCode(url: URL): { type: "p" | "reel" | "tv"; code: string } | null {
  const parts = url.pathname.split("/").filter(Boolean);
  // /<utilisateur>/reel/<code> ou /reel/<code>
  const at = parts.findIndex((part) => ["p", "reel", "reels", "tv"].includes(part));
  if (at === -1) return null;
  const code = parts[at + 1];
  if (!code || !/^[A-Za-z0-9_-]{5,20}$/.test(code)) return null;
  const kind = parts[at] === "reels" ? "reel" : (parts[at] as "p" | "reel" | "tv");
  return { type: kind, code };
}

function facebookIsVideo(url: URL): boolean {
  const path = url.pathname.toLowerCase();
  return /\/(videos?|reels?|watch)(\/|$)/.test(path) || /^\/share\/[vr]\//.test(path) || url.searchParams.has("v") && path.startsWith("/watch");
}

const SHORT_HOSTS: [string, string][] = [
  ["vm.tiktok.com", "tiktok"], ["vt.tiktok.com", "tiktok"], ["fb.watch", "facebook"], ["fb.me", "facebook"],
];

export function isShortSocialLink(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (SHORT_HOSTS.some(([short]) => host === short)) return true;
  if (hostIs(host, "tiktok.com") && /^\/t\/[A-Za-z0-9]+/.test(url.pathname)) return true;
  if (hostIs(host, "facebook.com") && /^\/share\/(?:[vrp]\/)?[A-Za-z0-9]+/.test(url.pathname)) return true;
  if (host === "t.snapchat.com") return true;
  if (hostIs(host, "snapchat.com") && /^\/t\/[A-Za-z0-9_-]+/.test(url.pathname)) return true;
  if (hostIs(host, "instagram.com") && /^\/share\/(?:(?:p|reel)\/)?[A-Za-z0-9_-]+/.test(url.pathname)) return true;
  return false;
}

/** Nettoie l’adresse saisie : https obligatoire, pas d’identifiants, pas de fragment. */
export function normalizeLinkUrl(raw: string): URL | null {
  const text = raw.trim();
  if (!text || text.length > 2048) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

export function parseSocialLink(raw: string): ParsedSocialLink | null {
  const url = normalizeLinkUrl(raw);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  const base = { url: url.toString(), embedUrl: null, aspect: 16 / 9, autoplay: false, needsResolve: false } as const;

  const youtube = youtubeId(url);
  if (youtube) {
    const isShort = url.pathname.startsWith("/shorts/");
    const query = new URLSearchParams({ autoplay: "1", mute: "1", playsinline: "1", loop: "1", playlist: youtube, controls: "0", modestbranding: "1", rel: "0" });
    return { ...base, platform: "youtube", embedUrl: `https://www.youtube-nocookie.com/embed/${youtube}?${query}`, aspect: isShort ? 9 / 16 : 16 / 9, autoplay: true };
  }
  if (hostIs(host, "youtube.com") || host === "youtu.be") return { ...base, platform: "web" };

  if (hostIs(host, "tiktok.com") || host === "vm.tiktok.com" || host === "vt.tiktok.com") {
    const id = tiktokId(url);
    if (id) {
      const query = new URLSearchParams({ autoplay: "1", muted: "1", force_muted: "1", loop: "1", controls: "0", music_info: "0", description: "0", rel: "0" });
      return { ...base, platform: "tiktok", embedUrl: `https://www.tiktok.com/player/v1/${id}?${query}`, aspect: 9 / 16, autoplay: true };
    }
    return { ...base, platform: "tiktok", aspect: 9 / 16, needsResolve: isShortSocialLink(url) };
  }

  if (hostIs(host, "instagram.com") || host === "instagr.am") {
    const post = instagramCode(url);
    if (post) return { ...base, platform: "instagram", embedUrl: `https://www.instagram.com/${post.type}/${post.code}/embed/`, aspect: 4 / 5 };
    return { ...base, platform: "instagram", aspect: 4 / 5, needsResolve: isShortSocialLink(url) };
  }

  if (hostIs(host, "facebook.com") || host === "fb.watch" || host === "fb.me" || hostIs(host, "fb.com")) {
    if (isShortSocialLink(url)) return { ...base, platform: "facebook", needsResolve: true };
    const target = url.toString();
    if (facebookIsVideo(url)) {
      const query = new URLSearchParams({ href: target, show_text: "false", autoplay: "true", mute: "true", allowfullscreen: "false", width: "560" });
      return { ...base, platform: "facebook", embedUrl: `https://www.facebook.com/plugins/video.php?${query}`, aspect: 16 / 9, autoplay: true };
    }
    const query = new URLSearchParams({ href: target, show_text: "true", width: "500" });
    return { ...base, platform: "facebook", embedUrl: `https://www.facebook.com/plugins/post.php?${query}`, aspect: 4 / 5 };
  }

  if (hostIs(host, "snapchat.com")) {
    if (isShortSocialLink(url)) return { ...base, platform: "snapchat", aspect: 416 / 692, needsResolve: true };
    const path = url.pathname.replace(/\/+$/, "");
    // Pages /embed de Snapchat : Spotlight (lecture muette automatique), Lens et Stories à la une.
    // Les profils (/add/<nom>, /@<nom>) n’ont pas de page d’intégration : carte avec lien.
    const spotlight = /^\/(?:@[^/]+\/)?spotlight\/([A-Za-z0-9_-]+)$/.exec(path);
    if (spotlight) return { ...base, platform: "snapchat", embedUrl: `https://www.snapchat.com/spotlight/${spotlight[1]}/embed`, aspect: 416 / 692, autoplay: true };
    if (/^\/lens\/[A-Za-z0-9_-]+$/.test(path) || /^\/@[^/]+\/highlight\/[A-Za-z0-9_-]+$/.test(path)) {
      return { ...base, platform: "snapchat", embedUrl: `https://www.snapchat.com${path}/embed`, aspect: 416 / 692 };
    }
    return { ...base, platform: "snapchat", aspect: 416 / 692 };
  }

  if (IMAGE_EXTENSION.test(url.pathname)) return { ...base, platform: "image", aspect: 4 / 3 };
  if (VIDEO_EXTENSION.test(url.pathname)) return { ...base, platform: "video", embedUrl: url.toString(), autoplay: true };
  return { ...base, platform: "web" };
}

const EMBED_HOSTS = ["youtube-nocookie.com", "youtube.com", "tiktok.com", "instagram.com", "facebook.com", "snapchat.com"];

/** L’application n’affiche dans un cadre que des adresses de lecteur de ces plateformes (https). */
export function isAllowedEmbedUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    if (!EMBED_HOSTS.some((domain) => hostIs(host, domain))) return false;
    return /^\/(embed\/|player\/v1\/|plugins\/|(p|reel|tv)\/[^/]+\/embed|.*\/embed\/?$)/.test(url.pathname);
  } catch {
    return false;
  }
}

export function isSocialPlatform(value: string | null | undefined): value is SocialPlatform {
  return (SOCIAL_PLATFORMS as readonly string[]).includes(value ?? "");
}

/** Nom lisible pour « Ouvrir sur … ». */
export function linkPlatformLabel(platform: string | null | undefined): string | null {
  return isSocialPlatform(platform) ? PLATFORM_LABELS[platform] : null;
}
