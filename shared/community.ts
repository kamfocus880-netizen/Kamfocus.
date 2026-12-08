export const COMMUNITY_REACTIONS = ["❤️", "👍", "😂", "✨", "👏"] as const;
export type CommunityReaction = (typeof COMMUNITY_REACTIONS)[number];
export const COMMUNITY_KINDS = ["text", "photo", "video", "link"] as const;
export type CommunityKind = (typeof COMMUNITY_KINDS)[number];

export const COMMUNITY_PHOTO_MAX_BYTES = 15 * 1024 * 1024;
export const COMMUNITY_VIDEO_MAX_BYTES = 25 * 1024 * 1024;
export const COMMUNITY_CONTENT_TYPES = {
  photo: ["image/jpeg", "image/png", "image/webp"],
  video: ["video/mp4"],
} as const;

export function isSafeCommunityLink(value: string): boolean {
  if (value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function extensionForCommunityMedia(kind: "photo" | "video", contentType: string): string | null {
  if (kind === "photo") {
    if (contentType === "image/jpeg") return "jpg";
    if (contentType === "image/png") return "png";
    if (contentType === "image/webp") return "webp";
    return null;
  }
  return contentType === "video/mp4" ? "mp4" : null;
}
