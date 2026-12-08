/**
 * Image generation through the Gemini API (GEMINI_API_KEY).
 * Photo creation and retouch inside Kam Focus still use Hugging Face (HF_TOKEN).
 * This helper covers the previous generic image endpoint: generation and edit
 * when original images are supplied. If Gemini cannot return an image, it throws
 * a clear error and does not crash the process.
 */
import { geminiGenerate, geminiModel, GeminiUnavailableError } from "./gemini";
import { storagePut } from "../storage";

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export type GenerateImageOptions = {
  prompt: string;
  originalImages?: Array<{
    url?: string;
    b64Json?: string;
    mimeType?: string;
  }>;
  /** Optional Gemini model id. Defaults to GEMINI_IMAGE_MODEL or gemini-2.5-flash-image. */
  model?: string;
  quality?: string;
};

export type GenerateImageResponse = {
  url?: string;
};

export type ImageModelInfo = {
  model?: string;
  id?: string;
};

export type ListImageModelsResponse = {
  models: ImageModelInfo[];
};

async function inlineImage(image: { url?: string; b64Json?: string; mimeType?: string }): Promise<{ mimeType: string; data: string }> {
  if (image.b64Json) {
    return { mimeType: image.mimeType || "image/png", data: image.b64Json };
  }
  if (!image.url) throw new GeminiUnavailableError("Une image source n’a ni contenu ni adresse.");
  let parsed: URL;
  try {
    parsed = new URL(image.url);
  } catch {
    throw new GeminiUnavailableError("L’adresse de l’image source est invalide.");
  }
  if (parsed.protocol !== "https:") {
    throw new GeminiUnavailableError("L’image source doit être une URL https.");
  }
  const response = await fetch(parsed, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new GeminiUnavailableError(`L’image source n’a pas pu être lue (HTTP ${response.status}).`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw new GeminiUnavailableError("L’image source dépasse 25 Mo.");
  }
  return {
    mimeType: image.mimeType || response.headers.get("content-type") || "image/png",
    data: bytes.toString("base64"),
  };
}

export async function generateImage(options: GenerateImageOptions): Promise<GenerateImageResponse> {
  if (!options.prompt?.trim()) throw new GeminiUnavailableError("Le prompt d’image est vide.");
  const model = options.model?.trim() || geminiModel("image");
  const parts: Array<Record<string, unknown>> = [{ text: options.prompt }];
  for (const image of options.originalImages ?? []) {
    const inline = await inlineImage(image);
    parts.push({ inlineData: { mimeType: inline.mimeType, data: inline.data } });
  }
  const result = await geminiGenerate(model, {
    contents: [{ role: "user", parts }],
    generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
  }, 90_000);
  const inline = result.candidates?.[0]?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData;
  if (!inline?.data) {
    throw new GeminiUnavailableError(
      `Gemini n’a pas renvoyé d’image (modèle ${model}). Définissez GEMINI_IMAGE_MODEL si votre clé utilise un autre modèle d’image, ou utilisez Hugging Face pour les photos de l’application.`,
    );
  }
  const buffer = Buffer.from(inline.data, "base64");
  if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) {
    throw new GeminiUnavailableError("L’image renvoyée par Gemini est vide ou trop volumineuse.");
  }
  const stored = await storagePut(`generated/${Date.now()}.png`, buffer, inline.mimeType || "image/png");
  return { url: stored.url };
}

export async function listImageModels(): Promise<ListImageModelsResponse> {
  const model = geminiModel("image");
  return { models: [{ model, id: model }] };
}
