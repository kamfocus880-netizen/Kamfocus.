import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { generateShareId, shareMediaType, type ResolvedShare } from "../server/services/share-links";
import { escapeHtml, renderSharePage, renderUnavailablePage, shareLocale } from "../server/services/share-page";
import { registerShareRoutes } from "../server/_core/share-routes";
import { thumbnailArgs } from "../server/services/share-thumbnail";
import { isShareId, sharePublicOrigin, shareUrl } from "../shared/share-links";
import { lookupUiTranslation } from "../lib/localization/core";

const SECRET_URL = "https://uobhydbjafycccreplkr.supabase.co/storage/v1/object/sign/media/private?token=SECRET";
const bytes = Buffer.from("0123456789abcdefghijklmnopqrstuvwxyz");

function share(kind: ResolvedShare["kind"], extra: Partial<ResolvedShare> = {}): ResolvedShare {
  const key = kind === "video" ? "kam-focus/1/p/v.mp4" : kind === "music" ? "kam-focus/1/p/m.mp3" : "kam-focus/1/p/i.png";
  return { id: "", kind, mediaKey: key, ...shareMediaType(kind, key), description: null, createdAt: new Date(), ...extra };
}

describe("identifiants et adresses de partage", () => {
  it("génère des identifiants aléatoires de 12 caractères", () => {
    const ids = new Set(Array.from({ length: 500 }, () => generateShareId()));
    expect(ids.size).toBe(500);
    for (const id of ids) expect(isShareId(id)).toBe(true);
  });
  it("refuse tout identifiant mal formé", () => {
    for (const bad of ["", "abc", "../etc/passwd", "AAAAAAAAAAAA/", "AAAAAAAAAAA!", "AAAAAAAAAAAAA", "aaaaaaaaaaa\n"]) expect(isShareId(bad)).toBe(false);
  });
  it("garde toujours l’adresse officielle kamfocus.com", () => {
    expect(shareUrl("Abcdefghij12")).toBe("https://kamfocus.com/s/Abcdefghij12");
    expect(shareUrl("Abcdefghij12", "https://kam-focus.onrender.com")).toBe("https://kamfocus.com/s/Abcdefghij12");
    expect(shareUrl("Abcdefghij12", "https://uobhydbjafycccreplkr.supabase.co")).toBe("https://kamfocus.com/s/Abcdefghij12");
    expect(sharePublicOrigin("http://kamfocus.com")).toBe("https://kamfocus.com");
    expect(sharePublicOrigin("https://exemple.org")).toBe("https://exemple.org");
  });
  it("déduit le type du fichier à partir de la clé", () => {
    expect(shareMediaType("video", "a/b.mp4")).toEqual({ contentType: "video/mp4", extension: "mp4" });
    expect(shareMediaType("music", "a/b.wav").contentType).toBe("audio/wav");
    expect(shareMediaType("image", "a/b.html")).toEqual({ contentType: "image/png", extension: "png" });
  });
});

