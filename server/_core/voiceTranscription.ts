/**
 * Voice transcription through Gemini (GEMINI_API_KEY).
 * Returns a Whisper-shaped result so callers stay unchanged.
 * A missing key or an unsupported audio file returns an error object and does not throw.
 */
import { ENV } from "./env";
import { geminiGenerate, geminiModel, geminiText, GeminiUnavailableError } from "./gemini";

export type TranscribeOptions = {
  audioUrl: string;
  language?: string;
  prompt?: string;
};

export type WhisperSegment = {
  id: number;
  seek: number;
  start: number;
  end: number;
  text: string;
  tokens: number[];
  temperature: number;
  avg_logprob: number;
  compression_ratio: number;
  no_speech_prob: number;
};

export type WhisperResponse = {
  task: "transcribe";
  language: string;
  duration: number;
  text: string;
  segments: WhisperSegment[];
};

export type TranscriptionResponse = WhisperResponse;

export type TranscriptionError = {
  error: string;
  code: "FILE_TOO_LARGE" | "INVALID_FORMAT" | "TRANSCRIPTION_FAILED" | "UPLOAD_FAILED" | "SERVICE_ERROR";
  details?: string;
};

const MAX_AUDIO_BYTES = 16 * 1024 * 1024;

function failure(error: string, code: TranscriptionError["code"], details?: string): TranscriptionError {
  return { error, code, details };
}

function assertAudioUrl(raw: string): URL | TranscriptionError {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return failure("L’adresse audio est invalide.", "INVALID_FORMAT");
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    return failure("L’audio doit être une URL https, sans identifiant dans l’adresse.", "INVALID_FORMAT");
  }
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host === "0.0.0.0" || host.startsWith("127.") || host === "::1") {
    return failure("Cette adresse audio n’est pas autorisée.", "INVALID_FORMAT");
  }
  return url;
}

export async function transcribeAudio(
  options: TranscribeOptions,
): Promise<TranscriptionResponse | TranscriptionError> {
  try {
    if (!ENV.geminiApiKey.trim()) {
      return failure(
        "La transcription vocale est désactivée.",
        "SERVICE_ERROR",
        "GEMINI_API_KEY manquant.",
      );
    }
    const target = assertAudioUrl(options.audioUrl);
    if ("error" in target) return target;

    let audioBuffer: Buffer;
    let mimeType: string;
    try {
      const response = await fetch(target, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return failure("Le fichier audio n’a pas pu être lu.", "INVALID_FORMAT", `HTTP ${response.status}`);
      }
      audioBuffer = Buffer.from(await response.arrayBuffer());
      mimeType = (response.headers.get("content-type") || "audio/mpeg").split(";")[0].trim();
      if (audioBuffer.length > MAX_AUDIO_BYTES) {
        return failure("Le fichier audio dépasse 16 Mo.", "FILE_TOO_LARGE");
      }
    } catch (error) {
      return failure(
        "Le fichier audio n’a pas pu être lu.",
        "SERVICE_ERROR",
        error instanceof Error ? error.message : "erreur réseau",
      );
    }

    const instruction = options.prompt
      || (options.language
        ? `Transcris cet audio. Langue attendue : ${options.language}. Réponds uniquement par le texte dit.`
        : "Transcris cet audio. Réponds uniquement par le texte dit.");
    const model = geminiModel("transcribe");
    let result;
    try {
      result = await geminiGenerate(model, {
        contents: [{
          role: "user",
          parts: [
            { text: instruction },
            { inlineData: { mimeType, data: audioBuffer.toString("base64") } },
          ],
        }],
      }, 90_000);
    } catch (error) {
      const details = error instanceof GeminiUnavailableError ? error.message : "Gemini n’a pas pu transcrire l’audio.";
      return failure("La transcription a échoué.", "TRANSCRIPTION_FAILED", details);
    }
    const text = geminiText(result);
    if (!text) {
      return failure("Gemini n’a pas renvoyé de transcription.", "SERVICE_ERROR", `Modèle ${model}.`);
    }
    return {
      task: "transcribe",
      language: options.language || "",
      duration: 0,
      text,
      segments: [{
        id: 0,
        seek: 0,
        start: 0,
        end: 0,
        text,
        tokens: [],
        temperature: 0,
        avg_logprob: 0,
        compression_ratio: 0,
        no_speech_prob: 0,
      }],
    };
  } catch (error) {
    return failure(
      "La transcription vocale a échoué.",
      "SERVICE_ERROR",
      error instanceof Error ? error.message : "erreur inattendue",
    );
  }
}
