import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ENV } from "../_core/env";
import { MUSIC_EXTRA_DETAILS_LABEL } from "../../shared/music-suggestions";
import { videoMusicExtension, type VideoMusicContentType } from "../../shared/video-music";
import { ProviderError, consumeMediaResponse } from "./media-providers";

const MUREKA_API_BASE = "https://api.mureka.ai";
export const MUREKA_DEFAULT_MODEL = "mureka-9";
const MUREKA_ALLOWED_MODELS = new Set(["auto", "mureka-7.6", "mureka-o2", "mureka-8", "mureka-9", "mureka-9.5", "mureka-9.6"]);
const MUREKA_PROMPT_MAX_CHARS = 1024;
const MUREKA_LYRICS_MAX_CHARS = 5000;
const MUREKA_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
const MUREKA_MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MUREKA_REQUEST_TIMEOUT_MS = 60_000;
const MUREKA_POLL_INTERVAL_MS = 4_000;
const MUREKA_MAX_WAIT_MS = 300_000;
const TRANSCODE_TIMEOUT_MS = 30_000;

export type MurekaReferenceAudio = {
  data: Buffer;
  contentType: VideoMusicContentType;
  fileName?: string;
};

export type MurekaMusicResult = {
  data: Buffer;
  contentType: string;
  lyrics: string | null;
  title: string | null;
  model: string;
  taskId: string;
};

type MurekaTaskChoice = {
  id?: string;
  url?: string;
  flac_url?: string;
  duration?: number;
  stream_url?: string;
};

type MurekaTaskResponse = {
  id?: string;
  status?: string;
  model?: string;
  failed_reason?: string;
  choices?: MurekaTaskChoice[];
};

type MurekaLyricsResponse = {
  title?: string;
  lyrics?: string;
};

type MurekaFileUploadResponse = {
  id?: string;
  bytes?: number;
  filename?: string;
  purpose?: string;
};

export function murekaMusicModel(): string {
  const configured = ENV.murekaModel.trim().toLowerCase();
  if (configured && MUREKA_ALLOWED_MODELS.has(configured)) return configured;
  return MUREKA_DEFAULT_MODEL;
}

/**
 * Condenses a Kam Focus music prompt to Mureka's 1024-character limit while preserving
 * both the musical style brief and any user-written "Détails supplémentaires : ..." at the end.
 */
export function compactMurekaPrompt(rawPrompt: string): string {
  const normalized = rawPrompt.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
  if (normalized.length <= MUREKA_PROMPT_MAX_CHARS) return normalized;

  const extraIdx = normalized.indexOf(MUSIC_EXTRA_DETAILS_LABEL);
  if (extraIdx > 0) {
    const basePart = normalized.slice(0, extraIdx).trim();
    const extraPart = normalized.slice(extraIdx).trim();
    const maxExtra = Math.min(extraPart.length, 380);
    const trimmedExtra = extraPart.slice(0, maxExtra).trim();
    const separator = "\n";
    const budgetForBase = MUREKA_PROMPT_MAX_CHARS - trimmedExtra.length - separator.length;
    if (budgetForBase > 120) {
      const shortenedBase = trimAtBoundary(basePart, budgetForBase);
      return `${shortenedBase}${separator}${trimmedExtra}`.slice(0, MUREKA_PROMPT_MAX_CHARS).trim();
    }
  }
  return trimAtBoundary(normalized, MUREKA_PROMPT_MAX_CHARS);
}

function trimAtBoundary(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const slice = text.slice(0, maxLen);
  const lastBreak = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("; "), slice.lastIndexOf(", "), slice.lastIndexOf(" "));
  return (lastBreak > Math.floor(maxLen * 0.65) ? slice.slice(0, lastBreak) : slice).trim();
}

/**
 * Detects if the user already wrote structured lyrics (with [Verse], [Chorus], [Couplet], [Refrain], etc.).
 */
export function extractExplicitLyrics(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (/\[(?:verse|chorus|bridge|intro|outro|pre-chorus|hook|couplet|refrain|pont)\b[^\]]*\]/i.test(trimmed)) {
    return trimmed.slice(0, MUREKA_LYRICS_MAX_CHARS);
  }
  return null;
}

const MUREKA_LYRIC_TAG = /\[(?:verse|chorus|bridge|intro|outro|pre-chorus|hook|couplet|refrain|pont)\b[^\]]*\]/i;
const MUREKA_DEFAULT_SONG_PROMPT = "Chanson moderne et mélodieuse, voix naturelle, production soignée";
const MUREKA_DEFAULT_INSTRUMENTAL_PROMPT = "Musique instrumentale moderne et mélodieuse, production soignée";
const MUREKA_REFERENCE_ONLY_LYRICS_PROMPT = "Chanson dans le style et le rythme de la chanson de référence, voix naturelle";