describe("page de partage", () => {
  const base = { id: "Abcdefghij12", origin: "https://kamfocus.com", description: null, locale: "fr" as const };
  it("vidéo : balises Open Graph, Twitter, lecteur, téléchargement et invitation", () => {
    const html = renderSharePage({ ...base, kind: "video", contentType: "video/mp4" });
    for (const needle of [
      '<meta property="og:type" content="video.other">',
      '<meta property="og:title" content="Regardez cette vidéo sur Kam Focus">',
      '<meta property="og:image" content="https://kamfocus.com/s/Abcdefghij12/poster.jpg">',
      '<meta property="og:video" content="https://kamfocus.com/s/Abcdefghij12/media">',
      '<meta property="og:video:secure_url" content="https://kamfocus.com/s/Abcdefghij12/media">',
      '<meta property="og:video:type" content="video/mp4">',
      '<meta property="og:url" content="https://kamfocus.com/s/Abcdefghij12">',
      '<meta name="twitter:card" content="summary_large_image">',
      '<meta name="twitter:image" content="https://kamfocus.com/s/Abcdefghij12/poster.jpg">',
      "<video controls",
      "data-play",
      "/s/Abcdefghij12/media?download=1",
      "Télécharger",
      "Créer le vôtre sur Kam Focus",
    ]) expect(html).toContain(needle);
    expect(html).not.toContain("supabase");
  });
  it("photo et musique ont leur propre type et aucune balise vidéo en trop", () => {
    const photo = renderSharePage({ ...base, kind: "image", contentType: "image/png" });
    expect(photo).toContain('<img src="https://kamfocus.com/s/Abcdefghij12/media"');
    expect(photo).not.toContain("og:video");
    const music = renderSharePage({ ...base, kind: "music", contentType: "audio/mpeg" });
    expect(music).toContain('<meta property="og:type" content="music.song">');
    expect(music).toContain('<meta property="og:audio" content="https://kamfocus.com/s/Abcdefghij12/media">');
    expect(music).toContain("<audio controls");
  });
  it("échappe le texte d’une publication", () => {
    const html = renderSharePage({ ...base, kind: "image", contentType: "image/png", description: '"><script>alert(1)</script>' });
    expect(html).not.toContain("<script>alert(1)");
    expect(escapeHtml("<a href=\"x\">&'</a>")).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
  });
  it("suit la langue : arabe de droite à gauche, anglais, bengali, français par défaut", () => {
    expect(renderSharePage({ ...base, kind: "video", contentType: "video/mp4", locale: "ar" })).toContain('<html lang="ar" dir="rtl">');
    expect(renderSharePage({ ...base, kind: "video", contentType: "video/mp4", locale: "en" })).toContain("Watch this video on Kam Focus");
    expect(renderUnavailablePage("bn")).toContain('lang="bn"');
    expect(shareLocale(undefined, "en-GB,en;q=0.9")).toBe("en");
    expect(shareLocale(undefined, "de-DE")).toBe("fr");
    expect(shareLocale("ar", "en")).toBe("ar");
    expect(shareLocale(undefined, undefined)).toBe("fr");
  });
  it("tous les textes de la page sont traduits", () => {
    for (const text of [
      "Regardez cette vidéo sur Kam Focus", "Regardez cette photo sur Kam Focus", "Écoutez cette musique sur Kam Focus",
      "Créez vos photos, vidéos et musiques avec Kam Focus.", "Lire", "Télécharger", "Créer le vôtre sur Kam Focus",
      "Ce lien de partage n’est plus disponible.",
    ]) for (const locale of ["en", "ar", "bn"] as const) expect(lookupUiTranslation(text, locale), `${locale}: ${text}`).toBeDefined();
  });
});

