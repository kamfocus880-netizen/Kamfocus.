import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { ENV } from "../_core/env";
import {
  generateMurekaMusic,
  prepareMurekaReferenceMp3,
  selectStems,
  separateMurekaSongStems,
  splitMusicText,
  type MurekaMusicResult,
  type MurekaReferenceAudio,
  type MusicVoiceGender,
} from "./mureka-music";
import { detectVocalLanguage, type MusicVoiceLanguage } from "./music-language";
import {
  generateLyria4Song,
  isLyria4ProhibitedContent,
  LYRIA4_MODEL,
  prepareLyria4Instrumental,
  type Lyria4MusicResult,
} from "./lyria4-music";

export type StudioMusicResult = {
  data: Buffer;
  contentType: string;
  lyrics: string | null;
  title: string | null;
  model: string;
  taskId: string;
  provider: "mureka" | "google-gemini";
  usedStemSeparation: boolean;
  fallbackFromLyria4: boolean;
};

export type StudioMusicInput = {
  prompt: string;
  lyrics?: string;
  instrumental?: boolean;
  voiceLanguage?: MusicVoiceLanguage;
  voiceGender?: MusicVoiceGender;
  referenceAudio?: MurekaReferenceAudio;
  report?: (percent: number, label: string) => Promise<void>;
};

function vocalLanguageOf(input: StudioMusicInput) {
  const split = (input.lyrics ?? "").trim()
    ? { style: input.prompt.trim(), lyrics: input.lyrics!.trim() }
    : splitMusicText(input.prompt);
  return detectVocalLanguage(split.lyrics, split.style + "\n" + input.prompt, input.voiceLanguage);
}

/**
 * Lyria 4 is used for Arabic vocals (clearer singing than Mureka) and whenever a
 * reference track is uploaded, so Direct arrangement can lock melody and rhythm.
 * Other languages without a reference stay on Mureka when that key is present.
 */
function geminiConfigured(): boolean {
  return Boolean((ENV.geminiApiKey ?? "").trim());
}

function murekaConfigured(): boolean {
  return Boolean((ENV.murekaApiKey ?? "").trim());
}

export function shouldUseLyria4Hybrid(input: StudioMusicInput): boolean {
  if (!geminiConfigured()) return false;
  if (input.instrumental) return false;
  if (input.referenceAudio) return true;
  if (!murekaConfigured()) return true;
  return vocalLanguageOf(input) === "ar";
}

export function studioMusicProviderHint(input: { instrumental?: boolean; hasReference?: boolean; language?: string } = {}): { provider: string; model: string } {
  if (geminiConfigured() && !input.instrumental && (input.hasReference || input.language === "ar" || !murekaConfigured())) {
    return { provider: "google-gemini", model: LYRIA4_MODEL };
  }
  if (murekaConfigured()) return { provider: "mureka", model: "mureka-9.5" };
  return { provider: "google-gemini", model: LYRIA4_MODEL };
}

function runFfmpeg(args: string[], timeoutMessage: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", ...args], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(timeoutMessage));
    }, 60_000);
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 1024) stderr += chunk.toString("utf8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error("ffmpeg a échoué (" + (stderr.trim() || ("code " + code)) + ")."));
    });
  });
}

async function mixAccompanimentToWav(dir: string, stems: Buffer[]): Promise<Buffer> {
  const names: string[] = [];
  for (let i = 0; i < stems.length; i += 1) {
    const name = `acc-${i}.wav`;
    await writeFile(path.join(dir, name), stems[i]);
    names.push(name);
  }
  const out = path.join(dir, "accompaniment.wav");
  if (names.length === 1) {
    await runFfmpeg(["-i", path.join(dir, names[0]), "-c:a", "pcm_s16le", "-ar", "44100", "-ac", "2", out], "La préparation de la mélodie a dépassé le délai autorisé.");
  } else {
    const inputs = names.flatMap((name) => ["-i", path.join(dir, name)]);
    const labels = names.map((_, i) => `[${i}:a]`).join("");
    await runFfmpeg([
      ...inputs,
      "-filter_complex", `${labels}amix=inputs=${names.length}:duration=longest:normalize=0[a]`,
      "-map", "[a]",
      "-c:a", "pcm_s16le", "-ar", "44100", "-ac", "2",
      out,
    ], "La préparation de la mélodie a dépassé le délai autorisé.");
  }
  return readFile(out);
}

/**
 * Extracts the exact instrumental / accompaniment of a full song (vocals removed)
 * with Mureka audio-separation-3 (vocal + instrumental).
 */
