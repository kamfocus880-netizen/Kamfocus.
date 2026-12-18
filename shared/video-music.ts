import { z } from "zod";

export const VIDEO_MUSIC_MAX_BYTES = 8 * 1024 * 1024;
export const VIDEO_MUSIC_TYPES = [
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
  "audio/aac",
  "audio/ogg",
  "audio/webm",
] as const;

export type VideoMusicContentType = (typeof VIDEO_MUSIC_TYPES)[number];

export const videoMusicInputSchema = z.object({
  contentType: z.enum(VIDEO_MUSIC_TYPES),
  dataBase64: z.string().min(1).max(Math.ceil(VIDEO_MUSIC_MAX_BYTES / 3) * 4),
  fileName: z.string().trim().max(160).optional(),
}).strict();

export type VideoMusicInput = z.infer<typeof videoMusicInputSchema>;

export type StoredVideoMusic = {
  key: string;
  contentType: VideoMusicContentType;
  fileName?: string;
  bytes: number;
};

export type VideoMusicTrack = {
  data: Buffer;
  contentType: VideoMusicContentType;
  fileName?: string;
};

export function inferVideoMusicContentType(mimeType: string | null | undefined, fileName?: string | null): VideoMusicContentType | null {
  const normalized = (mimeType ?? "").toLowerCase().split(";")[0].trim();
  if ((VIDEO_MUSIC_TYPES as readonly string[]).includes(normalized)) {
    return normalized as VideoMusicContentType;
  }
  const lower = (fileName ?? "").toLowerCase().trim();
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".m4a")) return "audio/mp4";
  if (lower.endsWith(".aac")) return "audio/aac";
  if (lower.endsWith(".ogg") || lower.endsWith(".oga")) return "audio/ogg";
  if (lower.endsWith(".webm")) return "audio/webm";
  return null;
}

export function videoMusicExtension(contentType: VideoMusicContentType): string {
  switch (contentType) {
    case "audio/mpeg":
    case "audio/mp3":
      return "mp3";
    case "audio/wav":
    case "audio/x-wav":
      return "wav";
    case "audio/mp4":
    case "audio/x-m4a":
    case "audio/m4a":
      return "m4a";
    case "audio/aac":
      return "aac";
    case "audio/ogg":
      return "ogg";
    case "audio/webm":
      return "webm";
  }
}
