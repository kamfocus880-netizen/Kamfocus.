/**
 * Preferred video resolution and the single retry after a 360p resolution rejection.
 * Pricing v4 (300 credits / 8 s) is below the 720p provider cost, so by default the retry stays at 360p.
 * The 720p retry only happens when KAM_FOCUS_ALLOW_720P_FALLBACK=true.
 * User credits never change: a retry is the same reserved generation. A final failure refunds them.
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

/** True only when the operator explicitly allows the more expensive 720p retry. */
export function allow720pFallback(): boolean {
  return String((ENV as { allow720pFallback?: string }).allow720pFallback ?? "").trim().toLowerCase() === "true";
}

/**
 * Resolution to use for the single retry after a 360p resolution rejection, or null when no retry applies
 * (already retried, not at 360p, or not a resolution failure). 360p by default; 720p only if allowed.
 */
export function resolutionRetryTarget(
  current: VideoResolution,
  alreadyUsed: boolean,
  failure: { resolutionRejected?: boolean; status?: number; message?: string; body?: string; codes?: string[] },
): VideoResolution | null {
  if (alreadyUsed || current !== "360p") return null;
  if (!(failure.resolutionRejected === true || isResolutionFailure(failure))) return null;
  return allow720pFallback() ? "720p" : "360p";
}

export function shouldFallbackTo720p(
  current: VideoResolution,
  alreadyUsed: boolean,
  failure: { resolutionRejected?: boolean; status?: number; message?: string; body?: string; codes?: string[] },
): boolean {
  return resolutionRetryTarget(current, alreadyUsed, failure) === "720p";
}

export function logResolutionFallback(scope: string, detail: string, target: VideoResolution = "720p"): void {
  console.warn(`[${scope}] 360p rejeté par Google (${detail}); nouvelle tentative unique en ${target}. Crédits inchangés.`);
}

export { DEFAULT_VIDEO_RESOLUTION, parseVideoResolution };
export type { VideoResolution };
