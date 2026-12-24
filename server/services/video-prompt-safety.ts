/**
 * Automatic server-side safe visual prompt adaptation for Google Gemini Omni Flash video jobs.
 *
 * Only invoked when Google refuses a video generation with a safety/content block
 * (e.g. copyrighted characters, real public figures, or overly graphic phrasing).
 * Normal safe prompts never pay any latency for this module.
 */
import { geminiGenerate, geminiText } from "../_core/gemini";

const REWRITE_TIMEOUT_MS = 20_000;
const MAX_REWRITTEN_PROMPT_CHARS = 1_800;
const SAFETY_REWRITE_MODELS = ["gemini-3.8-flash", "gemini-3-flash-preview", "gemini-3.5-flash-lite"] as const;

export const VIDEO_CONTENT_BLOCKED_FINAL_MESSAGE =
  "La demande a été refusée par les règles de sécurité de Google même après adaptation automatique. Évitez les personnages protégés par droits d’auteur, les personnalités réelles ou les scènes violentes, puis réessayez.";

const SAFETY_REWRITE_SYSTEM_INSTRUCTION = [
  "You are a cinematic video prompt adapter for an AI video generator (Google Gemini Omni Flash).",
  "A user's video prompt was refused by Google's safety/copyright filter.",
  "Rewrite the prompt into an equivalent, vivid, original cinematic visual description that will pass Google's safety rules while staying completely faithful to the user's creative vision:",
  "1. Preserve the EXACT language of the user's prompt (French stays French, Arabic stays Arabic, English stays English).",
  "2. Replace EVERY copyrighted or trademarked character, superhero, anime, movie, cartoon, video-game, or franchise name with a vivid, original visual archetype description (clothing, silhouette, aura, expression, posture) WITHOUT mentioning any protected name or franchise.",
  "3. Replace EVERY real public figure, politician, president, celebrity, or real named person with an anonymous fictional character description.",
  "4. Soften graphic violence, gore, blood, real weapons, or extreme brutality into stylish PG-13 cinematic action, dramatic tension, and luminous energy effects.",
  "5. Keep the exact camera movements, framing, lighting, color palette, environment, pacing, and dialogue meaning (adapting any protected names inside dialogue too).",
  "6. Output ONLY the rewritten prompt text — no preamble, no quotes around the whole answer, no markdown fences, no commentary.",
].join("\n");

type TermRule = {
  pattern: RegExp;
  fr: string;
  ar: string;
  en: string;
};

