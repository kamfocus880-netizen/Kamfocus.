/**
 * Multilingual preparation for the Mureka music API.
 * Server UI languages: French, English, Arabic, Bengali.
 * Mureka has no language parameter: language is inferred from lyrics + prompt tags.
 */

export const SERVER_MUSIC_LANGUAGES = ["fr", "en", "ar", "bn"] as const;
export type ServerMusicLanguage = (typeof SERVER_MUSIC_LANGUAGES)[number];
export type MusicVoiceLanguage = "auto" | ServerMusicLanguage;
export type DetectedVocalLanguage = ServerMusicLanguage | "other";

export const MUREKA_LYRICS_MAX_CHARS = 5000;
export const MUREKA_PROMPT_MAX_CHARS = 1024;

const ARABIC_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
const ARABIC_SCRIPT_GLOBAL_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g;
const BENGALI_SCRIPT_RE = /[\u0980-\u09FF]/;
const BENGALI_SCRIPT_GLOBAL_RE = /[\u0980-\u09FF]/g;
const LATIN_LETTER_GLOBAL_RE = /[A-Za-z\u00C0-\u024F]/g;
const BIDI_MARKS_RE = /[\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const TATWEEL_RE = /\u0640/g;

const LATIN_SECTION_TAG_RE = /^\s*[\[(【]\s*(?:verse|chorus|bridge|intro|outro|pre[- ]?chorus|post[- ]?chorus|hook|refrain|couplet|pont|interlude|instrumental|solo|break|drop|end)\b[^\])】]*[\])】]\s*[:：]?\s*/i;
const LATIN_SECTION_WORD_LINE_RE = /^\s*(?:verse|chorus|bridge|intro|outro|pre[- ]?chorus|hook|refrain|couplet|pont)\s*\d*\s*[:：]\s*$/i;
const ANY_SECTION_TAG_LINE_RE = /^\s*[\[(【][^\])】]*[\])】]\s*$/;
const STRUCTURE_TAG_RE = /\[(?:verse|chorus|bridge|intro|outro|pre-chorus|hook|couplet|refrain|pont)\b[^\]]*\]/i;

const ARABIC_SECTION_TAG_LINE_RE = /^\s*[\[(【]\s*(?:مقدمة|مقدّمة|مقطع|كوبليه|لازمة|اللازمة|قرار|جسر|خاتمة|فاصل موسيقي)\s*\d*\s*[\])】]\s*[:：]?\s*/;
const LATIN_TAG_BY_ARABIC: [RegExp, string][] = [
  [/^(?:مقدمة|مقدّمة)/, "Intro"],
  [/^خاتمة/, "Outro"],
  [/^(?:لازمة|اللازمة|قرار)/, "Chorus"],
  [/^جسر/, "Bridge"],
  [/^فاصل موسيقي/, "Interlude"],
  [/^(?:مقطع|كوبليه)/, "Verse"],
];

const BENGALI_SECTION_TAG_LINE_RE = /^\s*[\[(【]\s*(?:ভূমিকা|শ্লোক|পদ|ধুয়া|কোরাস|সেতু|সমাপ্তি)\s*\d*\s*[\])】]\s*[:：]?\s*/;
const LATIN_TAG_BY_BENGALI: [RegExp, string][] = [
  [/^ভূমিকা/, "Intro"],
  [/^সমাপ্তি/, "Outro"],
  [/^(?:ধুয়া|কোরাস)/, "Chorus"],
  [/^সেতু/, "Bridge"],
  [/^(?:শ্লোক|পদ)/, "Verse"],
];

