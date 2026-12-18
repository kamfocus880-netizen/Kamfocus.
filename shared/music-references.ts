import { z } from "zod";

export const MUSIC_MAX_REFERENCES = 10;
export const MUSIC_REFERENCE_MAX_BYTES = 512 * 1024;
export const MUSIC_PROJECT_REFERENCE_MAX_BYTES = 10 * 1024 * 1024;
export const MUSIC_REFERENCE_TOTAL_MAX_BYTES = 10 * 1024 * 1024;
export const MUSIC_REFERENCE_TYPES = ["image/jpeg", "image/png"] as const;

export type MusicReferenceImageType = (typeof MUSIC_REFERENCE_TYPES)[number];

const uploadedImageSchema = z.object({
  contentType: z.enum(MUSIC_REFERENCE_TYPES),
  dataBase64: z.string().min(1).max(Math.ceil(MUSIC_REFERENCE_MAX_BYTES / 3) * 4),
}).strict();

export const musicReferenceInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("upload"), image: uploadedImageSchema }).strict(),
  z.object({ kind: z.literal("project"), projectId: z.string().uuid() }).strict(),
]);

export const musicReferencesSchema = z.array(musicReferenceInputSchema).max(MUSIC_MAX_REFERENCES);

export type MusicReferenceInput = z.infer<typeof musicReferenceInputSchema>;
export type StoredMusicReference =
  | { kind: "upload"; key: string }
  | { kind: "project"; projectId: string };

export type MusicImage = { data: Buffer; contentType: MusicReferenceImageType };
