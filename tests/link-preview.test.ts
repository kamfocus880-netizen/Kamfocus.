import { describe, expect, it, vi } from "vitest";
import { buildLinkPreview, isPrivateAddress, parseOpenGraph, safeFetch, fetchThumbnail } from "../server/services/link-preview";

const publicLookup = async () => [{ address: "93.184.216.34" }];

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}
function htmlResponse(html: string, status = 200) {
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}

describe("aperçu des liens du fil", () => {
  it("bloque les adresses privées (SSRF)", async () => {
    for (const address of ["127.0.0.1", "10.0.0.5", "192.168.1.1", "172.16.0.1", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1", "100.64.0.1"]) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
    expect(isPrivateAddress("93.184.216.34")).toBe(false);
    const fetchImpl = vi.fn();
    await expect(safeFetch("https://interne.example/", { maxBytes: 100, deps: { fetchImpl: fetchImpl as never, lookupImpl: async () => [{ address: "10.0.0.8" }] } })).rejects.toThrow();
    await expect(safeFetch("http://exemple.com/", { maxBytes: 100, deps: { fetchImpl: fetchImpl as never, lookupImpl: publicLookup } })).rejects.toThrow();
    await expect(safeFetch("https://localhost/", { maxBytes: 100, deps: { fetchImpl: fetchImpl as never, lookupImpl: publicLookup } })).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("contrôle chaque redirection", async () => {
    const fetchImpl = vi.fn(async (url: string) => url.startsWith("https://exemple.com")
      ? new Response(null, { status: 302, headers: { location: "https://metadata.internal/latest" } })
      : htmlResponse("secret"));
    await expect(safeFetch("https://exemple.com/", { maxBytes: 1000, deps: { fetchImpl: fetchImpl as never, lookupImpl: publicLookup } })).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("YouTube : titre, auteur et miniature par oEmbed", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      expect(url).toContain("youtube.com/oembed");
      return jsonResponse({ title: "Ma vidéo", author_name: "Kam Focus", thumbnail_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg" });
    });
    const preview = await buildLinkPreview("https://youtu.be/dQw4w9WgXcQ", { fetchImpl: fetchImpl as never, lookupImpl: publicLookup });
    expect(preview).toMatchObject({ platform: "youtube", title: "Ma vidéo", author: "Kam Focus", imageUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg" });
    expect(preview.embedUrl).toContain("youtube-nocookie.com/embed/dQw4w9WgXcQ");
  });

  it("YouTube : miniature de secours si oEmbed échoue", async () => {
    const fetchImpl = vi.fn(async () => new Response("no", { status: 404 }));
    const preview = await buildLinkPreview("https://www.youtube.com/shorts/abcDEF12345", { fetchImpl: fetchImpl as never, lookupImpl: publicLookup });
    expect(preview.imageUrl).toBe("https://i.ytimg.com/vi/abcDEF12345/hqdefault.jpg");
    expect(preview.title).toBeNull();
  });

  it("TikTok : lien court suivi jusqu’à l’identifiant, puis oEmbed", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.startsWith("https://vm.tiktok.com/")) return new Response(null, { status: 301, headers: { location: "https://www.tiktok.com/@scout2015/video/6718335390845095173?_r=1" } });
      if (url.includes("/oembed")) return jsonResponse({ title: "Ma danse", author_name: "scout2015", thumbnail_url: "https://p16.tiktokcdn.com/thumb.jpeg" });
      return htmlResponse("<html></html>");
    });
    const preview = await buildLinkPreview("https://vm.tiktok.com/ZMabcdEf/", { fetchImpl: fetchImpl as never, lookupImpl: publicLookup });
    expect(preview.platform).toBe("tiktok");
    expect(preview.embedUrl).toContain("/player/v1/6718335390845095173");
    expect(preview).toMatchObject({ title: "Ma danse", author: "scout2015", imageUrl: "https://p16.tiktokcdn.com/thumb.jpeg" });
  });

  it("TikTok : sans titre ni miniature dans l’oEmbed, on lit les balises OpenGraph de la page", async () => {
    const fetchImpl = vi.fn(async (url: string) => url.includes("/oembed")
      ? jsonResponse({ html: "<iframe></iframe>" })
      : htmlResponse(`<meta property="og:title" content="Regarde cette vidéo"><meta property="og:image" content="https://p16.tiktokcdn.com/cover.jpeg?x-expires=1">`));
    const preview = await buildLinkPreview("https://www.tiktok.com/@scout2015/video/6718335390845095173", { fetchImpl: fetchImpl as never, lookupImpl: publicLookup });
    expect(preview).toMatchObject({ platform: "tiktok", title: "Regarde cette vidéo", imageUrl: "https://p16.tiktokcdn.com/cover.jpeg?x-expires=1", author: null });
  });

  it("Instagram / Facebook / Snapchat / page web : balises OpenGraph", async () => {
    const html = `<html><head><title>Ignoré</title><meta property="og:title" content="Un &amp; deux"><meta property="og:image" content="/img/cover.jpg"><meta property="og:site_name" content="Mon site"></head></html>`;
    const fetchImpl = vi.fn(async () => htmlResponse(html));
    const insta = await buildLinkPreview("https://www.instagram.com/reel/C8abcDEF123/", { fetchImpl: fetchImpl as never, lookupImpl: publicLookup });
    expect(insta).toMatchObject({ platform: "instagram", title: "Un & deux", imageUrl: "https://www.instagram.com/img/cover.jpg" });
    expect(insta.embedUrl).toBe("https://www.instagram.com/reel/C8abcDEF123/embed/");
    const web = await buildLinkPreview("https://exemple.com/article", { fetchImpl: fetchImpl as never, lookupImpl: publicLookup });
    expect(web).toMatchObject({ platform: "web", embedUrl: null, author: "Mon site", imageUrl: "https://exemple.com/img/cover.jpg" });
  });

  it("lien vers une image : la page devient « image »", async () => {
    const fetchImpl = vi.fn();
    const direct = await buildLinkPreview("https://exemple.com/photo.png", { fetchImpl: fetchImpl as never, lookupImpl: publicLookup });
    expect(direct).toMatchObject({ platform: "image", imageUrl: "https://exemple.com/photo.png" });
    expect(fetchImpl).not.toHaveBeenCalled();
    const sniff = vi.fn(async () => new Response(new Uint8Array(100), { status: 200, headers: { "content-type": "image/jpeg" } }));
    const unknown = await buildLinkPreview("https://exemple.com/image?id=3", { fetchImpl: sniff as never, lookupImpl: publicLookup });
    expect(unknown.platform).toBe("image");
  });

  it("ne bloque jamais : réseau en panne → carte sans aperçu", async () => {
    const fetchImpl = vi.fn(async () => { throw new Error("réseau"); });
    const preview = await buildLinkPreview("https://www.facebook.com/someone/videos/123456789/", { fetchImpl: fetchImpl as never, lookupImpl: publicLookup });
    expect(preview).toMatchObject({ platform: "facebook", title: null, imageUrl: null });
    expect(preview.embedUrl).toContain("/plugins/video.php");
    await expect(buildLinkPreview("http://exemple.com", { fetchImpl: fetchImpl as never })).rejects.toThrow();
  });

  it("lit les balises OpenGraph et refuse les miniatures qui ne sont pas des images", async () => {
    expect(parseOpenGraph(`<meta name="twitter:title" content="T"><meta name='twitter:image' content='https://a.example/i.png'>`, "https://a.example/")).toMatchObject({ title: "T", image: "https://a.example/i.png" });
    const notImage = vi.fn(async () => new Response("<html>", { status: 200, headers: { "content-type": "text/html" } }));
    expect(await fetchThumbnail("https://a.example/x", { fetchImpl: notImage as never, lookupImpl: publicLookup })).toBeNull();
    const png = vi.fn(async () => new Response(new Uint8Array(200), { status: 200, headers: { "content-type": "image/png" } }));
    expect(await fetchThumbnail("https://a.example/x.png", { fetchImpl: png as never, lookupImpl: publicLookup })).toMatchObject({ extension: "png", contentType: "image/png" });
    const huge = vi.fn(async () => new Response(new Uint8Array(4 * 1024 * 1024), { status: 200, headers: { "content-type": "image/png" } }));
    expect(await fetchThumbnail("https://a.example/big.png", { fetchImpl: huge as never, lookupImpl: publicLookup })).toBeNull();
  });
});
