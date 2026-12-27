import { ENV } from "../_core/env";

const GOOGLE_API = "https://generativelanguage.googleapis.com/v1beta";
export const GEMINI_MUSIC_ARRANGER_MODELS = ["gemini-3-flash-preview", "gemini-3.5-flash-lite"] as const;
export const GEMINI_MUSIC_ARRANGER_MODEL = GEMINI_MUSIC_ARRANGER_MODELS[0];
const ARRANGER_TIMEOUT_MS = 12_000;
const ARRANGER_MAX_REFERENCE_BYTES = 10 * 1024 * 1024;
const ARRANGER_PROMPT_MAX_CHARS = 480;
const ARRANGER_LYRICS_MAX_CHARS = 5000;

const ARABIC_CHAR_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g;
const BENGALI_CHAR_RE = /[\u0980-\u09FF]/g;
const LATIN_CHAR_RE = /[A-Za-z\u00C0-\u024F]/g;
const SECTION_TAG_LINE_RE = /^\s*\[(?:intro|verse|chorus|pre-chorus|post-chorus|bridge|outro|interlude|hook|refrain|couplet|pont)[^\]]*\]\s*$/i;
const RECITATION_TRIGGER_RE = /\b(?:clear\s+arabic\s+pronunciation|clear\s+pronunciation|pronunciation|tight\s+rhythmic\s+phrasing|lock\s+every\s+syllable|syllable[- ]by[- ]syllable|syllables?|spoken[- ]word|recitation|recited|declaimed)\b/gi;
const FOREIGN_LANG_FOR_ARABIC_RE = /\b(?:english|french|spanish|german|italian|portuguese|turkish|hindi|chinese|japanese|korean)\b/gi;

export type ReferenceAudioAnalysis = {
  genre: string;
  tempoBpm: number | null;
  grooveFeel: string;
  phrasingCadence: string;
  mood: string;
  instruments: string;
};

export type ArrangedSongResult = {
  usedGemini: boolean;
  detectedLanguage: string;
  languageCode: string;
  referenceAnalysis: ReferenceAudioAnalysis | null;
  arrangedLyrics: string;
  murekaStylePrompt: string;
  sectionCount: number;
};

export type ArrangeSongInput = {
  rawLyrics: string;
  rawStyle?: string;
  referenceAudio?: {
    data: Buffer;
    contentType: string;
    fileName?: string;
  };
  userGender?: "female" | "male";
  preferredLanguage?: "ar" | "fr" | "en" | "bn";
};

type GeminiTextResponse = {
  candidates?: Array<{
    finishReason?: string;
    content?: { parts?: Array<{ text?: string }> };
  }>;
};

type RawGeminiArrangement = {
  detectedLanguage?: unknown;
  languageCode?: unknown;
  referenceAnalysis?: {
    genre?: unknown;
    tempoBpm?: unknown;
    grooveFeel?: unknown;
    phrasingCadence?: unknown;
    mood?: unknown;
    instruments?: unknown;
  } | null;
  arrangedLyrics?: unknown;
  murekaStylePrompt?: unknown;
};

function countArabicChars(text: string): number {
  return (text.match(ARABIC_CHAR_RE) ?? []).length;
}

function countLatinChars(text: string): number {
  return (text.match(LATIN_CHAR_RE) ?? []).length;
}

function countBengaliChars(text: string): number {
  return (text.match(BENGALI_CHAR_RE) ?? []).length;
}

function isMainlyBengali(text: string): boolean {
  const withoutTags = text
    .split(/\r?\n/)
    .filter((line) => !SECTION_TAG_LINE_RE.test(line))
    .join("\n");
  const bengali = countBengaliChars(withoutTags);
  if (bengali < 8) return false;
  const latin = countLatinChars(withoutTags);
  return bengali >= 0.45 * (bengali + latin);
}

function isMainlyArabic(text: string): boolean {
  const withoutTags = text
    .split(/\r?\n/)
    .filter((line) => !SECTION_TAG_LINE_RE.test(line))
    .join("\n");
  const arabic = countArabicChars(withoutTags);
  if (arabic < 8) return false;
  const latin = countLatinChars(withoutTags);
  return arabic >= 0.45 * (arabic + latin);
}

