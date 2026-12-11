import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { imageSize } from "image-size";
import { getProjectForUser } from "../db";
import { storageGetSignedUrl, storagePut } from "../storage";
import { consumeMediaResponse } from "./media-providers";
import {
  VIDEO_MAX_REFERENCES, VIDEO_PROJECT_REFERENCE_MAX_BYTES, VIDEO_REFERENCE_MAX_BYTES, VIDEO_REFERENCE_TOTAL_MAX_BYTES,
  VIDEO_REFERENCE_TYPES, VIDEO_SUGGESTED_IDS, videoReferencesSchema,
  type StoredVideoReference, type VideoImage, type VideoReferenceInput, type VideoSuggestedId,
} from "../../shared/video-inspiration";

export function validateVideoImage(data: Buffer, contentType: string, maxBytes = VIDEO_REFERENCE_MAX_BYTES): VideoImage {
  if (!data.length || data.length > maxBytes || !(VIDEO_REFERENCE_TYPES as readonly string[]).includes(contentType)) {
    throw new Error("La référence doit être une image JPEG, PNG ou WebP de taille autorisée.");
  }
  let dimensions: ReturnType<typeof imageSize>;
  try { dimensions = imageSize(data); } catch { throw new Error("La référence ne contient pas une image lisible."); }
  const expectedType = contentType === "image/jpeg" ? "jpg" : contentType.slice(6);
  if (dimensions.type !== expectedType || !dimensions.width || !dimensions.height
    || dimensions.width > 4096 || dimensions.height > 4096) {
    throw new Error("Le format ou les dimensions de la référence ne sont pas autorisés.");
  }
  return { data, contentType: contentType as VideoImage["contentType"] };
}

export function decodeVideoImage(image: { dataBase64: string; contentType: string }): VideoImage {
  const encoded = image.dataBase64;
  if (!encoded.length || encoded.length > Math.ceil(VIDEO_REFERENCE_MAX_BYTES / 3) * 4
    || encoded.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(encoded)
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error("Les données de la photo ne sont pas valides.");
  }
  const data = Buffer.from(encoded, "base64");
  if (data.toString("base64") !== encoded) throw new Error("Les données de la photo ne sont pas valides.");
  return validateVideoImage(data, image.contentType);
}

export async function validateVideoReferences(userId: number, references: VideoReferenceInput[]): Promise<void> {
  videoReferencesSchema.parse(references);
  for (const reference of references) {
    if (reference.kind === "upload") decodeVideoImage(reference.image);
    if (reference.kind === "project") {
      const project = await getProjectForUser(userId, reference.projectId);
      if (!project || project.kind !== "image" || project.status !== "completed" || !project.mediaKey) {
        throw new Error("Choisissez une photo terminée qui appartient à votre compte.");
      }
    }
  }
}

export async function storeVideoReferences(userId: number, jobId: string, references: VideoReferenceInput[]): Promise<StoredVideoReference[]> {
  const stored: StoredVideoReference[] = [];
  const signal = AbortSignal.timeout(30_000);
  for (const reference of references) {
    if (reference.kind !== "upload") { stored.push(reference); continue; }
    const image = decodeVideoImage(reference.image);
    const ext = image.contentType === "image/jpeg" ? "jpg" : image.contentType.slice(6);
    const target = await storagePut(`kam-focus/video-reference/${userId}/${jobId}/${randomUUID()}.${ext}`, image.data, image.contentType, signal);
    stored.push({ kind: "upload", key: target.key });
  }
  return stored;
}

async function downloadReference(key: string): Promise<VideoImage> {
  const signal = AbortSignal.timeout(30_000);
  const url = new URL(await storageGetSignedUrl(key, signal));
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Le téléchargement de la référence n’est pas sécurisé.");
  // URLs are minted by project storage, never accepted from the caller.
  const response = await fetch(url, { signal, redirect: "error" });
  const media = await consumeMediaResponse(response, VIDEO_PROJECT_REFERENCE_MAX_BYTES);
  return validateVideoImage(media.data, media.contentType, VIDEO_PROJECT_REFERENCE_MAX_BYTES);
}

export async function loadVideoReferences(userId: number, jobId: string, references: StoredVideoReference[] = []): Promise<VideoImage[]> {
  if (references.length > VIDEO_MAX_REFERENCES) throw new Error(`Jusqu’à ${VIDEO_MAX_REFERENCES} références sont autorisées.`);
  const images: VideoImage[] = [];
  let totalReferenceBytes = 0;
  const appendWithinTotalLimit = (image: VideoImage) => {
    const nextTotal = totalReferenceBytes + image.data.length;
    if (nextTotal > VIDEO_REFERENCE_TOTAL_MAX_BYTES) throw new Error("Les références vidéo dépassent la limite totale de 3 Mo. Retirez une image ou choisissez une version plus légère.");
    totalReferenceBytes = nextTotal;
    images.push(image);
  };
  const suggestedAssets: Record<VideoSuggestedId, string> = {
    "publicite-produit": "publicite-produit.jpg",
    "faire-un-film": "faire-un-film.jpg",
    "forest-sprites": "forest-sprites.jpg",
    rikole: "rikole.jpg",
    "rikole-gorilla": "rikole-gorilla.jpg",
    "rikole-mission": "rikole-mission.jpg",
  };
  for (const reference of references) {
    if (reference.kind === "suggested") {
      if (!VIDEO_SUGGESTED_IDS.includes(reference.id)) throw new Error("Personnage suggéré inconnu.");
      const bytes = await readFile(path.join(process.cwd(), "assets/video-characters", suggestedAssets[reference.id]));
      appendWithinTotalLimit(validateVideoImage(bytes, "image/jpeg"));
    } else if (reference.kind === "project") {
      const project = await getProjectForUser(userId, reference.projectId);
      if (!project || project.kind !== "image" || project.status !== "completed" || !project.mediaKey) {
        throw new Error("Une photo de votre compte n’est plus disponible.");
      }
      appendWithinTotalLimit(await downloadReference(project.mediaKey));
    } else if (reference.kind === "upload") {
      const prefix = `kam-focus/video-reference/${userId}/${jobId}/`;
      if (!reference.key.startsWith(prefix) || !/^[A-Za-z0-9_-]+\.(?:jpg|png|webp)$/.test(reference.key.slice(prefix.length))) {
        throw new Error("La photo de référence n’appartient pas à cette création.");
      }
      appendWithinTotalLimit(await downloadReference(reference.key));
    } else { throw new Error("Référence de vidéo inconnue."); }
  }
  return images;
}
