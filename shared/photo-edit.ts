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

export function photoEditPrompt(mode: PhotoEditMode, prompt: string, count: number): string {
  const preserve = "Préserver l’identité de chaque personne et les traits de chaque visage : forme du visage, yeux, nez, bouche, couleur de peau, âge apparent et caractéristiques distinctives. Ne pas mélanger les visages ni les transformer, garder la texture naturelle de la peau. Ne modifier que ce qui est demandé et ne pas inventer de détails de visage absents ou illisibles.";
  const operation = mode === "enhance"
    ? "Améliorer la photo jointe avec retenue : éclairage et couleurs naturels, bruit réduit et netteté modérée. Garder le cadrage, les proportions, les sujets et le décor. Aucune embellissement ou modification de morphologie."
    : `Fusionner les ${count} photos jointes dans une seule scène cohérente. Conserver les sujets et personnes des différentes photos comme individus distincts. Adapter la lumière, l’échelle et le placement pour une scène naturelle, pas un collage en panneaux ni une fusion d’identités. L’ordre des photos correspond à celui affiché à l’utilisateur.`;
  return `${operation}\n${preserve}${prompt ? `\nDemande complémentaire de l’utilisateur : ${prompt}` : ""}`;
}