export type MurekaTextSplit = {
  /** Style / ambiance description (may be empty when the user only wrote lyrics). */
  style: string;
  /** Lyrics written by the user (may be empty when the user only described a style). */
  lyrics: string;
};

function isStyleBriefLine(line: string): boolean {
  return /^(?:style|tempo|instruments?|groove|genre|ambiance|mood|rythme|bpm)\s*:/i.test(line.trim())
    || /^d[ée]tails suppl[ée]mentaires\s*:/i.test(line.trim());
}

function looksLikeStyleLine(line: string): boolean {
  const text = line.trim();
  if (!text) return false;
  if (isStyleBriefLine(text)) return true;
  if (/^(?:style|genre|ambiance|mood)\b/i.test(text)) return true;
  if (/\b\d{2,3}\s*bpm\b/i.test(text)) return true;
  // A descriptive sentence about the music rather than a sung line.
  return text.length > 90 && /^(?:une?|des|la|le|chanson|musique|morceau|piste|son|rythme|mélodie|melodie|a|an|the|song|music)\b/i.test(text)
    && /\b(?:style|rythme|tempo|guitare|piano|batterie|percussions?|basse|synthé|synth|voix|afro\w*|zouk|rumba|jazz|soul|funk|rap|reggae|ballade|danse|festive?|douce?|joyeux|joyeuse|triste|romantique|énergique|lent|lente|rapide)\b/i.test(text);
}

/**
 * Splits the single "Paroles et style" field into a style description and lyrics.
 * - Text before the first [Verse]/[Chorus]/[Couplet]/[Refrain]… tag is the style; from the tag on is lyrics.
 * - Multi-line text without tags: an optional first line that clearly describes a style is the style,
 *   the remaining lines are lyrics. Style briefs ("Style:" / "Tempo:" lines) stay a style description.
 * - A short single-line (or two-line prose) text is a style description: lyrics are generated.
 */
export function splitMusicText(raw: string): MurekaTextSplit {
  const text = raw.replace(/\r\n/g, "\n").trim();
  if (!text) return { style: "", lyrics: "" };

  const tag = MUREKA_LYRIC_TAG.exec(text);
  if (tag) {
    return {
      style: text.slice(0, tag.index).trim(),
      lyrics: text.slice(tag.index).trim().slice(0, MUREKA_LYRICS_MAX_CHARS),
    };
  }

  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const briefLines = lines.filter(isStyleBriefLine).length;
  if (briefLines >= 2 || (briefLines === 1 && lines.length <= 2)) return { style: text, lyrics: "" };
  if (briefLines === 1 && isStyleBriefLine(lines[0])) {
    return { style: lines[0], lyrics: lines.slice(1).join("\n").slice(0, MUREKA_LYRICS_MAX_CHARS) };
  }
  if (briefLines === 1) return { style: text, lyrics: "" };

  if (lines.length >= 3) {
    if (looksLikeStyleLine(lines[0])) {
      return { style: lines[0], lyrics: lines.slice(1).join("\n").slice(0, MUREKA_LYRICS_MAX_CHARS) };
    }
    return { style: "", lyrics: lines.join("\n").slice(0, MUREKA_LYRICS_MAX_CHARS) };
  }

  if (lines.length === 2 && looksLikeStyleLine(lines[0]) && !looksLikeStyleLine(lines[1])) {
    return { style: lines[0], lyrics: lines[1].slice(0, MUREKA_LYRICS_MAX_CHARS) };
  }

  return { style: text, lyrics: "" };
}

/**
 * Detects an explicit vocal gender hint from the prompt when requested by the user.
 */
