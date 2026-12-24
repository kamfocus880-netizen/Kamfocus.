import { spawn } from "node:child_process";
import { inflateRawSync } from "node:zlib";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ENV } from "../_core/env";
import { MUSIC_EXTRA_DETAILS_LABEL } from "../../shared/music-suggestions";
import { videoMusicExtension, type VideoMusicContentType } from "../../shared/video-music";
import { ProviderError, consumeMediaResponse } from "./media-providers";
import { analyzeAndArrangeSongForMureka } from "./music-arranger";

const MUREKA_API_BASE = "https://api.mureka.ai";
export const MUREKA_DEFAULT_MODEL = "mureka-9.5";
const MUREKA_ALLOWED_MODELS = new Set(["auto", "mureka-7.6", "mureka-o2", "mureka-8", "mureka-9", "mureka-9.5", "mureka-9.6"]);
const MUREKA_PROMPT_MAX_CHARS = 1024;
const MUREKA_LYRICS_MAX_CHARS = 5000;
const MUREKA_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;
const MUREKA_MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MUREKA_REQUEST_TIMEOUT_MS = 60_000;
const MUREKA_POLL_INTERVAL_MS = 4_000;
const MUREKA_MAX_WAIT_MS = 300_000;
const TRANSCODE_TIMEOUT_MS = 30_000;
const PROBE_TIMEOUT_MS = 15_000;
/** Remix uploads accept 10–480 s; shorter clips are looped to 15 s, longer ones trimmed to 480 s. */
const MUREKA_REMIX_MIN_SECONDS = 10;
const MUREKA_REMIX_MAX_SECONDS = 480;
const MUREKA_REMIX_LOOP_SECONDS = 15;
/** Instrumental reference uploads require exactly 30 s: shorter clips are looped to 32 s, longer ones trimmed to 30 s. */
const MUREKA_INSTRUMENTAL_REF_SECONDS = 30;
const MUREKA_INSTRUMENTAL_REF_LOOP_SECONDS = 32;
export const MUREKA_DEFAULT_REMIX_MODEL = "mureka-9.5";
const MUREKA_ALLOWED_REMIX_MODELS = new Set(["mureka-8", "mureka-9.5"]);

export type MurekaUploadPurpose = "remix" | "instrumental" | "audio";
export type MusicVoiceLanguage = "auto" | "ar" | "fr";
export type MusicVoiceGender = "auto" | "male" | "female";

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

/** Model used for vocal songs created from an uploaded reference audio (Mureka Remix). */
export function murekaRemixModel(): string {
  const configured = (process.env.MUREKA_REMIX_MODEL ?? "").trim().toLowerCase();
  if (configured && MUREKA_ALLOWED_REMIX_MODELS.has(configured)) return configured;
  return MUREKA_DEFAULT_REMIX_MODEL;
}

/**
 * Faithful remix instruction: keep the uploaded reference audio's sound, groove, tempo, rhythm,
 * beat, instrumentation and arrangement, and only replace the sung words with the provided lyrics.
 */
export const MUREKA_REMIX_FAITHFUL_PROMPT =
  "Faithful remix of the uploaded reference audio: keep its exact original sound, groove, tempo, rhythm pattern, beat, instrumentation and arrangement as closely as possible, without changing the genre or style. Only replace the sung words with the provided lyrics, sung over the same music with a warm, expressive, energetic and joyful lead voice, rich and confident, never soft, timid or dull.";

