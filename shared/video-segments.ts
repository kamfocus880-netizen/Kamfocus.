import { MAX_SINGLE_CLIP_SECONDS, MAX_VIDEO_DURATION_SECONDS } from "./video-duration";
import { VIDEO_NO_INTRO_LIST } from "./video-direct-start";

/** Gemini Omni Flash accepts any whole duration from 3 to 15 seconds per clip. */
export const MIN_SEGMENT_SECONDS = 3;
export const MAX_SEGMENT_SECONDS = MAX_SINGLE_CLIP_SECONDS;

/**
 * Splits a requested duration into Omni-valid clip lengths whose sum is exactly the request:
 * as many 15 s clips as possible, then the remainder. A remainder of 1–2 s (too short for Omni)
 * is merged with the last 15 s clip and split in two (16 → 8+8, 17 → 9+8).
 */
export function planVideoSegments(totalSeconds: number): number[] {
  if (!Number.isInteger(totalSeconds) || totalSeconds < MIN_SEGMENT_SECONDS || totalSeconds > MAX_VIDEO_DURATION_SECONDS) {
    throw new RangeError("La durée vidéo demandée n’est pas prise en charge.");
  }
  const full = Math.floor(totalSeconds / MAX_SEGMENT_SECONDS);
  const remainder = totalSeconds % MAX_SEGMENT_SECONDS;
  const plan = Array.from({ length: full }, () => MAX_SEGMENT_SECONDS);
  if (remainder === 0) return plan;
  if (remainder >= MIN_SEGMENT_SECONDS) return [...plan, remainder];
  const merged = (plan.pop() ?? 0) + remainder;
  return [...plan, Math.ceil(merged / 2), Math.floor(merged / 2)];
}

export function isValidSegmentPlan(plan: readonly number[], totalSeconds: number): boolean {
  return plan.length > 0
    && plan.every((seconds) => Number.isInteger(seconds) && seconds >= MIN_SEGMENT_SECONDS && seconds <= MAX_SEGMENT_SECONDS)
    && plan.reduce((sum, seconds) => sum + seconds, 0) === totalSeconds;
}

/**
 * Gemini treats two input images as first/last-frame interpolation, which is limited to 10 s
 * and returns INVALID_ARGUMENT above that. A single starting or reference image is valid up to 15 s.
 * Continuation always attaches the previous last frame (valid up to 15 s as a single image).
 * User reference photos travel with that still only when the clip is 10 s or shorter.
 */
export const MAX_TWO_IMAGE_SECONDS = 10;

export function shouldAttachContinuityFrame(seconds: number, _referenceCount = 0): boolean {
  return Number.isInteger(seconds) && seconds >= MIN_SEGMENT_SECONDS && seconds <= MAX_SEGMENT_SECONDS;
}

/** True when user photos can be sent together with the previous last frame without interpolation. */
export function shouldSendUserReferencesWithContinuity(seconds: number, referenceCount: number): boolean {
  if (referenceCount <= 0) return false;
  if (!Number.isInteger(seconds) || seconds < MIN_SEGMENT_SECONDS || seconds > MAX_SEGMENT_SECONDS) return false;
  return seconds <= MAX_TWO_IMAGE_SECONDS;
}

export type SegmentContinuityOptions = {
  /** Whether the previous part’s last still is actually included in the request input. */
  continuityFrameAttached?: boolean;
  /** Number of user reference images in the same request (not counting the continuity still). */
  referenceCount?: number;
  /** Planned length of every part, in order: lets each part know which time window of the video it covers. */
  segmentSeconds?: readonly number[];
  /**
   * True when the prompt given for this part already contains only the scenes assigned to it
   * (see segmentScenePrompt): the time-window hint about the whole description is then omitted.
   */
  scenesPartitioned?: boolean;
};