const FRENCH_DIACRITIC_RE = /[éèêëàâîïôùûçœæÉÈÊËÀÂÎÏÔÙÛÇŒÆ]/g;
const FRENCH_WORD_RE = /\b(?:je|tu|il|elle|nous|vous|ils|elles|le|la|les|un|une|des|du|de|dans|pour|avec|sans|sur|sous|mais|ou|et|donc|car|que|qui|quoi|quand|comment|mon|ma|mes|ton|ta|tes|son|sa|ses|notre|votre|leur|c['’]est|j['’]ai|n['’]est|pas|plus|tout|tous|toute|toutes|merci|amour|vie|cœur|coeur|chanson|musique|voix|nuit|jour|toujours|jamais|ici|là|bien|très|trop)\b/gi;
const ENGLISH_WORD_RE = /\b(?:the|and|you|your|love|heart|night|with|for|this|that|from|have|will|sing|song|baby|never|always|come|feel|life|light|world|friend|dance)\b/gi;

const SLOW_REQUEST_RE = /\b(?:slow|ballad|lent|lente|calm|calme|sad|triste|soft|douce?|mélancoli\w*|melancoli\w*|romantic|romantique)\b|\b\d{2}\s*bpm\b|(?:بطيء|بطيئة|هادئ|هادئة|حزين|حزينة|رومانسي)|(?:ধীর|শান্ত|দুঃখ)/i;

export const MUREKA_LANGUAGE_LOCK: Record<ServerMusicLanguage, string> = {
  ar: "Modern Standard Arabic pop song, melodic singing, expressive sung Arabic vocals, native Arabic singer, sung exclusively in fluent Modern Standard Arabic, natural vocal speed",
  fr: "French pop song, melodic singing, expressive sung French vocals, native French singer, sung exclusively in fluent natural French, natural vocal speed",
  en: "English pop song, melodic singing, expressive sung English vocals, native English singer, sung exclusively in fluent natural English, natural vocal speed",
  bn: "Bengali pop song, melodic singing, expressive sung Bengali vocals, native Bengali singer, sung exclusively in fluent natural Bengali, natural vocal speed",
};

export const MUREKA_ARABIC_LANGUAGE_LOCK = MUREKA_LANGUAGE_LOCK.ar;
export const MUREKA_FRENCH_LANGUAGE_LOCK = MUREKA_LANGUAGE_LOCK.fr;
export const MUREKA_ENGLISH_LANGUAGE_LOCK = MUREKA_LANGUAGE_LOCK.en;
export const MUREKA_BENGALI_LANGUAGE_LOCK = MUREKA_LANGUAGE_LOCK.bn;

export const MUREKA_LANGUAGE_UPBEAT_TAGS: Record<ServerMusicLanguage, string> = {
  ar: "upbeat lively natural tempo 122 BPM, oud, darbuka, festive groove, steady energetic rhythm",
  fr: "upbeat lively natural tempo 118 BPM, steady energetic modern French pop groove, crisp vocal timing",
  en: "upbeat lively natural tempo 120 BPM, steady energetic modern pop groove, crisp vocal timing",
  bn: "upbeat lively natural tempo 118 BPM, steady energetic Bengali pop groove, crisp vocal timing",
};

export const MUREKA_ARABIC_UPBEAT_TAGS = MUREKA_LANGUAGE_UPBEAT_TAGS.ar;
export const MUREKA_FRENCH_UPBEAT_TAGS = MUREKA_LANGUAGE_UPBEAT_TAGS.fr;

export const MUREKA_LANGUAGE_REFERENCE_TAGS: Record<ServerMusicLanguage, string> = {
  ar: "native Arabic singing locked tightly to the exact tempo and groove of the uploaded track, same beat, natural vocal speed without slowing down",
  fr: "native French singing locked tightly to the exact tempo and groove of the uploaded track, same beat, natural vocal speed without slowing down",
  en: "native English singing locked tightly to the exact tempo and groove of the uploaded track, same beat, natural vocal speed without slowing down",
  bn: "native Bengali singing locked tightly to the exact tempo and groove of the uploaded track, same beat, natural vocal speed without slowing down",
};

export const MUREKA_ARABIC_REFERENCE_TAGS = MUREKA_LANGUAGE_REFERENCE_TAGS.ar;
export const MUREKA_FRENCH_REFERENCE_TAGS = MUREKA_LANGUAGE_REFERENCE_TAGS.fr;

export const MUREKA_REMIX_FAITHFUL_PROMPT =
  "Keep the uploaded track's exact original sound, groove, tempo, rhythm pattern, beat, instrumentation and arrangement, without changing the genre. Same BPM from the first bar to the last. Only replace the sung words with the provided lyrics, warm expressive joyful lead voice.";

export function isServerMusicLanguage(value: string | undefined): value is ServerMusicLanguage {
  return value === "fr" || value === "en" || value === "ar" || value === "bn";
}

export function isArabicText(text: string): boolean {
  const arabic = (text.match(ARABIC_SCRIPT_GLOBAL_RE) ?? []).length;
  if (arabic === 0) return false;
  const latin = (text.match(LATIN_LETTER_GLOBAL_RE) ?? []).length;
  if (arabic >= 0.4 * (arabic + latin)) return true;
  return text.split(/\r?\n/).some((line) => {
    if (LATIN_SECTION_TAG_RE.test(line)) return false;
    const a = (line.match(ARABIC_SCRIPT_GLOBAL_RE) ?? []).length;
    const l = (line.match(LATIN_LETTER_GLOBAL_RE) ?? []).length;
    return a > 0 && a >= l;
  });
}

export function isBengaliText(text: string): boolean {
  const bengali = (text.match(BENGALI_SCRIPT_GLOBAL_RE) ?? []).length;
  if (bengali === 0) return false;
  const latin = (text.match(LATIN_LETTER_GLOBAL_RE) ?? []).length;
  if (bengali >= 0.4 * (bengali + latin)) return true;
  return text.split(/\r?\n/).some((line) => {
    if (LATIN_SECTION_TAG_RE.test(line)) return false;
    const b = (line.match(BENGALI_SCRIPT_GLOBAL_RE) ?? []).length;
    const l = (line.match(LATIN_LETTER_GLOBAL_RE) ?? []).length;
    return b > 0 && b >= l;
  });
}

export function isFrenchText(text: string): boolean {
  if (!text.trim() || isArabicText(text) || isBengaliText(text)) return false;
  const cleaned = text.replace(/\[[^\]]*\]/g, " ");
  const words = cleaned.match(/[A-Za-zÀ-ɏ']+/g) ?? [];
  if (!words.length) return false;
  const frenchWords = (cleaned.match(FRENCH_WORD_RE) ?? []).length;
  const diacritics = (cleaned.match(FRENCH_DIACRITIC_RE) ?? []).length;
  return frenchWords >= 2 || (frenchWords >= 1 && diacritics >= 1) || diacritics >= 3;
}

export function isEnglishText(text: string): boolean {
  if (!text.trim() || isArabicText(text) || isBengaliText(text) || isFrenchText(text)) return false;
  const cleaned = text.replace(/\[[^\]]*\]/g, " ");
  const words = cleaned.match(/[A-Za-z']+/g) ?? [];
  if (words.length < 3) return false;
  return (cleaned.match(ENGLISH_WORD_RE) ?? []).length >= 2;
}

export function detectVocalLanguage(
  lyrics: string,
  style = "",
  explicit?: MusicVoiceLanguage,
): DetectedVocalLanguage {
  if (isServerMusicLanguage(explicit)) return explicit;
  if (isArabicText(lyrics)) return "ar";
  if (isBengaliText(lyrics)) return "bn";
  if (isFrenchText(lyrics)) return "fr";
  if (isEnglishText(lyrics)) return "en";
  if (isArabicText(style)) return "ar";
  if (isBengaliText(style)) return "bn";
  if (isFrenchText(style)) return "fr";
  if (isEnglishText(style)) return "en";
  return "other";
}

export function userAsksSlowOrExplicitTempo(text: string): boolean {
  return SLOW_REQUEST_RE.test(text);
}

export function standardSectionTag(tag: string): string {
  const inner = tag.replace(/^\s*[\[(【]\s*/, "").replace(/\s*[\])】]\s*[:：]?\s*$/, "").trim();
  return "[" + inner + "]\n";
}

export function latinSectionTagFromArabic(tag: string): string {
  const word = tag.replace(/^\s*[\[(【]\s*/, "");
  for (const [re, latin] of LATIN_TAG_BY_ARABIC) if (re.test(word)) return "[" + latin + "]\n";
  return "";
}

export function latinSectionTagFromBengali(tag: string): string {
  const word = tag.replace(/^\s*[\[(【]\s*/, "");
  for (const [re, latin] of LATIN_TAG_BY_BENGALI) if (re.test(word)) return "[" + latin + "]\n";
  return "";
}

function normalizeStanzaLine(line: string): string {
  return line.replace(/[\u064B-\u065F\u0670\u0640]/g, "").replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
}

export function restoreSongStanzas(lyrics: string): string {
  const text = lyrics.replace(/\r\n/g, "\n").trim();
  const lines = text.split("\n");
  if (lines.some((l) => !l.trim()) || lines.some((l) => ANY_SECTION_TAG_LINE_RE.test(l))) return text;
  const sung = lines.map((l) => l.trim()).filter(Boolean);
  if (sung.length < 8) return text;
  const norm = sung.map(normalizeStanzaLine);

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

  const breaks = new Set<number>();
  const chorus = new Set<number>();
  if (best) {
    for (const st of best.starts) {
      chorus.add(st);
      if (st > 0) breaks.add(st);
      if (st + best.len < sung.length) breaks.add(st + best.len);
    }
  }
  const boundaries = [0, ...[...breaks].sort((a, b) => a - b), sung.length];
  for (let b = 0; b + 1 < boundaries.length; b += 1) {
    const from = boundaries[b];
    const to = boundaries[b + 1];
    if (chorus.has(from) || to - from <= 7) continue;
    let k = from;
    while (to - k > 7) {
      let cut = k + 5;
      for (const c of [k + 4, k + 5, k + 6]) {
        if (c < to && /[.!?؟…।]\s*$/.test(sung[c - 1])) { cut = c; break; }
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

export const restoreArabicStanzas = restoreSongStanzas;

function wrapLongSungLine(line: string, maxChars: number): string[] {
  const trimmed = line.trim();
  if (!trimmed || ANY_SECTION_TAG_LINE_RE.test(trimmed) || trimmed.length <= maxChars) return [line.trimEnd()];
  const parts: string[] = [];
  let rest = trimmed;
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars + 1);
    const breakAt = Math.max(
      window.lastIndexOf("،"),
      window.lastIndexOf(","),
      window.lastIndexOf("؛"),
      window.lastIndexOf("؟"),
      window.lastIndexOf("?"),
      window.lastIndexOf("।"),
      window.lastIndexOf(" "),
    );
    const cut = breakAt >= Math.floor(maxChars * 0.45) ? breakAt + 1 : maxChars;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

function stripCopiedNotes(text: string, scriptRe: RegExp): string {
  const sep = text.search(/\n\s*\*{3,}\s*(?:\n|$)/);
  if (sep > 0 && scriptRe.test(text.slice(0, sep))) return text.slice(0, sep);
  return text;
}

function dropTrailingForeignNotes(lines: string[], keepLine: (line: string) => boolean): string[] {
  let end = lines.length;
  while (end > 0) {
    const line = lines[end - 1].trim();
    const latinOnlyNote = !keepLine(line) && /[A-Za-z\u00C0-\u024F]/.test(line) && !ANY_SECTION_TAG_LINE_RE.test(line);
    if (!line || LATIN_SECTION_WORD_LINE_RE.test(line) || latinOnlyNote) {
      end -= 1;
      continue;
    }
    break;
  }
  return lines.slice(0, end).filter((line) => !LATIN_SECTION_WORD_LINE_RE.test(line));
}

function addStructureTagsIfMissing(lyrics: string): string {
  if (STRUCTURE_TAG_RE.test(lyrics)) return lyrics;
  const stanzas = lyrics.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
  if (stanzas.length === 0) return lyrics;
  if (stanzas.length === 1) return `[Verse 1]\n${stanzas[0]}`;
  const counts = new Map<string, number>();
  for (const stanza of stanzas) counts.set(stanza, (counts.get(stanza) ?? 0) + 1);
  let verse = 0;
  return stanzas.map((stanza) => {
    if ((counts.get(stanza) ?? 0) >= 2) return `[Chorus]\n${stanza}`;
    verse += 1;
    return `[Verse ${verse}]\n${stanza}`;
  }).join("\n\n");
}

function cleanLyricText(lyrics: string): string {
  return lyrics.replace(/\r\n/g, "\n").replace(BIDI_MARKS_RE, "").replace(TATWEEL_RE, "");
}

/**
 * Prepares lyrics for Mureka in the detected language without translating the user's words.
 * Keeps standard Latin section tags, strips copied style notes, restores stanzas, wraps long sung lines.
 */
export function prepareLyricsForMureka(lyrics: string, language: DetectedVocalLanguage): string {
  let text = cleanLyricText(lyrics);
  const scriptRe = language === "ar" ? ARABIC_SCRIPT_RE : language === "bn" ? BENGALI_SCRIPT_RE : /[\p{L}]/u;
  text = stripCopiedNotes(text, scriptRe);

  const lines = text.split("\n").map((line) => {
    let next = line
      .replace(LATIN_SECTION_TAG_RE, (tag) => standardSectionTag(tag))
      .replace(/\(\s*\)|\[\s*\]/g, "")
      .trimEnd();
    if (language === "ar") next = next.replace(ARABIC_SECTION_TAG_LINE_RE, (tag) => latinSectionTagFromArabic(tag));
    if (language === "bn") next = next.replace(BENGALI_SECTION_TAG_LINE_RE, (tag) => latinSectionTagFromBengali(tag));
    return next;
  });

  const keepSung = (line: string) => {
    if (language === "ar") return ARABIC_SCRIPT_RE.test(line) || ANY_SECTION_TAG_LINE_RE.test(line);
    if (language === "bn") return BENGALI_SCRIPT_RE.test(line) || ANY_SECTION_TAG_LINE_RE.test(line);
    return true;
  };
  const cleanedLines = language === "ar" || language === "bn" ? dropTrailingForeignNotes(lines, keepSung) : lines.filter((line) => !LATIN_SECTION_WORD_LINE_RE.test(line));
  const maxLine = language === "ar" || language === "bn" ? 42 : 64;
  const wrapped = cleanedLines.flatMap((line) => wrapLongSungLine(line, maxLine));
  const cleaned = wrapped.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const restored = restoreSongStanzas(cleaned);
  const structured = language === "ar" || language === "bn" ? addStructureTagsIfMissing(restored) : restored;
  return structured.slice(0, MUREKA_LYRICS_MAX_CHARS);
}

export function prepareArabicLyricsForMureka(lyrics: string): string {
  return prepareLyricsForMureka(lyrics, "ar");
}

function trimAtBoundary(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const slice = text.slice(0, maxLen);
  const lastBreak = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("; "), slice.lastIndexOf(", "), slice.lastIndexOf(" "));
  return (lastBreak > Math.floor(maxLen * 0.65) ? slice.slice(0, lastBreak) : slice).trim();
}

export function compactMurekaPrompt(rawPrompt: string, extraDetailsLabel = "Détails supplémentaires :"): string {
  const normalized = rawPrompt.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
  if (normalized.length <= MUREKA_PROMPT_MAX_CHARS) return normalized;

  const extraIdx = normalized.indexOf(extraDetailsLabel);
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

/** Keeps the faithful remix prefix so tempo/rhythm instructions are never truncated away. */
export function compactPreservingPrefix(prefix: string, rest: string): string {
  const head = prefix.replace(/\s+/g, " ").trim();
  const tail = rest.replace(/\s+/g, " ").trim();
  if (!tail) return compactMurekaPrompt(head);
  const joined = `${head} ${tail}`.trim();
  if (joined.length <= MUREKA_PROMPT_MAX_CHARS) return joined;
  const budget = Math.max(80, MUREKA_PROMPT_MAX_CHARS - head.length - 1);
  return `${head} ${trimAtBoundary(tail, budget)}`.slice(0, MUREKA_PROMPT_MAX_CHARS).trim();
}

export function withVocalLanguageLock(
  prompt: string,
  language: DetectedVocalLanguage,
  options: { keepReferenceTempo?: boolean; userText?: string; gender?: "female" | "male" } = {},
): string {
  if (!isServerMusicLanguage(language)) return prompt;
  const parts = [MUREKA_LANGUAGE_LOCK[language]];
  if (options.gender === "male") parts.push(`expressive male ${languageName(language)} lead singer`);
  else if (options.gender === "female") parts.push(`expressive female ${languageName(language)} lead singer`);
  const userText = (options.userText ?? "") + " " + prompt;
  if (options.keepReferenceTempo) parts.push(MUREKA_LANGUAGE_REFERENCE_TAGS[language]);
  else if (!userAsksSlowOrExplicitTempo(userText)) parts.push(MUREKA_LANGUAGE_UPBEAT_TAGS[language]);
  parts.push(prompt.trim());
  return compactMurekaPrompt(parts.filter(Boolean).join(", "));
}

export function withArabicLanguageLock(prompt: string, arabic: boolean, options: { keepReferenceTempo?: boolean; userText?: string } = {}): string {
  return withVocalLanguageLock(prompt, arabic ? "ar" : "other", options);
}

function languageName(language: ServerMusicLanguage): string {
  if (language === "ar") return "Arabic";
  if (language === "fr") return "French";
  if (language === "bn") return "Bengali";
  return "English";
}

export function genderPromptTag(language: DetectedVocalLanguage, gender?: "female" | "male"): string {
  if (!gender) return "";
  const name = isServerMusicLanguage(language) ? languageName(language) : "";
  return name ? `${gender} ${name} vocal` : `${gender} vocal`;
}

export function buildMurekaRemixPrompt(styleHint: string, language: DetectedVocalLanguage = "other", gender?: "female" | "male"): string {
  const hint = styleHint.replace(/\s+/g, " ").trim();
  const extras = [
    isServerMusicLanguage(language) ? MUREKA_LANGUAGE_LOCK[language] : "",
    isServerMusicLanguage(language) ? MUREKA_LANGUAGE_REFERENCE_TAGS[language] : "",
    genderPromptTag(language, gender),
    hint ? `User note, keep the reference music unchanged unless explicitly asked: ${hint}` : "",
  ].filter(Boolean).join(". ");
  return compactPreservingPrefix(MUREKA_REMIX_FAITHFUL_PROMPT, extras);
}

export function lyricsGenerationPrompt(stylePrompt: string, language: DetectedVocalLanguage): string {
  const topic = stylePrompt.replace(/\s+/g, " ").trim();
  if (language === "ar") {
    return `اكتب كلمات الأغنية كاملة باللغة العربية الفصحى المبسطة الواضحة السهلة الغناء فقط، دون أي كلمة بلغة أخرى، بمقاطع قصيرة وإيقاع متوازن وعلامات [Verse] و[Chorus]. الموضوع: ${topic}`;
  }
  if (language === "fr") {
    return `Écris les paroles complètes uniquement en français naturel, couplets et refrain courts, mélodiques, avec les balises [Verse] et [Chorus]. Thème : ${topic}`;
  }
  if (language === "en") {
    return `Write complete song lyrics only in clear natural English, short singable verses and chorus, with [Verse] and [Chorus] tags. Theme: ${topic}`;
  }
  if (language === "bn") {
    return `শুধু সহজ স্বাভাবিক বাংলায় সম্পূর্ণ গানের কথা লেখো, ছোট গাওয়ার মতো পদ ও ধুয়া, [Verse] ও [Chorus] ট্যাগসহ। বিষয়: ${topic}`;
  }
  return topic;
}

export function fallbackStructuredLyrics(theme: string, language: DetectedVocalLanguage): string {
  const clean = theme.replace(/\s+/g, " ").trim().slice(0, 260);
  if (language === "ar") {
    const line = isArabicText(clean) ? clean : "نغني معاً للأمل والنور";
    return `[Verse 1]\n${line}\n\n[Chorus]\n${line}`;
  }
  if (language === "bn") {
    const line = isBengaliText(clean) ? clean : "আমরা একসাথে গান গাই আশার আলোয়";
    return `[Verse 1]\n${line}\n\n[Chorus]\n${line}`;
  }
  if (language === "en") {
    return `[Verse 1]\n${clean}\n\n[Chorus]\n${clean}`;
  }
  return `[Verse 1]\n${clean}\n\n[Chorus]\n${clean}`;
}

export function defaultSongPromptForLanguage(language: DetectedVocalLanguage): string {
  if (language === "ar") return "أغنية عربية فصحى حديثة، غناء عربي لحني أصيل، إيقاع حيوي طبيعي";
  if (language === "fr") return "Chanson française moderne, chant mélodique fluide, voix française naturelle, rythme entraînant";
  if (language === "en") return "Modern English pop song, smooth melodic singing, natural English voice, lively groove";
  if (language === "bn") return "আধুনিক বাংলা গান, সাবলীল সুরেলা কণ্ঠ, স্বাভাবিক বাংলা উচ্চারণ, প্রাণবন্ত ছন্দ";
  return "Chanson moderne et mélodieuse, voix naturelle, production soignée";
}

export function lyricsMatchLanguage(lyrics: string, language: DetectedVocalLanguage): boolean {
  if (language === "ar") return isArabicText(lyrics);
  if (language === "bn") return isBengaliText(lyrics);
  if (language === "fr") return isFrenchText(lyrics) || (!isArabicText(lyrics) && !isBengaliText(lyrics));
  if (language === "en") return !isArabicText(lyrics) && !isBengaliText(lyrics);
  return true;
}

export function lyricsAlreadyStructured(lyrics: string): boolean {
  const tags = lyrics.split(/\r?\n/).filter((line) => STRUCTURE_TAG_RE.test(line));
  return tags.length >= 2;
}
