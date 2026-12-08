import { MAX_SINGLE_CLIP_SECONDS, MAX_VIDEO_DURATION_SECONDS } from "./video-duration";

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
 * So a user reference plus the previous last frame cannot be sent together when the clip is 11–15 s.
 */
export const MAX_TWO_IMAGE_SECONDS = 10;

export function shouldAttachContinuityFrame(seconds: number, referenceCount: number): boolean {
  if (!Number.isInteger(seconds) || seconds < MIN_SEGMENT_SECONDS || seconds > MAX_SEGMENT_SECONDS) return false;
  if (referenceCount <= 0) return true;
  return seconds <= MAX_TWO_IMAGE_SECONDS;
}

export type SegmentContinuityOptions = {
  /** Whether the previous part’s last still is actually included in the request input. */
  continuityFrameAttached?: boolean;
  /** Number of user reference images in the same request (not counting the continuity still). */
  referenceCount?: number;
};

/** English continuity instruction appended to the user prompt for segment `index` (0-based) of `count`. */
export function segmentContinuityPrompt(prompt: string, index: number, count: number, options: SegmentContinuityOptions = {}): string {
  if (count <= 1) return prompt;
  const position = `This clip is part ${index + 1} of ${count} of one single continuous video; all parts are joined back to back.`;
  const referenceCount = options.referenceCount ?? 0;
  const frameAttached = options.continuityFrameAttached ?? (index > 0);
  let start: string;
  if (index === 0) {
    start = "Open the scene directly.";
  } else if (frameAttached && referenceCount > 0) {
    // Two or more images: never describe them as first/last keyframes (that mode is capped at 10 s).
    start = "The first attached image(s) are character or scene references, not starting or ending keyframes. The last attached image shows where the previous part ended: continue the action from that situation (same framing, subject positions, lighting and style). These images are references, not first and last keyframes. Do not interpolate between two keyframes.";
  } else if (frameAttached) {
    start = "The attached image is the starting frame of this part (the last still of the previous part): start from that exact frame (same framing, subject positions, lighting, colours and camera motion) and continue the action seamlessly. Do not show the image as a still, and add no intro, fade, title or cut at the start. Do not treat it as an ending keyframe.";
  } else {
    start = "Continue the same story, place, characters, outfits, lighting and style as the previous part. There is no ending keyframe. Do not interpolate between two keyframes.";
  }
  const end = index === count - 1
    ? "This is the final part: bring the action to a natural ending."
    : "Do not end with a fade, title card, freeze or conclusion; the action continues in the next part.";
  return `${prompt}\n\nContinuity instructions (English): ${position} ${start} ${end} Keep the same characters, setting, style and ambient audio throughout.`;
}
