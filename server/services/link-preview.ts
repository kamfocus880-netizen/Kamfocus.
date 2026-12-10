import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isShortSocialLink, normalizeLinkUrl, parseSocialLink, type LinkPlatform } from "../../shared/social-links";

/**
 * Aperçu d’un lien partagé dans le fil (titre, auteur, miniature) obtenu côté serveur par oEmbed ou
 * OpenGraph. Chaque requête sortante est limitée : https seulement, adresses publiques seulement
 * (vérifiées à chaque redirection), délai et taille plafonnés. Un échec n’empêche jamais la publication.
 */
export type LinkPreview = {
  platform: LinkPlatform;
  sourceUrl: string;
  embedUrl: string | null;
  title: string | null;
  author: string | null;
  imageUrl: string | null;
};

export type FetchedFile = { url: string; contentType: string; bytes: Uint8Array };

export type PreviewDeps = {
  fetchImpl: typeof fetch;
  lookupImpl: (hostname: string) => Promise<{ address: string }[]>;
};

const defaultDeps: PreviewDeps = {
  fetchImpl: (input, init) => fetch(input, init),
  lookupImpl: (hostname) => lookup(hostname, { all: true }),
};

const BROWSER_UA = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
const CRAWLER_UA = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";

export function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const [a = 0, b = 0] = address.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || a >= 224 || (a === 198 && (b === 18 || b === 19));
  }
  if (version === 6) {
    const text = address.toLowerCase();
    if (text === "::" || text === "::1") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(text);
    if (mapped?.[1]) return isPrivateAddress(mapped[1]);
    return /^f[cd]/.test(text) || /^fe[89ab]/.test(text) || text.startsWith("ff");
  }
  return true;
}

async function assertPublicHost(url: URL, deps: PreviewDeps): Promise<void> {
  if (url.protocol !== "https:") throw new Error("https seulement");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    if (isPrivateAddress(host)) throw new Error("adresse privée");
    return;
  }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) throw new Error("adresse privée");
  const records = await deps.lookupImpl(host);
  if (records.length === 0 || records.some((record) => isPrivateAddress(record.address))) throw new Error("adresse privée");
}

