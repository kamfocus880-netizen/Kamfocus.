import { ENV } from "../_core/env";
import { VIDEO_MAX_REFERENCES, VIDEO_REFERENCE_TOTAL_MAX_BYTES, videoPromptWithReferences, type VideoImage } from "../../shared/video-inspiration";
import { MUSIC_MAX_REFERENCES, type MusicImage } from "../../shared/music-references";
import { videoPromptWithOriginalDialogue } from "../../shared/video-dialogue";
import { VIDEO_SOURCE_MAX_BYTES, VIDEO_SOURCE_DURATION_TOO_SHORT_MESSAGE, VIDEO_SOURCE_MAX_SECONDS, minimumVideoDurationForSource, videoPromptWithSource, type VideoSourceClip } from "../../shared/video-source";
import type { PhotoEditImage, PhotoEditMode } from "../../shared/photo-edit";
import { DEFAULT_VIDEO_DURATION_SECONDS, type VideoResolution } from "../../shared/video-duration";
import { isResolutionFailure, isSafetyOrContentFailure, preferredVideoResolution } from "./video-resolution";

const GOOGLE_API = "https://generativelanguage.googleapis.com/v1beta";
const HF_ROUTER = "https://router.huggingface.co";
const HF_HUB = "https://huggingface.co";
/** Hugging Face models (override with HF_IMAGE_MODEL / HF_IMAGE_EDIT_MODEL). */
export const HF_DEFAULT_IMAGE_MODEL = "black-forest-labs/FLUX.1-schnell";
export const HF_DEFAULT_EDIT_MODEL = "black-forest-labs/FLUX.1-Kontext-dev";
export const GEMINI_OMNI_FLASH_MODEL = "gemini-omni-1.2-flash";
export const LYRIA_MODEL = "lyria-3.5";
export const LYRIA_FALLBACK_MODELS = ["lyria-3-pro-preview", "lyria-3-clip-preview"] as const;
const MAX_PROVIDER_ERROR_BYTES = 1 * 1024 * 1024;
const MAX_SMALL_JSON_BYTES = 2 * 1024 * 1024;
const MAX_LYRIA_JSON_BYTES = 55 * 1024 * 1024;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_VIDEO_INTERACTION_JSON_BYTES = Math.ceil(MAX_VIDEO_BYTES * 4 / 3) + MAX_SMALL_JSON_BYTES;
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const LYRIA_TIMEOUT_MS = 180_000;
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

export function huggingFaceImageModel(): string {
  return (ENV.huggingFaceImageModel ?? "").trim() || HF_DEFAULT_IMAGE_MODEL;
}

export function huggingFaceEditModel(): string {
  return (ENV.huggingFaceEditModel ?? "").trim() || HF_DEFAULT_EDIT_MODEL;
}

function huggingFaceToken(): string {
  const token = (ENV.huggingFaceToken ?? "").trim();
  if (!token) throw new Error("Le jeton Hugging Face (HF_TOKEN) n’est pas disponible côté serveur.");
  return token;
}

type HfProvider = "hf-inference" | "fal-ai";
type HfRoute = { provider: HfProvider; providerId: string };
const HF_SUPPORTED_PROVIDERS: HfProvider[] = ["hf-inference", "fal-ai"];
const HF_ROUTE_CACHE = new Map<string, { at: number; route: HfRoute }>();
const HF_MAX_ATTEMPTS = 6;

const HF_FAL_IMAGE_SIZE = { "1:1": "square_hd", "16:9": "landscape_16_9", "9:16": "portrait_16_9", "4:3": "landscape_4_3", "3:4": "portrait_4_3" } as const;
const HF_PIXEL_SIZE = { "1:1": [1024, 1024], "16:9": [1344, 768], "9:16": [768, 1344], "4:3": [1152, 864], "3:4": [864, 1152] } as const;

