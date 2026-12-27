import { parseMultiSceneScript } from "./video-segments";

const APPEARANCE_HINT = /(?:cheveux|hair|yeux|eyes|peau|skin|barbe|beard|moustache|ans\b|years?\s*old|tenue|wearing|vêtu|vetu|habille|robe|chemise|pantalon|veste|manteau|masque|mask|chapeau|hat|lunettes|glasses|mètres?|meters?|humano[iï]de|humanoid|silhouette|visage|face|âge|\bage\b|blond|brun|roux|noir|blanc|rouge|jaune|gris|vert|costume|outfit|clothing|clothes|chaussures|shoes|bijou|médaille|medaille|prop)/iu;

const HEADING_PREFIX = /^(?:scène|scene|séquence|sequence|plan|shot|partie|part|étape|acte|مشهد|لقطة|দৃশ্য)\s*(?:n°|no\.?|#)?\s*\d{1,2}\s*[:.\-–]?\s*/iu;
const TITLED_PREFIX = /^[\p{L}][\p{L}'’\-]*(?:\s+(?:[\p{L}][\p{L}'’\-]*|\d{1,2})){0,2}\s*:\s*/u;
const LIST_PREFIX = /^\s*\d{1,2}\s*[.)\-:]\s*/u;

function sentences(text: string): string[] {
  return text
    .replace(/\r\n?/gu, "\n")
    .split(/(?<=[.!?…])\s+|\n+/u)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function stripSceneHeading(text: string): string {
  return text.replace(HEADING_PREFIX, "").replace(LIST_PREFIX, "").replace(TITLED_PREFIX, "").trim();
}

function uniqueKeepOrder(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const key = item.replace(/\s+/gu, " ").trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item.replace(/\s+/gu, " ").trim());
  }
  return out;
}

/**
 * Canonical look of every character and of the visual world, extracted from the FULL user prompt.
 * Later segments of a long video only receive their own scenes, so this bible is what keeps faces,
 * ages, hair, clothing, props, lighting and style identical after the 15-second mark.
 */
export function extractCharacterBible(fullPrompt: string): string {
  const text = fullPrompt.replace(/\r\n?/gu, "\n").trim();
  if (!text) return "";
  const script = parseMultiSceneScript(text);
  const chunks: string[] = [];
  if (script) {
    if (script.preamble) chunks.push(script.preamble);
    const appearance: string[] = [];
    for (const scene of script.scenes) {
      for (const sentence of sentences(stripSceneHeading(scene))) {
        if (APPEARANCE_HINT.test(sentence)) appearance.push(sentence);
      }
    }
    chunks.push(...uniqueKeepOrder(appearance));
    chunks.push(...script.footer);
  } else {
    const appearance = uniqueKeepOrder(sentences(text).filter((sentence) => APPEARANCE_HINT.test(sentence)));
    chunks.push(...(appearance.length > 0 ? appearance : [text.slice(0, 1_200)]));
  }
  return uniqueKeepOrder(chunks).join("\n").trim();
}

export type ContinuityReminderOptions = {
  bible: string;
  index: number;
  count: number;
  continuityFrameAttached?: boolean;
};

/** Deterministic reminder used when Gemini text is unavailable, times out, or returns an unusable answer. */
export function fallbackContinuityReminder(options: ContinuityReminderOptions): string {
  const bible = options.bible.trim() || "Keep every character exactly as first established in the user's description.";
  const continuation = options.index > 0
    ? [
      "This sequence continues the previous one without a reset.",
      options.continuityFrameAttached
        ? "The attached last frame is the exact visual starting point: same pose, limb positions, facing direction, camera path, framing, lighting and motion already in progress."
        : "Continue from the previous sequence: same pose, limb positions, facing direction, camera path, framing, lighting and motion already in progress.",
      "Do not freeze, jump-cut, reverse direction, teleport, restart the action, or change walking/running speed at the join.",
    ].join(" ")
    : "Lock these identities from the first frame and keep them unchanged for the whole clip, including every shot change.";
  return [
    "Character and visual continuity lock (English, highest priority):",
    "Canonical character bible — keep every person, creature and object identical for the entire video:",
    bible,
    "Do not recast, replace, age, rejuvenate, beautify, restyle, or change the face, hair, skin tone, clothing, body proportions or props of any character.",
    continuation,
    "Keep the same setting, lighting, colour palette, camera language and ambient style.",
  ].join("\n");
}

export function appendContinuityReminder(prompt: string, reminder: string): string {
  const clean = reminder.trim();
  if (!clean) return prompt;
  if (prompt.includes(clean)) return prompt;
  return `${prompt}\n\n${clean}`;
}
