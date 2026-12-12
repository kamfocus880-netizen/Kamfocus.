import { MAX_SINGLE_CLIP_SECONDS, MAX_VIDEO_DURATION_SECONDS, VIDEO_REQUEST_DURATION_OPTIONS, type VideoRequestDurationSeconds } from "./video-duration";
import { planVideoSegments } from "./video-segments";
import { minimumVideoDurationForSource } from "./video-source";

/**
 * Automatic video duration. The user no longer picks a duration: it is derived from the prompt
 * and from the sequences (scenes) it describes, then snapped to one of the billable durations
 * (VIDEO_REQUEST_DURATION_OPTIONS: 8 s … 2 min, including 1 min 45 s) so the credit price and the segment plan
 * (shared/video-segments.ts) keep working unchanged.
 */
export const SECONDS_PER_SEQUENCE = 5;
export const MIN_AUTO_VIDEO_SECONDS = VIDEO_REQUEST_DURATION_OPTIONS[0];
export const MAX_AUTO_VIDEO_SECONDS = MAX_VIDEO_DURATION_SECONDS;
/** Fastest comfortable speech rate used to leave enough time for quoted dialogue. */
const DIALOGUE_WORDS_PER_SECOND = 2.5;
/** An explicit duration shorter than this is treated as part of the story ("attend 2 secondes"), not as the video length. */
const MIN_EXPLICIT_SECONDS = 5;

export type AutoVideoDurationReason = "explicit" | "sequences" | "prompt" | "clip";
export type AutoVideoDuration = {
  durationSeconds: VideoRequestDurationSeconds;
  /** Number of sequences (scenes) detected in the prompt, at least 1. */
  sequences: number;
  /** Number of clips generated and joined (1 for a single clip). */
  segments: number;
  reason: AutoVideoDurationReason;
};
export type AutoVideoDurationOptions = {
  /** The video is an edit of a source clip: the result is one Gemini call (15 s max) that must cover the clip. */
  hasSourceClip?: boolean;
  /** Duration of that source clip, when known. */
  sourceClipSeconds?: number | null;
};

const QUOTE_PAIRS = /"[^"\n]*"|«[^»\n]*»|“[^”\n]*”|„[^“”\n]*[“”]/gu;
const SCENE_WORDS = "(?:scène|scene|séquence|sequence|plan|shot|partie|part|étape|acte|مشهد|لقطة|দৃশ্য)";
const SCENE_NUMBERED = new RegExp(`(?<![\\p{L}])${SCENE_WORDS}\\s*(?:n°|no\\.?|#)?\\s*(\\d{1,2})(?!\\d)`, "giu");
const LIST_LINE = /^\s*(?:\d{1,2}\s*[.)\-:]|[-•*]\s)/gmu;
const CONNECTORS = /(?<![\p{L}\p{N}])(?:puis|ensuite|enfin|finalement|then|next|afterwards|finally|after that|ثم|بعد ذلك|أخيرا|তারপর|এরপর)(?![\p{L}\p{N}])/giu;
const MINUTE_UNIT = "(?:minutes?|mins?|mn|دقيقة|دقائق|মিনিট)";
const SECOND_UNIT = "(?:secondes?|seconds?|secs?|ثانية|ثوان|ثواني|সেকেন্ড|s)";
const EXPLICIT_MINUTES = new RegExp(`(?<![\\p{L}\\p{N}.,])(\\d{1,2})(?:[.,](\\d))?\\s*${MINUTE_UNIT}(?![\\p{L}])(?:\\s*(?:et\\s*|and\\s*)?(\\d{1,2})\\s*${SECOND_UNIT}?(?![\\p{L}\\p{N}]))?`, "iu");
const EXPLICIT_SECONDS = new RegExp(`(?<![\\p{L}\\p{N}.,])(\\d{1,3})\\s*${SECOND_UNIT}(?![\\p{L}\\p{N}])`, "iu");