function hfError(status: number, retryAfter: string | null): ProviderError {
  const wait = retryAfterMs(retryAfter);
  if (status === 401 || status === 403) return new ProviderError(status, wait, "Hugging Face a refusé le jeton : vérifiez HF_TOKEN (permission « Inference Providers » requise).");
  if (status === 402) return new ProviderError(status, wait, "Les crédits gratuits Hugging Face de ce mois sont épuisés.");
  if (status === 404) return new ProviderError(status, wait, "Hugging Face ne propose pas ce modèle d’image pour le moment.");
  if (status === 429) return new ProviderError(status, wait, "Hugging Face a atteint son quota ou sa limite de débit.");
  if (status === 503) return new ProviderError(status, wait, "Le modèle Hugging Face est en cours de chargement, réessayez dans un instant.");
  return new ProviderError(status, wait, `Hugging Face a refusé la requête (HTTP ${status}).`);
}

async function hfSleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

/** Finds which Inference Provider serves the model (hf-inference first, then fal-ai). */
async function resolveHfRoute(model: string, task: "text-to-image" | "image-to-image"): Promise<HfRoute> {
  const cacheKey = `${task}:${model}:${(ENV.huggingFaceProvider ?? "").trim()}`;
  const cached = HF_ROUTE_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.at < 60 * 60_000) return cached.route;
  let mapping: Record<string, { status?: string; providerId?: string; task?: string }> | null = null;
  try {
    const response = await fetch(`${HF_HUB}/api/models/${model.split("/").map(encodeURIComponent).join("/")}?expand%5B%5D=inferenceProviderMapping`, { signal: AbortSignal.timeout(15_000) });
    if (response.ok) {
      const body = await readJson<{ inferenceProviderMapping?: typeof mapping }>(response);
      mapping = body.inferenceProviderMapping ?? {};
    }
  } catch { /* Hub unreachable: fall back to the model id on hf-inference below. */ }
  if (!mapping) {
    return { provider: "hf-inference", providerId: model };
  }
  const wanted = (ENV.huggingFaceProvider ?? "").trim().toLowerCase();
  const order = (wanted ? [wanted as HfProvider] : []).concat(HF_SUPPORTED_PROVIDERS.filter((name) => name !== wanted));
  for (const name of order) {
    const entry = mapping[name];
    if (!entry || !HF_SUPPORTED_PROVIDERS.includes(name) || entry.status === "error" || !entry.providerId) continue;
    if (entry.task && entry.task !== task) continue;
    const route = { provider: name, providerId: entry.providerId };
    HF_ROUTE_CACHE.set(cacheKey, { at: Date.now(), route });
    return route;
  }
  throw new Error(`Le modèle Hugging Face « ${model} » n’est servi par aucun fournisseur compatible. Définissez ${task === "text-to-image" ? "HF_IMAGE_MODEL" : "HF_IMAGE_EDIT_MODEL"} avec un autre modèle.`);
}

function sniffImageType(bytes: Buffer): string | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length > 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length > 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

async function imageFromBytesResponse(response: Response): Promise<{ data: Buffer; contentType: string }> {
  const bytes = await readResponseBytes(response, MAX_IMAGE_BYTES);
  const sniffed = sniffImageType(bytes);
  if (sniffed) return { data: bytes, contentType: sniffed };
  // Some providers answer JSON with a base64 image.
  try {
    const json = JSON.parse(bytes.toString("utf8")) as { data?: Array<{ b64_json?: string }> };
    const b64 = json.data?.[0]?.b64_json;
    if (typeof b64 === "string") {
      const decoded = Buffer.from(b64, "base64");
      const type = sniffImageType(decoded);
      if (type) return { data: decoded, contentType: type };
    }
  } catch { /* not JSON */ }
  throw new Error("Hugging Face n’a pas renvoyé d’image exploitable.");
}

