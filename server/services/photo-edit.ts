import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { imageSize } from "image-size";
import { getProjectForUser } from "../db";
import { storageGetSignedUrl, storagePut } from "../storage";
import { consumeMediaResponse } from "./media-providers";
import {
  PHOTO_EDIT_MAX_BYTES,
  PHOTO_EDIT_MAX_REFERENCES,
  PHOTO_EDIT_PROJECT_MAX_BYTES,
  PHOTO_EDIT_TOTAL_MAX_BYTES,
  PHOTO_EDIT_TYPES,
  photoEditReferencesSchema,
  type PhotoEditImage,
  type PhotoEditReference,
  type PhotoEditMode,
  type StoredPhotoEditReference,
} from "../../shared/photo-edit";

const MAX_DIMENSION = 8_192;
const MAX_PIXELS = 40_000_000;
const BOARD_CELL = 640;
const FFMPEG_TIMEOUT_MS = 25_000;
const MAX_PROVIDER_IMAGE_BYTES = 10 * 1024 * 1024;

function expectedImageType(contentType: string): string {
  return contentType === "image/jpeg" ? "jpg" : contentType.slice("image/".length);
}

export function validatePhotoEditImage(data: Buffer, contentType: string, maxBytes = PHOTO_EDIT_MAX_BYTES): PhotoEditImage {
  if (!data.length || data.length > maxBytes || !(PHOTO_EDIT_TYPES as readonly string[]).includes(contentType)) {
    throw new Error("Choisissez une photo JPEG, PNG ou WebP dans la taille autorisée.");
  }
  let dimensions: ReturnType<typeof imageSize>;
  try { dimensions = imageSize(data); }
  catch { throw new Error("Le fichier choisi ne contient pas une photo lisible."); }
  if (dimensions.type !== expectedImageType(contentType) || !dimensions.width || !dimensions.height
    || dimensions.width > MAX_DIMENSION || dimensions.height > MAX_DIMENSION
    || dimensions.width * dimensions.height > MAX_PIXELS) {
    throw new Error("Le format ou les dimensions de la photo ne sont pas autorisés.");
  }
  return { data, contentType: contentType as PhotoEditImage["contentType"] };
}

export function decodePhotoEditImage(image: { dataBase64: string; contentType: string }): PhotoEditImage {
  const encoded = image.dataBase64;
  if (!encoded.length || encoded.length > Math.ceil(PHOTO_EDIT_MAX_BYTES / 3) * 4 || encoded.length % 4 !== 0
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    throw new Error("Les données de la photo ne sont pas valides.");
  }
  const data = Buffer.from(encoded, "base64");
  if (data.toString("base64") !== encoded) throw new Error("Les données de la photo ne sont pas valides.");
  return validatePhotoEditImage(data, image.contentType);
}

function validateModeReferenceCount(mode: PhotoEditMode, count: number): void {
  if (!Number.isInteger(count) || count < 1 || count > PHOTO_EDIT_MAX_REFERENCES) throw new Error("Choisissez entre une et six photos.");
  if (mode === "enhance" && count !== 1) throw new Error("Choisissez une seule photo à améliorer.");
  if (mode === "merge" && count < 2) throw new Error("Choisissez au moins deux photos à fusionner.");
}

export async function validatePhotoEditReferences(userId: number, mode: PhotoEditMode, references: PhotoEditReference[]): Promise<void> {
  photoEditReferencesSchema.parse(references);
  validateModeReferenceCount(mode, references.length);
  let inlineBytes = 0;
  for (const reference of references) {
    if (reference.kind === "upload") {
      inlineBytes += decodePhotoEditImage(reference.image).data.length;
      if (inlineBytes > PHOTO_EDIT_TOTAL_MAX_BYTES) throw new Error("Les photos dépassent la limite totale de 12 Mo.");
    } else {
      const project = await getProjectForUser(userId, reference.projectId);
      if (!project || project.kind !== "image" || project.status !== "completed" || !project.mediaKey) {
        throw new Error("Choisissez une photo terminée de votre compte.");
      }
    }
  }
}

