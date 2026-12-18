import { randomUUID } from "node:crypto";
import { imageSize } from "image-size";
import { getProjectForUser } from "../db";
import { storageGetSignedUrl, storagePut } from "../storage";
import { consumeMediaResponse } from "./media-providers";
import {
  MUSIC_MAX_REFERENCES,
  MUSIC_PROJECT_REFERENCE_MAX_BYTES,
  MUSIC_REFERENCE_MAX_BYTES,
  MUSIC_REFERENCE_TOTAL_MAX_BYTES,
  MUSIC_REFERENCE_TYPES,
  musicReferencesSchema,
  type MusicImage,
  type MusicReferenceInput,
  type StoredMusicReference,
} from "../../shared/music-references";

export function validateMusicImage(data: Buffer, contentType: string, maxBytes = MUSIC_REFERENCE_MAX_BYTES): MusicImage {
  if (!data.length || data.length > maxBytes || !(MUSIC_REFERENCE_TYPES as readonly string[]).includes(contentType)) {
    throw new Error("La référence musicale doit être une image JPEG ou PNG de taille autorisée.");
  }
  let dimensions: ReturnType<typeof imageSize>;
  try { dimensions = imageSize(data); } catch { throw new Error("La référence ne contient pas une image lisible."); }
  const expectedType = contentType === "image/jpeg" ? "jpg" : "png";
  if (
    dimensions.type !== expectedType
    || !dimensions.width
    || !dimensions.height
    || dimensions.width > 4096
    || dimensions.height > 4096
  ) {
    throw new Error("Le format ou les dimensions de la référence ne sont pas autorisés.");
  }
  return { data, contentType: contentType as MusicImage["contentType"] };
}

export function decodeMusicImage(image: { dataBase64: string; contentType: string }): MusicImage {
  const encoded = image.dataBase64;
  if (
    !encoded.length
    || encoded.length > Math.ceil(MUSIC_REFERENCE_MAX_BYTES / 3) * 4
    || encoded.length % 4 !== 0
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)
  ) {
    throw new Error("Les données de la photo ne sont pas valides.");
  }
  const data = Buffer.from(encoded, "base64");
  if (data.toString("base64") !== encoded) throw new Error("Les données de la photo ne sont pas valides.");
  return validateMusicImage(data, image.contentType);
}

export async function validateMusicReferences(userId: number, references: MusicReferenceInput[]): Promise<void> {
  musicReferencesSchema.parse(references);
  for (const reference of references) {
    if (reference.kind === "upload") decodeMusicImage(reference.image);
    if (reference.kind === "project") {
      const project = await getProjectForUser(userId, reference.projectId);
      if (!project || project.kind !== "image" || project.status !== "completed" || !project.mediaKey) {
        throw new Error("Choisissez une photo terminée qui appartient à votre compte.");
      }
    }
  }
}

export async function storeMusicReferences(userId: number, jobId: string, references: MusicReferenceInput[]): Promise<StoredMusicReference[]> {
  const stored: StoredMusicReference[] = [];
  const signal = AbortSignal.timeout(30_000);
  for (const reference of references) {
    if (reference.kind !== "upload") { stored.push(reference); continue; }
    const image = decodeMusicImage(reference.image);
    const ext = image.contentType === "image/jpeg" ? "jpg" : "png";
    const target = await storagePut(`kam-focus/music-reference/${userId}/${jobId}/${randomUUID()}.${ext}`, image.data, image.contentType, signal);
    stored.push({ kind: "upload", key: target.key });
  }
  return stored;
}

async function downloadMusicReference(key: string): Promise<MusicImage> {
  const signal = AbortSignal.timeout(30_000);
  const url = new URL(await storageGetSignedUrl(key, signal));
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new Error("Le téléchargement de la référence n’est pas sécurisé.");
  }
  const response = await fetch(url, { signal, redirect: "error" });
  const media = await consumeMediaResponse(response, MUSIC_PROJECT_REFERENCE_MAX_BYTES);
  return validateMusicImage(media.data, media.contentType, MUSIC_PROJECT_REFERENCE_MAX_BYTES);
}

export async function loadMusicReferences(userId: number, jobId: string, references: StoredMusicReference[] = []): Promise<MusicImage[]> {
  if (references.length > MUSIC_MAX_REFERENCES) {
    throw new Error(`Jusqu’à ${MUSIC_MAX_REFERENCES} images de référence sont autorisées.`);
  }
  const images: MusicImage[] = [];
  let totalBytes = 0;
  const appendWithinLimit = (image: MusicImage) => {
    const next = totalBytes + image.data.length;
    if (next > MUSIC_REFERENCE_TOTAL_MAX_BYTES) {
      throw new Error("Les images de référence dépassent la limite totale autorisée.");
    }
    totalBytes = next;
    images.push(image);
  };
  for (const reference of references) {
    if (reference.kind === "project") {
      const project = await getProjectForUser(userId, reference.projectId);
      if (!project || project.kind !== "image" || project.status !== "completed" || !project.mediaKey) {
        throw new Error("Une photo de votre compte n’est plus disponible.");
      }
      appendWithinLimit(await downloadMusicReference(project.mediaKey));
    } else if (reference.kind === "upload") {
      const prefix = `kam-focus/music-reference/${userId}/${jobId}/`;
      if (!reference.key.startsWith(prefix) || !/^[A-Za-z0-9_-]+\.(?:jpg|png)$/.test(reference.key.slice(prefix.length))) {
        throw new Error("La photo de référence n’appartient pas à cette création.");
      }
      appendWithinLimit(await downloadMusicReference(reference.key));
    } else {
      throw new Error("Référence musicale inconnue.");
    }
  }
  return images;
}