/** English continuity instruction appended to the user prompt for segment `index` (0-based) of `count`. */
export function segmentContinuityPrompt(prompt: string, index: number, count: number, options: SegmentContinuityOptions = {}): string {
  if (count <= 1) return prompt;
  const position = `This clip is part ${index + 1} of ${count} of one single continuous video; all parts are joined back to back.`;
  const referenceCount = options.referenceCount ?? 0;
  const frameAttached = options.continuityFrameAttached ?? (index > 0);
  const plan = options.segmentSeconds;
  const window = !options.scenesPartitioned && plan && plan.length === count
    ? (() => {
      const from = plan.slice(0, index).reduce((sum, seconds) => sum + seconds, 0);
      const total = plan.reduce((sum, seconds) => sum + seconds, 0);
      return ` This part covers seconds ${from} to ${from + plan[index]} of the ${total}-second video: show only what the description places in that window, in order; events that belong to other parts must not appear here.`;
    })()
    : "";
  // Every part receives the whole description: later parts must continue it, never replay its opening.
  const noRestart = ` Do not restart the description from its beginning, do not repeat actions already shown in the previous part(s), and add no recap, ${VIDEO_NO_INTRO_LIST} at the start of this part.`;
  let start: string;
  if (index === 0) {
    start = `This part opens the video: it starts at second 0 exactly on the first action of the description, already in progress, with no ${VIDEO_NO_INTRO_LIST}.`;
  } else if (frameAttached && referenceCount > 0) {
    // Two or more images: never describe them as first/last keyframes (that mode is capped at 10 s).
    start = "The first attached image(s) are character or scene references, not starting or ending keyframes. The last attached image shows where the previous part ended: continue the action from that exact pose, limb positions, facing direction, camera path and speed (same framing, subject positions, lighting and style). These images are references, not first and last keyframes. Do not interpolate between two keyframes. Do not freeze, jump-cut or reset the motion at the start.";
  } else if (frameAttached) {
    start = "The attached image is the starting frame of this part (the last still of the previous part): start from that exact frame (same pose, limb positions, facing direction, framing, subject positions, lighting, colours and camera motion already in progress) and continue the action seamlessly. Do not show the image as a still, and add no intro, fade, title, freeze or cut at the start. Do not treat it as an ending keyframe. Do not reverse direction or restart the movement.";
  } else {
    start = "Continue the same story, place, characters, outfits, pose, camera path, lighting and style as the previous part. There is no ending keyframe. Do not interpolate between two keyframes. Do not freeze, jump-cut or reset the motion.";
  }
  const end = index === count - 1
    ? "This is the final part: bring the action to a natural ending."
    : "Do not end with a fade, title card, freeze or conclusion; the action continues in the next part.";
  return `${prompt}\n\nContinuity instructions (English): ${position}${window} ${start}${index > 0 ? noRestart : ""} ${end} Keep the same characters, faces, ages, hair, clothing, props, setting, style, motion and ambient audio throughout.`;
}

// ---------------------------------------------------------------------------------------------
// Multi-scene scripts: split the narrative scenes across the segments of a long video, so each
// 15 s part only receives its own scenes (in order) instead of replaying the whole script.
// ---------------------------------------------------------------------------------------------