/** GET sûr : suit au plus 5 redirections, contrôle chaque hôte, lit au plus `maxBytes`. */
export async function safeFetch(rawUrl: string, options: { accept?: string; userAgent?: string; maxBytes: number; timeoutMs?: number; deps?: PreviewDeps }): Promise<FetchedFile> {
  const deps = options.deps ?? defaultDeps;
  let url = new URL(rawUrl);
  const signal = AbortSignal.timeout(options.timeoutMs ?? 7_000);
  for (let hop = 0; hop <= 5; hop += 1) {
    await assertPublicHost(url, deps);
    const response = await deps.fetchImpl(url.toString(), {
      method: "GET",
      redirect: "manual",
      signal,
      headers: { "user-agent": options.userAgent ?? BROWSER_UA, accept: options.accept ?? "*/*", "accept-language": "fr,en;q=0.8" },
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => undefined);
      if (!location) throw new Error("redirection sans destination");
      url = new URL(location, url);
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`réponse ${response.status}`);
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        total += part.value.length;
        if (total > options.maxBytes) {
          // Pour une page HTML, le début suffit (balises <meta>) ; pour une image, trop gros = refus.
          if (!(response.headers.get("content-type") ?? "").includes("text/html")) throw new Error("fichier trop gros");
          chunks.push(part.value.subarray(0, part.value.length - (total - options.maxBytes)));
          await reader.cancel();
          break;
        }
        chunks.push(part.value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return { url: url.toString(), contentType: (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase(), bytes };
  }
  throw new Error("trop de redirections");
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_m, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

function clean(value: string | null | undefined, max: number): string | null {
  const text = decodeEntities(value ?? "").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

/** Lit les balises OpenGraph / Twitter / <title> d’une page HTML. */
export function parseOpenGraph(html: string, baseUrl: string): { title: string | null; image: string | null; author: string | null } {
  const meta = new Map<string, string>();
  for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = new Map<string, string>();
    for (const attr of tag[0].matchAll(/([a-zA-Z:_-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) attrs.set(attr[1]!.toLowerCase(), attr[3] ?? attr[4] ?? "");
    const key = (attrs.get("property") ?? attrs.get("name") ?? "").toLowerCase();
    const content = attrs.get("content");
    if (key && content && !meta.has(key)) meta.set(key, content);
  }
  const pageTitle = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  let image: string | null = null;
  const rawImage = meta.get("og:image:secure_url") ?? meta.get("og:image") ?? meta.get("twitter:image") ?? meta.get("twitter:image:src");
  if (rawImage) {
    try { image = new URL(decodeEntities(rawImage), baseUrl).toString(); } catch { image = null; }
  }
  return {
    title: clean(meta.get("og:title") ?? meta.get("twitter:title") ?? pageTitle, 300),
    image,
    author: clean(meta.get("og:site_name") ?? meta.get("author"), 200),
  };
}

async function oEmbed(endpoint: string, deps: PreviewDeps): Promise<{ title?: string; author_name?: string; thumbnail_url?: string; html?: string } | null> {
  try {
    const file = await safeFetch(endpoint, { accept: "application/json", maxBytes: 200_000, timeoutMs: 6_000, deps });
    return JSON.parse(new TextDecoder().decode(file.bytes));
  } catch {
    return null;
  }
}

const textOf = (file: FetchedFile) => new TextDecoder("utf-8").decode(file.bytes);

/**
 * Reconnaît le lien, suit les liens courts, puis lit titre/auteur/miniature.
 * Renvoie toujours un résultat (au pire sans titre ni image).
 */
export async function buildLinkPreview(rawUrl: string, partial: Partial<PreviewDeps> = {}): Promise<LinkPreview> {
  const deps: PreviewDeps = { ...defaultDeps, ...partial };
  const url = normalizeLinkUrl(rawUrl);
  if (!url) throw new Error("Utilisez un lien qui commence par https://.");
  let parsed = parseSocialLink(url.toString())!;

  if (parsed.needsResolve || isShortSocialLink(url)) {
    try {
      const resolved = await safeFetch(url.toString(), { accept: "text/html", userAgent: BROWSER_UA, maxBytes: 4_096, timeoutMs: 6_000, deps });
      const again = parseSocialLink(resolved.url);
      if (again && !again.needsResolve) parsed = again;
    } catch { /* lien court non résolu : on garde le lien tel quel */ }
  }

  const result: LinkPreview = { platform: parsed.platform, sourceUrl: parsed.url, embedUrl: parsed.embedUrl, title: null, author: null, imageUrl: null };
  const target = parsed.url;

  if (parsed.platform === "image") {
    result.imageUrl = target;
    return result;
  }
  if (parsed.platform === "video") return result;

  if (parsed.platform === "youtube") {
    const data = await oEmbed(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(target)}`, deps);
    result.title = clean(data?.title, 300);
    result.author = clean(data?.author_name, 200);
    const id = /embed\/([A-Za-z0-9_-]+)/.exec(parsed.embedUrl ?? "")?.[1];
    result.imageUrl = data?.thumbnail_url ?? (id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null);
    return result;
  }

  if (parsed.platform === "tiktok") {
    const data = await oEmbed(`https://www.tiktok.com/oembed?url=${encodeURIComponent(target)}`, deps);
    result.title = clean(data?.title, 300);
    result.author = clean(data?.author_name, 200);
    result.imageUrl = data?.thumbnail_url ?? null;
    if (!result.embedUrl) {
      const id = /data-video-id="(\d+)"/.exec(data?.html ?? "")?.[1];
      if (id) {
        const query = new URLSearchParams({ autoplay: "1", muted: "1", force_muted: "1", loop: "1", controls: "0", music_info: "0", description: "0", rel: "0" });
        result.embedUrl = `https://www.tiktok.com/player/v1/${id}?${query}`;
      }
    }
    // L’oEmbed de TikTok ne donne plus ni titre ni miniature : on lit la page (balises OpenGraph).
    if (!result.title || !result.imageUrl) await scrapeOpenGraph(target, parsed.platform, result, deps);
    return result;
  }

  // Instagram, Facebook, Snapchat, pages web : balises OpenGraph.
  await scrapeOpenGraph(target, parsed.platform, result, deps);
  return result;
}

async function scrapeOpenGraph(target: string, platform: LinkPlatform, result: LinkPreview, deps: PreviewDeps): Promise<void> {
  try {
    const social = platform !== "web";
    const page = await safeFetch(target, { accept: "text/html,application/xhtml+xml", userAgent: social ? CRAWLER_UA : BROWSER_UA, maxBytes: 600_000, timeoutMs: 7_000, deps });
    if (page.contentType.startsWith("image/")) {
      result.platform = "image";
      result.imageUrl = page.url;
      return;
    }
    if (page.contentType.startsWith("video/")) {
      result.platform = "video";
      result.embedUrl = page.url;
      return;
    }
    const og = parseOpenGraph(textOf(page), page.url);
    result.title = result.title ?? og.title;
    result.author = result.author ?? (platform === "web" ? og.author : null);
    result.imageUrl = result.imageUrl ?? og.image;
  } catch { /* aperçu indisponible : carte sans image */ }
}

export function extensionForImageType(contentType: string): "jpg" | "png" | "webp" | "gif" | null {
  if (contentType === "image/jpeg" || contentType === "image/jpg") return "jpg";
  if (contentType === "image/png") return "png";
  if (contentType === "image/webp") return "webp";
  if (contentType === "image/gif") return "gif";
  return null;
}

/** Télécharge la miniature (3 Mo max) pour la garder chez nous : les adresses TikTok/Instagram expirent. */
export async function fetchThumbnail(imageUrl: string, partial: Partial<PreviewDeps> = {}): Promise<{ bytes: Uint8Array; contentType: string; extension: string } | null> {
  try {
    const file = await safeFetch(imageUrl, { accept: "image/*", maxBytes: 3 * 1024 * 1024, timeoutMs: 8_000, deps: { ...defaultDeps, ...partial } });
    const extension = extensionForImageType(file.contentType);
    if (!extension || file.bytes.length < 64) return null;
    return { bytes: file.bytes, contentType: file.contentType === "image/jpg" ? "image/jpeg" : file.contentType, extension };
  } catch {
    return null;
  }
}