/** Strips words that push Mureka toward spoken recitation or foreign language bleed. */
export function sanitizeMurekaStylePrompt(prompt: string, isArabicSong: boolean): string {
  let clean = prompt.replace(/\r?\n+/g, ", ").replace(RECITATION_TRIGGER_RE, "");
  if (isArabicSong) {
    clean = clean.replace(FOREIGN_LANG_FOR_ARABIC_RE, "");
  }
  clean = clean
    .replace(/\s*,\s*,+/g, ", ")
    .replace(/^[,\s;:-]+|[,\s;:-]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return clean.slice(0, ARRANGER_PROMPT_MAX_CHARS);
}

/** Counts standard [Verse]/[Chorus]/[Intro]/[Bridge]/[Outro] sections in arranged lyrics. */
export function countSongSections(lyrics: string): number {
  return lyrics
    .split(/\r?\n/)
    .filter((line) => SECTION_TAG_LINE_RE.test(line.trim()))
    .length;
}

/**
 * Validates Gemini's arranged output so we NEVER lose the user's lyrics, NEVER switch languages,
 * and NEVER inject spoken-word triggers into Mureka.
 */
export function validateGeminiArrangement(
  rawLyrics: string,
  parsed: RawGeminiArrangement,
): ArrangedSongResult | null {
  const inputIsArabic = isMainlyArabic(rawLyrics);
  const inputIsBengali = isMainlyBengali(rawLyrics);
  const rawArranged = typeof parsed.arrangedLyrics === "string" ? parsed.arrangedLyrics : "";
  const cleanedArranged = inputIsArabic || inputIsBengali
    ? rawArranged
        .replace(/\r\n/g, "\n")
        .split("\n")
        .filter((line) => {
          const t = line.trim();
          if (SECTION_TAG_LINE_RE.test(t)) return true;
          // Drop Latin-only parenthetical stage directions like "(Rhythmic percussion and oud melody)"
          if (/^\([^)]*[A-Za-z][^)]*\)$/.test(t) && countArabicChars(t) === 0 && countBengaliChars(t) === 0) return false;
          return true;
        })
        .join("\n")
    : rawArranged.replace(/\r\n/g, "\n");
  const arrangedLyrics = cleanedArranged.replace(/\n{3,}/g, "\n\n").trim().slice(0, ARRANGER_LYRICS_MAX_CHARS);
  if (!arrangedLyrics) return null;

  const inputNonEmpty = rawLyrics.replace(/\s+/g, "");
  const outputNonTags = arrangedLyrics
    .split("\n")
    .filter((line) => !SECTION_TAG_LINE_RE.test(line.trim()))
    .join("\n");
  const outputNonEmpty = outputNonTags.replace(/\s+/g, "");

  // Reject severe truncation (must retain at least 35% of the user's lyric length).
  if (inputNonEmpty.length >= 20 && outputNonEmpty.length < Math.floor(inputNonEmpty.length * 0.35)) {
    return null;
  }

  // Strict language lock: Arabic input MUST remain overwhelmingly Arabic (no English/French bleed).
  if (inputIsArabic) {
    const outArabic = countArabicChars(outputNonTags);
    const outLatin = countLatinChars(outputNonTags);
    if (outArabic < 12 || outArabic / Math.max(1, outArabic + outLatin) < 0.85) {
      return null;
    }
  }
  if (inputIsBengali) {
    const outBengali = countBengaliChars(outputNonTags);
    const outLatin = countLatinChars(outputNonTags);
    if (outBengali < 12 || outBengali / Math.max(1, outBengali + outLatin) < 0.85) {
      return null;
    }
  }

  const rawPrompt = typeof parsed.murekaStylePrompt === "string" ? parsed.murekaStylePrompt : "";
  const murekaStylePrompt = sanitizeMurekaStylePrompt(rawPrompt, inputIsArabic || inputIsBengali);
  if (!murekaStylePrompt) return null;

  const detectedLanguage = typeof parsed.detectedLanguage === "string" && parsed.detectedLanguage.trim()
    ? parsed.detectedLanguage.trim().slice(0, 80)
    : inputIsArabic ? "Arabic" : "Unknown";
  const languageCode = typeof parsed.languageCode === "string" && /^[a-z]{2,3}$/i.test(parsed.languageCode.trim())
    ? parsed.languageCode.trim().toLowerCase()
    : inputIsArabic ? "ar" : "und";

  const ra = parsed.referenceAnalysis;
  const referenceAnalysis: ReferenceAudioAnalysis | null = ra && typeof ra === "object"
    ? {
        genre: typeof ra.genre === "string" ? ra.genre.trim().slice(0, 120) : "",
        tempoBpm: typeof ra.tempoBpm === "number" && Number.isFinite(ra.tempoBpm) && ra.tempoBpm >= 40 && ra.tempoBpm <= 220
          ? Math.round(ra.tempoBpm)
          : null,
        grooveFeel: typeof ra.grooveFeel === "string" ? ra.grooveFeel.trim().slice(0, 140) : "",
        phrasingCadence: typeof ra.phrasingCadence === "string" ? ra.phrasingCadence.trim().slice(0, 160) : "",
        mood: typeof ra.mood === "string" ? ra.mood.trim().slice(0, 120) : "",
        instruments: typeof ra.instruments === "string" ? ra.instruments.trim().slice(0, 160) : "",
      }
    : null;

  return {
    usedGemini: true,
    detectedLanguage,
    languageCode,
    referenceAnalysis,
    arrangedLyrics,
    murekaStylePrompt,
    sectionCount: countSongSections(arrangedLyrics),
  };
}