/** Numbered scene headings at line start: "Scène 1 :", "Scene 2:", "Séquence 3 -", "مشهد 1". */
const NUMBERED_SCENE_LINE = /^\s*(?:scène|scene|séquence|sequence|plan|shot|partie|part|étape|acte|مشهد|لقطة|দৃশ্য)\s*(?:n°|no\.?|#)?\s*\d{1,2}(?!\d)/iu;
/** Numbered list items at line start: "1. ...", "2) ...", "3 - ...". */
const NUMBERED_LIST_LINE = /^\s*\d{1,2}\s*[.)\-:](?:\s|$)/u;
/** Titled headings at line start ("INTRODUCTION :", "Découverte :"), same shape as shared/video-auto-duration.ts. */
const TITLED_HEADING_LINE = /^\s*([\p{L}][\p{L}'’\-]*(?:\s+(?:[\p{L}][\p{L}'’\-]*|\d{1,2})){0,2})\s*:/u;
/** Metadata labels that describe the look or the sound, not a narrative scene (compared without accents). */
const METADATA_HEADINGS = new Set([
  "STYLE", "STYLE VISUEL", "AMBIANCE", "MUSIQUE", "AUDIO", "SON", "CAMERA", "ECLAIRAGE", "LUMIERE",
  "QUALITE", "FORMAT", "DUREE", "NOTE", "NOTES", "LANGUE", "VOIX", "PERSONNAGES", "PERSONNAGE",
  "DECOR", "LIEU", "GENRE", "TON", "RYTHME", "DESCRIPTION", "TITRE", "SYNOPSIS", "RESUME",
]);
const DIALOGUE_SPEAKER = /(?:^|\s)(?:dit|disent|repond|repondent|demande|demandent|ajoute|ajoutent|crie|crient|murmure|murmurent|soupire|lance|s'ecrie|s’ecrie|says|said|replies|asks|answers)\s*$/u;

function foldHeading(label: string): string {
  return label.normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/gu, " ").trim().toUpperCase();
}

