import { z } from "zod";

export const PHOTO_EDIT_MAX_REFERENCES = 6;
export const PHOTO_EDIT_MAX_BYTES = 10 * 1024 * 1024;
export const PHOTO_EDIT_TOTAL_MAX_BYTES = 12 * 1024 * 1024;
export const PHOTO_EDIT_PROJECT_MAX_BYTES = 10 * 1024 * 1024;
export const PHOTO_EDIT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const PHOTO_EDIT_MODES = ["enhance", "merge"] as const;
export type PhotoEditMode = typeof PHOTO_EDIT_MODES[number];
export const PHOTO_EDIT_NOTICE = "Visages à préserver, résultat IA non garanti. Photos conservées avec la demande.";
export const photoEditReferenceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("project"), projectId: z.string().uuid() }).strict(),
  z.object({ kind: z.literal("upload"), image: z.object({
    contentType: z.enum(PHOTO_EDIT_TYPES),
    dataBase64: z.string().min(4).max(Math.ceil(PHOTO_EDIT_MAX_BYTES / 3) * 4),
  }).strict() }).strict(),
]);
export const photoEditReferencesSchema = z.array(photoEditReferenceSchema).min(1).max(PHOTO_EDIT_MAX_REFERENCES).superRefine((references, context) => {
  const total = references.reduce((sum, reference) => {
    if (reference.kind !== "upload") return sum;
    const encoded = reference.image.dataBase64;
    return sum + Math.floor(encoded.length * 3 / 4) - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
  }, 0);
  if (total > PHOTO_EDIT_TOTAL_MAX_BYTES) context.addIssue({ code: "custom", message: "Les photos dépassent la limite totale de 12 Mo." });
});
export type PhotoEditReference = z.infer<typeof photoEditReferenceSchema>;
export type StoredPhotoEditReference = { kind: "project"; projectId: string } | { kind: "upload"; key: string };
export type PhotoEditImage = { data: Buffer; contentType: typeof PHOTO_EDIT_TYPES[number] };

export const photoEditRequestSchema = z.object({
  requestKey: z.string().uuid(),
  mode: z.enum(PHOTO_EDIT_MODES),
  prompt: z.string().trim().max(3000).default(""),
  references: photoEditReferencesSchema,
  consent: z.literal(true),
  aspectRatio: z.enum(["1:1", "16:9", "9:16", "4:3", "3:4"]).optional(),
}).strict().superRefine((input, context) => {
  if (input.mode === "enhance" && input.references.length !== 1) context.addIssue({ code: "custom", message: "Choisissez une seule photo à améliorer." });
  if (input.mode === "merge" && input.references.length < 2) context.addIssue({ code: "custom", message: "Choisissez au moins deux photos à fusionner." });
});

/**
 * Identity lock sent with every photo edit (English: image models follow it best). The face is the
 * highest priority; the requested operation only applies to everything around it.
 */
export const PHOTO_FACE_LOCK_INSTRUCTION = "IDENTITY LOCK (highest priority, overrides every other instruction): every person's face must stay exactly identical to the supplied photo. Keep the same face shape, forehead, eyebrows, eyes and eye spacing, nose, lips and mouth, teeth, jawline, chin, ears, skin tone and skin texture, freckles, moles, scars and marks, beard or facial hair, hairline, hairstyle, apparent age, gender and expression. Do not beautify, smooth, slim, whiten, lighten, darken, rejuvenate or restyle the face, do not redraw or regenerate it, and never blend or swap identities. Copy the face from the photo as faithfully as possible; change only what is explicitly requested outside the face. If a face is small or unclear, leave it as in the source instead of inventing details. Keep every face large, sharp, well lit and clearly visible in the result (do not crop it, hide it or make it tiny), and keep the person's head angle and gaze unless asked otherwise.";

export function photoEditPrompt(mode: PhotoEditMode, prompt: string, count: number): string {
  const operation = mode === "enhance"
    ? "Task: lightly enhance the supplied photo only: natural lighting and colors, reduced noise, moderate sharpness. Keep the framing, proportions, subjects, clothing and background. No beautification and no change of body shape or face."
    : `Task: merge the ${count} supplied photos into one coherent, natural scene. Each photo shows a different person or subject (the photos are in the order shown to the user; they may arrive as separate images or as panels of one reference board). Every person appears exactly once, as a distinct individual, with the face from their own photo. Adapt lighting, scale and placement naturally; the result is one single scene, not a collage or a split-panel image, and never a fusion of identities. Frame the people so their faces stay prominent.`;
  const user = prompt ? `\nUser request (apply it to the scene, clothing, background and style only, never to the faces): ${prompt}` : "";
  return `${PHOTO_FACE_LOCK_INSTRUCTION}\n${operation}${user}\nReminder: the faces must be pixel-faithful to the supplied photo(s); never alter, redraw or restyle them.`;
}
