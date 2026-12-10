import { beforeEach, describe, expect, it, vi } from "vitest";

const inserted: Record<string, unknown>[] = [];
vi.mock("../server/db", () => ({
  getDb: async () => ({ insert: () => ({ values: async (row: Record<string, unknown>) => { inserted.push(row); } }) }),
  writeAuditLog: async () => undefined,
}));
const storagePut = vi.fn(async (key: string) => ({ key: `${key.replace(/\.(\w+)$/, "")}_abcd1234.jpg`, url: "/media/x" }));
vi.mock("../server/storage", () => ({
  storagePut: (...args: unknown[]) => storagePut(...(args as [string])),
  storageGetSignedUrl: async (key: string) => `https://signed.example/${key}`,
  storageCreateUploadUrl: async () => ({ key: "k", url: "u" }),
}));
const buildLinkPreview = vi.fn();
const fetchThumbnail = vi.fn();
vi.mock("../server/services/link-preview", () => ({
  buildLinkPreview: (...args: unknown[]) => buildLinkPreview(...args),
  fetchThumbnail: (...args: unknown[]) => fetchThumbnail(...args),
}));

import { publishCommunityPost } from "../server/services/community";

beforeEach(() => {
  inserted.length = 0;
  storagePut.mockClear();
  buildLinkPreview.mockReset();
  fetchThumbnail.mockReset();
});

describe("publication d’un lien de réseau social", () => {
  it("garde la plateforme, le lecteur, l’aperçu et copie la miniature dans le stockage", async () => {
    buildLinkPreview.mockResolvedValue({
      platform: "youtube", sourceUrl: "https://youtu.be/dQw4w9WgXcQ", embedUrl: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&mute=1&playsinline=1",
      title: "Ma vidéo", author: "Kam Focus", imageUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    });
    fetchThumbnail.mockResolvedValue({ bytes: new Uint8Array(100), contentType: "image/jpeg", extension: "jpg" });
    const post = await publishCommunityPost({ authorUserId: 1, kind: "link", content: "À voir", linkUrl: "https://youtu.be/dQw4w9WgXcQ" });
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      id: post.id, kind: "link", content: "À voir", linkUrl: "https://youtu.be/dQw4w9WgXcQ",
      platform: "youtube", sourceUrl: "https://youtu.be/dQw4w9WgXcQ", previewTitle: "Ma vidéo", previewAuthor: "Kam Focus", previewImageUrl: null,
    });
    expect(String(inserted[0]!.embedUrl)).toContain("autoplay=1&mute=1&playsinline=1");
    expect(String(inserted[0]!.previewImageKey)).toContain(`kam-focus/community-previews/${post.id}`);
    expect(storagePut).toHaveBeenCalledWith(expect.stringMatching(/^kam-focus\/community-previews\/.+\.jpg$/), expect.any(Uint8Array), "image/jpeg");
  });

  it("si la miniature ne peut pas être copiée, garde son adresse d’origine", async () => {
    buildLinkPreview.mockResolvedValue({ platform: "web", sourceUrl: "https://exemple.com/a", embedUrl: null, title: "Titre", author: null, imageUrl: "https://exemple.com/i.png" });
    fetchThumbnail.mockResolvedValue(null);
    await publishCommunityPost({ authorUserId: 1, kind: "link", content: "", linkUrl: "https://exemple.com/a" });
    expect(inserted[0]).toMatchObject({ platform: "web", previewImageKey: null, previewImageUrl: "https://exemple.com/i.png" });
    expect(storagePut).not.toHaveBeenCalled();
  });

  it("publie quand même le lien si l’aperçu échoue", async () => {
    buildLinkPreview.mockRejectedValue(new Error("réseau"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await publishCommunityPost({ authorUserId: 1, kind: "link", content: "Lien", linkUrl: "https://www.tiktok.com/@a/video/6718335390845095173" });
    errors.mockRestore();
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ kind: "link", linkUrl: "https://www.tiktok.com/@a/video/6718335390845095173" });
    expect(inserted[0]!.platform).toBeUndefined();
  });

  it("refuse un lien qui n’est pas en https et n’ajoute pas d’aperçu aux autres types", async () => {
    await expect(publishCommunityPost({ authorUserId: 1, kind: "link", content: "", linkUrl: "http://youtu.be/dQw4w9WgXcQ" })).rejects.toThrow();
    await publishCommunityPost({ authorUserId: 1, kind: "text", content: "Bonjour" });
    expect(buildLinkPreview).not.toHaveBeenCalled();
    expect(inserted).toHaveLength(1);
  });
});