export async function storePhotoEditReferences(userId: number, jobId: string, references: PhotoEditReference[]): Promise<StoredPhotoEditReference[]> {
  const stored: StoredPhotoEditReference[] = [];
  const signal = AbortSignal.timeout(30_000);
  for (const reference of references) {
    if (reference.kind === "project") {
      stored.push(reference);
      continue;
    }
    const image = decodePhotoEditImage(reference.image);
    const ext = expectedImageType(image.contentType);
    const target = await storagePut(`kam-focus/photo-edit/${userId}/${jobId}/${randomUUID()}.${ext}`, image.data, image.contentType, signal);
    stored.push({ kind: "upload", key: target.key });
  }
  return stored;
}

async function downloadImage(key: string, maxBytes: number): Promise<PhotoEditImage> {
  const url = new URL(await storageGetSignedUrl(key, AbortSignal.timeout(30_000)));
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Le téléchargement de la photo n’est pas sécurisé.");
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30_000) });
  const media = await consumeMediaResponse(response, maxBytes);
  return validatePhotoEditImage(media.data, media.contentType, maxBytes);
}

export async function loadPhotoEditImages(userId: number, jobId: string, references: StoredPhotoEditReference[]): Promise<PhotoEditImage[]> {
  if (references.length < 1 || references.length > PHOTO_EDIT_MAX_REFERENCES) throw new Error("Le nombre de photos n’est pas valide.");
  const images: PhotoEditImage[] = [];
  let total = 0;
  for (const reference of references) {
    let image: PhotoEditImage;
    if (reference.kind === "project") {
      const project = await getProjectForUser(userId, reference.projectId);
      if (!project || project.kind !== "image" || project.status !== "completed" || !project.mediaKey) {
        throw new Error("Une photo de votre compte n’est plus disponible.");
      }
      image = await downloadImage(project.mediaKey, PHOTO_EDIT_PROJECT_MAX_BYTES);
    } else {
      const prefix = `kam-focus/photo-edit/${userId}/${jobId}/`;
      if (!reference.key.startsWith(prefix) || !/^[A-Za-z0-9_-]+\.(?:jpg|png|webp)$/.test(reference.key.slice(prefix.length))) {
        throw new Error("La photo ne correspond pas à cette création.");
      }
      image = await downloadImage(reference.key, PHOTO_EDIT_MAX_BYTES);
    }
    total += image.data.length;
    if (total > PHOTO_EDIT_TOTAL_MAX_BYTES) throw new Error("Les photos dépassent la limite totale autorisée.");
    images.push(image);
  }
  return images;
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const executable = process.env.FFMPEG_PATH?.trim() || "ffmpeg";
    const child = spawn(executable, args, {
      stdio: "ignore",
      env: { PATH: process.env.PATH || "/usr/bin:/bin", NODE_ENV: process.env.NODE_ENV || "production" },
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Le traitement des photos a dépassé le délai autorisé."));
    }, FFMPEG_TIMEOUT_MS);
    child.once("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(error.code === "ENOENT" ? new Error("Le traitement des photos n’est pas disponible.") : new Error("Le traitement des photos n’a pas pu démarrer."));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error("Le fichier photo n’a pas pu être préparé."));
    });
  });
}

async function writeSafeInputs(directory: string, images: PhotoEditImage[]): Promise<string[]> {
  return Promise.all(images.map(async (image, index) => {
    const extension = image.contentType === "image/png" ? "png" : image.contentType === "image/webp" ? "webp" : "jpg";
    const filename = path.join(directory, `input-${index}.${extension}`);
    await writeFile(filename, image.data, { flag: "wx", mode: 0o600 });
    return filename;
  }));
}

/**
 * One individual photo for providers that accept several images (merge). Same cleaning as the
 * single-photo path (no EXIF/location), capped at 2048 px so six faces stay well under request limits.
 */
