import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ENV } from "../_core/env";
import { VIDEO_MUSIC_TYPES, videoMusicExtension, type VideoMusicContentType } from "../../shared/video-music";
import { ProviderError } from "./media-providers";
import {
  detectVocalLanguage,
  isServerMusicLanguage,
  prepareLyricsForMureka,
  type DetectedVocalLanguage,
  type MusicVoiceLanguage,
} from "./music-language";
import { splitMusicText, type MusicVoiceGender } from "./mureka-music";

const GOOGLE_API = "https://generativelanguage.googleapis.com/v1beta";
export const LYRIA4_MODEL = "lyria-4";
/** Lyria 4 uploads must be 3 s–~307 s, WAV or MP3, purely instrumental. */
export const LYRIA4_REF_MIN_SECONDS = 3;
export const LYRIA4_REF_MAX_SECONDS = 307;
const LYRIA4_TIMEOUT_MS = 300_000;
const LYRIA4_MAX_AUDIO_BYTES = 30 * 1024 * 1024;
const LYRIA4_MAX_JSON_BYTES = 80 * 1024 * 1024;
const LYRIA4_MAX_INLINE_BYTES = 12 * 1024 * 1024;
const TRANSCODE_TIMEOUT_MS = 45_000;
const PROBE_TIMEOUT_MS = 15_000;
const GEMINI_API_REVISION = "2026-05-20";

export type Lyria4MusicResult = {
  data: Buffer;
  contentType: string;
  lyrics: string | null;
  title: string | null;
  model: string;
  taskId: string;
};

export type Lyria4ReferencePlan = {
  loop: boolean;
  seconds: number | null;
};

export class Lyria4Error extends Error {
  readonly status: number;
  readonly code: string;
  readonly prohibitedContent: boolean;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "Lyria4Error";
    this.status = status;
    this.code = code;
    this.prohibitedContent = code === "prohibited_content";
  }
}

export function isLyria4ProhibitedContent(error: unknown): boolean {
  if (error instanceof Lyria4Error) return error.prohibitedContent;
  if (error instanceof ProviderError) return /prohibited_content/i.test(error.message);
  return error instanceof Error && /prohibited_content/i.test(error.message);
}

/**
 * Fits a clip to Lyria 4 Direct arrangement limits without time-stretching:
 * < 3 s → looped to 3 s; > 307 s → trimmed to 307 s; otherwise kept as-is.
 */
export function planLyria4ReferenceDuration(durationSeconds: number | null): Lyria4ReferencePlan {
  const known = durationSeconds !== null && Number.isFinite(durationSeconds) && durationSeconds > 0;
  if (known && durationSeconds < LYRIA4_REF_MIN_SECONDS) return { loop: true, seconds: LYRIA4_REF_MIN_SECONDS };
  if (known && durationSeconds > LYRIA4_REF_MAX_SECONDS) return { loop: false, seconds: LYRIA4_REF_MAX_SECONDS };
  return { loop: false, seconds: null };
}

function languageLabel(language: DetectedVocalLanguage): string {
  if (language === "ar") return "Modern Standard Arabic";
  if (language === "fr") return "French";
  if (language === "bn") return "Bengali";
  if (language === "en") return "English";
  return "the same language as the lyrics";
}

function genderLabel(gender: MusicVoiceGender | undefined, language: DetectedVocalLanguage): string {
  if (gender !== "male" && gender !== "female") return "a warm, expressive lead singer";
  const tongue = isServerMusicLanguage(language) ? ` ${languageLabel(language)}` : "";
  return gender === "male" ? `a warm, expressive male${tongue} lead singer` : `a warm, expressive female${tongue} lead singer`;
}

function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Timeline-locked Direct arrangement prompt: keep the uploaded instrumental intact
 * and add sung vocals in the requested language.
 */