function buildArrangerInstruction(input: ArrangeSongInput): string {
  const hasRef = Boolean(input.referenceAudio);
  const genderNote = input.userGender === "male"
    ? "The user requested a MALE singer."
    : input.userGender === "female"
      ? "The user requested a FEMALE singer."
      : "No specific singer gender requested (pick the most natural expressive singing voice for the song).";

  return [
    "You are an expert music producer, lyric arranger, and vocal director preparing a song for the Mureka singing AI model.",
    hasRef
      ? "A reference audio track is attached. LISTEN CAREFULLY to its actual tempo (BPM), rhythm pattern, groove, melodic phrasing, instruments, and mood. Ignore any language sung inside the reference audio — extract ONLY its musical melody, rhythm, groove, and phrasing."
      : "No reference audio is attached. Design a musical structure and upbeat, memorable melodic groove that fits the user's lyrics and style.",
    "",
    "STRICT RULES (NEVER VIOLATE):",
    "1. LANGUAGE LOCK: Detect the language of the user's lyrics (Arabic, French, English, Bengali, or the selected server voice). Keep EVERY sung word 100% in the user's original language and wording. Do NOT translate, do NOT rewrite Arabic dialect into another register, and do NOT mix languages. NEVER alter proper names. Only split long lines, restore verses/chorus, and keep the lyrics easy to sing clearly.",
    "2. REORGANIZE TO FIT THE MELODY: Transform the user's raw text into a clean, singable song structure using standard English section markers ONLY on their own lines: [Intro], [Verse 1], [Chorus], [Verse 2], [Chorus], [Bridge], [Outro]. NEVER put parenthetical instrumental cues or stage directions like (Oud melody) inside arrangedLyrics. Break overly long prose-like lines into balanced, rhythmic, singable lines whose cadence and breath pauses match the reference melody's tempo and groove. Make the [Chorus] catchy, melodic, and repeated cleanly.",
    "3. REMOVE META-NOTES FROM LYRICS: Strip any non-lyric instructions (e.g. text after ***, Suno style notes, 'Instruction homme...') out of arrangedLyrics and reflect their musical/vocal intent in murekaStylePrompt instead.",
    "4. MUREKA STYLE PROMPT (murekaStylePrompt): Write concise, positive English music tags (max 420 chars) for Mureka:",
    input.preferredLanguage === "ar"
      ? "   - SERVER VOICE LOCK: ARABIC. Specify ONLY native Arabic singing ('Arabic pop song, expressive melodic Arabic singing, native Arabic singer, sung exclusively in Arabic'). NEVER mention any other language. Keep every lyric line in the user's original Arabic wording."
      : input.preferredLanguage === "fr"
        ? "   - SERVER VOICE LOCK: FRENCH. Specify ONLY native French singing ('French pop song, expressive melodic French singing, native French singer, sung exclusively in fluent French'). NEVER mention any other language and keep every lyric line in natural French."
        : input.preferredLanguage === "en"
          ? "   - SERVER VOICE LOCK: ENGLISH. Specify ONLY native English singing ('English pop song, expressive melodic English singing, native English singer, sung exclusively in fluent English'). NEVER mention any other language and keep every lyric line in natural English."
          : input.preferredLanguage === "bn"
            ? "   - SERVER VOICE LOCK: BENGALI. Specify ONLY native Bengali singing ('Bengali pop song, expressive melodic Bengali singing, native Bengali singer, sung exclusively in fluent Bengali'). NEVER mention any other language and keep every lyric line in natural Bengali."
            : "   - Specify ONLY the user's exact vocal language (Arabic, French, English or Bengali). NEVER mention any other language even negatively.",
    "   - Emphasize MELODIC SINGING AT NATURAL FLUID SPEED (e.g. 'soaring sung melody, expressive pitch variation, catchy melodic chorus, warm energetic lead vocal, natural fluid singing speed without slowing down or dragging'). NEVER use words that cause recitation or spoken-word delivery (NEVER write 'pronunciation', 'syllable', 'tight rhythmic phrasing', 'spoken', or 'recite').",
    "   - Describe the musical genre, natural lively tempo/groove (avoid slow dragging ballad tempo unless explicitly requested), instruments, and mood matching the reference audio (if attached) or the user's style.",
    `   - ${genderNote}`,
    "",
    "Return ONLY valid JSON matching this exact shape:",
    '{ "detectedLanguage": string, "languageCode": string, "referenceAnalysis": { "genre": string, "tempoBpm": number | null, "grooveFeel": string, "phrasingCadence": string, "mood": string, "instruments": string } | null, "arrangedLyrics": string, "murekaStylePrompt": string }',
    "",
    `USER STYLE NOTE: ${(input.rawStyle || "(none)").trim()}`,
    "USER RAW LYRICS:",
    input.rawLyrics.trim(),
  ].join("\n");
}