describe("routes /s/<id>", () => {
  let server: Server;
  let origin: string;
  const calls: { url: string; range?: string }[] = [];
  const shares: Record<string, ResolvedShare> = {
    AAAAAAAAAAAA: { ...share("video"), id: "AAAAAAAAAAAA" },
    BBBBBBBBBBBB: { ...share("image", { description: "Bonjour" }), id: "BBBBBBBBBBBB" },
    CCCCCCCCCCCC: { ...share("music"), id: "CCCCCCCCCCCC" },
  };
  beforeAll(async () => {
    const app = express();
    registerShareRoutes(app, {
      resolve: async (id) => shares[id] ?? null,
      signedUrl: async () => SECRET_URL,
      origin: () => "https://kamfocus.com",
      thumbnail: async () => Buffer.from("jpeg"),
      fetchImpl: (async (_url: string, init?: RequestInit) => {
        const range = (init?.headers as Record<string, string> | undefined)?.Range;
        calls.push({ url: String(_url), range });
        const match = range ? /bytes=(\d+)-(\d*)/.exec(range) : null;
        if (match) {
          const start = Number(match[1]);
          if (start >= bytes.length) return new Response(null, { status: 416, headers: { "content-range": `bytes */${bytes.length}` } });
          const end = match[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1;
          return new Response(bytes.subarray(start, end + 1), { status: 206, headers: { "content-length": String(end - start + 1), "content-range": `bytes ${start}-${end}/${bytes.length}` } });
        }
        return new Response(bytes, { status: 200, headers: { "content-length": String(bytes.length) } });
      }) as unknown as typeof fetch,
    });
    server = await new Promise<Server>((resolve) => { const listener = app.listen(0, "127.0.0.1", () => resolve(listener)); });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("adresse");
    origin = `http://127.0.0.1:${address.port}`;
  });
  afterAll(async () => { await new Promise<void>((resolve) => server.close(() => resolve())); });

  it("répond à un robot WhatsApp ou Facebook avec les balises d’aperçu", async () => {
    for (const agent of ["WhatsApp/2.23.20 A", "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"]) {
      const response = await fetch(`${origin}/s/AAAAAAAAAAAA`, { headers: { "user-agent": agent } });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
      const html = await response.text();
      expect(html).toContain('property="og:video" content="https://kamfocus.com/s/AAAAAAAAAAAA/media"');
      expect(html).toContain('property="og:image" content="https://kamfocus.com/s/AAAAAAAAAAAA/poster.jpg"');
      expect(html).not.toContain("supabase");
      expect(html).not.toContain("token=");
    }
  });
  it("renvoie 404 pour un lien inconnu ou mal formé, sans rien révéler", async () => {
    for (const path of ["/s/ZZZZZZZZZZZZ", "/s/short", "/s/..%2f..%2fetc", "/s/AAAAAAAAAAAA/../x"]) {
      const response = await fetch(`${origin}${path}`);
      expect([404]).toContain(response.status);
    }
    for (const path of ["/s/ZZZZZZZZZZZZ/media", "/s/ZZZZZZZZZZZZ/poster.jpg"]) expect((await fetch(`${origin}${path}`)).status).toBe(404);
    expect(await (await fetch(`${origin}/s/ZZZZZZZZZZZZ`)).text()).toContain("n’est plus disponible");
  });
  it("sert le fichier lui-même (pas de redirection vers le stockage)", async () => {
    const response = await fetch(`${origin}/s/AAAAAAAAAAAA/media`, { redirect: "manual" });
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("content-type")).toBe("video/mp4");
    expect(response.headers.get("accept-ranges")).toBe("bytes");
    expect(response.headers.get("content-disposition")).toBe("inline");
    expect(Buffer.from(await response.arrayBuffer()).equals(bytes)).toBe(true);
  });
  it("prend en charge Range (lecture et avance rapide)", async () => {
    const response = await fetch(`${origin}/s/AAAAAAAAAAAA/media`, { headers: { range: "bytes=5-9" } });
    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe(`bytes 5-9/${bytes.length}`);
    expect(await response.text()).toBe("56789");
    expect(calls.at(-1)?.range).toBe("bytes=5-9");
    const outside = await fetch(`${origin}/s/AAAAAAAAAAAA/media`, { headers: { range: "bytes=999-" } });
    expect(outside.status).toBe(416);
    const forged = await fetch(`${origin}/s/AAAAAAAAAAAA/media`, { headers: { range: "bytes=0-1;evil" } });
    expect(forged.status).toBe(200);
  });
  it("télécharge en pièce jointe avec un nom propre", async () => {
    const response = await fetch(`${origin}/s/BBBBBBBBBBBB/media?download=1`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("content-disposition")).toContain('attachment; filename="kam-focus-image-BBBBBBBBBBBB.png"');
  });
  it("répond aussi à HEAD", async () => {
    const response = await fetch(`${origin}/s/CCCCCCCCCCCC/media`, { method: "HEAD" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("audio/mpeg");
    expect(response.headers.get("content-length")).toBe(String(bytes.length));
  });
  it("sert la miniature et le script du lecteur", async () => {
    const poster = await fetch(`${origin}/s/AAAAAAAAAAAA/poster.jpg`);
    expect(poster.headers.get("content-type")).toBe("image/jpeg");
    expect(await poster.text()).toBe("jpeg");
    const script = await fetch(`${origin}/share-player.js`);
    expect(script.headers.get("content-type")).toContain("javascript");
  });
});

describe("miniature", () => {
  it("n’autorise que https pour ffmpeg", () => {
    const args = thumbnailArgs("video", "https://exemple/x.mp4");
    expect(args).toContain("-protocol_whitelist");
    expect(args[args.indexOf("-protocol_whitelist") + 1]).toBe("https,tls,tcp,crypto");
    expect(args).toContain("-ss");
    expect(thumbnailArgs("image", "https://exemple/x.png")).not.toContain("-ss");
  });
});