export function buildMurekaRemixPrompt(styleHint: string): string {
  const hint = styleHint.replace(/\s+/g, " ").trim();
  const prompt = hint
    ? `${MUREKA_REMIX_FAITHFUL_PROMPT} Additional user note (keep the reference music unchanged unless explicitly asked): ${hint}`
    : MUREKA_REMIX_FAITHFUL_PROMPT;
  return prompt.length <= MUREKA_PROMPT_MAX_CHARS ? prompt : compactMurekaPrompt(prompt);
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

const ARABIC_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
const ARABIC_SCRIPT_GLOBAL_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g;
const LATIN_LETTER_GLOBAL_RE = /[A-Za-z\u00C0-\u024F]/g;

/** True when the text is written (mostly) in Arabic script. */
export function isArabicText(text: string): boolean {
  const arabic = (text.match(ARABIC_SCRIPT_GLOBAL_RE) ?? []).length;
  if (arabic === 0) return false;
  const latin = (text.match(LATIN_LETTER_GLOBAL_RE) ?? []).length;
  // Arabic even when Latin section tags ([Intro], [Chorus]…) or a few Latin words are mixed in.
  if (arabic >= 0.4 * (arabic + latin)) return true;
  // Or at least one sung line written mainly in Arabic.
  return text.split(/\r?\n/).some((line) => {
    if (LATIN_SECTION_TAG_RE.test(line)) return false;
    const a = (line.match(ARABIC_SCRIPT_GLOBAL_RE) ?? []).length;
    const l = (line.match(LATIN_LETTER_GLOBAL_RE) ?? []).length;
    return a > 0 && a >= l;
  });
}

/**
 * Positive, concise Arabic style tags sent to Mureka when the lyrics are Arabic.
 * Music models read prompt words as style tags, so language names used in negative sentences
 * ("never ... English or French") are avoided: only positive Arabic tags are sent.
 */
export const MUREKA_ARABIC_LANGUAGE_LOCK =
  "Arabic pop song, melodic singing, expressive sung Arabic vocals, soaring catchy chorus, rich vocal melody with pitch variation, warm joyful native Arabic singer, sung exclusively in fluent natural Arabic, crisp natural vocal speed without slowing down or dragging";
export const MUREKA_ARABIC_UPBEAT_TAGS = "upbeat lively natural tempo 122 BPM, oud, darbuka, festive celebratory groove, steady energetic rhythm, joyful";
export const MUREKA_ARABIC_REFERENCE_TAGS = "melodic native Arabic singing locked tightly to the exact tempo and groove of the music, natural vocal speed without slowing down, catchy sung chorus";

export const MUREKA_FRENCH_LANGUAGE_LOCK =
  "French pop song, melodic singing, expressive sung French vocals, soaring catchy chorus, rich vocal melody with pitch variation, warm joyful native French singer, sung exclusively in fluent natural French, crisp natural vocal speed without slowing down or dragging";
export const MUREKA_FRENCH_UPBEAT_TAGS = "upbeat lively natural tempo 118 BPM, steady energetic modern French pop groove, crisp vocal timing, joyful";
export const MUREKA_FRENCH_REFERENCE_TAGS = "melodic native French singing locked tightly to the exact tempo and groove of the music, natural vocal speed without slowing down or dragging, catchy sung chorus";

const FRENCH_DIACRITIC_RE = /[éèêëàâîïôùûçœæÉÈÊËÀÂÎÏÔÙÛÇŒÆ]/g;
const FRENCH_WORD_RE = /\b(?:je|tu|il|elle|nous|vous|ils|elles|le|la|les|un|une|des|du|de|dans|pour|avec|sans|sur|sous|mais|ou|et|donc|car|que|qui|quoi|quand|comment|mon|ma|mes|ton|ta|tes|son|sa|ses|notre|votre|leur|c['’]est|j['’]ai|n['’]est|pas|plus|tout|tous|toute|toutes|merci|amour|vie|cœur|coeur|chanson|musique|voix|nuit|jour|toujours|jamais|ici|là|bien|très|trop)\b/gi;

/** True when Latin-script text is clearly French. */
export function isFrenchText(text: string): boolean {
  if (!text.trim() || isArabicText(text)) return false;
  const cleaned = text.replace(/\[[^\]]*\]/g, " ");
  const words = cleaned.match(/[A-Za-zÀ-ɏ']+/g) ?? [];
  if (!words.length) return false;
  const frenchWords = (cleaned.match(FRENCH_WORD_RE) ?? []).length;
  const diacritics = (cleaned.match(FRENCH_DIACRITIC_RE) ?? []).length;
  return frenchWords >= 2 || (frenchWords >= 1 && diacritics >= 1) || diacritics >= 3;
}

/** Resolves the effective vocal language from explicit server voice selection or lyrics/style auto-detection. */
export function detectVocalLanguage(
  lyrics: string,
  style = "",
  explicit?: MusicVoiceLanguage,
): "ar" | "fr" | "other" {
  if (explicit === "ar" || explicit === "fr") return explicit;
  if (isArabicText(lyrics)) return "ar";
  if (isFrenchText(lyrics)) return "fr";
  if (isArabicText(style)) return "ar";
  if (isFrenchText(style)) return "fr";
  return "other";
}

const SLOW_REQUEST_RE = /\b(?:slow|ballad|lent|lente|calm|calme|sad|triste|soft|douce?|mélancoli\w*|melancoli\w*|romantic|romantique)\b|\b\d{2}\s*bpm\b|(?:بطيء|بطيئة|هادئ|هادئة|حزين|حزينة|رومانسي)/i;

/** True when the user explicitly asks for a slow, calm or sad song, or gives an explicit tempo. */
export function userAsksSlowOrExplicitTempo(text: string): boolean {
  return SLOW_REQUEST_RE.test(text);
}

const LATIN_SECTION_TAG_RE = /^\s*[\[(【]\s*(?:verse|chorus|bridge|intro|outro|pre[- ]?chorus|post[- ]?chorus|hook|refrain|couplet|pont|interlude|instrumental|solo|break|drop|end)\b[^\])】]*[\])】]\s*[:：]?\s*/i;
const LATIN_SECTION_WORD_LINE_RE = /^\s*(?:verse|chorus|bridge|intro|outro|pre[- ]?chorus|hook|refrain|couplet|pont)\s*\d*\s*[:：]\s*$/i;

/**
 * Prepares Arabic lyrics for Mureka without changing a single Arabic word:
 * - keeps the standard Latin section tags ([Intro], [Verse 1], [Chorus]…) exactly as written: they are the
 *   structural markers Mureka recognises to sing verses and a melodic chorus (the 20:38 Arabic song that was
 *   sung melodically was sent with these tags). Arabic bracket tags ([مقدمة]، [مقطع]…) are not recognised and
 *   are converted back to the standard markers;
 * - when the Arabic lyrics arrive as one single block without tags and without blank lines, restores the song
 *   structure as blank-line stanzas (repeated chorus detected) so the singer does not recite a continuous text;
 * - removes trailing copied notes placed after a "***" separator (e.g. a style suggestion written for another tool);
 * - removes trailing lines written only in Latin letters that are not sung Arabic lyrics (style notes in English/French);
 * - removes empty parentheses left by the cleanup.
 */
export function prepareArabicLyricsForMureka(lyrics: string): string {
  let text = lyrics.replace(/\r\n/g, "\n");
  const sep = text.search(/\n\s*\*{3,}\s*(?:\n|$)/);
  if (sep > 0 && ARABIC_SCRIPT_RE.test(text.slice(0, sep))) text = text.slice(0, sep);
  const lines = text.split("\n").map((line) => line
    .replace(LATIN_SECTION_TAG_RE, (tag) => standardSectionTag(tag))
    .replace(ARABIC_SECTION_TAG_LINE_RE, (tag) => latinSectionTagFromArabic(tag))
    .replace(/\(\s*\)|\[\s*\]/g, "").trimEnd());
  // Trailing non-Arabic note lines (Latin letters only) after the last Arabic line are not lyrics.
  let end = lines.length;
  while (end > 0) {
    const line = lines[end - 1].trim();
    const latinOnly = !ARABIC_SCRIPT_RE.test(line) && /[A-Za-z\u00C0-\u024F]/.test(line);
    if (!line || LATIN_SECTION_WORD_LINE_RE.test(line) || latinOnly) {
      end -= 1;
      continue;
    }
    break;
  }
  const cleaned = lines
    .slice(0, end)
    .filter((line) => !LATIN_SECTION_WORD_LINE_RE.test(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return restoreArabicStanzas(cleaned).slice(0, MUREKA_LYRICS_MAX_CHARS);
}

/** Normalises one Latin section tag to a clean standard marker line, e.g. "[Chorus]". */
export function standardSectionTag(tag: string): string {
  const inner = tag.replace(/^\s*[\[(【]\s*/, "").replace(/\s*[\])】]\s*[:：]?\s*$/, "").trim();
  return "[" + inner + "]\n";
}

const ARABIC_SECTION_TAG_LINE_RE = /^\s*[\[(【]\s*(?:مقدمة|مقدّمة|مقطع|كوبليه|لازمة|اللازمة|قرار|جسر|خاتمة|فاصل موسيقي)\s*\d*\s*[\])】]\s*[:：]?\s*/;
const LATIN_TAG_BY_ARABIC: [RegExp, string][] = [
  [/^(?:مقدمة|مقدّمة)/, "Intro"],
  [/^خاتمة/, "Outro"],
  [/^(?:لازمة|اللازمة|قرار)/, "Chorus"],
  [/^جسر/, "Bridge"],
  [/^فاصل موسيقي/, "Interlude"],
  [/^(?:مقطع|كوبليه)/, "Verse"],
];

/** Converts an Arabic bracket tag back to the standard structural marker Mureka recognises. */
export function latinSectionTagFromArabic(tag: string): string {
  const word = tag.replace(/^\s*[\[(【]\s*/, "");
  for (const [re, latin] of LATIN_TAG_BY_ARABIC) if (re.test(word)) return "[" + latin + "]\n";
  return "";
}

const ANY_SECTION_TAG_LINE_RE = /^\s*[\[(【][^\])】]*[\])】]\s*$/;

function normalizeStanzaLine(line: string): string {
  return line.replace(/[\u064B-\u065F\u0670\u0640]/g, "").replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
}

/**
 * Restores blank-line stanzas in Arabic lyrics written as one continuous block (no section tags, no blank lines),
 * without changing any word. A block of lines repeated later in the song is treated as the chorus: a blank line is
 * placed before and after each occurrence. Remaining long runs are split into stanzas of about 4–6 lines,
 * preferably after a line ending with sentence punctuation.
 */
export function restoreArabicStanzas(lyrics: string): string {
  const text = lyrics.replace(/\r\n/g, "\n").trim();
  const lines = text.split("\n");
  if (lines.some((l) => !l.trim()) || lines.some((l) => ANY_SECTION_TAG_LINE_RE.test(l))) return text;
  const sung = lines.map((l) => l.trim()).filter(Boolean);
  if (sung.length < 8) return text;
  const norm = sung.map(normalizeStanzaLine);

  // Longest block (2–8 lines) that appears at least twice.
  let best: { start: number; len: number; starts: number[] } | null = null;
  for (let len = Math.min(8, Math.floor(sung.length / 2)); len >= 2; len -= 1) {
    for (let i = 0; i + len <= sung.length; i += 1) {
      const block = norm.slice(i, i + len).join("\n");
      if (!block.trim()) continue;
      const starts: number[] = [];
      for (let j = 0; j + len <= sung.length; j += 1) {
        if (norm.slice(j, j + len).join("\n") === block && (starts.length === 0 || j >= starts[starts.length - 1] + len)) starts.push(j);
      }
      if (starts.length >= 2 && (!best || len > best.len)) best = { start: i, len, starts };
    }
    if (best) break;
  }

  const breaks = new Set<number>(); // blank line BEFORE this index
  const chorus = new Set<number>();
  if (best) {
    for (const st of best.starts) {
      chorus.add(st);
      if (st > 0) breaks.add(st);
      if (st + best.len < sung.length) breaks.add(st + best.len);
    }
  }
  // Split long non-chorus runs into stanzas of 4–6 lines.
  const boundaries = [0, ...[...breaks].sort((a, b) => a - b), sung.length];
  for (let b = 0; b + 1 < boundaries.length; b += 1) {
    const from = boundaries[b];
    const to = boundaries[b + 1];
    if (chorus.has(from) || to - from <= 7) continue;
    let k = from;
    while (to - k > 7) {
      let cut = k + 5;
      for (const c of [k + 4, k + 5, k + 6]) {
        if (c < to && /[.!?؟…]\s*$/.test(sung[c - 1])) { cut = c; break; }
      }
      if (to - cut < 3) cut = to - 3;
      breaks.add(cut);
      k = cut;
    }
  }
  const out: string[] = [];
  sung.forEach((line, i) => {
    if (i > 0 && breaks.has(i)) out.push("");
    out.push(line);
  });
  return out.join("\n");
}

/**
 * Adds positive Arabic style tags to a Mureka style prompt when the song is Arabic.
 * - keepReferenceTempo: the melody comes from the user's reference song, so no tempo is imposed.
 * - otherwise an upbeat tempo is requested unless the user explicitly asked for slow/calm or gave a tempo.
 */
/**
 * Adds positive server-side vocal language & natural-tempo tags to a Mureka prompt for Arabic or French.
 * Prevents language drift and prevents slowed/stretched singing unless the user explicitly asked for slow/ballad.
 */
export function withVocalLanguageLock(
  prompt: string,
  language: "ar" | "fr" | "other",
  options: { keepReferenceTempo?: boolean; userText?: string; gender?: "female" | "male" } = {},
): string {
  if (language === "other") return prompt;
  const parts = [language === "ar" ? MUREKA_ARABIC_LANGUAGE_LOCK : MUREKA_FRENCH_LANGUAGE_LOCK];
  if (options.gender === "male") {
    parts.push(language === "ar" ? "expressive male Arabic lead singer" : "expressive male French lead singer");
  } else if (options.gender === "female") {
    parts.push(language === "ar" ? "expressive female Arabic lead singer" : "expressive female French lead singer");
  }
  const userText = (options.userText ?? "") + " " + prompt;
  if (options.keepReferenceTempo) {
    parts.push(language === "ar" ? MUREKA_ARABIC_REFERENCE_TAGS : MUREKA_FRENCH_REFERENCE_TAGS);
  } else if (!userAsksSlowOrExplicitTempo(userText)) {
    parts.push(language === "ar" ? MUREKA_ARABIC_UPBEAT_TAGS : MUREKA_FRENCH_UPBEAT_TAGS);
  }
  parts.push(prompt.trim());
  return compactMurekaPrompt(parts.filter(Boolean).join(", "));
}

export function withArabicLanguageLock(prompt: string, arabic: boolean, options: { keepReferenceTempo?: boolean; userText?: string } = {}): string {
  return withVocalLanguageLock(prompt, arabic ? "ar" : "other", options);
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

/** Untagged multi-line lyrics: keep the blank lines between stanzas (song structure), collapse 3+ blank lines. */
function untaggedLyricsKeepingStanzas(text: string): string {
  return text
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MUREKA_LYRICS_MAX_CHARS);
}

function isStyleBriefLine(line: string): boolean {
  return /^(?:style|tempo|instruments?|groove|genre|ambiance|mood|rythme|bpm)\s*:/i.test(line.trim())
    || /^d[ée]tails suppl[ée]mentaires\s*:/i.test(line.trim());
}

function isInstructionLine(line: string): boolean {
  return /^(?:instruction|consigne)\b/i.test(line.trim());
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
  // A leading instruction line ("Instruction homme chaleureux et rythme avec la mélodie.") is a style note,
  // not a sung lyric: keep it out of the lyrics so the singer does not sing the instruction.
  if (lines.length >= 3 && isInstructionLine(lines[0])) {
    return {
      style: lines[0],
      lyrics: lines.slice(1).join("\n").slice(0, MUREKA_LYRICS_MAX_CHARS),
    };
  }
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
    return { style: "", lyrics: untaggedLyricsKeepingStanzas(text) };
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
  const hasFemale = /\b(?:voix\s+f[ée]minine|chanteuse|female\s+vocal|woman\s+singer|voix\s+de\s+femme|femme)\b/i.test(text);
  const hasMale = /\b(?:voix\s+masculine|chanteur|male\s+vocal|man\s+singer|voix\s+d['’]homme|homme|masculin|masculine)\b/i.test(text);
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

/** Returns the audio duration in seconds (via ffprobe), or null when it cannot be determined. */
async function probeAudioDurationSeconds(filePath: string): Promise<number | null> {
  try {
    const out = await runProcess("ffprobe", [
      "-v", "error",
      "-select_streams", "a:0",
      "-show_entries", "format=duration:stream=duration",
      "-of", "json",
      filePath,
    ], PROBE_TIMEOUT_MS, "L’analyse de la chanson de référence a dépassé le délai autorisé.");
    const parsed = JSON.parse(out) as { format?: { duration?: string }; streams?: { duration?: string }[] };
    const candidates = [parsed.format?.duration, parsed.streams?.[0]?.duration]
      .map((value) => Number(value))
      .filter((value) => Number.isFinite(value) && value > 0);
    return candidates.length ? candidates[0] : null;
  } catch {
    return null;
  }
}

export type MurekaReferencePlan = {
  /** Loop the input (-stream_loop -1) until the output reaches seconds. */
  loop: boolean;
  /** Output duration limit in seconds, or null to keep the full input. */
  seconds: number | null;
};

/**
 * Decides how to fit a reference audio to the duration accepted by Mureka for the given upload purpose.
 * - remix (10–480 s): < 10 s → looped to 15 s; > 480 s → trimmed to 480 s; otherwise kept as-is.
 * - instrumental (30 s): < 30 s → looped to 32 s; otherwise trimmed to 30 s.
 * When the duration is unknown, remix keeps the input as-is and instrumental caps it at 30 s.
 */
export function planMurekaReferenceDuration(purpose: MurekaUploadPurpose, durationSeconds: number | null): MurekaReferencePlan {
  const known = durationSeconds !== null && Number.isFinite(durationSeconds) && durationSeconds > 0;
  if (purpose === "remix") {
    if (known && durationSeconds < MUREKA_REMIX_MIN_SECONDS) return { loop: true, seconds: MUREKA_REMIX_LOOP_SECONDS };
    if (known && durationSeconds > MUREKA_REMIX_MAX_SECONDS) return { loop: false, seconds: MUREKA_REMIX_MAX_SECONDS };
    return { loop: false, seconds: null };
  }
  if (known && durationSeconds < MUREKA_INSTRUMENTAL_REF_SECONDS) return { loop: true, seconds: MUREKA_INSTRUMENTAL_REF_LOOP_SECONDS };
  return { loop: false, seconds: MUREKA_INSTRUMENTAL_REF_SECONDS };
}

async function transcodeReferenceMp3(inputPath: string, outputPath: string, plan: MurekaReferencePlan): Promise<void> {
  const args = ["-nostdin", "-hide_banner", "-loglevel", "error", "-y"];
  if (plan.loop) args.push("-stream_loop", "-1");
  args.push("-i", inputPath);
  if (plan.seconds !== null) args.push("-t", String(plan.seconds));
  args.push(
    "-map", "0:a:0",
    "-vn",
    "-acodec", "libmp3lame",
    "-b:a", "128k",
    "-ar", "44100",
    "-ac", "2",
    outputPath,
  );
  try {
    await runProcess("ffmpeg", args, TRANSCODE_TIMEOUT_MS, "La conversion audio de référence a dépassé le délai autorisé.");
  } catch (error) {
    const detail = error instanceof Error ? error.message.slice(0, 180) : "erreur inconnue";
    throw new Error("Conversion audio impossible (" + detail + ").");
  }
}

/**
 * Always inspects the uploaded reference with ffprobe and normalizes it through FFmpeg to a clean
 * MP3 (128 kbps, 44.1 kHz, stereo), so disguised MP4/AAC/WAV/OGG/WebM phone clips named ".mp3"
 * never fail, then applies the duration rules of the Mureka upload purpose.
 */
async function prepareReferenceAudioForMureka(
  audio: MurekaReferenceAudio,
  purpose: MurekaUploadPurpose,
): Promise<{ data: Buffer; mime: string; fileName: string }> {
  const sourceExt = videoMusicExtension(audio.contentType);
  const dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-mureka-ref-"));
  const inputPath = path.join(dir, "input." + sourceExt);
  const outputPath = path.join(dir, "reference.mp3");
  try {
    await writeFile(inputPath, audio.data);
    const duration = await probeAudioDurationSeconds(inputPath);
    let plan = planMurekaReferenceDuration(purpose, duration);
    await transcodeReferenceMp3(inputPath, outputPath, plan);
    if (duration === null) {
      // Retry with the normalized MP3 duration when the original container did not report one.
      const normalizedDuration = await probeAudioDurationSeconds(outputPath);
      if (normalizedDuration !== null) {
        const retryPlan = planMurekaReferenceDuration(purpose, normalizedDuration);
        if (retryPlan.loop !== plan.loop || retryPlan.seconds !== plan.seconds) {
          plan = retryPlan;
          await transcodeReferenceMp3(inputPath, outputPath, plan);
        }
      }
    }
    const mp3 = await readFile(outputPath);
    if (!mp3.length) throw new Error("La conversion audio de référence est vide.");
    if (mp3.length > MUREKA_UPLOAD_MAX_BYTES) {
      throw new Error("La chanson de référence dépasse la limite de 10 Mo autorisée.");
    }
    return { data: mp3, mime: "audio/mpeg", fileName: "reference.mp3" };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function uploadMurekaFile(audio: MurekaReferenceAudio, purpose: MurekaUploadPurpose): Promise<string> {
  const prepared = await prepareReferenceAudioForMureka(audio, purpose);
  const form = new FormData();
  form.append("purpose", purpose);
  form.append("file", new Blob([new Uint8Array(prepared.data)], { type: prepared.mime }), prepared.fileName);

  const response = await fetch(MUREKA_API_BASE + "/v1/files/upload", {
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

async function generateMurekaLyrics(prompt: string, language?: "ar" | "fr" | "other"): Promise<{ lyrics: string; title: string | null }> {
  const arabicRequest = language === "ar" || (language !== "fr" && isArabicText(prompt));
  const frenchRequest = !arabicRequest && (language === "fr" || isFrenchText(prompt));
  const lyricsPrompt = compactMurekaPrompt(
    arabicRequest
      ? `اكتب كلمات الأغنية كاملة باللغة العربية فقط، دون أي كلمة بأي لغة أخرى، بمقاطع قصيرة إيقاعية سهلة الغناء. الموضوع: ${prompt}`
      : frenchRequest
        ? `Écris les paroles complètes de la chanson uniquement en français naturel et fluide, avec des couplets et un refrain mélodiques et rythmés faciles à chanter. Thème : ${prompt}`
        : prompt,
  );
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
      if (generated.length >= 16 && (!arabicRequest || isArabicText(generated))) {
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
    lyrics: (arabicRequest ? `${theme}\n\n${theme}` : `[Verse 1]\n${theme}\n\n[Chorus]\n${theme}`).slice(0, MUREKA_LYRICS_MAX_CHARS),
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
  let transientErrors = 0;
  while (Date.now() - startedAt < MUREKA_MAX_WAIT_MS) {
    await sleep(MUREKA_POLL_INTERVAL_MS);
    let response: Response;
    try {
      response = await fetch(`${MUREKA_API_BASE}/v1/${endpoint}/query/${encodeURIComponent(taskId)}`, {
        method: "GET",
        headers: murekaHeaders(false),
        signal: AbortSignal.timeout(MUREKA_REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      transientErrors += 1;
      if (transientErrors > 3) throw error;
      continue;
    }
    if (!response.ok) {
      const err = await murekaError(response);
      if ((err.status === 429 || err.status >= 500) && transientErrors < 3) {
        transientErrors += 1;
        continue;
      }
      throw err;
    }
    transientErrors = 0;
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
  const normalizedType = media.contentType.split(";")[0].trim().toLowerCase();
  const contentType = normalizedType.startsWith("audio/") ? normalizedType : "audio/mpeg";
  return { data: media.data, contentType };
}

/** Instrumental style text: the single field (style part when it also contains lyrics), or a neutral default. */
function instrumentalPrompt(input: { prompt: string; lyrics?: string }): string {
  const split = splitMusicText(input.prompt);
  return split.style || (input.lyrics ?? "").trim() || input.prompt.trim() || MUREKA_DEFAULT_INSTRUMENTAL_PROMPT;
}


// ---------------------------------------------------------------------------
// "Avec voix" + reference audio: exact melody + new voice.
// 1. The reference is split into stems (Mureka /v1/song/stem) and its accompaniment
//    (melody without the original singer) is kept sample-exact.
// 2. The accompaniment is looped to a song length matching the lyrics.
// 3. Mureka writes a NEW vocal track that follows that accompaniment
//    (/v1/track/generate, generate_type "Vocals").
// 4. If the returned vocal track still contains music, its vocals are isolated.
// 5. FFmpeg mixes the new vocals over the exact reference accompaniment.
// If any step fails, the previous Mureka Remix path is used as a fallback.
// ---------------------------------------------------------------------------

const MELODY_MIX_MIN_SECONDS = 45;
const MELODY_MIX_MAX_SECONDS = 240;
const MELODY_MIX_SECONDS_PER_CHAR_ARABIC = 0.072;
const MELODY_MIX_SECONDS_PER_CHAR_LATIN = 0.056;
const MELODY_MIX_TAIL_SECONDS = 4;
const STEM_TIMEOUT_MS = 180_000;
const MAX_STEM_ZIP_BYTES = 260 * 1024 * 1024;
/** Below this mean level the reference is considered instrumental (no singer to remove). */
const REFERENCE_VOCAL_SILENCE_DB = -45;
/** A generated vocal track whose non-vocal part is louder than this still contains music. */
const VOCAL_TRACK_MUSIC_DB = -40;
/**
 * Target lead of the sung voice over the reference melody while the singer is active.
 * The previous fixed bed gain (1.6) left the voice about 12 dB under the melody on dense references.
 */
const MELODY_VOICE_LEAD_DB = 3.8;
/** Keep automatic gains inside a safe range. */
const MELODY_GAIN_MIN_DB = -30;
const MELODY_GAIN_MAX_DB = 18;
/** Gentle ducking of the melody while the lead vocal sings (about 3 dB), so the voice stays in front. */
const MELODY_SIDECHAIN = "sidechaincompress=threshold=0.15:ratio=2:attack=15:release=300:knee=4:detection=rms";
/**
 * Studio vocal chain for the generated voice: removes rumble, adds warmth (low mids) and presence
 * (so the voice sounds warm and clear instead of soft and dull), gentle compression, and a short
 * room echo so the voice sits inside the reference music instead of sounding pasted on top.
 */
const MELODY_VOICE_CHAIN = [
  "highpass=f=85",
  "equalizer=f=220:t=q:w=1.2:g=1.5",
  "equalizer=f=3000:t=q:w=1.0:g=2.5",
  "equalizer=f=5500:t=q:w=1.2:g=1.5",
  "acompressor=threshold=-18dB:ratio=2.2:attack=8:release=110:makeup=1.5",
].join(",");
/** Final loudness of the mixed song (similar to a finished studio release). */
const MELODY_MASTER_LOUDNESS = "loudnorm=I=-14:TP=-1.5:LRA=11";

/** Warm, joyful and energetic lead vocal, still locked to the uploaded accompaniment. */
export const MUREKA_WARM_JOYFUL_VOCAL_PROMPT =
  "Sing the provided lyrics melodically as a warm, expressive, energetic and joyful lead singer with a rich, full and confident voice and strong presence, lively and passionate, never soft, timid, dull or breathy: a real sung melody with pitch variation, sustained notes and a catchy sung chorus, following the melody and the tempo of the uploaded instrumental backing track from the first bar to the last.";

export type ZipEntry = { name: string; data: Buffer };

/** Minimal ZIP reader (stored + deflate entries) so stem archives need no extra dependency. */
export function readZipEntries(zip: Buffer): ZipEntry[] {
  const entries: ZipEntry[] = [];
  let eocd = -1;
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65_557); i -= 1) {
    if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Archive des pistes séparées illisible.");
  const count = zip.readUInt16LE(eocd + 10);
  let offset = zip.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n += 1) {
    if (offset + 46 > zip.length || zip.readUInt32LE(offset) !== 0x02014b50) break;
    const method = zip.readUInt16LE(offset + 10);
    const compressedSize = zip.readUInt32LE(offset + 20);
    const nameLen = zip.readUInt16LE(offset + 28);
    const extraLen = zip.readUInt16LE(offset + 30);
    const commentLen = zip.readUInt16LE(offset + 32);
    const localOffset = zip.readUInt32LE(offset + 42);
    const name = zip.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    if (localOffset + 30 <= zip.length && zip.readUInt32LE(localOffset) === 0x04034b50) {
      const localNameLen = zip.readUInt16LE(localOffset + 26);
      const localExtraLen = zip.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + localNameLen + localExtraLen;
      const raw = zip.subarray(start, start + compressedSize);
      if (!name.endsWith("/")) {
        if (method === 0) entries.push({ name, data: Buffer.from(raw) });
        else if (method === 8) entries.push({ name, data: inflateRawSync(raw) });
      }
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function stemBaseName(name: string): string {
  return (name.split("/").pop() ?? name).toLowerCase();
}

function isAudioName(name: string): boolean {
  return /\.(wav|mp3|m4a|flac|ogg)$/i.test(name);
}

/** Picks the vocal stem and the accompaniment (instrumental stem, or every non-vocal stem). */
export function selectStems(entries: ZipEntry[]): { vocals: Buffer | null; accompaniment: Buffer[] } {
  const audio = entries.filter((e) => isAudioName(e.name) && !stemBaseName(e.name).startsWith("."));
  const isVocal = (e: ZipEntry) => /vocal|voice|voix/.test(stemBaseName(e.name)) && !/no[_ -]?vocal|without/.test(stemBaseName(e.name));
  const vocals = audio.find(isVocal)?.data ?? null;
  const rest = audio.filter((e) => !isVocal(e));
  const instrumental = rest.find((e) => /instrumental|accompan|no[_ -]?vocal|karaoke/.test(stemBaseName(e.name)));
  return { vocals, accompaniment: instrumental ? [instrumental.data] : rest.map((e) => e.data) };
}

/**
 * Target backing length for the sung lyrics without forcing slow/stretched vocals.
 * Uses language-appropriate singing pace (French/Latin needs fewer seconds per char than Arabic)
 * and caps reference-duration expansion to 1.25x the natural lyric duration so Mureka never drags.
 */
export function estimateMelodyMixSeconds(
  lyrics: string,
  referenceSeconds: number | null,
  language?: "ar" | "fr" | "other",
): number {
  const chars = lyrics.replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim().length;
  const isAr = language === "ar" || (language === undefined && isArabicText(lyrics));
  const secPerChar = isAr ? MELODY_MIX_SECONDS_PER_CHAR_ARABIC : MELODY_MIX_SECONDS_PER_CHAR_LATIN;
  const wanted = Math.round(chars * secPerChar) + MELODY_MIX_TAIL_SECONDS + 5;
  let target = Math.min(MELODY_MIX_MAX_SECONDS, Math.max(MELODY_MIX_MIN_SECONDS, wanted));
  if (referenceSeconds && referenceSeconds >= MELODY_MIX_MIN_SECONDS) {
    const maxNaturalStretch = Math.min(MELODY_MIX_MAX_SECONDS, Math.max(MELODY_MIX_MIN_SECONDS, Math.round(target * 1.25)));
    target = Math.min(maxNaturalStretch, Math.max(target, Math.min(referenceSeconds, maxNaturalStretch)));
  }
  return target;
}

async function ffmpegRun(args: string[], timeoutMessage: string): Promise<void> {
  await runProcess("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-y", ...args], 120_000, timeoutMessage);
}

async function measureMeanVolumeDb(filePath: string): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn("ffmpeg", ["-nostdin", "-hide_banner", "-i", filePath, "-af", "volumedetect", "-f", "null", "-"], { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => { if (stderr.length < 65_536) stderr += chunk.toString("utf8"); });
    child.on("error", () => resolve(null));
    child.on("close", () => {
      const match = /mean_volume:\s*(-?[\d.]+|-inf)\s*dB/.exec(stderr);
      if (!match) return resolve(null);
      resolve(match[1] === "-inf" ? -120 : Number(match[1]));
    });
  });
}

async function downloadBinary(url: string, maxBytes: number): Promise<Buffer> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new Error("L’adresse des pistes séparées renvoyée par Mureka n’est pas sécurisée.");
  }
  const response = await fetch(parsed, { signal: AbortSignal.timeout(STEM_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Impossible de télécharger les pistes séparées (HTTP ${response.status}).`);
  const media = await consumeMediaResponse(response, maxBytes);
  if (!media.data.length) throw new Error("L’archive des pistes séparées est vide.");
  return media.data;
}

async function separateStems(audio: Buffer, contentType: "audio/mpeg" | "audio/mp4"): Promise<ZipEntry[]> {
  const response = await fetch(`${MUREKA_API_BASE}/v1/song/stem`, {
    method: "POST",
    headers: murekaHeaders(true),
    body: JSON.stringify({
      url: `data:${contentType};base64,${audio.toString("base64")}`,
      model: "audio-separation-1",
    }),
    signal: AbortSignal.timeout(STEM_TIMEOUT_MS),
  });
  if (!response.ok) throw await murekaError(response);
  const parsed = (await response.json()) as { zip_url?: string };
  if (!parsed.zip_url) throw new Error("Mureka n’a pas renvoyé les pistes séparées de la chanson.");
  return readZipEntries(await downloadBinary(parsed.zip_url, MAX_STEM_ZIP_BYTES));
}

async function writeTempFiles(dir: string, files: Record<string, Buffer>): Promise<void> {
  await Promise.all(Object.entries(files).map(([name, data]) => writeFile(path.join(dir, name), data)));
}

/** Builds the exact accompaniment of the reference: original audio when instrumental, otherwise its non-vocal stems mixed. */
async function extractReferenceAccompaniment(dir: string, referenceMp3: Buffer): Promise<{ path: string; removedVocals: boolean }> {
  const originalPath = path.join(dir, "reference.mp3");
  await writeFile(originalPath, referenceMp3);
  let entries: ZipEntry[];
  try {
    entries = await separateStems(referenceMp3, "audio/mpeg");
  } catch (error) {
    // Without separation the original singer of the reference could remain under the new voice:
    // abort so the caller falls back to Mureka Remix.
    throw error instanceof Error ? error : new Error("Séparation de la mélodie impossible.");
  }
  const stems = selectStems(entries);
  if (!stems.accompaniment.length) throw new Error("La mélodie de la chanson de référence n’a pas pu être isolée.");
  if (stems.vocals) {
    const vocalPath = path.join(dir, "reference-vocals.wav");
    await writeFile(vocalPath, stems.vocals);
    const level = await measureMeanVolumeDb(vocalPath);
    if (level !== null && level < REFERENCE_VOCAL_SILENCE_DB) return { path: originalPath, removedVocals: false };
  }
  const inputs: string[] = [];
  const names: Record<string, Buffer> = {};
  stems.accompaniment.forEach((data, index) => {
    const name = `acc-${index}.wav`;
    names[name] = data;
    inputs.push("-i", path.join(dir, name));
  });
  await writeTempFiles(dir, names);
  const out = path.join(dir, "accompaniment.wav");
  if (stems.accompaniment.length === 1) {
    await ffmpegRun([...inputs, "-c:a", "pcm_s16le", "-ar", "44100", "-ac", "2", out], "La préparation de la mélodie a dépassé le délai autorisé.");
  } else {
    const labels = stems.accompaniment.map((_, i) => `[${i}:a]`).join("");
    await ffmpegRun([...inputs, "-filter_complex", `${labels}amix=inputs=${stems.accompaniment.length}:duration=longest:normalize=0[a]`, "-map", "[a]", "-c:a", "pcm_s16le", "-ar", "44100", "-ac", "2", out], "La préparation de la mélodie a dépassé le délai autorisé.");
  }
  return { path: out, removedVocals: true };
}

/** Loops (or trims) the accompaniment to the target song length, as MP3 for upload. */
async function buildMelodyBed(dir: string, accompanimentPath: string, targetSeconds: number): Promise<{ wav: string; mp3: Buffer }> {
  const duration = await probeAudioDurationSeconds(accompanimentPath);
  const wav = path.join(dir, "bed.wav");
  const mp3Path = path.join(dir, "bed.mp3");
  const loop = duration === null || duration < targetSeconds - 0.05;
  const base = loop ? ["-stream_loop", "-1", "-i", accompanimentPath] : ["-i", accompanimentPath];
  const limit = duration !== null && duration <= targetSeconds + 0.05 && !loop ? [] : ["-t", String(targetSeconds)];
  await ffmpegRun([...base, ...limit, "-map", "0:a:0", "-c:a", "pcm_s16le", "-ar", "44100", "-ac", "2", wav], "La préparation de la mélodie a dépassé le délai autorisé.");
  await ffmpegRun(["-i", wav, "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "44100", "-ac", "2", mp3Path], "La préparation de la mélodie a dépassé le délai autorisé.");
  return { wav, mp3: await readFile(mp3Path) };
}

async function uploadPreparedMp3(mp3: Buffer, purpose: MurekaUploadPurpose): Promise<string> {
  const form = new FormData();
  form.append("purpose", purpose);
  form.append("file", new Blob([new Uint8Array(mp3)], { type: "audio/mpeg" }), "melody.mp3");
  const response = await fetch(MUREKA_API_BASE + "/v1/files/upload", {
    method: "POST",
    headers: murekaHeaders(false),
    body: form,
    signal: AbortSignal.timeout(MUREKA_REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw await murekaError(response);
  const parsed = (await response.json()) as MurekaFileUploadResponse;
  if (!parsed?.id || typeof parsed.id !== "string") throw new Error("Mureka n’a pas renvoyé d’identifiant pour la mélodie.");
  return parsed.id;
}

/** If the generated vocal track still contains music, isolate its vocals. */
async function isolateGeneratedVocals(dir: string, generated: Buffer): Promise<string> {
  const genPath = path.join(dir, "generated-vocals-track");
  await writeFile(genPath, generated);
  try {
    const entries = await separateStems(generated, "audio/mpeg");
    const stems = selectStems(entries);
    if (!stems.vocals) return genPath;
    if (stems.accompaniment.length) {
      const accPath = path.join(dir, "generated-acc.wav");
      await writeFile(accPath, stems.accompaniment[0]);
      const level = await measureMeanVolumeDb(accPath);
      if (level !== null && level < VOCAL_TRACK_MUSIC_DB) return genPath;
    }
    const vocalPath = path.join(dir, "generated-vocals.wav");
    await writeFile(vocalPath, stems.vocals);
    return vocalPath;
  } catch (error) {
    console.warn("[Mureka] isolation de la voix générée ignorée :", error instanceof Error ? error.message.slice(0, 180) : "unknown");
    return genPath;
  }
}

/** Decodes audio to mono 16 kHz float PCM for level analysis. */
async function decodeMonoPcm(filePath: string): Promise<Float32Array | null> {
  const out = filePath + ".f32";
  try {
    await ffmpegRun(["-i", filePath, "-ac", "1", "-ar", "16000", "-f", "f32le", out], "L’analyse du niveau audio a dépassé le délai autorisé.");
    const raw = await readFile(out);
    const count = Math.floor(raw.byteLength / 4);
    const samples = new Float32Array(count);
    for (let i = 0; i < count; i += 1) samples[i] = raw.readFloatLE(i * 4);
    return samples;
  } catch {
    return null;
  }
}

/**
 * Active RMS level (dB) of the louder passages, ignoring silence and pauses.
 * Used to balance the generated voice against the reference melody regardless of their input levels.
 */
export function activeRmsDb(samples: Float32Array, sampleRate = 16_000): number | null {
  const hop = Math.max(1, Math.round(0.05 * sampleRate));
  const windows: number[] = [];
  for (let i = 0; i + hop <= samples.length; i += hop) {
    let sum = 0;
    for (let j = 0; j < hop; j += 1) {
      const v = samples[i + j];
      sum += v * v;
    }
    windows.push(10 * Math.log10(sum / hop + 1e-12));
  }
  if (!windows.length) return null;
  const sorted = [...windows].sort((a, b) => a - b);
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
  const active = windows.filter((w) => w > p95 - 25);
  if (!active.length) return null;
  const meanPower = active.reduce((acc, w) => acc + 10 ** (w / 10), 0) / active.length;
  return 10 * Math.log10(meanPower + 1e-12);
}

function clampDb(value: number): number {
  return Math.min(MELODY_GAIN_MAX_DB, Math.max(MELODY_GAIN_MIN_DB, value));
}

function dbToGain(db: number): string {
  return (10 ** (db / 20)).toFixed(4);
}

/**
 * Computes gains so the processed voice sits MELODY_VOICE_LEAD_DB above the melody.
 * Falls back to a fixed voice-forward balance if levels cannot be measured.
 */
export function melodyMixGains(voiceActiveDb: number | null, bedActiveDb: number | null): { voiceDb: number; bedDb: number } {
  if (voiceActiveDb === null || bedActiveDb === null) return { voiceDb: 6, bedDb: -8 };
  const voiceDb = 0;
  const bedDb = clampDb(voiceActiveDb - bedActiveDb - MELODY_VOICE_LEAD_DB);
  return { voiceDb, bedDb };
}

/** Mixes the new vocals over the exact reference accompaniment, with the voice clearly in front. */
async function mixVocalsOverMelody(dir: string, bedWav: string, vocalsPath: string): Promise<Buffer> {
  const out = path.join(dir, "melody-voice-mix.mp3");
  const voiceWav = path.join(dir, "voice-processed.wav");
  await ffmpegRun([
    "-i", vocalsPath,
    "-af", `aresample=44100:async=1:first_pts=0,aformat=channel_layouts=stereo,${MELODY_VOICE_CHAIN},asetpts=PTS-STARTPTS`,
    "-c:a", "pcm_f32le", "-ar", "44100", "-ac", "2",
    voiceWav,
  ], "La préparation de la voix a dépassé le délai autorisé.");

  const [voicePcm, bedPcm] = await Promise.all([decodeMonoPcm(voiceWav), decodeMonoPcm(bedWav)]);
  const gains = melodyMixGains(
    voicePcm ? activeRmsDb(voicePcm) : null,
    bedPcm ? activeRmsDb(bedPcm) : null,
  );

  const filter = `[0:a]aresample=44100:async=1:first_pts=0,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS,volume=${dbToGain(gains.bedDb)}[bed];`
    + `[1:a]aresample=44100:async=1:first_pts=0,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS,volume=${dbToGain(gains.voiceDb)},apad=pad_dur=2,asplit=2[vox][sc];`
    + `[bed][sc]${MELODY_SIDECHAIN}[bedduck];`
    + `[bedduck][vox]amix=inputs=2:duration=shortest:dropout_transition=0:normalize=0,${MELODY_MASTER_LOUDNESS},alimiter=limit=0.95[aout]`;
  await ffmpegRun([
    "-stream_loop", "-1", "-i", bedWav,
    "-i", voiceWav,
    "-filter_complex", filter,
    "-map", "[aout]",
    "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "44100", "-ac", "2",
    out,
  ], "Le mixage mélodie et voix a dépassé le délai autorisé.");
  const data = await readFile(out);
  if (!data.length) throw new Error("Le mixage mélodie et voix est vide.");
  return data;
}

/**
 * « Ma voix + mélodie » : la VRAIE voix de l’utilisateur (enregistrée au micro ou importée)
 * est mixée sur la mélodie exacte de sa chanson de référence.
 * 1. La référence est convertie en MP3 propre, puis séparée en pistes (Mureka /v1/song/stem) :
 *    la mélodie sans le chanteur d’origine est conservée.
 * 2. La voix de l’utilisateur est décodée telle quelle (aucune voix générée, aucun clonage).
 * 3. Chaîne vocale studio + gains adaptatifs (voix devant) + ducking sidechain + master −14 LUFS.
 * La durée finale est celle de la voix de l’utilisateur (la mélodie est bouclée si besoin).
 * Aucun repli simulé : si la mélodie ne peut pas être isolée, la création échoue et les crédits sont rendus.
 */
export const USER_VOICE_MIN_SECONDS = 3;
export const USER_VOICE_MAX_SECONDS = 600;
/** En dessous de ce niveau moyen, l’enregistrement de voix est considéré comme silencieux. */
const USER_VOICE_SILENCE_DB = -50;

export async function mixUserVoiceOverReferenceMelody(input: {
  referenceAudio: MurekaReferenceAudio;
  userVoice: { data: Buffer; contentType: VideoMusicContentType; fileName?: string };
  report?: (percent: number, label: string) => Promise<void>;
}): Promise<{ data: Buffer; contentType: string; voiceSeconds: number | null; removedReferenceVocals: boolean }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-user-voice-mix-"));
  try {
    if (input.report) await input.report(15, "Préparation de la mélodie de référence…");
    const prepared = await prepareReferenceAudioForMureka(input.referenceAudio, "remix");

    // Voix réelle de l’utilisateur : décodage fidèle en WAV, sans traitement qui changerait sa voix.
    const voiceExt = videoMusicExtension(input.userVoice.contentType);
    const voiceInput = path.join(dir, "user-voice-input." + voiceExt);
    const voiceWav = path.join(dir, "user-voice.wav");
    await writeFile(voiceInput, input.userVoice.data);
    try {
      await ffmpegRun(["-i", voiceInput, "-map", "0:a:0", "-vn", "-c:a", "pcm_s16le", "-ar", "44100", "-ac", "2", voiceWav], "La lecture de votre voix a dépassé le délai autorisé.");
    } catch {
      throw new Error("Votre enregistrement de voix n’a pas pu être lu. Réessayez avec un autre fichier ou enregistrez à nouveau.");
    }
    const voiceSeconds = await probeAudioDurationSeconds(voiceWav);
    if (voiceSeconds !== null && voiceSeconds < USER_VOICE_MIN_SECONDS) {
      throw new Error("Votre voix est trop courte (moins de 3 secondes). Enregistrez ou importez une voix plus longue.");
    }
    if (voiceSeconds !== null && voiceSeconds > USER_VOICE_MAX_SECONDS) {
      throw new Error("Votre voix dépasse 10 minutes. Utilisez un enregistrement plus court.");
    }
    const voiceLevel = await measureMeanVolumeDb(voiceWav);
    if (voiceLevel !== null && voiceLevel < USER_VOICE_SILENCE_DB) {
      throw new Error("Votre enregistrement de voix est silencieux. Vérifiez votre micro et réessayez.");
    }

    if (input.report) await input.report(30, "Séparation de la mélodie de référence…");
    let accompaniment: { path: string; removedVocals: boolean };
    try {
      accompaniment = await extractReferenceAccompaniment(dir, prepared.data);
    } catch {
      throw new Error("La mélodie de la chanson de référence n’a pas pu être isolée. Réessayez avec une autre chanson de référence.");
    }

    if (input.report) await input.report(70, "Mixage de votre voix sur la mélodie…");
    const mixed = await mixVocalsOverMelody(dir, accompaniment.path, voiceWav);
    return { data: mixed, contentType: "audio/mpeg", voiceSeconds, removedReferenceVocals: accompaniment.removedVocals };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function generateMelodyWithVoice(input: {
  referenceAudio: MurekaReferenceAudio;
  lyrics: string;
  style: string;
  arrangedPrompt?: string;
  vocalLanguage?: "ar" | "fr" | "other";
  arabic?: boolean;
  gender?: "female" | "male";
  report?: (percent: number, label: string) => Promise<void>;
}): Promise<{ data: Buffer; contentType: string; model: string; taskId: string }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "kam-focus-melody-mix-"));
  try {
    const resolvedLang: "ar" | "fr" | "other" = input.vocalLanguage ?? (input.arabic ? "ar" : "other");
    if (input.report) await input.report(18, "Préparation de la mélodie de référence…");
    const prepared = await prepareReferenceAudioForMureka(input.referenceAudio, "remix");
    const accompaniment = await extractReferenceAccompaniment(dir, prepared.data);
    const referenceSeconds = await probeAudioDurationSeconds(accompaniment.path);
    const target = estimateMelodyMixSeconds(input.lyrics, referenceSeconds, resolvedLang);
    const bed = await buildMelodyBed(dir, accompaniment.path, target);

    if (input.report) await input.report(30, "Envoi de la mélodie…");
    const bedId = await uploadPreparedMp3(bed.mp3, "audio");

    const promptParts = input.arrangedPrompt
      ? [input.arrangedPrompt]
      : [
          MUREKA_WARM_JOYFUL_VOCAL_PROMPT,
          ...(input.style.trim() ? [`Note: ${input.style.replace(/\s+/g, " ").trim()}`] : []),
        ];
    const body: Record<string, unknown> = {
      generate_type: "Vocals",
      upload_audio_id: bedId,
      lyrics: input.lyrics,
      prompt: withVocalLanguageLock(compactMurekaPrompt(promptParts.join(" ")), resolvedLang, { keepReferenceTempo: true, userText: input.style, gender: input.gender }),
      ...(input.gender ? { vocal_gender: input.gender } : {}),
    };
    if (input.report) await input.report(36, "Écriture de la voix sur votre mélodie…");
    const startRes = await fetch(`${MUREKA_API_BASE}/v1/track/generate`, {
      method: "POST",
      headers: murekaHeaders(true),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(MUREKA_REQUEST_TIMEOUT_MS),
    });
    if (!startRes.ok) throw await murekaError(startRes);
    const created = (await startRes.json()) as MurekaTaskResponse;
    if (!created.id) throw new Error("Mureka n’a pas renvoyé d’identifiant de tâche vocale.");
    const completed = await pollMurekaTask("song", created.id, input.report);
    const choice = completed.choices?.[0];
    if (!choice) throw new Error("Mureka n’a renvoyé aucune voix générée.");
    const generated = await downloadMurekaAudio(choice);

    if (input.report) await input.report(86, "Mixage de la mélodie exacte et de la voix…");
    const vocalsPath = await isolateGeneratedVocals(dir, generated.data);
    const mixed = await mixVocalsOverMelody(dir, bed.wav, vocalsPath);
    return { data: mixed, contentType: "audio/mpeg", model: `${completed.model || "mureka"}+melody-mix`, taskId: created.id };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Generates music via the official Mureka API:
 * - Full song with vocals (/v1/song/generate) using user lyrics or auto-generated lyrics
 * - Vocal song with reference audio: Mureka Remix (/v1/files/upload purpose=remix -> /v1/song/remix with upload_audio_id)
 * - Instrumental with reference audio: /v1/files/upload purpose=instrumental -> instrumental_id
 * - Instrumental mode (/v1/instrumental/generate)
 */
export async function generateMurekaMusic(input: {
  prompt: string;
  lyrics?: string;
  instrumental?: boolean;
  voiceLanguage?: MusicVoiceLanguage;
  voiceGender?: MusicVoiceGender;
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
    referenceFileId = await uploadMurekaFile(input.referenceAudio, isInstrumental ? "instrumental" : "remix");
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
  const preDetectedLang = detectVocalLanguage(split.lyrics, split.style + "\n" + input.prompt, input.voiceLanguage);
  let finalLyrics = split.lyrics;
  let generatedTitle: string | null = null;
  if (!finalLyrics) {
    if (input.report) await input.report(22, "Écriture des paroles…");
    const auto = await generateMurekaLyrics(split.style || MUREKA_REFERENCE_ONLY_LYRICS_PROMPT, preDetectedLang);
    finalLyrics = auto.lyrics;
    generatedTitle = auto.title;
  }

  const vocalLanguage = detectVocalLanguage(finalLyrics, split.style + "\n" + input.prompt, input.voiceLanguage);
  const arabicSong = vocalLanguage === "ar";
  if (arabicSong) {
    const cleaned = prepareArabicLyricsForMureka(finalLyrics);
    if (cleaned) finalLyrics = cleaned;
  }

  const explicitGender = input.voiceGender === "male" || input.voiceGender === "female" ? input.voiceGender : undefined;
  const gender = explicitGender ?? detectVocalGender(split.style + "\n" + input.prompt);

  // Real multimodal AI pre-processor (Gemini): analyzes user lyrics (exact language/dialect)
  // and reference audio (tempo, groove, melody, phrasing) to reorganize the song into singable sections
  // aligned with the melody strictly in the user's entered language.
  if (input.report) await input.report(14, "Analyse IA des paroles et de la mélodie…");
  const arranged = await analyzeAndArrangeSongForMureka({
    rawLyrics: finalLyrics,
    rawStyle: split.style,
    referenceAudio: input.referenceAudio,
    userGender: gender,
    preferredLanguage: vocalLanguage === "ar" || vocalLanguage === "fr" ? vocalLanguage : undefined,
  });
  if (arranged) {
    finalLyrics = arranged.arrangedLyrics;
  }
  const effectiveStyle = arranged?.murekaStylePrompt || split.style;

  // Avec voix + référence : keep the exact melody of the reference and mix the new voice over it.
  if (input.referenceAudio) {
    try {
      const mixed = await generateMelodyWithVoice({
        referenceAudio: input.referenceAudio,
        lyrics: finalLyrics,
        style: effectiveStyle,
        ...(arranged?.murekaStylePrompt ? { arrangedPrompt: arranged.murekaStylePrompt } : {}),
        vocalLanguage,
        arabic: arabicSong,
        ...(gender ? { gender } : {}),
        report: input.report,
      });
      return {
        data: mixed.data,
        contentType: mixed.contentType,
        lyrics: finalLyrics,
        title: generatedTitle,
        model: mixed.model,
        taskId: mixed.taskId,
      };
    } catch (error) {
      console.warn("[Mureka] mixage mélodie + voix indisponible, repli sur Remix :", error instanceof Error ? error.message.slice(0, 180) : "unknown");
    }
  }

  if (input.report) await input.report(28, "Lancement de la création musicale…");
  // With a reference audio, use Mureka Remix to preserve the exact sound, tempo, rhythm and
  // instrumentation of the uploaded track; without one, keep the fast and inexpensive song generation.
  const useRemix = Boolean(referenceFileId);
  const songModel = useRemix ? murekaRemixModel() : model;
  const defaultPromptForLang = vocalLanguage === "ar"
    ? "أغنية عربية، صوت عربي أصيل"
    : vocalLanguage === "fr"
      ? "Chanson française moderne, chant mélodique fluide, voix française naturelle, rythme entraînant"
      : MUREKA_DEFAULT_SONG_PROMPT;
  const songBody: Record<string, unknown> = useRemix
    ? {
        upload_audio_id: referenceFileId,
        model: songModel,
        n: 1,
        lyrics: finalLyrics,
        prompt: withVocalLanguageLock(buildMurekaRemixPrompt(effectiveStyle), vocalLanguage, { keepReferenceTempo: true, userText: split.style, gender }),
      }
    : {
        model,
        n: 1,
        lyrics: finalLyrics,
        prompt: withVocalLanguageLock(compactMurekaPrompt(effectiveStyle || defaultPromptForLang), vocalLanguage, { userText: split.style, gender }),
        ...(gender ? { gender } : {}),
      };

  const startRes = await fetch(`${MUREKA_API_BASE}${useRemix ? "/v1/song/remix" : "/v1/song/generate"}`, {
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
    model: completed.model || songModel,
    taskId: created.id,
  };
}
