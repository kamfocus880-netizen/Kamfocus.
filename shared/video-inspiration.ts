import { z } from "zod";
import { videoDirectStartInstruction, type VideoDirectStartOptions } from "./video-direct-start";

export const VIDEO_MAX_REFERENCES = 6;
export const VIDEO_REFERENCE_MAX_BYTES = 512 * 1024;
export const VIDEO_REFERENCE_TOTAL_MAX_BYTES = 3 * 1024 * 1024;
export const VIDEO_PROJECT_REFERENCE_MAX_BYTES = 4 * 1024 * 1024;
export const VIDEO_REFERENCE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const VIDEO_REFERENCE_NOTICE = "Photos = apparence; un clip source guide le mouvement. Visage et timing peuvent varier.";
export const VIDEO_SUGGESTED_IDS = ["forest-sprites", "rikole", "rikole-gorilla", "rikole-mission", "publicite-produit", "faire-un-film"] as const;
export type VideoSuggestedId = (typeof VIDEO_SUGGESTED_IDS)[number];

export const videoReferenceInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("suggested"), id: z.enum(VIDEO_SUGGESTED_IDS) }).strict(),
  z.object({ kind: z.literal("project"), projectId: z.string().uuid() }).strict(),
  z.object({ kind: z.literal("upload"), image: z.object({
    contentType: z.enum(VIDEO_REFERENCE_TYPES),
    dataBase64: z.string().min(4).max(Math.ceil(VIDEO_REFERENCE_MAX_BYTES / 3) * 4),
  }).strict() }).strict(),
]);
export const videoReferencesSchema = z.array(videoReferenceInputSchema).max(VIDEO_MAX_REFERENCES)
  .superRefine((references, context) => {
    const totalUploadBytes = references.reduce((total, reference) => {
      if (reference.kind !== "upload") return total;
      const encoded = reference.image.dataBase64;
      const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
      return total + Math.floor(encoded.length * 3 / 4) - padding;
    }, 0);
    if (totalUploadBytes > VIDEO_REFERENCE_TOTAL_MAX_BYTES) {
      context.addIssue({ code: "custom", message: "Les photos de référence dépassent la limite totale de 3 Mo." });
    }
  });
export type VideoReferenceInput = z.infer<typeof videoReferenceInputSchema>;
export type StoredVideoReference =
  | { kind: "suggested"; id: VideoSuggestedId }
  | { kind: "project"; projectId: string }
  | { kind: "upload"; key: string };
export type VideoImage = { data: Buffer; contentType: typeof VIDEO_REFERENCE_TYPES[number] };

export type VideoSuggestion = {
  id: string;
  title: string;
  prompt: string;
  imageId?: VideoSuggestedId;
  referenceId?: VideoSuggestedId;
  icon?: "hardware-chip-outline" | "paw-outline";
};

export const VIDEO_SUGGESTIONS: ReadonlyArray<VideoSuggestion> = [
  { id: "product-ad", title: "Publicité de produit", imageId: "publicite-produit", referenceId: "publicite-produit", prompt: "Publicité élégante pour ce produit : la caméra tourne lentement autour du flacon doré posé sur la pierre chaude, des reflets de lumière glissent sur le verre, puis un gros plan met en valeur le bouchon doré et les fleurs." },
  { id: "make-a-film", title: "Faire un film", imageId: "faire-un-film", referenceId: "faire-un-film", prompt: "Scène de film : le héros sourit à la caméra puis regarde l’horizon, le vent bouge ses cheveux, et la caméra avance lentement vers son visage dans la lumière dorée du coucher du soleil." },
  { id: "sprites-dance", title: "Petites fées", imageId: "forest-sprites", referenceId: "forest-sprites", prompt: "Les deux petites fées dansent dans une forêt miniature." },
  { id: "rikole-intro", title: "Rikole", imageId: "rikole", referenceId: "rikole", prompt: "Rikole salue la caméra dans une cour ensoleillée." },
  { id: "rikole-duo", title: "Rikole & gorille", imageId: "rikole-gorilla", referenceId: "rikole-gorilla", prompt: "Rikole et le gorille discutent autour d’une petite table." },
  { id: "rikole-mission", title: "Mission Rikole", imageId: "rikole-mission", referenceId: "rikole-mission", prompt: "Rikole et le gorille partent ensemble en mission." },
  { id: "robot-friend", title: "Robot", icon: "hardware-chip-outline", prompt: "Un petit robot explore un jardin et salue la caméra." },
  { id: "curious-fox", title: "Renard", icon: "paw-outline", prompt: "Un renard roux explore la forêt au lever du soleil." },
];