export function detectVocalGender(text: string): "female" | "male" | undefined {
  const hasFemale = /\b(?:voix\s+f[ée]minine|chanteuse|female\s+vocal|woman\s+singer|voix\s+de\s+femme)\b/i.test(text);
  const hasMale = /\b(?:voix\s+masculine|chanteur|male\s+vocal|man\s+singer|voix\s+d['’]homme)\b/i.test(text);
  if (hasFemale && !hasMale) return "female";
  if (hasMale && !hasFemale) return "male";
  return undefined;
}

function murekaHeaders(json = true): Record<string, string> {
  return {
    Authorization: `Bearer ${ENV.murekaApiKey}`,
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

async function murekaError(response: Response): Promise<ProviderError> {
  const raw = await response.text().catch(() => "");
  let detail = "";
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string }; message?: string };
    detail = parsed.error?.message ?? parsed.message ?? "";
  } catch {
    detail = raw.slice(0, 180);
  }
  const quota = response.status === 429 || /quota|insufficient|balance|rate.?limit/i.test(detail);
  const retryAfterHeader = response.headers.get("retry-after");
  const retrySeconds = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  const retryAfterMs = Number.isFinite(retrySeconds) && retrySeconds >= 0 ? Math.min(retrySeconds * 1000, 120_000) : null;
  const message = quota
    ? "Mureka a atteint sa limite de débit ou son crédit disponible."
    : detail
      ? `Mureka a refusé la requête (HTTP ${response.status}) : ${detail.slice(0, 180)}`
      : `Mureka a refusé la requête (HTTP ${response.status}).`;
  return new ProviderError(response.status, retryAfterMs, message);
}

function transcodeToReferenceMp3(data: Buffer, sourceExt: string): Promise<Buffer> {
  return new Promise(async (resolve, reject) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-mureka-ref-"));
    const inputPath = path.join(dir, `input.${sourceExt}`);
    const outputPath = path.join(dir, "reference.mp3");
    try {
      await writeFile(inputPath, data);
      await new Promise<void>((res, rej) => {
        const child = spawn("ffmpeg", [
          "-nostdin",
          "-hide_banner",
          "-loglevel", "error",
          "-y",
          "-i", inputPath,
          "-t", "30",
          "-vn",
          "-acodec", "libmp3lame",
          "-b:a", "128k",
          "-ar", "44100",
          outputPath,
        ], { stdio: ["ignore", "ignore", "pipe"] });
        let stderr = "";
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          rej(new Error("La conversion audio de référence a dépassé le délai autorisé."));
        }, TRANSCODE_TIMEOUT_MS);
        child.stderr.on("data", (chunk: Buffer) => {
          if (stderr.length < 1024) stderr += chunk.toString("utf8");
        });
        child.on("error", (err) => {
          clearTimeout(timer);
          rej(err);
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          if (code === 0) res();
          else rej(new Error(`Conversion audio impossible (${stderr.trim() || `code ${code}`}).`));
        });
      });
      const mp3 = await readFile(outputPath);
      if (!mp3.length) throw new Error("La conversion audio de référence est vide.");
      resolve(mp3);
    } catch (error) {
      reject(error);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });
}

async function prepareReferenceAudioForMureka(audio: MurekaReferenceAudio): Promise<{ data: Buffer; mime: string; fileName: string }> {
  const isMp3 = audio.contentType === "audio/mpeg" || audio.contentType === "audio/mp3";
  const isM4a = audio.contentType === "audio/mp4" || audio.contentType === "audio/m4a" || audio.contentType === "audio/x-m4a";
  if ((isMp3 || isM4a) && audio.data.length <= MUREKA_UPLOAD_MAX_BYTES) {
    return {
      data: audio.data,
      mime: isMp3 ? "audio/mpeg" : "audio/mp4",
      fileName: isMp3 ? "reference.mp3" : "reference.m4a",
    };
  }
  const sourceExt = videoMusicExtension(audio.contentType);
  const mp3 = await transcodeToReferenceMp3(audio.data, sourceExt);
  if (mp3.length > MUREKA_UPLOAD_MAX_BYTES) {
    throw new Error("La chanson de référence dépasse la limite de 10 Mo autorisée.");
  }
  return { data: mp3, mime: "audio/mpeg", fileName: "reference.mp3" };
}