export async function extractExactInstrumentalStem(reference: MurekaReferenceAudio): Promise<{ data: Buffer; contentType: "audio/wav" | "audio/mpeg" }> {
  const prepared = await prepareMurekaReferenceMp3(reference, "remix");
  const entries = await separateMurekaSongStems(prepared.data, "audio/mpeg", "audio-separation-3");
  const stems = selectStems(entries);
  if (!stems.accompaniment.length) {
    throw new Error("La mélodie de la chanson de référence n’a pas pu être isolée.");
  }
  if (stems.accompaniment.length === 1) {
    return { data: stems.accompaniment[0], contentType: "audio/wav" };
  }
  const dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-stem-mix-"));
  try {
    return { data: await mixAccompanimentToWav(dir, stems.accompaniment), contentType: "audio/wav" };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function generateWithLyria4(input: StudioMusicInput, instrumental?: { data: Buffer; mime: "audio/mpeg" | "audio/wav"; durationSeconds?: number | null }): Promise<Lyria4MusicResult> {
  return generateLyria4Song({
    prompt: input.prompt,
    lyrics: input.lyrics,
    voiceLanguage: input.voiceLanguage,
    voiceGender: input.voiceGender,
    instrumentalAudio: instrumental,
    report: input.report,
  });
}

async function lyria4FromReference(input: StudioMusicInput, alreadyStemmed: boolean): Promise<{ result: Lyria4MusicResult; stemmed: boolean }> {
  const reference = input.referenceAudio!;
  let instrumentalSource: { data: Buffer; contentType: string } = { data: reference.data, contentType: reference.contentType };
  let stemmed = alreadyStemmed;

  if (!alreadyStemmed && murekaConfigured()) {
    if (input.report) await input.report(22, "Extraction de la mélodie exacte de la chanson de référence…");
    try {
      instrumentalSource = await extractExactInstrumentalStem(reference);
      stemmed = true;
    } catch (error) {
      // If separation is down, try the uploaded clip: a true instrumental can still go to Lyria 4.
      console.warn("[HybridMusic] séparation Mureka indisponible, essai Lyria 4 avec la référence d’origine :", error instanceof Error ? error.message.slice(0, 180) : "unknown");
    }
  }

  if (input.report) await input.report(36, "Préparation de la mélodie pour Lyria 4…");
  const prepared = await prepareLyria4Instrumental(instrumentalSource);

  try {
    const result = await generateWithLyria4(input, { data: prepared.data, mime: prepared.mime, durationSeconds: prepared.durationSeconds });
    return { result, stemmed };
  } catch (error) {
    if (!isLyria4ProhibitedContent(error) || stemmed || !murekaConfigured()) throw error;
    if (input.report) await input.report(28, "La référence contenait encore du chant : isolation de la mélodie…");
    const extracted = await extractExactInstrumentalStem(reference);
    const retryClip = await prepareLyria4Instrumental(extracted);
    const result = await generateWithLyria4(input, { data: retryClip.data, mime: retryClip.mime, durationSeconds: retryClip.durationSeconds });
    return { result, stemmed: true };
  }
}

function asStudioResult(
  result: MurekaMusicResult | Lyria4MusicResult,
  provider: "mureka" | "google-gemini",
  extra: { usedStemSeparation: boolean; fallbackFromLyria4: boolean },
): StudioMusicResult {
  return {
    data: result.data,
    contentType: result.contentType,
    lyrics: result.lyrics,
    title: result.title,
    model: result.model,
    taskId: result.taskId,
    provider,
    usedStemSeparation: extra.usedStemSeparation,
    fallbackFromLyria4: extra.fallbackFromLyria4,
  };
}

async function fallbackToMureka(input: StudioMusicInput, reason: unknown): Promise<StudioMusicResult> {
  if (!murekaConfigured()) {
    throw reason instanceof Error ? reason : new Error("La génération musicale a échoué.");
  }
  console.warn("[HybridMusic] Lyria 4 indisponible, repli Mureka :", reason instanceof Error ? reason.message.slice(0, 180) : "unknown");
  if (input.report) await input.report(30, "Repli sur le studio Mureka…");
  const result = await generateMurekaMusic(input);
  return asStudioResult(result, "mureka", { usedStemSeparation: false, fallbackFromLyria4: true });
}

/**
 * Hybrid studio path:
 * 1. Arabic vocals, or any vocal song with a reference, try Lyria 4 when GEMINI_API_KEY is set.
 * 2. Full-song references are first split with Mureka so Lyria 4 receives the exact instrumental.
 * 3. Missing Gemini key, stem failure, prohibited_content after retry, or Lyria errors fall back to Mureka.
 */
export async function generateStudioMusic(input: StudioMusicInput): Promise<StudioMusicResult> {
  if (input.instrumental) {
    if (!murekaConfigured()) {
      if (!geminiConfigured()) throw new Error("La génération musicale n’est pas disponible pour le moment.");
      const instrumental = await generateLyria4Song({
        prompt: `${input.prompt.trim() || "Musique instrumentale moderne et mélodieuse"}. Instrumental only, no vocals.`,
        voiceLanguage: input.voiceLanguage,
        report: input.report,
      });
      return asStudioResult(instrumental, "google-gemini", { usedStemSeparation: false, fallbackFromLyria4: false });
    }
    const result = await generateMurekaMusic(input);
    return asStudioResult(result, "mureka", { usedStemSeparation: false, fallbackFromLyria4: false });
  }

  if (shouldUseLyria4Hybrid(input)) {
    try {
      if (input.referenceAudio) {
        const { result, stemmed } = await lyria4FromReference(input, false);
        return asStudioResult(result, "google-gemini", { usedStemSeparation: stemmed, fallbackFromLyria4: false });
      }
      const result = await generateWithLyria4(input);
      return asStudioResult(result, "google-gemini", { usedStemSeparation: false, fallbackFromLyria4: false });
    } catch (error) {
      return fallbackToMureka(input, error);
    }
  }

  if (!murekaConfigured()) {
    throw new Error("La génération musicale n’est pas disponible pour le moment.");
  }
  const result = await generateMurekaMusic(input);
  return asStudioResult(result, "mureka", { usedStemSeparation: false, fallbackFromLyria4: false });
}
