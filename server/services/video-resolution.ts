/**
 * Preferred video resolution and the narrow 360p → 720p fallback.
 * User credits never change: a fallback is the same reserved generation, retried once at 720p.
 */
import { ENV } from "../_core/env";
import { DEFAULT_VIDEO_RESOLUTION, parseVideoResolution, type VideoResolution } from "../../shared/video-duration";

export function preferredVideoResolution(): VideoResolution {
  return parseVideoResolution((ENV as { videoResolution?: string }).videoResolution);
}

const SAFETY_RE = /SAFETY|PROHIBITED|BLOCKED|POLICY|HARM_CATEGOR|HATE_SPEECH|HARASSMENT|SEXUAL|DANGEROUS.?CONTENT|CONTENT.?FILTER|RESPONSIBLE.?AI|IMAGE_SAFETY|CHILD|CSAM|CIVIL/;
const RESOLUTION_RE = /\b360P\b|\bRESOLUTION\b|OUTPUT.?RESOLUTION|UNSUPPORTED.?RESOLUTION|INVALID.?RESOLUTION|UNKNOWN.?RESOLUTION|RESOLUTION.?INVALID|RESOLUTION.?UNSUPPORTED/;

export function isSafetyOrContentFailure(text: string): boolean {
  return SAFETY_RE.test(text.toUpperCase());
}

/**
 * True only when Google rejected or failed because of the output resolution (or an unsupported
 * resolution option). Generic INVALID_ARGUMENT, quota, and safety/content failures return false.
 */
export function isResolutionFailure(input: {
  status?: number;
  message?: string;
  body?: string;
  codes?: string[];
}): boolean {
  const haystack = [input.message, input.body, ...(input.codes ?? [])].filter(Boolean).join(" ").toUpperCase();
  if (!haystack || isSafetyOrContentFailure(haystack)) return false;
  if (!RESOLUTION_RE.test(haystack)) return false;
  const clientError = input.status === 400 || input.status === 422
    || /\bINVALID_ARGUMENT\b|\bFAILED_PRECONDITION\b|\bHTTP 400\b|\bUNSUPPORTED\b/.test(haystack);
  return clientError;
}

export function shouldFallbackTo720p(
  current: VideoResolution,
  alreadyUsed: boolean,
  failure: { resolutionRejected?: boolean; status?: number; message?: string; body?: string; codes?: string[] },
): boolean {
  if (alreadyUsed || current !== "360p") return false;
  return failure.resolutionRejected === true || isResolutionFailure(failure);
}

export function logResolutionFallback(scope: string, detail: string): void {
  console.warn(`[${scope}] 360p rejeté par Google (${detail}); nouvelle tentative unique en 720p. Crédits inchangés.`);
}

export { DEFAULT_VIDEO_RESOLUTION, parseVideoResolution };
export type { VideoResolution };