async function uploadMurekaFile(audio: MurekaReferenceAudio, purpose: "reference" | "instrumental"): Promise<string> {
  const prepared = await prepareReferenceAudioForMureka(audio);
  const form = new FormData();
  form.append("purpose", purpose);
  form.append("file", new Blob([new Uint8Array(prepared.data)], { type: prepared.mime }), prepared.fileName);

  const response = await fetch(`${MUREKA_API_BASE}/v1/files/upload`, {
    method: "POST",
    headers: murekaHeaders(false),
    body: form,
    signal: AbortSignal.timeout(MUREKA_REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw await murekaError(response);
  const parsed = (await response.json()) as MurekaFileUploadResponse;
  if (!parsed?.id || typeof parsed.id !== "string") {
    throw new Error("Mureka n’a pas renvoyé d’identifiant pour la chanson de référence.");
  }
  return parsed.id;
}

async function generateMurekaLyrics(prompt: string): Promise<{ lyrics: string; title: string | null }> {
  const lyricsPrompt = compactMurekaPrompt(prompt);
  try {
    const response = await fetch(`${MUREKA_API_BASE}/v1/lyrics/generate`, {
      method: "POST",
      headers: murekaHeaders(true),
      body: JSON.stringify({ prompt: lyricsPrompt }),
      signal: AbortSignal.timeout(MUREKA_REQUEST_TIMEOUT_MS),
    });
    if (response.ok) {
      const parsed = (await response.json()) as MurekaLyricsResponse;
      const generated = typeof parsed.lyrics === "string" ? parsed.lyrics.trim() : "";
      if (generated.length >= 16) {
        return {
          lyrics: generated.slice(0, MUREKA_LYRICS_MAX_CHARS),
          title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim().slice(0, 160) : null,
        };
      }
    }
  } catch (error) {
    console.warn("[Mureka] lyrics/generate fallback:", error instanceof Error ? error.message.slice(0, 180) : "unknown");
  }
  // Safe fallback if lyrics generation temporarily fails: format a clean structured song sketch.
  const theme = prompt.replace(/\s+/g, " ").trim().slice(0, 260);
  return {
    lyrics: `[Verse 1]\n${theme}\n\n[Chorus]\n${theme}`.slice(0, MUREKA_LYRICS_MAX_CHARS),
    title: null,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pollMurekaTask(
  endpoint: "song" | "instrumental",
  taskId: string,
  report?: (percent: number, label: string) => Promise<void>,
): Promise<MurekaTaskResponse> {
  const startedAt = Date.now();
  let lastPercent = 30;
  while (Date.now() - startedAt < MUREKA_MAX_WAIT_MS) {
    await sleep(MUREKA_POLL_INTERVAL_MS);
    const response = await fetch(`${MUREKA_API_BASE}/v1/${endpoint}/query/${encodeURIComponent(taskId)}`, {
      method: "GET",
      headers: murekaHeaders(false),
      signal: AbortSignal.timeout(MUREKA_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw await murekaError(response);
    const task = (await response.json()) as MurekaTaskResponse;
    const status = (task.status ?? "").toLowerCase();
    if (status === "succeeded") return task;
    if (status === "failed" || status === "timeouted" || status === "cancelled") {
      const reason = typeof task.failed_reason === "string" && task.failed_reason.trim()
        ? ` (${task.failed_reason.trim().slice(0, 180)})`
        : "";
      throw new Error(`La génération musicale Mureka a échoué : ${status}${reason}.`);
    }
    if (report) {
      const elapsed = Date.now() - startedAt;
      const target = Math.min(82, Math.max(lastPercent + 3, 30 + Math.round((elapsed / 75_000) * 50)));
      lastPercent = target;
      const label = status === "queued" || status === "preparing"
        ? "Votre piste entre en studio…"
        : status === "streaming"
          ? "Finalisation du mixage audio…"
          : "Composition musicale en cours…";
      await report(target, label);
    }
  }
  throw new Error("La génération musicale Mureka a dépassé le délai d’attente.");
}

async function downloadMurekaAudio(choice: MurekaTaskChoice): Promise<{ data: Buffer; contentType: string }> {
  const rawUrl = (typeof choice.url === "string" && choice.url.trim())
    || (typeof choice.flac_url === "string" && choice.flac_url.trim())
    || "";
  if (!rawUrl) {
    throw new Error("Mureka a terminé la génération sans fournir de fichier audio.");
  }
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new Error("L’adresse du fichier audio renvoyée par Mureka n’est pas sécurisée.");
  }
  const response = await fetch(parsed, { signal: AbortSignal.timeout(MUREKA_REQUEST_TIMEOUT_MS) });
  if (!response.ok) {
    throw new Error(`Impossible de télécharger la piste audio Mureka (HTTP ${response.status}).`);
  }
  const media = await consumeMediaResponse(response, MUREKA_MAX_AUDIO_BYTES);
  if (!media.data.length) {
    throw new Error("La piste audio téléchargée depuis Mureka est vide.");
  }
  const contentType = media.contentType.startsWith("audio/") ? media.contentType : "audio/mpeg";
  return { data: media.data, contentType };
}

/** Instrumental style text: the single field (style part when it also contains lyrics), or a neutral default. */
function instrumentalPrompt(input: { prompt: string; lyrics?: string }): string {
  const split = splitMusicText(input.prompt);
  return split.style || (input.lyrics ?? "").trim() || input.prompt.trim() || MUREKA_DEFAULT_INSTRUMENTAL_PROMPT;
}

/**
 * Generates music via the official Mureka API:
 * - Full song with vocals (/v1/song/generate) using user lyrics or auto-generated lyrics
 * - Audio reference mode (/v1/files/upload -> reference_id or instrumental_id)
 * - Instrumental mode (/v1/instrumental/generate)
 */
export async function generateMurekaMusic(input: {
  prompt: string;
  lyrics?: string;
  instrumental?: boolean;
  referenceAudio?: MurekaReferenceAudio;
  report?: (percent: number, label: string) => Promise<void>;
}): Promise<MurekaMusicResult> {
  if (!ENV.murekaApiKey) {
    throw new Error("La clé Mureka API n’est pas configurée côté serveur.");
  }

  const model = murekaMusicModel();
  const isInstrumental = input.instrumental === true;

  let referenceFileId: string | null = null;
  if (input.referenceAudio) {
    if (input.report) await input.report(16, "Envoi de la chanson de référence…");
    referenceFileId = await uploadMurekaFile(input.referenceAudio, isInstrumental ? "instrumental" : "reference");
  }

  if (isInstrumental) {
    if (input.report) await input.report(26, "Lancement de la création instrumentale…");
    const body: Record<string, unknown> = {
      model,
      n: 1,
      ...(referenceFileId
        ? { instrumental_id: referenceFileId }
        : { prompt: compactMurekaPrompt(instrumentalPrompt(input)) }),
    };
    const startRes = await fetch(`${MUREKA_API_BASE}/v1/instrumental/generate`, {
      method: "POST",
      headers: murekaHeaders(true),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(MUREKA_REQUEST_TIMEOUT_MS),
    });
    if (!startRes.ok) throw await murekaError(startRes);
    const created = (await startRes.json()) as MurekaTaskResponse;
    if (!created.id) throw new Error("Mureka n’a pas renvoyé d’identifiant de tâche instrumentale.");

    const completed = await pollMurekaTask("instrumental", created.id, input.report);
    const choice = completed.choices?.[0];
    if (!choice) throw new Error("Mureka n’a renvoyé aucune piste instrumentale.");
    if (input.report) await input.report(88, "Téléchargement de votre piste audio…");
    const audio = await downloadMurekaAudio(choice);
    return {
      data: audio.data,
      contentType: audio.contentType,
      lyrics: null,
      title: null,
      model: completed.model || model,
      taskId: created.id,
    };
  }

  // Song mode with vocals (/v1/song/generate)
  // The single "Paroles et style" field arrives as 'prompt'; older clients may also send 'lyrics'.
  const explicitLyrics = (input.lyrics ?? "").trim().slice(0, MUREKA_LYRICS_MAX_CHARS);
  const split = explicitLyrics
    ? { style: input.prompt.trim(), lyrics: explicitLyrics }
    : splitMusicText(input.prompt);
  let finalLyrics = split.lyrics;
  let generatedTitle: string | null = null;
  if (!finalLyrics) {
    if (input.report) await input.report(22, "Écriture des paroles…");
    const auto = await generateMurekaLyrics(split.style || MUREKA_REFERENCE_ONLY_LYRICS_PROMPT);
    finalLyrics = auto.lyrics;
    generatedTitle = auto.title;
  }

  if (input.report) await input.report(28, "Lancement de la création musicale…");
  const gender = detectVocalGender(split.style + "\n" + input.prompt);
  // Note: per Mureka OpenAPI spec, reference_id cannot be combined with prompt.
  const songBody: Record<string, unknown> = {
    model,
    n: 1,
    lyrics: finalLyrics,
    ...(referenceFileId
      ? { reference_id: referenceFileId }
      : { prompt: compactMurekaPrompt(split.style || MUREKA_DEFAULT_SONG_PROMPT) }),
    ...(gender ? { gender } : {}),
  };

  const startRes = await fetch(`${MUREKA_API_BASE}/v1/song/generate`, {
    method: "POST",
    headers: murekaHeaders(true),
    body: JSON.stringify(songBody),
    signal: AbortSignal.timeout(MUREKA_REQUEST_TIMEOUT_MS),
  });
  if (!startRes.ok) throw await murekaError(startRes);
  const created = (await startRes.json()) as MurekaTaskResponse;
  if (!created.id) throw new Error("Mureka n’a pas renvoyé d’identifiant de tâche musicale.");

  const completed = await pollMurekaTask("song", created.id, input.report);
  const choice = completed.choices?.[0];
  if (!choice) throw new Error("Mureka n’a renvoyé aucune chanson générée.");
  if (input.report) await input.report(88, "Téléchargement de votre chanson…");
  const audio = await downloadMurekaAudio(choice);
  return {
    data: audio.data,
    contentType: audio.contentType,
    lyrics: finalLyrics,
    title: generatedTitle,
    model: completed.model || model,
    taskId: created.id,
  };
}