function parseJsonLoose(rawText: string): RawGeminiArrangement | null {
  const trimmed = rawText.trim();
  const unwrapped = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  try {
    return JSON.parse(unwrapped) as RawGeminiArrangement;
  } catch {
    const start = unwrapped.indexOf("{");
    const end = unwrapped.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(unwrapped.slice(start, end + 1)) as RawGeminiArrangement;
      } catch {
        return null;
      }
    }
    return null;
  }
}

/**
 * Real multimodal AI pre-processor using Google Gemini 2.5 Flash:
 * analyzes both the user's lyrics (exact language/dialect & meaning) and the uploaded reference audio
 * (tempo, groove, melody, phrasing), then reorganizes the lyrics into singable verses/chorus tailored
 * to the melody strictly in the user's entered language.
 * Returns null if Gemini is not configured, times out, or fails strict language validation (caller falls back cleanly).
 */
export async function analyzeAndArrangeSongForMureka(input: ArrangeSongInput): Promise<ArrangedSongResult | null> {
  if (!ENV.geminiApiKey) return null;
  if (!input.rawLyrics.trim()) return null;

  const parts: Array<Record<string, unknown>> = [];
  if (input.referenceAudio && input.referenceAudio.data.length > 0 && input.referenceAudio.data.length <= ARRANGER_MAX_REFERENCE_BYTES) {
    parts.push({
      inlineData: {
        mimeType: input.referenceAudio.contentType || "audio/mpeg",
        data: input.referenceAudio.data.toString("base64"),
      },
    });
  }
  parts.push({ text: buildArrangerInstruction(input) });

  try {
    let body: GeminiTextResponse | null = null;
    const deadline = Date.now() + ARRANGER_TIMEOUT_MS;
    for (const model of GEMINI_MUSIC_ARRANGER_MODELS) {
      const remaining = deadline - Date.now();
      if (remaining < 1_500) break;
      const response = await fetch(`${GOOGLE_API}/models/${model}:generateContent`, {
        method: "POST",
        headers: {
          "x-goog-api-key": ENV.geminiApiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.35,
          },
        }),
        signal: AbortSignal.timeout(remaining),
      });
      if (response.ok) {
        body = (await response.json()) as GeminiTextResponse;
        break;
      }
      console.warn(`[MusicArranger] Gemini ${model} HTTP ${response.status}`);
    }
    if (!body) return null;
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    if (!text.trim()) return null;

    const parsed = parseJsonLoose(text);
    if (!parsed) {
      console.warn("[MusicArranger] Gemini returned unparseable JSON");
      return null;
    }
    const validated = validateGeminiArrangement(input.rawLyrics, parsed);
    if (!validated) {
      console.warn("[MusicArranger] Gemini arrangement rejected by language/length safety check");
      return null;
    }
    console.info(
      `[MusicArranger] lang=${validated.detectedLanguage} (${validated.languageCode}) bpm=${validated.referenceAnalysis?.tempoBpm ?? "auto"} genre="${validated.referenceAnalysis?.genre ?? ""}" sections=${validated.sectionCount} usedGemini=true`,
    );
    return validated;
  } catch (error) {
    console.warn(
      "[MusicArranger] Gemini arranger unavailable, using deterministic fallback:",
      error instanceof Error ? error.message.slice(0, 140) : "unknown",
    );
    return null;
  }
}
