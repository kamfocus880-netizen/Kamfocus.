import { ENV } from "./env";

export const GEMINI_API = "https://generativelanguage.googleapis.com/v1beta";

export class GeminiUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GeminiUnavailableError";
  }
}

export function requireGeminiKey(): string {
  const key = ENV.geminiApiKey.trim();
  if (!key) {
    throw new GeminiUnavailableError("GEMINI_API_KEY manquant : cette fonction Gemini est désactivée.");
  }
  return key;
}

export function geminiModel(kind: "text" | "image" | "transcribe"): string {
  if (kind === "image") return process.env.GEMINI_IMAGE_MODEL?.trim() || "gemini-2.5-flash-image";
  if (kind === "transcribe") return process.env.GEMINI_TRANSCRIBE_MODEL?.trim() || "gemini-2.5-flash";
  return process.env.GEMINI_TEXT_MODEL?.trim() || "gemini-2.5-flash";
}

export type GeminiPart = {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
  functionCall?: { name?: string; args?: unknown };
};

export type GeminiGenerateResponse = {
  candidates?: Array<{
    finishReason?: string;
    content?: { parts?: GeminiPart[] };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
  modelVersion?: string;
  error?: { message?: string; status?: string };
};

export async function geminiGenerate(
  model: string,
  body: Record<string, unknown>,
  timeoutMs = 60_000,
): Promise<GeminiGenerateResponse> {
  const key = requireGeminiKey();
  let response: Response;
  try {
    response = await fetch(`${GEMINI_API}/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": key,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "réseau";
    throw new GeminiUnavailableError(`Gemini est injoignable (${reason}). Aucune génération n’a été lancée.`);
  }
  const text = await response.text();
  let parsed: GeminiGenerateResponse = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as GeminiGenerateResponse;
    } catch {
      throw new GeminiUnavailableError(`Gemini a renvoyé une réponse illisible (HTTP ${response.status}).`);
    }
  }
  if (!response.ok) {
    const status = parsed.error?.status ? ` ${parsed.error.status}` : "";
    throw new GeminiUnavailableError(`Gemini a refusé la requête (HTTP ${response.status}${status}). Le modèle configuré est ${model}.`);
  }
  return parsed;
}

export function geminiText(response: GeminiGenerateResponse): string {
  const parts = response.candidates?.[0]?.content?.parts ?? [];
  return parts.map((part) => part.text ?? "").join("").trim();
}