export function buildLyria4DirectArrangementPrompt(input: {
  lyrics: string;
  style: string;
  language: DetectedVocalLanguage;
  gender?: MusicVoiceGender;
  durationSeconds: number | null;
}): string {
  const language = languageLabel(input.language);
  const end = input.durationSeconds && input.durationSeconds > 0 ? formatClock(Math.min(input.durationSeconds, LYRIA4_REF_MAX_SECONDS)) : null;
  const timeline = end
    ? `Keep this instrumental backing track intact on its exact timeline from 0:00 to ${end}`
    : "Keep this instrumental backing track intact on its exact timeline";
  const lyricsBlock = input.lyrics.trim()
    ? `Sing only these lyrics, clearly and melodically, locked to the melody, tempo and rhythm of the uploaded track:\n\nLyrics:\n${input.lyrics.trim()}`
    : `Write and sing original singable lyrics in ${language} that follow the melody and rhythm of the uploaded track.`;
  const style = input.style.trim() ? ` Musical direction: ${input.style.trim().slice(0, 400)}.` : "";
  return [
    `${timeline} and add vocals.`,
    `Add ${genderLabel(input.gender, input.language)} singing in clear ${language}, natural vocal speed, melodic singing with a catchy chorus.`,
    "Same beat, same groove, same melody contour from the first bar to the last. Do not stretch, slow down, or rewrite the instrumental timeline.",
    lyricsBlock + style,
  ].join(" ");
}

/** Text-only Lyria 4 song prompt for Arabic (and other server languages) without a reference clip. */
export function buildLyria4SongPrompt(input: {
  lyrics: string;
  style: string;
  language: DetectedVocalLanguage;
  gender?: MusicVoiceGender;
}): string {
  const language = languageLabel(input.language);
  const style = input.style.trim() || `A modern melodic ${language} pop song with a clear sung chorus`;
  const lyricsBlock = input.lyrics.trim()
    ? `Use these lyrics exactly:\n\nLyrics:\n${input.lyrics.trim()}`
    : `Write original singable lyrics in ${language}.`;
  return [
    `Create a full song with ${genderLabel(input.gender, input.language)} singing clearly in ${language}.`,
    "Natural vocal speed, melodic singing, distinct verse and chorus, studio mix with the voice in front.",
    style + ".",
    lyricsBlock,
  ].join(" ");
}

function runProcess(command: string, args: string[], timeoutMs: number, timeoutMessage: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => {
      if (stdout.length < 4096) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 1024) stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error(command + " a échoué (" + (stderr.trim() || ("code " + code)) + ")."));
    });
  });
}

async function probeAudioDurationSeconds(filePath: string): Promise<number | null> {
  try {
    const out = await runProcess("ffprobe", [
      "-v", "error",
      "-select_streams", "a:0",
      "-show_entries", "format=duration:stream=duration",
      "-of", "json",
      filePath,
    ], PROBE_TIMEOUT_MS, "L’analyse de la piste instrumentale a dépassé le délai autorisé.");
    const parsed = JSON.parse(out) as { format?: { duration?: string }; streams?: { duration?: string }[] };
    const candidates = [parsed.format?.duration, parsed.streams?.[0]?.duration]
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0);
    return candidates.length ? candidates[0] : null;
  } catch {
    return null;
  }
}

async function transcodeLyriaMp3(inputPath: string, outputPath: string, plan: Lyria4ReferencePlan): Promise<void> {
  const args = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y"];
  if (plan.loop) args.push("-stream_loop", "-1");
  args.push("-i", inputPath);
  if (plan.seconds !== null) args.push("-t", String(plan.seconds));
  // Sample-rate conversion without async resampling so the beat grid stays locked.
  args.push(
    "-map", "0:a:0",
    "-vn",
    "-acodec", "libmp3lame",
    "-b:a", "192k",
    "-ar", "44100",
    "-ac", "2",
    outputPath,
  );
  await runProcess("ffmpeg", args, TRANSCODE_TIMEOUT_MS, "La conversion de la piste instrumentale a dépassé le délai autorisé.");
}

/**
 * Converts a reference or separated instrumental to a Lyria 4 WAV/MP3 clip
 * (3 s–307 s) without introducing rhythm drift.
 */