export async function preparePhotoEditOriginal(image: PhotoEditImage): Promise<PhotoEditImage> {
  const validated = validatePhotoEditImage(image.data, image.contentType);
  const directory = await mkdtemp(path.join(tmpdir(), "kam-focus-photo-original-"));
  try {
    const [input] = await writeSafeInputs(directory, [validated]);
    const output = path.join(directory, "clean.jpg");
    await runFfmpeg([
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-threads", "1", "-i", input,
      "-map", "0:v:0", "-frames:v", "1", "-map_metadata", "-1",
      "-vf", "scale='min(2048,iw)':'min(2048,ih)':force_original_aspect_ratio=decrease,setsar=1",
      "-an", "-sn", "-dn", "-c:v", "mjpeg", "-q:v", "3", output,
    ]);
    const clean = await readFile(output);
    if (!clean.length || clean.length > MAX_PROVIDER_IMAGE_BYTES) throw new Error("La photo préparée dépasse la limite du service de retouche.");
    return validatePhotoEditImage(clean, "image/jpeg", MAX_PROVIDER_IMAGE_BYTES);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function preparePhotoEditInput(mode: PhotoEditMode, images: PhotoEditImage[]): Promise<PhotoEditImage> {
  validateModeReferenceCount(mode, images.length);
  const validated = images.map((image) => validatePhotoEditImage(image.data, image.contentType));
  if (mode === "enhance") {
    // The photo editor accepts one image. Strip EXIF/location metadata before sending.
    const directory = await mkdtemp(path.join(tmpdir(), "kam-focus-photo-enhance-"));
    try {
      const [input] = await writeSafeInputs(directory, validated);
      const output = path.join(directory, "clean.jpg");
      await runFfmpeg([
        "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-threads", "1", "-i", input,
        "-map", "0:v:0", "-frames:v", "1", "-map_metadata", "-1",
        "-vf", "scale='min(4096,iw)':'min(4096,ih)':force_original_aspect_ratio=decrease,setsar=1",
        "-an", "-sn", "-dn", "-c:v", "mjpeg", "-q:v", "2", output,
      ]);
      const clean = await readFile(output);
      if (!clean.length || clean.length > MAX_PROVIDER_IMAGE_BYTES) throw new Error("La photo préparée dépasse la limite du service de retouche.");
      return validatePhotoEditImage(clean, "image/jpeg", MAX_PROVIDER_IMAGE_BYTES);
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  const directory = await mkdtemp(path.join(tmpdir(), "kam-focus-photo-merge-"));
  try {
    const inputs = await writeSafeInputs(directory, validated);
    const columns = Math.ceil(Math.sqrt(inputs.length));
    const layout = inputs.map((_, index) => `${(index % columns) * BOARD_CELL}_${Math.floor(index / columns) * BOARD_CELL}`).join("|");
    const filters = inputs.map((_, index) => `[${index}:v]scale=${BOARD_CELL}:${BOARD_CELL}:force_original_aspect_ratio=decrease,pad=${BOARD_CELL}:${BOARD_CELL}:(ow-iw)/2:(oh-ih)/2:color=0x181321,setsar=1[p${index}]`).join(";");
    const stack = `${inputs.map((_, index) => `[p${index}]`).join("")}xstack=inputs=${inputs.length}:layout=${layout}:fill=0x181321[out]`;
    const output = path.join(directory, "reference-board.jpg");
    await runFfmpeg([
      "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-threads", "1",
      ...inputs.flatMap((input) => ["-i", input]),
      "-filter_complex", `${filters};${stack}`, "-map", "[out]", "-frames:v", "1", "-map_metadata", "-1",
      "-an", "-sn", "-dn", "-c:v", "mjpeg", "-q:v", "2", output,
    ]);
    const board = await readFile(output);
    if (!board.length || board.length > MAX_PROVIDER_IMAGE_BYTES) throw new Error("La planche de références dépasse la limite du service de retouche.");
    return validatePhotoEditImage(board, "image/jpeg", MAX_PROVIDER_IMAGE_BYTES);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
