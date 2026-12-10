import { describe, expect, it } from "vitest";
import { isAllowedEmbedUrl, isShortSocialLink, linkPlatformLabel, normalizeLinkUrl, parseSocialLink } from "../shared/social-links";

describe("reconnaissance des liens de réseaux sociaux", () => {
  it("YouTube : watch, youtu.be, Shorts, mobile → lecteur muet en lecture automatique", () => {
    for (const link of [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s",
      "https://youtu.be/dQw4w9WgXcQ?si=abc",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/live/dQw4w9WgXcQ",
    ]) {
      const parsed = parseSocialLink(link)!;
      expect(parsed.platform).toBe("youtube");
      const embed = new URL(parsed.embedUrl!);
      expect(embed.origin + embed.pathname).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
      expect(embed.searchParams.get("autoplay")).toBe("1");
      expect(embed.searchParams.get("mute")).toBe("1");
      expect(embed.searchParams.get("playsinline")).toBe("1");
      expect(parsed.autoplay).toBe(true);
      expect(parsed.aspect).toBeCloseTo(16 / 9);
      expect(isAllowedEmbedUrl(parsed.embedUrl)).toBe(true);
    }
    const short = parseSocialLink("https://www.youtube.com/shorts/abcDEF12345")!;
    expect(short.platform).toBe("youtube");
    expect(short.aspect).toBeCloseTo(9 / 16);
    expect(parseSocialLink("https://www.youtube.com/@kamfocus")!.embedUrl).toBeNull();
  });

  it("TikTok : lecteur intégré avec lecture automatique muette ; lien court à résoudre côté serveur", () => {
    const parsed = parseSocialLink("https://www.tiktok.com/@scout2015/video/6718335390845095173?lang=fr")!;
    expect(parsed.platform).toBe("tiktok");
    const embed = new URL(parsed.embedUrl!);
    expect(embed.pathname).toBe("/player/v1/6718335390845095173");
    expect(embed.searchParams.get("autoplay")).toBe("1");
    expect(embed.searchParams.get("muted")).toBe("1");
    expect(isAllowedEmbedUrl(parsed.embedUrl)).toBe(true);
    for (const short of ["https://vm.tiktok.com/ZMabcdEf/", "https://vt.tiktok.com/ZSabc123/", "https://www.tiktok.com/t/ZTabc123/"]) {
      const result = parseSocialLink(short)!;
      expect(result.platform).toBe("tiktok");
      expect(result.embedUrl).toBeNull();
      expect(result.needsResolve).toBe(true);
    }
  });

  it("Instagram : publications, reels, tv → /embed ; sans lecture automatique", () => {
    expect(parseSocialLink("https://www.instagram.com/reel/C8abcDEF123/?igsh=xyz")!.embedUrl).toBe("https://www.instagram.com/reel/C8abcDEF123/embed/");
    expect(parseSocialLink("https://www.instagram.com/p/C8abcDEF123/")!.embedUrl).toBe("https://www.instagram.com/p/C8abcDEF123/embed/");
    expect(parseSocialLink("https://www.instagram.com/someone/reel/C8abcDEF123/")!.embedUrl).toBe("https://www.instagram.com/reel/C8abcDEF123/embed/");
    const post = parseSocialLink("https://instagram.com/p/C8abcDEF123")!;
    expect(post.autoplay).toBe(false);
    expect(isAllowedEmbedUrl(post.embedUrl)).toBe(true);
    expect(parseSocialLink("https://www.instagram.com/someone/")!.embedUrl).toBeNull();
  });

  it("Facebook : vidéo → plugin vidéo en lecture automatique muette ; publication → plugin publication", () => {
    for (const link of ["https://www.facebook.com/watch/?v=123456789", "https://www.facebook.com/someone/videos/123456789/", "https://www.facebook.com/reel/123456789"]) {
      const parsed = parseSocialLink(link)!;
      expect(parsed.platform).toBe("facebook");
      const embed = new URL(parsed.embedUrl!);
      expect(embed.pathname).toBe("/plugins/video.php");
      expect(embed.searchParams.get("autoplay")).toBe("true");
      expect(embed.searchParams.get("mute")).toBe("true");
      expect(embed.searchParams.get("href")).toContain("facebook.com");
      expect(parsed.autoplay).toBe(true);
      expect(isAllowedEmbedUrl(parsed.embedUrl)).toBe(true);
    }
    const post = parseSocialLink("https://www.facebook.com/someone/posts/pfbid0abc")!;
    expect(new URL(post.embedUrl!).pathname).toBe("/plugins/post.php");
    expect(post.autoplay).toBe(false);
    const share = parseSocialLink("https://www.facebook.com/share/v/1AbCdEf/")!;
    expect(share.needsResolve).toBe(true);
    expect(parseSocialLink("https://fb.watch/abcDEF/")!.needsResolve).toBe(true);
  });

  it("Snapchat : Spotlight (lecture auto muette), Lens, Stories à la une → page /embed ; profils sans intégration", () => {
    const spotlight = parseSocialLink("https://www.snapchat.com/spotlight/W7_EDlXWTBiXAEEniNoMPwAAYeXVscXR4a3RuAaEL0mmjAaEL0kXZAAAAAQ")!;
    expect(spotlight.embedUrl).toBe("https://www.snapchat.com/spotlight/W7_EDlXWTBiXAEEniNoMPwAAYeXVscXR4a3RuAaEL0mmjAaEL0kXZAAAAAQ/embed");
    expect(spotlight.autoplay).toBe(true);
    expect(parseSocialLink("https://www.snapchat.com/@someone/spotlight/abc123")!.embedUrl).toBe("https://www.snapchat.com/spotlight/abc123/embed");
    expect(parseSocialLink("https://www.snapchat.com/lens/924f374625604452a5d1273dad9d9726")!.embedUrl).toBe("https://www.snapchat.com/lens/924f374625604452a5d1273dad9d9726/embed");
    expect(parseSocialLink("https://www.snapchat.com/@someone/highlight/abc")!.embedUrl).toBe("https://www.snapchat.com/@someone/highlight/abc/embed");
    expect(parseSocialLink("https://www.snapchat.com/add/someone")).toMatchObject({ platform: "snapchat", embedUrl: null });
    expect(parseSocialLink("https://www.snapchat.com/t/AbCdEf")!.needsResolve).toBe(true);
    expect(parseSocialLink("https://t.snapchat.com/abc123Xy")!.needsResolve).toBe(true);
    expect(parseSocialLink("https://www.snapchat.com/discover/story")!.embedUrl).toBeNull();
    expect(isAllowedEmbedUrl("https://www.snapchat.com/spotlight/abc123/embed")).toBe(true);
  });

  it("fichiers directs et pages web", () => {
    expect(parseSocialLink("https://exemple.com/photos/a.JPG")!.platform).toBe("image");
    expect(parseSocialLink("https://exemple.com/clip.mp4")).toMatchObject({ platform: "video", embedUrl: "https://exemple.com/clip.mp4" });
    expect(parseSocialLink("https://exemple.com/article")).toMatchObject({ platform: "web", embedUrl: null });
  });

  it("refuse http, identifiants et adresses invalides ; ajoute https:// si oublié", () => {
    expect(normalizeLinkUrl("http://youtu.be/dQw4w9WgXcQ")).toBeNull();
    expect(normalizeLinkUrl("https://user:pass@youtube.com/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(normalizeLinkUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeLinkUrl("")).toBeNull();
    expect(normalizeLinkUrl("youtu.be/dQw4w9WgXcQ")?.toString()).toBe("https://youtu.be/dQw4w9WgXcQ");
    expect(parseSocialLink("not a url at all")).toBeNull();
  });

  it("n’accepte dans un cadre que les lecteurs de ces plateformes", () => {
    expect(isAllowedEmbedUrl("https://evil.example/embed/abc")).toBe(false);
    expect(isAllowedEmbedUrl("https://www.youtube.com.evil.example/embed/abc")).toBe(false);
    expect(isAllowedEmbedUrl("http://www.youtube.com/embed/abc")).toBe(false);
    expect(isAllowedEmbedUrl("https://www.youtube.com/watch?v=abc")).toBe(false);
    expect(isAllowedEmbedUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedEmbedUrl(null)).toBe(false);
  });

  it("libellés de plateforme", () => {
    expect(linkPlatformLabel("youtube")).toBe("YouTube");
    expect(linkPlatformLabel("snapchat")).toBe("Snapchat");
    expect(linkPlatformLabel("web")).toBeNull();
    expect(isShortSocialLink(new URL("https://vm.tiktok.com/abc/"))).toBe(true);
  });
});