export async function prepareLyria4Instrumental(audio: {
  data: Buffer;
  contentType: VideoMusicContentType | string;
  fileName?: string;
}): Promise<{ data: Buffer; mime: "audio/mpeg"; durationSeconds: number | null }> {
  const knownType = audio.contentType === "audio/wav" || audio.contentType === "audio/x-wav"
    ? "audio/wav"
    : audio.contentType;
  const mappedExt = (VIDEO_MUSIC_TYPES as readonly string[]).includes(knownType)
    ? videoMusicExtension(knownType as VideoMusicContentType)
    : "";
  const sourceExt = mappedExt || (audio.fileName?.split(".").pop() ?? "mp3").replace(/[^a-z0-9]/gi, "") || "mp3";
  const dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-lyria4-ref-"));
  const inputPath = path.join(dir, "input." + (sourceExt.replace(/[^a-z0-9]/gi, "") || "bin"));
  const outputPath = path.join(dir, "instrumental.mp3");
  try {
    await writeFile(inputPath, audio.data);
    let duration = await probeAudioDurationSeconds(inputPath);
    let plan = planLyria4ReferenceDuration(duration);
    await transcodeLyriaMp3(inputPath, outputPath, plan);
    if (duration === null) {
      duration = await probeAudioDurationSeconds(outputPath);
      const retryPlan = planLyria4ReferenceDuration(duration);
      if (retryPlan.loop !== plan.loop || retryPlan.seconds !== plan.seconds) {
        plan = retryPlan;
        await transcodeLyriaMp3(inputPath, outputPath, plan);
        duration = await probeAudioDurationSeconds(outputPath);
      }
    } else if (plan.seconds !== null) {
      duration = plan.seconds;
    }
    const mp3 = await readFile(outputPath);
    if (!mp3.length) throw new Error("La piste instrumentale préparée pour Lyria 4 est vide.");
    if (mp3.length > LYRIA4_MAX_INLINE_BYTES) {
      throw new Error("La piste instrumentale dépasse la taille autorisée pour Lyria 4.");
    }
    return { data: mp3, mime: "audio/mpeg", durationSeconds: duration };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

function googleErrorCode(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const root = payload as {
    error?: { code?: unknown; status?: unknown; message?: unknown };
    errors?: Array<{ code?: unknown }>;
    code?: unknown;
  };
  const raw = root.error?.code ?? root.errors?.[0]?.code ?? root.code ?? root.error?.status ?? "";
  return String(raw).trim().toLowerCase();
}

async function readLyria4Error(response: Response): Promise<Lyria4Error> {
  const raw = await response.text().catch(() => "");
  let payload: unknown = null;
  try { payload = JSON.parse(raw) as unknown; } catch { payload = null; }
  const code = googleErrorCode(payload) || (response.status === 400 ? "invalid_argument" : `http_${response.status}`);
  const quota = response.status === 429 || /quota|resource.?exhausted/i.test(raw);
  const message = code === "prohibited_content"
    ? "Lyria 4 a refusé la piste de référence : l’audio envoyé contient encore du chant ou de la parole."
    : quota
      ? "Google Lyria 4 a atteint son quota ou sa limite de débit."
      : `Google Lyria 4 a refusé la requête (HTTP ${response.status}).`;
  return new Lyria4Error(response.status, code, message);
}

function decodeAudio(encoded: string): Buffer {
  const data = Buffer.from(encoded, "base64");
  if (!data.length) throw new Error("Google Lyria 4 a renvoyé une piste audio vide.");
  if (data.length > LYRIA4_MAX_AUDIO_BYTES) throw new Error("La piste audio Lyria 4 dépasse la limite autorisée.");
  return data;
}

function normalizeAudioContentType(value: unknown): string {
  const mime = typeof value === "string" ? value.split(";")[0].trim().toLowerCase() : "";
  if (!mime) return "audio/mpeg";
  if (mime === "audio/mp3") return "audio/mpeg";
  if (mime === "audio/wave" || mime === "audio/x-wav") return "audio/wav";
  return mime;
}

type InteractionContent = { type?: string; data?: string; mime_type?: string; text?: string };
type InteractionResponse = {
  id?: string;
  status?: string;
  output_audio?: { data?: string; mime_type?: string };
  output_text?: string;
  steps?: { type?: string; content?: InteractionContent[] }[];
  error?: unknown;
  errors?: unknown;
};

function parseLyria4Interaction(result: InteractionResponse): Lyria4MusicResult {
  const status = (result.status ?? "").toLowerCase();
  if (status === "failed") {
    const code = googleErrorCode(result) || "failed";
    throw new Lyria4Error(400, code, code === "prohibited_content"
      ? "Lyria 4 a refusé la piste de référence : l’audio envoyé contient encore du chant ou de la parole."
      : "Google Lyria 4 n’a pas pu terminer la chanson.");
  }
  const content = result.steps?.flatMap((step) => step.type === "model_output" ? step.content ?? [] : []) ?? [];
  const audioBlock = content.filter((block) => block.type === "audio" && typeof block.data === "string" && block.data).at(-1);
  const encoded = (typeof result.output_audio?.data === "string" && result.output_audio.data)
    || audioBlock?.data
    || "";
  if (!encoded) throw new Error("Google Lyria 4 n’a pas renvoyé de piste audio exploitable.");
  const mime = result.output_audio?.mime_type ?? audioBlock?.mime_type;
  const lyrics = (typeof result.output_text === "string" && result.output_text.trim())
    || content.filter((block) => block.type === "text" && typeof block.text === "string").map((block) => block.text!.trim()).filter(Boolean).join("\n")
    || null;
  const contentType = normalizeAudioContentType(mime);
  if (!["audio/mpeg", "audio/wav"].includes(contentType)) {
    throw new Error("Google Lyria 4 a renvoyé un format audio inattendu.");
  }
  return {
    data: decodeAudio(encoded),
    contentType,
    lyrics,
    title: null,
    model: LYRIA4_MODEL,
    taskId: typeof result.id === "string" && result.id ? result.id : "lyria-4",
  };
}

async function postLyria4(body: Record<string, unknown>): Promise<Lyria4MusicResult> {
  if (!ENV.geminiApiKey.trim()) {
    throw new Error("La clé Google Gemini n’est pas disponible côté serveur.");
  }
  const response = await fetch(`${GOOGLE_API}/interactions`, {
    method: "POST",
    headers: {
      "x-goog-api-key": ENV.geminiApiKey,
      "Content-Type": "application/json",
      "Api-Revision": GEMINI_API_REVISION,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(LYRIA4_TIMEOUT_MS),
  });
  if (!response.ok) throw await readLyria4Error(response);
  const result = JSON.parse(await response.text()) as InteractionResponse;
  if (JSON.stringify(result).length > LYRIA4_MAX_JSON_BYTES) {
    throw new Error("La réponse Lyria 4 dépasse la taille maximale autorisée.");
  }
  return parseLyria4Interaction(result);
}

export async function generateLyria4Song(input: {
  prompt: string;
  lyrics?: string;
  voiceLanguage?: MusicVoiceLanguage;
  voiceGender?: MusicVoiceGender;
  instrumentalAudio?: { data: Buffer; mime: "audio/mpeg" | "audio/wav"; durationSeconds?: number | null };
  report?: (percent: number, label: string) => Promise<void>;
}): Promise<Lyria4MusicResult> {
  const split = (input.lyrics ?? "").trim()
    ? { style: input.prompt.trim(), lyrics: input.lyrics!.trim() }
    : splitMusicText(input.prompt);
  const language = detectVocalLanguage(split.lyrics, split.style + "\n" + input.prompt, input.voiceLanguage);
  const lyrics = split.lyrics ? prepareLyricsForMureka(split.lyrics, language) : "";
  const gender = input.voiceGender === "male" || input.voiceGender === "female" ? input.voiceGender : undefined;
  const text = input.instrumentalAudio
    ? buildLyria4DirectArrangementPrompt({
      lyrics,
      style: split.style,
      language,
      gender,
      durationSeconds: input.instrumentalAudio.durationSeconds ?? null,
    })
    : buildLyria4SongPrompt({ lyrics, style: split.style, language, gender });

  if (input.report) {
    await input.report(42, input.instrumentalAudio
      ? "Lyria 4 pose la voix sur la mélodie de référence…"
      : "Lyria 4 compose votre chanson…");
  }

  const payload: Record<string, unknown> = {
    model: LYRIA4_MODEL,
    store: false,
    input: input.instrumentalAudio
      ? [
        { type: "text", text },
        {
          type: "audio",
          mime_type: input.instrumentalAudio.mime,
          data: input.instrumentalAudio.data.toString("base64"),
        },
      ]
      : text,
  };
  const result = await postLyria4(payload);
  return { ...result, lyrics: lyrics || result.lyrics };
}