function words(text: string): number {
  return text.split(/\s+/u).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

/** Seconds explicitly requested in the prompt ("30 secondes", "2 minutes", "1 min 30"), ignoring quoted dialogue; null if none. */
export function explicitDurationFromPrompt(prompt: string): number | null {
  const text = prompt.replace(QUOTE_PAIRS, " ");
  const candidates: { index: number; seconds: number }[] = [];
  const minutes = EXPLICIT_MINUTES.exec(text);
  if (minutes) {
    const whole = Number(minutes[1]) * 60 + (minutes[2] ? Number(minutes[2]) * 6 : 0) + (minutes[3] ? Number(minutes[3]) : 0);
    candidates.push({ index: minutes.index, seconds: whole });
  }
  const seconds = EXPLICIT_SECONDS.exec(text);
  if (seconds) candidates.push({ index: seconds.index, seconds: Number(seconds[1]) });
  const first = candidates.filter((item) => item.seconds >= MIN_EXPLICIT_SECONDS).sort((a, b) => a.index - b.index)[0];
  return first ? first.seconds : null;
}

/** Number of sequences (scenes, numbered steps, "puis / ensuite / then" transitions) described by the prompt, between 1 and 15. */
export function countPromptSequences(prompt: string): number {
  const text = prompt.replace(QUOTE_PAIRS, " ");
  const numbered = new Set<number>();
  for (const match of text.matchAll(SCENE_NUMBERED)) numbered.add(Number(match[1]));
  const byNumber = numbered.size;
  const byList = (text.match(LIST_LINE) ?? []).length;
  const byConnectors = (text.match(CONNECTORS) ?? []).length + 1;
  const count = Math.max(1, byNumber, byList, byConnectors);
  return Math.min(count, Math.floor(MAX_AUTO_VIDEO_SECONDS / SECONDS_PER_SEQUENCE));
}

function ceilToOption(seconds: number): VideoRequestDurationSeconds {
  return VIDEO_REQUEST_DURATION_OPTIONS.find((option) => option >= seconds) ?? VIDEO_REQUEST_DURATION_OPTIONS[VIDEO_REQUEST_DURATION_OPTIONS.length - 1];
}

function nearestOption(seconds: number): VideoRequestDurationSeconds {
  let best: VideoRequestDurationSeconds = VIDEO_REQUEST_DURATION_OPTIONS[0];
  for (const option of VIDEO_REQUEST_DURATION_OPTIONS) {
    if (Math.abs(option - seconds) <= Math.abs(best - seconds)) best = option;
  }
  return best;
}

/**
 * Duration of the generated video, in seconds, always one of VIDEO_REQUEST_DURATION_OPTIONS:
 * 1. a duration written in the prompt wins (snapped to the nearest billable duration, 8 s – 2 min);
 * 2. otherwise the longest of: 5 s per detected sequence, the room needed by the quoted dialogue,
 *    and a floor driven by how detailed the description is (8 / 10 / 12 / 15 s), rounded up;
 * 3. with a source clip the result must cover the clip and stays within one 15 s call.
 */
export function deriveVideoDuration(prompt: string, options: AutoVideoDurationOptions = {}): AutoVideoDuration {
  const sequences = countPromptSequences(prompt);
  const explicit = explicitDurationFromPrompt(prompt);
  const dialogue = (prompt.match(QUOTE_PAIRS) ?? []).reduce((sum, quote) => sum + words(quote), 0);
  const detail = words(prompt.replace(QUOTE_PAIRS, " "));

  let duration: VideoRequestDurationSeconds;
  let reason: AutoVideoDurationReason;
  if (explicit !== null) {
    duration = nearestOption(Math.min(explicit, MAX_AUTO_VIDEO_SECONDS));
    reason = "explicit";
  } else {
    const detailSeconds = detail <= 45 ? 8 : detail <= 90 ? 10 : detail <= 140 ? 12 : 15;
    const dialogueSeconds = dialogue === 0 ? 0 : Math.ceil(dialogue / DIALOGUE_WORDS_PER_SECOND) + 1;
    const sequenceSeconds = sequences * SECONDS_PER_SEQUENCE;
    duration = ceilToOption(Math.max(sequenceSeconds, dialogueSeconds, detailSeconds));
    reason = sequenceSeconds >= Math.max(dialogueSeconds, detailSeconds) && sequences > 1 ? "sequences" : "prompt";
  }

  if (options.hasSourceClip || (options.sourceClipSeconds ?? 0) > 0) {
    const minimum = options.sourceClipSeconds && options.sourceClipSeconds > 0
      ? minimumVideoDurationForSource(options.sourceClipSeconds) ?? MAX_SINGLE_CLIP_SECONDS
      : MIN_AUTO_VIDEO_SECONDS;
    const covered = Math.min(Math.max(duration, minimum), MAX_SINGLE_CLIP_SECONDS) as VideoRequestDurationSeconds;
    if (covered !== duration) reason = covered > duration ? "clip" : reason;
    duration = covered;
  }

  const segments = duration > MAX_SINGLE_CLIP_SECONDS ? planVideoSegments(duration).length : 1;
  return { durationSeconds: duration, sequences, segments, reason };
}