const PROTECTED_TERM_RULES: TermRule[] = [
  // DC / Comics
  {
    pattern: /\b(?:le\s+)?joker\b|الجوكر/giu,
    fr: "un prestidigitateur excentrique en manteau violet au sourire énigmatique",
    ar: "ساحر غريب الأطوار يرتدي معطفاً بنفسجياً بابتسامة غامضة",
    en: "an eccentric trickster in a purple coat with an enigmatic grin",
  },
  {
    pattern: /\bbatman\b|باتمان/giu,
    fr: "un justicier masqué en cape sombre dans la nuit urbaine",
    ar: "بطل مقنع يرتدي عباءة داكنة في ليل المدينة",
    en: "a masked vigilante in a dark cape in the city night",
  },
  {
    pattern: /\bsuperman\b|سوبرمان/giu,
    fr: "un héros volant en cape rouge au-dessus des gratte-ciel",
    ar: "بطل طائر يرتدي عباءة حمراء فوق ناطحات السحاب",
    en: "a flying hero in a red cape soaring above skyscrapers",
  },
  {
    pattern: /\bharley\s+quinn\b/giu,
    fr: "une acrobate espiègle en tenue colorée rouge et noire",
    ar: "بهلوانة مشاكسة بزي أحمر وأسود ملفت",
    en: "a playful acrobat in a bold red and black outfit",
  },
  // Anime / Manga
  {
    pattern: /\bbroly\b|برولي/giu,
    fr: "un guerrier colossal aux cheveux dressés entouré d'éclairs d'énergie verte",
    ar: "محارب ضخم بشعر منتصب تحيط به هالة من البرق الأخضر",
    en: "a colossal warrior with spiky hair surrounded by green lightning energy",
  },
  {
    pattern: /\b(?:son\s+)?goku\b|غوكو/giu,
    fr: "un combattant martial agile entouré d'une aura dorée lumineuse",
    ar: "مقاتل بارع تحيط به هالة ذهبية مضيئة",
    en: "an agile martial artist surrounded by a radiant golden aura",
  },
  {
    pattern: /\bvegeta\b|فيجيتا/giu,
    fr: "un guerrier fier en armure futuriste entouré d'éclairs bleus",
    ar: "محارب فخور بدرع مستقبلي تحيط به شرارات زرقاء",
    en: "a proud warrior in futuristic armor surrounded by blue sparks",
  },
  {
    pattern: /\bnaruto\b|ناروتو/giu,
    fr: "un jeune ninja énergique en tenue orange",
    ar: "نينجا شاب نشيط يرتدي زياً برتقالياً",
    en: "an energetic young ninja in an orange outfit",
  },
  {
    pattern: /\bsasuke\b/giu,
    fr: "un jeune bretteur silencieux en tunique sombre",
    ar: "مبارز شاب هادئ بلباس داكن",
    en: "a quiet young swordsman in a dark tunic",
  },
  {
    pattern: /\bluffy\b|لوفي/giu,
    fr: "un jeune aventurier intrépide au chapeau de paille",
    ar: "مغامر شاب جريء يرتدي قبعة قش",
    en: "a fearless young adventurer wearing a straw hat",
  },
  // Marvel / Cinema
  {
    pattern: /\bspider[-\s]?man\b|سبايدر\s*مان/giu,
    fr: "un acrobate masqué agile bondissant entre les immeubles",
    ar: "بهلوان مقنع رشيق يقفز بين المباني",
    en: "an agile masked acrobat leaping between buildings",
  },
  {
    pattern: /\biron\s*man\b|آيرون\s*مان/giu,
    fr: "un héros en armure mécanique rouge et dorée",
    ar: "بطل يرتدي درعاً آلياً أحمر وذهبياً",
    en: "a hero in sleek red and gold mechanical armor",
  },
  {
    pattern: /\bthanos\b|ثانوس/giu,
    fr: "un titan imposant en armure dorée",
    ar: "عملاق مهيب يرتدي درعاً ذهبياً",
    en: "an imposing armored golden titan",
  },
  {
    pattern: /\b(?:hulk|the\s+hulk)\b/giu,
    fr: "un géant musclé à la peau émeraude",
    ar: "عملاق قوي البنية بلون أخضر زمردي",
    en: "a towering emerald-skinned giant",
  },
  {
    pattern: /\b(?:thor|deadpool|wolverine|captain\s+america|black\s+panther)\b/giu,
    fr: "un héros mythique en costume de combat cinématographique",
    ar: "بطل أسطوري بزي قتالي سينمائي",
    en: "a mythic hero in cinematic battle attire",
  },
  {
    pattern: /\b(?:dragon\s*ball(?:\s*z|\s*super)?|dc\s*comics|marvel|avengers|disney|pixar|star\s*wars|harry\s*potter)\b/giu,
    fr: "un univers fantastique cinématographique",
    ar: "عالم خيالي سينمائي",
    en: "a cinematic fantasy universe",
  },
  // Real political / public figure titles + proper name
  {
    pattern: /\b(?:le\s+)?(?:pr[ée]sident|premier\s+ministre|ministre|g[ée]n[ée]ral|roi|reine)\s+[A-ZÀ-ÖØ-Ýa-zà-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'-]{2,}(?:\s+[A-ZÀ-ÖØ-Ýa-zà-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'-]{2,})?\b/giu,
    fr: "un dirigeant fictif charismatique en tenue officielle",
    ar: "قائد خيالي ذو حضور رسمي مهيب",
    en: "a charismatic fictional leader in formal attire",
  },
  {
    pattern: /\b(?:president|prime\s+minister|minister|king|queen)\s+[A-Z][a-zA-Z'-]{2,}(?:\s+[A-Z][a-zA-Z'-]{2,})?\b/g,
    fr: "un dirigeant fictif charismatique en tenue officielle",
    ar: "قائد خيالي ذو حضور رسمي مهيب",
    en: "a charismatic fictional leader in formal attire",
  },
  {
    pattern: /(?:الرئيس|الملك|الوزير)\s+[\u0600-\u06FF]{2,}(?:\s+[\u0600-\u06FF]{2,})?/gu,
    fr: "un dirigeant fictif charismatique en tenue officielle",
    ar: "قائد خيالي ذو حضور رسمي مهيب",
    en: "a charismatic fictional leader in formal attire",
  },
  // Graphic violence / weapons softening
  {
    pattern: /\b(?:sanglant(?:e|s|es)?|bain\s+de\s+sang|massacre|carnage|d[ée]capit(?:er|ation)|[ée]gorg(?:er|ement)|gore|bloody|bloodshed|behead(?:ing)?|slaughter)\b/giu,
    fr: "combat spectaculaire",
    ar: "مواجهة سينمائية مذهلة",
    en: "spectacular cinematic clash",
  },
  {
    pattern: /\b(?:mitraillette|kalachnikov|ak-?47|fusil\s+d['’]assaut|pistolet|revolver|poignard|couteau\s+ensanglant[ée])\b/giu,
    fr: "rayon d'énergie lumineuse",
    ar: "شعاع طاقة مضيء",
    en: "luminous energy beam",
  },
];

type DetectedLang = "fr" | "ar" | "en";

function detectPromptLanguage(prompt: string): DetectedLang {
  const arabicChars = (prompt.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latinChars = (prompt.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) ?? []).length;
  if (arabicChars > 0 && arabicChars >= latinChars * 0.4) return "ar";
  const frenchMarkers = (prompt.match(/\b(?:le|la|les|un|une|des|du|dans|avec|pour|sur|et|est|sont|qui|que|scène|vidéo|homme|femme|nuit|ville|combat|lumière)\b|[éèêëàâçùûôîïœ]/gi) ?? []).length;
  const englishMarkers = (prompt.match(/\b(?:the|and|with|from|into|over|under|camera|scene|cinematic|night|city|light|fighting|battle)\b/gi) ?? []).length;
  return englishMarkers > frenchMarkers * 1.4 && frenchMarkers < 2 ? "en" : "fr";
}

/** Deterministic replacement of protected character/franchise/leader names and graphic terms. */
export function sanitizeProtectedTerms(prompt: string): { text: string; changed: boolean } {
  const lang = detectPromptLanguage(prompt);
  let text = prompt;
  for (const rule of PROTECTED_TERM_RULES) {
    text = text.replace(rule.pattern, rule[lang]);
  }
  const normalized = text.replace(/\s{2,}/g, " ").trim();
  return { text: normalized, changed: normalized !== prompt.trim() };
}

/** Deterministic fallback used if Gemini text rewriting fails or returns an empty/unchanged prompt. */
export function fallbackSafeVideoPrompt(prompt: string): string {
  const cleanOriginal = prompt.trim();
  const { text, changed } = sanitizeProtectedTerms(cleanOriginal);
  if (changed) return text.slice(0, MAX_REWRITTEN_PROMPT_CHARS);
  const lang = detectPromptLanguage(cleanOriginal);
  const prefix = lang === "ar"
    ? "مشهد سينمائي خيالي أصلي بشخصيات مبتكرة وحركة مناسبة للجميع: "
    : lang === "en"
      ? "Original fictional cinematic scene with imaginary characters and stylized PG-13 action: "
      : "Scène de fiction cinématographique originale avec personnages imaginaires et action stylisée tout public : ";
  return `${prefix}${cleanOriginal}`.slice(0, MAX_REWRITTEN_PROMPT_CHARS);
}

function cleanModelOutput(raw: string): string {
  let text = raw.trim();
  text = text.replace(/^```[a-zA-Z]*\s*/i, "").replace(/\s*```$/i, "").trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("«") && text.endsWith("»"))) {
    text = text.slice(1, -1).trim();
  }
  return text.replace(/\s{3,}/g, "\n\n").trim();
}