function isHeadingCase(label: string): boolean {
  const words = label.split(/\s+/u).filter((word) => /\p{L}/u.test(word));
  if (words.length === 0) return false;
  const letters = label.replace(/[^\p{L}]/gu, "");
  if (letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return true;
  return words.every((word) => {
    const chars = [...word].filter((char) => /\p{L}/u.test(char));
    const first = chars[0] ?? "";
    const rest = chars.slice(1).join("");
    return first === first.toUpperCase() && first !== first.toLowerCase() && rest === rest.toLowerCase();
  });
}

type LineKind = "scene" | "metadata" | "text";

function titledHeading(line: string): { metadata: boolean } | null {
  const match = TITLED_HEADING_LINE.exec(line);
  if (!match) return null;
  const label = match[1].trim();
  if (!isHeadingCase(label)) return null;
  const folded = foldHeading(label);
  if (METADATA_HEADINGS.has(folded) || folded.startsWith("STYLE ")) return { metadata: true };
  if (DIALOGUE_SPEAKER.test(folded.toLowerCase())) return null;
  return { metadata: false };
}

export type MultiSceneScript = {
  /** Text before the first narrative scene (visual style, setting, characters…). Shared by every segment. */
  preamble: string;
  /** Narrative scene blocks, in story order, each starting with its heading. */
  scenes: string[];
  /** Metadata blocks ("STYLE VISUEL : …", "MUSIQUE : …") found after the first scene. Shared by every segment. */
  footer: string[];
};

/**
 * Splits a multi-scene script into a shared preamble, ordered narrative scenes and shared metadata blocks.
 * Supports numbered scenes ("Scène 1 :", "1. …") and titled scenes ("INTRODUCTION :", "FUITE :").
 * Returns null when the prompt has no explicit multi-scene structure (fewer than 2 narrative scenes).
 */
export function parseMultiSceneScript(prompt: string): MultiSceneScript | null {
  const lines = prompt.replace(/\r\n?/gu, "\n").split("\n");
  const numbered = lines.filter((line) => NUMBERED_SCENE_LINE.test(line)).length;
  const listed = lines.filter((line) => NUMBERED_LIST_LINE.test(line)).length;
  const titled = lines.filter((line) => {
    if (NUMBERED_SCENE_LINE.test(line) || NUMBERED_LIST_LINE.test(line)) return false;
    const heading = titledHeading(line);
    return heading !== null && !heading.metadata;
  }).length;
  // Numbered headings win when they form a sequence; otherwise titled headings; otherwise numbered list items.
  const mode: "numbered" | "titled" | "list" | null = numbered >= 2 ? "numbered" : titled >= 2 ? "titled" : listed >= 2 ? "list" : null;
  if (!mode) return null;

  const classify = (line: string): LineKind => {
    if (mode === "numbered") {
      if (NUMBERED_SCENE_LINE.test(line)) return "scene";
    } else if (mode === "list") {
      if (NUMBERED_LIST_LINE.test(line)) return "scene";
    }
    const heading = titledHeading(line);
    if (heading?.metadata) return "metadata";
    if (mode === "titled" && heading && !NUMBERED_LIST_LINE.test(line)) return "scene";
    return "text";
  };

  const preamble: string[] = [];
  const scenes: string[][] = [];
  const footer: string[][] = [];
  let current: "preamble" | "scene" | "footer" = "preamble";
  for (const line of lines) {
    const kind = classify(line);
    if (kind === "scene") {
      scenes.push([line]);
      current = "scene";
      continue;
    }
    if (kind === "metadata" && scenes.length > 0) {
      footer.push([line]);
      current = "footer";
      continue;
    }
    if (current === "preamble") preamble.push(line);
    else if (current === "scene") scenes[scenes.length - 1].push(line);
    else footer[footer.length - 1].push(line);
  }
  if (scenes.length < 2) return null;
  const clean = (block: string[]) => block.join("\n").trim();
  return {
    preamble: clean(preamble),
    scenes: scenes.map(clean).filter((scene) => scene.length > 0),
    footer: footer.map(clean).filter((block) => block.length > 0),
  };
}

/**
 * Index range [start, end) of the scenes assigned to segment `index` of `count`, spreading the scenes
 * evenly and in order (7 scenes / 3 segments → 2, 3, 2). Every scene belongs to exactly one segment.
 */
export function sceneRangeForSegment(sceneCount: number, index: number, count: number): { start: number; end: number } {
  return {
    start: Math.round((index * sceneCount) / count),
    end: Math.round(((index + 1) * sceneCount) / count),
  };
}

export const SEGMENT_SCENE_CONTINUATION =
  "Continue directly from the last frame of the previous segment. Depict ONLY the scenes below — do NOT restart or repeat earlier scenes. Keep exact same characters, faces, ages, hair, clothing, props, pose, camera path and visual style. Continue the motion already in progress: no freeze, jump-cut or direction reset.";

export type SegmentScenePrompt = {
  prompt: string;
  /** True when the script was split and this prompt only contains the scenes of this segment. */
  partitioned: boolean;
  /** 1-based scene numbers assigned to this segment (empty when not partitioned). */
  sceneNumbers: number[];
};

/**
 * Prompt for segment `index` of `count`: for a multi-scene script with at least as many scenes as segments,
 * the shared preamble and style blocks plus ONLY the scenes assigned to this segment, in narrative order.
 * Otherwise the original prompt is returned unchanged (single continuous descriptions keep their behaviour).
 */
export function segmentScenePrompt(prompt: string, index: number, count: number): SegmentScenePrompt {
  const unchanged = { prompt, partitioned: false, sceneNumbers: [] };
  if (count <= 1 || index < 0 || index >= count) return unchanged;
  const script = parseMultiSceneScript(prompt);
  if (!script || script.scenes.length < count) return unchanged;
  const { start, end } = sceneRangeForSegment(script.scenes.length, index, count);
  if (end <= start) return unchanged;
  const assigned = script.scenes.slice(start, end);
  const parts: string[] = [];
  if (index > 0) parts.push(SEGMENT_SCENE_CONTINUATION);
  if (script.preamble) parts.push(script.preamble);
  parts.push(`Scenes of this part (part ${index + 1} of ${count}, scenes ${start + 1} to ${end} of ${script.scenes.length} of the story, in order):\n\n${assigned.join("\n\n")}`);
  parts.push(...script.footer);
  return {
    prompt: parts.join("\n\n"),
    partitioned: true,
    sceneNumbers: assigned.map((_, offset) => start + offset + 1),
  };
}
