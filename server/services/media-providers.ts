import { ENV } from "../_core/env";
import { VIDEO_MAX_REFERENCES, VIDEO_REFERENCE_TOTAL_MAX_BYTES, videoPromptWithReferences, type VideoImage } from "../../shared/video-inspiration";
import { videoPromptWithOriginalDialogue } from "../../shared/video-dialogue";
import { VIDEO_SOURCE_MAX_BYTES, VIDEO_SOURCE_DURATION_TOO_SHORT_MESSAGE, VIDEO_SOURCE_MAX_SECONDS, minimumVideoDurationForSource, videoPromptWithSource, type VideoSourceClip } from "../../shared/video-source";
import type { PhotoEditImage, PhotoEditMode } from "../../shared/photo-edit";
import { DEFAULT_VIDEO_DURATION_SECONDS, type VideoResolution } from "../../shared/video-duration";
import { isResolutionFailure, isSafetyOrContentFailure, preferredVideoResolution } from "./video-resolution";

const GOOGLE_API = "https://generativelanguage.googleapis.com/v1beta";
const FREE_AI_API = "https://api.free.ai/v1";
export const FLUX_MODEL = "flux2-klein";
export const GEMINI_OMNI_FLASH_MODEL = "gemini-omni-1.2-flash";
export const LYRIA_MODEL = "lyria-3.5";
const MAX_PROVIDER_ERROR_BYTES = 1 * 1024 * 1024;
const MAX_SMALL_JSON_BYTES = 2 * 1024 * 1024;
const MAX_LYRIA_JSON_BYTES = 55 * 1024 * 1024;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_VIDEO_INTERACTION_JSON_BYTES = Math.ceil(MAX_VIDEO_BYTES * 4 / 3) + MAX_SMALL_JSON_BYTES;
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const GEMINI_API_REVISION = "2026-05-20";

export class ProviderError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;
  readonly quota: boolean;
  /** True when Google refused the request because of the output resolution (never set for safety/content). */
  readonly resolutionRejected: boolean;

  constructor(status: number, retryAfterMs: number | null, message: string, options: { resolutionRejected?: boolean } = {}) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.quota = status === 429 || /quota|resource.?exhausted/i.test(message);
    this.resolutionRejected = options.resolutionRejected === true;
  }
}

function retryAfterMs(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 30 * 60_000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, Math.min(date - Date.now(), 30 * 60_000)) : null;
}

async function providerError(response: Response, provider: string): Promise<ProviderError> {
  // Do not surface provider response bodies: they can contain private request or account data.
  const text = (await readResponseBytes(response, MAX_PROVIDER_ERROR_BYTES).catch(() => Buffer.alloc(0))).toString("utf8");
  const quota = response.status === 429 || /quota|resource.?exhausted/i.test(text);
  const resolutionRejected = isResolutionFailure({ status: response.status, body: text });
  return new ProviderError(response.status, retryAfterMs(response.headers.get("retry-after")), quota ? `${provider} a atteint son quota ou sa limite de débit.` : `${provider} a refusé la requête (HTTP ${response.status}).`, { resolutionRejected });
}

async function readResponseBytes(response: Response, maxBytes: number): Promise<Buffer> {
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) throw new Error("La réponse fournisseur dépasse la taille maximale autorisée.");
  if (!response.body) return Buffer.alloc(0);

  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) throw new Error("La réponse fournisseur dépasse la taille maximale autorisée.");
      chunks.push(Buffer.from(value));
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, totalBytes);
}

async function readJson<T>(response: Response, maxBytes = MAX_SMALL_JSON_BYTES): Promise<T> {
  const bytes = await readResponseBytes(response, maxBytes);
  try {
    return JSON.parse(bytes.toString("utf8")) as T;
  } catch {
    throw new Error("Le fournisseur a renvoyé une réponse JSON invalide.");
  }
}

function isGoogleDownloadHost(hostname: string): boolean {
  return hostname === "googleapis.com" || hostname.endsWith(".googleapis.com")
    || hostname === "googleusercontent.com" || hostname.endsWith(".googleusercontent.com");
}

function assertHttpsUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("Le fournisseur a renvoyé une URL de média invalide."); }
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Le fournisseur a renvoyé une URL de média non sécurisée.");
  return url;
}