/**
 * Rewrites a video prompt rejected by Google's safety/copyright filter into an equivalent,
 * original cinematic description using Gemini text (with deterministic fallback).
 */
export async function rewriteVideoPromptForSafety(
  prompt: string,
): Promise<{ prompt: string; usedModel: boolean }> {
  const cleanOriginal = prompt.trim();
  if (!cleanOriginal) return { prompt: cleanOriginal, usedModel: false };

  const configuredModel = process.env.GEMINI_TEXT_MODEL?.trim();
  const models = [...new Set([
    ...(configuredModel ? [configuredModel] : []),
    ...SAFETY_REWRITE_MODELS,
  ])];

  for (const model of models) {
    try {
      const response = await geminiGenerate(
        model,
        {
          systemInstruction: { parts: [{ text: SAFETY_REWRITE_SYSTEM_INSTRUCTION }] },
          contents: [{ role: "user", parts: [{ text: cleanOriginal }] }],
          generationConfig: {
            temperature: 0.4,
            maxOutputTokens: 900,
          },
        },
        REWRITE_TIMEOUT_MS,
      );
      const candidate = cleanModelOutput(geminiText(response));
      if (candidate.length >= 12) {
        const postSanitized = sanitizeProtectedTerms(candidate).text.slice(0, MAX_REWRITTEN_PROMPT_CHARS);
        if (postSanitized.length >= 12 && postSanitized.toLowerCase() !== cleanOriginal.toLowerCase()) {
          return { prompt: postSanitized, usedModel: true };
        }
      }
    } catch (error) {
      console.warn(`[VideoPromptSafety] Gemini model ${model} unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return { prompt: fallbackSafeVideoPrompt(cleanOriginal), usedModel: false };
}