/**
 * Identity lock for any clip built from a person's photo (English: the video model follows it best).
 * Shared by the reference-photo prompt and the source-video prompt.
 */
export const VIDEO_FACE_LOCK_INSTRUCTION = "\n\nFace identity lock (English, highest priority): the face of every referenced person must be the exact same face as in the reference photo, not a similar one: same face shape, forehead, eyebrows, eyes, nose, lips, teeth, jawline, ears, skin tone and texture, moles, scars, facial hair, hairline and hairstyle, apparent age and gender. Do not beautify, smooth, slim, whiten, darken, age, rejuvenate, restyle or re-imagine the face, and do not let it drift, morph or change between frames. If the description conflicts with keeping the face recognizable, keep the face.";

/** Framing for a clip built from reference photos only (not used when an existing source clip fixes the framing). */
export const VIDEO_FACE_FOCUS_INSTRUCTION = "\n\nFace focus and framing (English): the person's face is the priority of every shot, starting with the very first frame, which already shows the described action. Never open with a separate portrait, close-up, pose or still of the reference photo before the action begins. Unless the description explicitly asks for another framing, keep the face large in frame (medium close-up, head and shoulders, matching the reference photo's face and lighting), sharp, well lit, mostly facing the camera and visible in every frame, including when the person moves or turns; avoid distant wide shots, tiny faces, long profile views, and shots where the face is hidden or blurred.";

export type VideoReferencePromptOptions = VideoDirectStartOptions & {
  /** False for a continuation part of a long video: it must not restart from the opening of the description. */
  opensVideo?: boolean;
  /** True when the previous part's last frame is the only attached image (11–15 s continuation). */
  continuityFrame?: boolean;
};

/** The user's description comes first and verbatim; the direct-start rule follows it immediately. */
export function videoPromptWithReferences(prompt: string, count: number, options: VideoReferencePromptOptions = {}): string {
  const identityInstructions = count
    ? `\n\nReference identity instructions (English): Use the ${count} attached image(s) as the canonical visual references for the subject(s) they depict. When image 1 contains the main character, use it as the primary identity anchor. Keep each character's face shape, eye spacing, nose, mouth, skin tone, hair, age cues, distinctive marks, proportions and clothing as consistent as possible across every frame. Associate each reference only with its matching subject; never merge, swap or invent identities. Do not paste a static face onto a moving body. Still images define appearance, not motion, and are never shown as an opening still or title frame.${VIDEO_FACE_LOCK_INSTRUCTION}${VIDEO_FACE_FOCUS_INSTRUCTION}`
    : options.continuityFrame
      ? `\n\nContinuity-frame identity lock (English, highest priority): the attached image is the last frame of the previous sequence and the canonical appearance of every character currently on screen. Keep the exact same faces, ages, hair, skin tone, clothing, body proportions and props. Continue the pose and motion already visible in that frame. Do not recast, restyle or freeze the characters.${VIDEO_FACE_LOCK_INSTRUCTION}`
      : "";
  const motionInstructions = "\n\nTemporal motion instructions (English): Animate actions continuously and coherently from frame to frame. Follow the action order, direction, pose changes, speed and timing described above; keep subject movement consistent with camera movement. Avoid lag, temporal drift, jitter, teleporting, frozen or duplicated limbs, ghosting, motion trails and abrupt speed changes. Keep pacing consistent within the requested duration, with no added pauses unless requested. A fixed image guides appearance only; provide a source video when an existing movement or exact timing must be matched.";
  const directStart = options.opensVideo === false ? "" : videoDirectStartInstruction(options);
  return `${prompt}${directStart}${identityInstructions}${motionInstructions}`;
}