/** hf-inference answers with raw image bytes. A cold model answers 503: wait and retry. */
async function callHfInference(model: string, payload: Record<string, unknown>, timeoutMs: number, report?: (percent: number, label: string) => Promise<void>) {
  const token = huggingFaceToken();
  const deadline = Date.now() + timeoutMs;
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(`${HF_ROUTER}/hf-inference/models/${model}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "image/png" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(Math.max(5_000, deadline - Date.now())),
    });
    if (response.ok) return imageFromBytesResponse(response);
    const bodyText = (await readResponseBytes(response, MAX_PROVIDER_ERROR_BYTES).catch(() => Buffer.alloc(0))).toString("utf8");
    if (response.status === 503 && attempt < HF_MAX_ATTEMPTS && Date.now() < deadline) {
      let estimated = 20;
      try { estimated = Number((JSON.parse(bodyText) as { estimated_time?: number }).estimated_time) || 20; } catch { /* keep default */ }
      await report?.(20, "Le modèle d’image se prépare, un instant.");
      await hfSleep(Math.min(Math.max(estimated, 5), 30) * 1000);
      continue;
    }
    throw hfError(response.status, response.headers.get("retry-after"));
  }
}

/** fal-ai through the Hugging Face router: queue API (submit, poll status, fetch result, download image URL). */
async function callHfFal(providerId: string, payload: Record<string, unknown>, timeoutMs: number) {
  const token = huggingFaceToken();
  const deadline = Date.now() + timeoutMs;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const query = "?_subdomain=queue";
  const submit = await fetch(`${HF_ROUTER}/fal-ai/${providerId}${query}`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(Math.max(5_000, Math.min(120_000, deadline - Date.now()))),
  });
  if (!submit.ok) throw hfError(submit.status, submit.headers.get("retry-after"));
  const queued = await readJson<{ request_id?: string; status?: string; response_url?: string; images?: Array<{ url?: string }> }>(submit);
  let result: { images?: Array<{ url?: string }> } = queued;
  if (!queued.images) {
    if (!queued.request_id || !queued.response_url) throw new Error("Hugging Face n’a pas renvoyé de suivi de génération exploitable.");
    const resultPath = new URL(queued.response_url).pathname;
    let status = queued.status;
    while (status !== "COMPLETED") {
      if (Date.now() > deadline) throw new Error("La génération Hugging Face a pris trop de temps.");
      await hfSleep(1_500);
      const poll = await fetch(`${HF_ROUTER}/fal-ai${resultPath}/status${query}`, { headers, signal: AbortSignal.timeout(30_000) });
      if (!poll.ok) throw hfError(poll.status, poll.headers.get("retry-after"));
      status = (await readJson<{ status?: string }>(poll)).status;
    }
    const final = await fetch(`${HF_ROUTER}/fal-ai${resultPath}${query}`, { headers, signal: AbortSignal.timeout(60_000) });
    if (!final.ok) throw hfError(final.status, final.headers.get("retry-after"));
    result = await readJson<{ images?: Array<{ url?: string }> }>(final);
  }
  const url = result.images?.[0]?.url;
  if (typeof url !== "string") throw new Error("Hugging Face n’a pas renvoyé d’image exploitable.");
  if (url.startsWith("data:")) {
    const match = /^data:(image\/[a-z+]+);base64,(.+)$/i.exec(url);
    if (!match) throw new Error("Hugging Face a renvoyé une image illisible.");
    const data = Buffer.from(match[2], "base64");
    return { data, contentType: sniffImageType(data) ?? match[1].toLowerCase() };
  }
  const media = await downloadMedia(assertHttpsUrl(url).toString(), MAX_IMAGE_BYTES);
  return { data: media.data, contentType: sniffImageType(media.data) ?? media.contentType };
}

export async function generateHuggingFaceImage(
  prompt: string,
  aspectRatio: "1:1" | "16:9" | "9:16" | "4:3" | "3:4" = "1:1",
  reportProgress?: (percent: number, label: string) => Promise<void>,
) {
  huggingFaceToken();
  const model = huggingFaceImageModel();
  await reportProgress?.(16, "Votre image prend forme.");
  const route = await resolveHfRoute(model, "text-to-image");
  const timeout = 4 * 60_000;
  const media = route.provider === "fal-ai"
    ? await callHfFal(route.providerId, { prompt, image_size: HF_FAL_IMAGE_SIZE[aspectRatio], num_images: 1 }, timeout)
    : await callHfInference(route.providerId, { inputs: prompt, parameters: { width: HF_PIXEL_SIZE[aspectRatio][0], height: HF_PIXEL_SIZE[aspectRatio][1] } }, timeout, reportProgress);
  await reportProgress?.(92, "Votre image est reçue.");
  return { ...media, usage: { provider: "huggingface", model, via: route.provider } };
}

export async function editHuggingFaceImage(
  mode: PhotoEditMode,
  image: PhotoEditImage,
  prompt: string,
  reportProgress?: (percent: number, label: string) => Promise<void>,
) {
  huggingFaceToken();
  if (!image.data.length || image.data.length > 10 * 1024 * 1024
    || !["image/jpeg", "image/png", "image/webp"].includes(image.contentType)) {
    throw new Error("La photo ne respecte pas les limites du service de retouche.");
  }
  const model = huggingFaceEditModel();
  await reportProgress?.(18, mode === "enhance" ? "Votre photo est préparée." : "Vos photos sont réunies pour la retouche.");
  const route = await resolveHfRoute(model, "image-to-image");
  const base64 = image.data.toString("base64");
  const timeout = 5 * 60_000;
  const media = route.provider === "fal-ai"
    ? await callHfFal(route.providerId, {
      prompt,
      image_url: `data:${image.contentType};base64,${base64}`,
      // Some fal endpoints (FLUX.2, Qwen edit) expect an array instead.
      image_urls: [`data:${image.contentType};base64,${base64}`],
      num_images: 1,
    }, timeout)
    : await callHfInference(route.providerId, { inputs: base64, parameters: { prompt } }, timeout, reportProgress);
  if (!["image/jpeg", "image/png", "image/webp"].includes(media.contentType)) {
    throw new Error("Hugging Face a renvoyé un format d’image inattendu.");
  }
  await reportProgress?.(92, "Votre photo retouchée est reçue.");
  return { ...media, usage: { provider: "huggingface", model, via: route.provider } };
}

/** Gemini image models used only when Hugging Face fails (paid per image: about 0.034 USD at 1K). */
export const GEMINI_IMAGE_MODELS = ["gemini-3.1-flash-lite-image", "gemini-2.5-flash-image"] as const;
const GEMINI_IMAGE_DEFAULT_DAILY_CAP = 100;
const geminiImageFallbackUsage = { day: "", count: 0 };

function geminiImageDailyCap(): number {
  const raw = Number(process.env.GEMINI_IMAGE_FALLBACK_DAILY_CAP);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : GEMINI_IMAGE_DEFAULT_DAILY_CAP;
}

/** Reserves one fallback image for today; false when the key is missing or the daily cap is reached. */
function takeGeminiImageFallbackSlot(): boolean {
  if (!ENV.geminiApiKey) return false;
  const day = new Date().toISOString().slice(0, 10);
  if (geminiImageFallbackUsage.day !== day) { geminiImageFallbackUsage.day = day; geminiImageFallbackUsage.count = 0; }
  if (geminiImageFallbackUsage.count >= geminiImageDailyCap()) return false;
  geminiImageFallbackUsage.count += 1;
  return true;
}

type GeminiImageResponse = {
  candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> } }>;
  promptFeedback?: { blockReason?: string };
};

async function callGeminiImage(model: string, parts: Array<Record<string, unknown>>, aspectRatio: string | null, timeoutMs: number) {
  if (!ENV.geminiApiKey) throw new Error("La clé Google Gemini n’est pas disponible côté serveur.");
  const response = await fetch(`${GOOGLE_API}/models/${model}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": ENV.geminiApiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: { responseModalities: ["IMAGE"], ...(aspectRatio ? { imageConfig: { aspectRatio } } : {}) },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw await providerError(response, "Google Gemini");
  const body = await readJson<GeminiImageResponse>(response, MAX_IMAGE_BYTES * 2);
  const candidate = body.candidates?.[0];
  const inline = candidate?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData;
  if (!inline?.data) {
    if (body.promptFeedback?.blockReason || /SAFETY|PROHIBITED|BLOCK/i.test(candidate?.finishReason ?? "")) {
      throw new Error("La demande a été refusée par les règles de sécurité du service.");
    }
    throw new Error("Google Gemini n’a pas renvoyé d’image exploitable.");
  }
  const data = Buffer.from(inline.data, "base64");
  const contentType = sniffImageType(data);
  if (!contentType) throw new Error("Google Gemini a renvoyé une image illisible.");
  return { data, contentType };
}

async function geminiImageWithModels(parts: Array<Record<string, unknown>>, aspectRatio: string | null, report?: (percent: number, label: string) => Promise<void>) {
  let lastError: unknown = new Error("Aucun modèle d’image Gemini disponible.");
  for (const model of GEMINI_IMAGE_MODELS) {
    try {
      await report?.(40, "Votre image prend forme.");
      const media = await callGeminiImage(model, parts, aspectRatio, 120_000);
      return { ...media, usage: { provider: "google-gemini", model, via: "gemini-image-fallback" } };
    } catch (error) {
      lastError = error;
      // Never try the next model for a content refusal: the answer would be the same.
      if (error instanceof Error && /sécurité/i.test(error.message)) break;
    }
  }
  throw lastError;
}

function logImageFallback(kind: string, error: unknown) {
  const status = error instanceof ProviderError ? `HTTP ${error.status}` : "erreur";
  console.warn(`[Photos] ${kind} Hugging Face indisponible (${status}) : bascule sur Gemini.`);
}

/** Text-to-image: Hugging Face first (free), then Gemini image models when Hugging Face fails. */
export async function generateImageWithFallback(
  prompt: string,
  aspectRatio: "1:1" | "16:9" | "9:16" | "4:3" | "3:4" = "1:1",
  reportProgress?: (percent: number, label: string) => Promise<void>,
) {
  let hfFailure: unknown;
  if (ENV.huggingFaceToken) {
    try { return await generateHuggingFaceImage(prompt, aspectRatio, reportProgress); } catch (error) { hfFailure = error; }
  } else {
    hfFailure = new Error("Le jeton Hugging Face (HF_TOKEN) n’est pas disponible côté serveur.");
  }
  if (!takeGeminiImageFallbackSlot()) throw hfFailure;
  logImageFallback("Création", hfFailure);
  try {
    return await geminiImageWithModels([{ text: prompt }], aspectRatio, reportProgress);
  } catch (geminiFailure) {
    if (geminiFailure instanceof Error && /sécurité/i.test(geminiFailure.message)) throw geminiFailure;
    throw hfFailure;
  }
}

/** Photo enhance/merge: Hugging Face first, then Gemini image editing when Hugging Face fails. */
export async function editImageWithFallback(
  mode: PhotoEditMode,
  image: PhotoEditImage,
  prompt: string,
  reportProgress?: (percent: number, label: string) => Promise<void>,
  /**
   * Merge only: the individual photos behind the reference board. Gemini accepts several images,
   * so each face is sent as its own full-resolution image instead of a tiny panel of one board.
   */
  originals?: PhotoEditImage[],
) {
  let hfFailure: unknown;
  if (ENV.huggingFaceToken) {
    try { return await editHuggingFaceImage(mode, image, prompt, reportProgress); } catch (error) { hfFailure = error; }
  } else {
    hfFailure = new Error("Le jeton Hugging Face (HF_TOKEN) n’est pas disponible côté serveur.");
  }
  if (!["image/jpeg", "image/png", "image/webp"].includes(image.contentType) || !image.data.length || image.data.length > 10 * 1024 * 1024) throw hfFailure;
  if (!takeGeminiImageFallbackSlot()) throw hfFailure;
  logImageFallback("Retouche", hfFailure);
  try {
    const sources = mode === "merge" && originals && originals.length > 1 && originals.length <= 6
      && originals.every((item) => item.data.length > 0 && ["image/jpeg", "image/png", "image/webp"].includes(item.contentType))
      ? originals : [image];
    return await geminiImageWithModels([
      { text: prompt },
      ...sources.map((item) => ({ inlineData: { mimeType: item.contentType, data: item.data.toString("base64") } })),
    ], null, reportProgress);
  } catch (geminiFailure) {
    if (geminiFailure instanceof Error && /sécurité/i.test(geminiFailure.message)) throw geminiFailure;
    throw hfFailure;
  }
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
    ? videoPromptWithSource(prompt, references.length) : videoPromptWithReferences(prompt, references.length, { durationSeconds }));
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
  | { done: true; error: string; retry?: GeminiRetryKind; resolutionRejected?: boolean; contentBlocked?: boolean }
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
          : failure.safety
            // Google content filter (e.g. code "content_blocked"): tell the user it is a safety refusal, not a transient error.
            ? "La demande a été refusée par les règles de sécurité de Google (contenu bloqué). Modifiez la description ou les photos."
            : `La génération vidéo Google Gemini Omni Flash a échoué${suffix}.`,
      ...(failure.retry ? { retry: failure.retry } : {}),
      ...(failure.resolutionRejected ? { resolutionRejected: true } : {}),
      ...(failure.safety && !failure.retry ? { contentBlocked: true } : {}),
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
    if (failure.safety) {
      return {
        done: true,
        error: "La demande a été refusée par les règles de sécurité de Google (contenu bloqué). Modifiez la description ou les photos.",
        contentBlocked: true,
      };
    }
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

type GeminiGenerateContentPart = {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
  inline_data?: { mime_type?: string; data?: string };
};
type GeminiGenerateContentResponse = {
  candidates?: Array<{ content?: { parts?: GeminiGenerateContentPart[] } }>;
};

type LyriaMusic = { data: Buffer; contentType: string; lyrics: string | null };

function normalizeAudioContentType(value: unknown): string {
  const mime = typeof value === "string" ? value.split(";")[0].trim().toLowerCase() : "";
  if (!mime) return "audio/mpeg";
  return mime === "audio/wave" ? "audio/wav" : mime;
}

function lyriaResult(encoded: string, mime: unknown, lyrics: string | null): LyriaMusic {
  const data = decodeBase64(encoded, MAX_AUDIO_BYTES, "La piste audio renvoyée dépasse la limite autorisée.");
  if (data.length === 0) throw new Error("Google Lyria a renvoyé une piste audio vide.");
  const contentType = normalizeAudioContentType(mime);
  if (!["audio/mpeg", "audio/mp3", "audio/wav", "audio/x-wav", "audio/wave"].includes(contentType)) {
    throw new Error("Google Lyria a renvoyé un format audio inattendu.");
  }
  return { data, contentType, lyrics };
}

/** One Lyria call through models/{model}:generateContent (also used with reference images). */
async function generateLyriaViaGenerateContent(model: string, prompt: string, referenceImages: MusicImage[]): Promise<LyriaMusic> {
  const images = referenceImages.slice(0, MUSIC_MAX_REFERENCES);
  const parts: Array<{ inline_data: { mime_type: string; data: string } } | { text: string }> = [
    ...images.map((img) => ({
      inline_data: { mime_type: img.contentType, data: img.data.toString("base64") },
    })),
    { text: prompt },
  ];
  const response = await fetch(`${GOOGLE_API}/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: {
      "x-goog-api-key": ENV.geminiApiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ contents: [{ parts }] }),
    signal: AbortSignal.timeout(LYRIA_TIMEOUT_MS),
  });
  if (!response.ok) throw await providerError(response, "Google Lyria");
  const result = await readJson<GeminiGenerateContentResponse>(response, MAX_LYRIA_JSON_BYTES);
  const responseParts = result.candidates?.[0]?.content?.parts ?? [];
  const audioPart = responseParts.find((part) => {
    const inline = part.inlineData ?? part.inline_data;
    return typeof inline?.data === "string" && inline.data.length > 0;
  });
  const inline = audioPart?.inlineData ?? audioPart?.inline_data;
  if (typeof inline?.data !== "string" || !inline.data) {
    throw new Error("Google Lyria n’a pas renvoyé de piste audio exploitable.");
  }
  const mime = ("mimeType" in inline ? inline.mimeType : undefined)
    ?? ("mime_type" in inline ? inline.mime_type : undefined);
  const lyrics = responseParts
    .filter((part) => typeof part.text === "string")
    .map((part) => part.text!.trim())
    .filter(Boolean)
    .join("\n") || null;
  return lyriaResult(inline.data, mime, lyrics);
}

/** Lyria call through the Interactions API (primary route without reference images). */
async function generateLyriaViaInteractions(prompt: string): Promise<LyriaMusic> {
  const response = await fetch(`${GOOGLE_API}/interactions`, {
    method: "POST",
    headers: {
      "x-goog-api-key": ENV.geminiApiKey,
      "Content-Type": "application/json",
      "Api-Revision": GEMINI_API_REVISION,
    },
    body: JSON.stringify({ model: LYRIA_MODEL, input: prompt, store: false }),
    signal: AbortSignal.timeout(LYRIA_TIMEOUT_MS),
  });
  if (!response.ok) throw await providerError(response, "Google Lyria");
  const result = await readJson<GeminiInteraction>(response, MAX_LYRIA_JSON_BYTES);
  const content = result.steps?.flatMap((step) => step.type === "model_output" ? step.content ?? [] : []) ?? [];
  const audioOutput = content.filter((block) => block.type === "audio").at(-1);
  if (typeof audioOutput?.data !== "string" || !audioOutput.data) throw new Error("Google Lyria n’a pas renvoyé de piste audio exploitable.");
  const lyrics = content.filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text!.trim()).filter(Boolean).join("\n") || null;
  return lyriaResult(audioOutput.data, audioOutput.mime_type, lyrics);
}

/** Provider refusals that another route or model cannot fix (bad request other than a missing model). */
function lyriaFailureIsFinal(error: unknown): boolean {
  if (!(error instanceof ProviderError)) return false;
  if (error.status === 401 || error.status === 403) return true;
  return false;
}

function describeLyriaError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message.slice(0, 200)}` : "unknown error";
}

/**
 * Generates music with Lyria. Routes are tried in order until one returns a usable track:
 * Interactions (lyria-3.5, skipped when reference images are supplied), then
 * generateContent on lyria-3.5, lyria-3-pro-preview and lyria-3-clip-preview.
 * If every route fails, the first error is rethrown so the worker can retry or refund.
 */
export async function generateLyriaMusic(prompt: string, referenceImages: MusicImage[] = []) {
  if (!ENV.geminiApiKey) throw new Error("La clé Google Gemini n’est pas disponible côté serveur.");
  const routes: Array<{ label: string; run: () => Promise<LyriaMusic> }> = [];
  if (referenceImages.length === 0) {
    routes.push({ label: `interactions/${LYRIA_MODEL}`, run: () => generateLyriaViaInteractions(prompt) });
  }
  for (const model of [LYRIA_MODEL, ...LYRIA_FALLBACK_MODELS]) {
    routes.push({ label: `generateContent/${model}`, run: () => generateLyriaViaGenerateContent(model, prompt, referenceImages) });
  }
  let firstError: unknown;
  for (const route of routes) {
    try {
      return await route.run();
    } catch (error) {
      if (firstError === undefined) firstError = error;
      console.warn(`[Lyria] ${route.label} failed — ${describeLyriaError(error)}`);
      if (lyriaFailureIsFinal(error)) break;
    }
  }
  throw firstError ?? new Error("Google Lyria n’est pas disponible pour le moment.");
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

/**
 * Validates standard base64 without a regular expression.
 * A repeated-group regex such as `(?:[A-Za-z0-9+/]{4})*` recurses once per quartet in V8 and
 * throws "Maximum call stack size exceeded" on multi-megabyte audio returned by Lyria
 * (about 5.3 M characters for a full song), which made every full-length music generation fail.
 */
function isStandardBase64(encoded: string): boolean {
  const length = encoded.length;
  if (length === 0 || length % 4 !== 0) return false;
  let end = length;
  if (encoded.charCodeAt(end - 1) === 61 /* = */) end -= 1;
  if (end === length - 1 && encoded.charCodeAt(end - 1) === 61) end -= 1;
  if (length - end > 2) return false;
  for (let i = 0; i < end; i += 1) {
    const c = encoded.charCodeAt(i);
    const ok = (c >= 65 && c <= 90) // A-Z
      || (c >= 97 && c <= 122) // a-z
      || (c >= 48 && c <= 57) // 0-9
      || c === 43 /* + */ || c === 47 /* / */;
    if (!ok) return false;
  }
  return true;
}

/** Accepts line-wrapped or URL-safe base64 and restores the canonical padded form. */
function normalizeBase64(encoded: string): string {
  let compact = /[\s\-_]/.test(encoded) ? encoded.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/") : encoded;
  const remainder = compact.length % 4;
  if (remainder === 2) compact += "==";
  else if (remainder === 3) compact += "=";
  return compact;
}

function decodeBase64(rawEncoded: string, maxBytes: number, limitMessage: string): Buffer {
  const encoded = normalizeBase64(rawEncoded);
  const maxEncodedLength = Math.ceil(maxBytes / 3) * 4;
  if (encoded.length > maxEncodedLength) throw new Error(limitMessage);
  if (!isStandardBase64(encoded)) {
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
