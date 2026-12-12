import { z } from "zod";
import { VIDEO_FACE_LOCK_INSTRUCTION } from "./video-inspiration";
import { videoDirectStartInstruction } from "./video-direct-start";
import { VIDEO_DURATION_OPTIONS, type VideoDurationSeconds } from "./video-duration";

export const VIDEO_SOURCE_MAX_BYTES = 8 * 1024 * 1024;
export const VIDEO_SOURCE_MAX_SECONDS = 15;
export const VIDEO_SOURCE_TYPES = ["video/mp4", "video/quicktime", "video/webm"] as const;
export const VIDEO_SOURCE_NOTICE = "Photo = apparence; clip (15 s max) = mouvement et timing. Visage/synchronisation non garantis; médias conservés avec la demande.";
export const VIDEO_SOURCE_DURATION_TOO_SHORT_MESSAGE = "La durée choisie est plus courte que la vidéo à modifier. Choisissez une durée au moins égale à celle du clip.";
export const videoSourceInputSchema = z.object({
  contentType: z.enum(VIDEO_SOURCE_TYPES),
  dataBase64: z.string().min(4).max(Math.ceil(VIDEO_SOURCE_MAX_BYTES / 3) * 4),
}).strict();
export type VideoSourceInput = z.infer<typeof videoSourceInputSchema>;
export type VideoSourceClip = { data: Buffer; contentType: "video/mp4"; durationSeconds: number };
export type StoredVideoSource = { key: string };

/**
 * Gemini Omni Flash applies `response_format.duration` over any length in the prompt, so an
 * edit must be at least as long as its source clip. Returns the shortest offered duration that
 * covers the clip, or null when none does (clip longer than the longest option).
 */
export function minimumVideoDurationForSource(clipSeconds: number): VideoDurationSeconds | null {
  if (!Number.isFinite(clipSeconds) || clipSeconds <= 0) return null;
  const needed = Math.ceil(clipSeconds);
  return VIDEO_DURATION_OPTIONS.find((option) => option >= needed) ?? null;
}

export function videoPromptWithSource(prompt: string, photoCount: number): string {
  return `${prompt}${videoDirectStartInstruction()}\n\nSource-video edit instructions (English): Edit the supplied source clip; do not invent an unrelated scene. The video is the master temporal reference and the ${photoCount} attached image(s) are appearance references. Use the first reference image as the primary character identity anchor; use every other image only for the subject it depicts. Preserve the source clip's duration, shot order, camera path, framing, subject position, movement direction, speed, body-pose sequence, action beats and timing as closely as possible. Place the referenced character into the existing action and align each movement phase with the corresponding source moment. Keep the character's face geometry, eye spacing, nose, mouth, skin tone, hair, age cues and distinctive marks stable across frames; do not blend/swap identities, morph the face, or paste a frozen face onto a moving body. Avoid lag, jitter, temporal drift, teleporting, duplicated limbs, ghosting, motion trails, freezes or abrupt speed changes. Do not retime, loop, extend or add cuts. Preserve source audio timing; if visible speech is present, keep mouth motion aligned to that speech and do not invent dialogue. Keep the original user dialogue unchanged and untranslated. Do not use still photos as opening/ending frames or output a photo collage.${VIDEO_FACE_LOCK_INSTRUCTION}`;
}