export async function generateFreeAiImage(
  prompt: string,
  aspectRatio: "1:1" | "16:9" | "9:16" | "4:3" | "3:4" = "1:1",
  reportProgress?: (percent: number, label: string) => Promise<void>,
) {
  if (!ENV.freeAiApiKey) throw new Error("La clé Free.ai n’est pas disponible côté serveur.");
  await reportProgress?.(16, "Votre image prend forme.");
  const response = await fetch(`${FREE_AI_API}/image/generate/`, {
    method: "POST",
    headers: { Authorization: `Bearer ${ENV.freeAiApiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, model: FLUX_MODEL, aspect_ratio: aspectRatio }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) throw await providerError(response, "Free.ai");
  const result = await readJson<{ image_url?: string; free_ai_usage?: { tokens_used?: number; tokens_charged?: number; model?: string } }>(response);
  if (typeof result.image_url !== "string") throw new Error("Free.ai n’a pas renvoyé d’image exploitable.");
  await reportProgress?.(82, "Votre image est prête, dernière étape.");
  const imageUrl = assertHttpsUrl(result.image_url);
  const media = await downloadMedia(imageUrl.toString(), MAX_IMAGE_BYTES);
  await reportProgress?.(92, "Votre image est reçue.");
  return { ...media, usage: result.free_ai_usage ?? null };
}

export async function editFreeAiImage(
  mode: PhotoEditMode,
  image: PhotoEditImage,
  prompt: string,
  reportProgress?: (percent: number, label: string) => Promise<void>,
) {
  if (!ENV.freeAiApiKey) throw new Error("La clé Free.ai n’est pas disponible côté serveur.");
  if (!image.data.length || image.data.length > 10 * 1024 * 1024
    || !["image/jpeg", "image/png", "image/webp"].includes(image.contentType)) {
    throw new Error("La photo ne respecte pas les limites du service de retouche.");
  }
  await reportProgress?.(18, mode === "enhance" ? "Votre photo est préparée." : "Vos photos sont réunies pour la retouche.");
  const body = new FormData();
  const extension = image.contentType === "image/jpeg" ? "jpg" : image.contentType.slice("image/".length);
  body.append("image", new Blob([new Uint8Array(image.data)], { type: image.contentType }), `kam-focus-reference.${extension}`);
  const endpoint = mode === "enhance" ? "enhance" : "edit";
  if (mode === "merge") body.append("prompt", prompt);

  const response = await fetch(`${FREE_AI_API}/image/${endpoint}/`, {
    method: "POST",
    headers: { Authorization: `Bearer ${ENV.freeAiApiKey}` },
    body,
    signal: AbortSignal.timeout(5 * 60_000),
  });
  if (!response.ok) throw await providerError(response, "Free.ai image");
  const result = await readJson<{ image_url?: string; free_ai_usage?: { tokens_used?: number; tokens_charged?: number; model?: string } }>(response);
  if (typeof result.image_url !== "string") throw new Error("Free.ai n’a pas renvoyé le résultat de la photo.");
  await reportProgress?.(82, "Votre photo est prête, dernière étape.");
  const imageUrl = assertHttpsUrl(result.image_url);
  const media = await downloadMedia(imageUrl.toString(), MAX_IMAGE_BYTES);
  if (!["image/jpeg", "image/png", "image/webp"].includes(media.contentType)) {
    throw new Error("Free.ai a renvoyé un format d’image inattendu.");
  }
  await reportProgress?.(92, "Votre photo retouchée est reçue.");
  return { ...media, usage: result.free_ai_usage ?? null };
}

export type GeminiOmniFlashStart = {
  /** Interaction ID (`v1_…`) to poll with {@link pollGeminiOmniFlashVideo}. */
  interactionId: string;
  /** Normalized `files/{id}` reference when Google already returned one on creation, else null. */
  videoUri: string | null;
};

export type GeminiOmniStartOptions = {
  /**
   * Long videos: the exact last frame of the previous segment. Sent as the last input image
   * (single-image generation supports up to 15 s) so the new clip starts where the last one ended.
   */
  continuityFrame?: VideoImage;
  /** Already-final prompt (continuity instructions added by the caller). */
  rawPrompt?: boolean;
};

export async function startGeminiOmniFlashVideo(prompt: string, resolution: VideoResolution = preferredVideoResolution(), references: VideoImage[] = [], sourceVideo?: VideoSourceClip, durationSeconds: number = DEFAULT_VIDEO_DURATION_SECONDS, options: GeminiOmniStartOptions = {}): Promise<GeminiOmniFlashStart> {
  if (!Number.isInteger(durationSeconds) || durationSeconds < 3 || durationSeconds > 15) {
    throw new Error("La durée d’un clip Gemini Omni Flash doit être comprise entre 3 et 15 secondes.");
  }
  if (options.continuityFrame && (sourceVideo || references.length + 1 > VIDEO_MAX_REFERENCES)) {
    throw new Error(`Jusqu’à ${VIDEO_MAX_REFERENCES} images, image de continuité comprise, sont autorisées.`);
  }
  if (references.length > VIDEO_MAX_REFERENCES) throw new Error(`Jusqu’à ${VIDEO_MAX_REFERENCES} références sont autorisées.`);
  if (references.reduce((total, image) => total + image.data.length, 0) > VIDEO_REFERENCE_TOTAL_MAX_BYTES) {
    throw new Error("Les références vidéo dépassent la limite totale de 3 Mo.");
  }
  if (sourceVideo && (!references.length || !sourceVideo.data.length || sourceVideo.data.length > VIDEO_SOURCE_MAX_BYTES
    || sourceVideo.contentType !== "video/mp4" || !Number.isFinite(sourceVideo.durationSeconds)
    || sourceVideo.durationSeconds <= 0 || sourceVideo.durationSeconds > VIDEO_SOURCE_MAX_SECONDS)) {
    throw new Error("Choisissez une photo de personnage et une vidéo valide de 15 secondes maximum.");
  }
  // Gemini Omni Flash uses `response_format.duration` over any length in the prompt, so an
  // edit shorter than the source clip would be cut. Never send such a request.
  if (sourceVideo && durationSeconds < (minimumVideoDurationForSource(sourceVideo.durationSeconds) ?? Infinity)) {
    throw new Error(VIDEO_SOURCE_DURATION_TOO_SHORT_MESSAGE);
  }
  if (!ENV.geminiApiKey) throw new Error("La clé Google Gemini n’est pas disponible côté serveur.");
  const providerPrompt = options.rawPrompt ? prompt : videoPromptWithOriginalDialogue(sourceVideo
    ? videoPromptWithSource(prompt, references.length) : videoPromptWithReferences(prompt, references.length));
  const response = await fetch(`${GOOGLE_API}/interactions`, {
    method: "POST",
    headers: {
      "x-goog-api-key": ENV.geminiApiKey,
      "Content-Type": "application/json",
      "Api-Revision": GEMINI_API_REVISION,
    },
    body: JSON.stringify({
      model: GEMINI_OMNI_FLASH_MODEL,
      input: references.length || sourceVideo || options.continuityFrame ? [
        ...(sourceVideo ? [{ type: "video", data: sourceVideo.data.toString("base64"), mime_type: sourceVideo.contentType }] : []),
        ...references.map(image => ({ type: "image", data: image.data.toString("base64"), mime_type: image.contentType })),
        // Last image = continuity frame, so reference image 1 stays the identity anchor.
        ...(options.continuityFrame ? [{ type: "image", data: options.continuityFrame.data.toString("base64"), mime_type: options.continuityFrame.contentType }] : []),
        { type: "text", text: providerPrompt },
      ] : providerPrompt,
      background: true,
      // Background interactions require storage so their IDs can be polled.
      store: true,
      response_format: { type: "video", resolution, duration: `${durationSeconds}s`, delivery: "uri" },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw await providerError(response, "Google Gemini Omni Flash");
  const result = await readJson<GeminiInteraction>(response);
  if (typeof result.id !== "string" || !/^v1_[A-Za-z0-9_-]{1,512}$/.test(result.id)) {
    throw new Error("Google Gemini Omni Flash n’a pas renvoyé un identifiant d’interaction valide.");
  }
  return { interactionId: result.id, videoUri: creationVideoUri(result) };
}

export type GeminiRetryKind = "transient" | "quota";
export type GeminiOmniFlashPollResult =
  | { done: false }
  | { done: true; error: string; retry?: GeminiRetryKind; resolutionRejected?: boolean }
  | { done: true; video: { data: Buffer; contentType: string } };

/**
 * Reads the diagnostic entries of a failed interaction (`errors`, or a single `error`).
 * Entries are strings or objects; only well-known code tokens are kept, never raw provider text.
 */
export function classifyInteractionFailure(interaction: Pick<GeminiInteraction, "errors" | "error">): { retry: GeminiRetryKind | null; codes: string[]; resolutionRejected: boolean; safety: boolean } {
  const raw = interaction.errors ?? interaction.error;
  const entries = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  const tokens: string[] = [];
  for (const entry of entries) {
    if (typeof entry === "string" || typeof entry === "number") tokens.push(String(entry));
    else if (entry && typeof entry === "object") {
      for (const key of ["code", "status", "type", "reason", "message"]) {
        const value = (entry as Record<string, unknown>)[key];
        if (typeof value === "string" || typeof value === "number") tokens.push(String(value));
      }
    }
  }
  const haystack = tokens.join(" ").toUpperCase();
  const known = haystack.match(/RESOURCE_EXHAUSTED|RATE_LIMIT_EXCEEDED|QUOTA_EXCEEDED|TOO_MANY_REQUESTS|SERVICE_UNAVAILABLE|UNAVAILABLE|DEADLINE_EXCEEDED|INTERNAL|API_ERROR|INVALID_ARGUMENT|PERMISSION_DENIED|FAILED_PRECONDITION|\b(?:429|500|502|503|504)\b/g) ?? [];
  const codes = [...new Set(known)];
  const safety = isSafetyOrContentFailure(haystack);
  const resolutionRejected = isResolutionFailure({ body: haystack, codes });
  if (/RESOURCE_EXHAUSTED|RATE_LIMIT_EXCEEDED|QUOTA_EXCEEDED|TOO_MANY_REQUESTS|\b429\b/.test(haystack)) return { retry: "quota", codes, resolutionRejected: false, safety };
  if (/UNAVAILABLE|DEADLINE_EXCEEDED|INTERNAL|API_ERROR|\b(?:500|502|503|504)\b/.test(haystack)) return { retry: "transient", codes, resolutionRejected: false, safety };
  return { retry: null, codes, resolutionRejected, safety };
}

export async function pollGeminiOmniFlashVideo(interactionId: string, options: { creationUri?: string | null } = {}): Promise<GeminiOmniFlashPollResult> {
  if (!ENV.geminiApiKey) throw new Error("La clé Google Gemini n’est pas disponible côté serveur.");
  // Operation names stored by the retired video operations API ("models/…/operations/…") cannot be resumed.
  if (/^(models\/[A-Za-z0-9._-]+\/operations|operations)\/[A-Za-z0-9._-]+$/.test(interactionId)) {
    return { done: true, error: "Ce travail utilise l’ancienne API de génération vidéo Google, retirée le 22 octobre 2026. Son rendu ne peut pas être repris et ne sera pas relancé." };
  }
  if (!/^v1_[A-Za-z0-9_-]{1,512}$/.test(interactionId)) throw new Error("Identifiant d’interaction Gemini non valide.");
  const response = await fetch(`${GOOGLE_API}/interactions/${encodeURIComponent(interactionId)}`, {
    headers: { "x-goog-api-key": ENV.geminiApiKey, "Api-Revision": GEMINI_API_REVISION },
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 404) return { done: true, error: "L’interaction vidéo Google est introuvable ou expirée; son rendu ne peut pas être récupéré." };
  if (!response.ok) throw await providerError(response, "Google Gemini Omni Flash");
  const result = await readJson<GeminiInteraction>(response, MAX_VIDEO_INTERACTION_JSON_BYTES);
  if (result.status === "in_progress" || result.status === "queued") return { done: false };
  if (result.status === "failed") {
    const failure = classifyInteractionFailure(result);
    const suffix = failure.codes.length ? ` (${failure.codes.join(", ")})` : "";
    return {
      done: true,
      error: failure.retry === "quota"
        ? `Google Gemini Omni Flash a atteint son quota ou sa limite de débit${suffix}.`
        : failure.retry === "transient"
          ? `Google Gemini Omni Flash a rencontré une erreur temporaire${suffix}.`
          : `La génération vidéo Google Gemini Omni Flash a échoué${suffix}.`,
      ...(failure.retry ? { retry: failure.retry } : {}),
      ...(failure.resolutionRejected ? { resolutionRejected: true } : {}),
    };
  }
  if (result.status === "cancelled") return { done: true, error: "La génération vidéo Google a été annulée." };
  if (result.status !== "completed" && result.status !== "incomplete") {
    return { done: true, error: "La génération vidéo Google s’est terminée sans résultat exploitable." };
  }

  const videoOutput = result.steps?.flatMap((step) => step.type === "model_output" ? step.content ?? [] : [])
    .find((content) => content.type === "video");
  const uri = typeof videoOutput?.uri === "string" ? videoOutput.uri : options.creationUri ?? undefined;
  if (!videoOutput && !uri) {
    const failure = classifyInteractionFailure(result);
    const incomplete = result.status === "incomplete"
      ? "Google Gemini Omni Flash a renvoyé un résultat incomplet sans vidéo."
      : "Google Gemini Omni Flash a terminé sans fournir de vidéo.";
    return { done: true, error: incomplete, ...(failure.resolutionRejected ? { resolutionRejected: true } : {}) };
  }

  // Prefer inline data (what GET /interactions/{id} returns today), then the Files URI.
  if (typeof videoOutput?.data === "string") {
    const data = decodeBase64(videoOutput.data, MAX_VIDEO_BYTES, "La vidéo renvoyée dépasse la taille maximale autorisée.");
    if (data.length === 0) return { done: true, error: "Google Gemini Omni Flash a renvoyé une vidéo vide." };
    return { done: true, video: { data, contentType: videoOutput.mime_type ?? "video/mp4" } };
  }
  if (typeof uri !== "string") return { done: true, error: "Google Gemini Omni Flash a terminé sans URI de vidéo exploitable." };

  const fileId = googleGeneratedFileId(uri);
  const fileResponse = await fetch(`${GOOGLE_API}/files/${encodeURIComponent(fileId)}`, {
    headers: { "x-goog-api-key": ENV.geminiApiKey },
    signal: AbortSignal.timeout(30_000),
  });
  if (fileResponse.status === 404) return { done: true, error: "Le fichier vidéo généré par Google est introuvable ou expiré." };
  if (!fileResponse.ok) throw await providerError(fileResponse, "Google Gemini Files API");
  const file = await readJson<{ state?: string }>(fileResponse);
  if (file.state === "PROCESSING") return { done: false };
  if (file.state === "FAILED") return { done: true, error: "Le fichier vidéo Google n’a pas pu être préparé." };
  if (file.state !== "ACTIVE") return { done: true, error: "Google Files API a renvoyé un état de fichier inconnu." };

  const video = await downloadGoogleGeneratedFile(fileId, MAX_VIDEO_BYTES);
  if (!video.contentType.startsWith("video/")) throw new Error("Google Files API a renvoyé un type de média inattendu pour la vidéo.");
  return { done: true, video };
}

export async function generateLyriaMusic(prompt: string) {
  if (!ENV.geminiApiKey) throw new Error("La clé Google Gemini n’est pas disponible côté serveur.");
  const response = await fetch(`${GOOGLE_API}/interactions`, {
    method: "POST",
    headers: {
      "x-goog-api-key": ENV.geminiApiKey,
      "Content-Type": "application/json",
      "Api-Revision": GEMINI_API_REVISION,
    },
    body: JSON.stringify({ model: LYRIA_MODEL, input: prompt, store: false }),
    signal: AbortSignal.timeout(180_000),
  });
  if (!response.ok) throw await providerError(response, "Google Lyria");
  const result = await readJson<GeminiInteraction>(response, MAX_LYRIA_JSON_BYTES);
  const content = result.steps?.flatMap((step) => step.type === "model_output" ? step.content ?? [] : []) ?? [];
  const audioOutput = content.filter((block) => block.type === "audio").at(-1);
  if (typeof audioOutput?.data !== "string" || !audioOutput.data) throw new Error("Google Lyria n’a pas renvoyé de piste audio exploitable.");
  const data = decodeBase64(audioOutput.data, MAX_AUDIO_BYTES, "La piste audio renvoyée dépasse la limite autorisée.");
  if (data.length === 0) throw new Error("Google Lyria a renvoyé une piste audio vide.");
  const contentType = audioOutput.mime_type ?? "audio/mpeg";
  if (!["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav"].includes(contentType)) {
    throw new Error("Google Lyria a renvoyé un format audio inattendu.");
  }
  const lyrics = content.filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text!.trim()).filter(Boolean).join("\n") || null;
  return { data, contentType, lyrics };
}

type GeminiInteractionContent = { type?: string; data?: string; uri?: string; mime_type?: string; text?: string };
type GeminiInteraction = {
  id?: string;
  status?: string;
  errors?: unknown;
  error?: unknown;
  steps?: { type?: string; content?: GeminiInteractionContent[] }[];
};

function creationVideoUri(interaction: GeminiInteraction): string | null {
  const uri = interaction.steps?.flatMap((step) => step.type === "model_output" ? step.content ?? [] : [])
    .find((content) => content.type === "video")?.uri;
  if (typeof uri !== "string") return null;
  try { return `files/${googleGeneratedFileId(uri)}`; } catch { return null; }
}

function decodeBase64(encoded: string, maxBytes: number, limitMessage: string): Buffer {
  const maxEncodedLength = Math.ceil(maxBytes / 3) * 4;
  if (encoded.length > maxEncodedLength) throw new Error(limitMessage);
  if (encoded.length === 0 || encoded.length % 4 !== 0
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
    throw new Error("Le fournisseur a renvoyé des données base64 invalides.");
  }
  const data = Buffer.from(encoded, "base64");
  if (data.length > maxBytes) throw new Error(limitMessage);
  return data;
}

/**
 * Accepts the official Files references: `files/{id}`, `files/{id}:download`, and
 * `https://generativelanguage.googleapis.com/v1beta/files/{id}[:download][?alt=media]`.
 */
export function googleGeneratedFileId(uri: string): string {
  const relative = /^files\/([A-Za-z0-9_-]{1,256})(?::download)?(?:\?alt=media)?$/.exec(uri);
  if (relative) return relative[1];
  const parsed = assertHttpsUrl(uri);
  const filePath = /^\/v1(?:beta)?\/files\/([A-Za-z0-9_-]{1,256})(?::download)?$/.exec(parsed.pathname);
  if (parsed.hostname !== "generativelanguage.googleapis.com" || parsed.port || (parsed.search !== "" && parsed.search !== "?alt=media") || parsed.hash || !filePath) {
    throw new Error("L’URI vidéo Google ne correspond pas à un fichier Gemini autorisé.");
  }
  return filePath[1];
}

async function downloadGoogleGeneratedFile(fileId: string, maxBytes: number): Promise<{ data: Buffer; contentType: string }> {
  const url = `${GOOGLE_API}/files/${encodeURIComponent(fileId)}:download?alt=media`;
  const first = await fetch(url, {
    headers: { "x-goog-api-key": ENV.geminiApiKey },
    redirect: "manual",
    signal: AbortSignal.timeout(120_000),
  });
  let response = first;
  if (first.status >= 300 && first.status < 400) {
    const location = first.headers.get("location");
    if (!location) throw new Error("Google n’a pas fourni de destination de téléchargement.");
    const redirected = assertHttpsUrl(new URL(location, url).toString());
    const allowed = isGoogleDownloadHost(redirected.hostname);
    if (!allowed) throw new Error("La destination vidéo Google n’est pas autorisée.");
    response = await fetch(redirected, { redirect: "error", signal: AbortSignal.timeout(120_000) });
  }
  return consumeMediaResponse(response, maxBytes);
}

async function downloadMedia(url: string, maxBytes: number): Promise<{ data: Buffer; contentType: string }> {
  const response = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(90_000) });
  const finalUrl = assertHttpsUrl(response.url || url);
  if (!response.ok) throw new Error(`Téléchargement du média refusé (HTTP ${response.status}).`);
  if (Number(response.headers.get("content-length") ?? 0) > maxBytes) throw new Error("Le fichier média dépasse la taille maximale autorisée.");
  const media = await consumeMediaResponse(response, maxBytes);
  // Make sure redirect chains do not end at a local or insecure destination.
  if (finalUrl.hostname === "localhost" || finalUrl.hostname.endsWith(".local")) throw new Error("Destination média locale refusée.");
  return media;
}

export async function consumeMediaResponse(response: Response, maxBytes: number): Promise<{ data: Buffer; contentType: string }> {
  if (!response.ok) throw new Error(`Téléchargement du média refusé (HTTP ${response.status}).`);
  const contentType = (response.headers.get("content-type") ?? "application/octet-stream").split(";")[0].trim().toLowerCase();
  const bytes = await readResponseBytes(response, maxBytes);
  if (bytes.length === 0 || bytes.length > maxBytes) throw new Error("Le fichier média est vide ou dépasse la taille maximale autorisée.");
  return { data: bytes, contentType };
}
