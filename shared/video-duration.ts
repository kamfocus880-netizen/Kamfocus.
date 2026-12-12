import { z } from "zod";

/**
 * Lowest resolution supported by gemini-omni-1.2-flash (360p, ~1 931 output tokens/s, ≈ $0.023/s vs
 * ≈ $0.07/s at 720p). Preferred by default; 720p is used when forced by
 * KAM_FOCUS_VIDEO_RESOLUTION or after a resolution-specific Google rejection.
 */
export const VIDEO_RESOLUTIONS = ["360p", "720p"] as const;
export type VideoResolution = (typeof VIDEO_RESOLUTIONS)[number];
export const DEFAULT_VIDEO_RESOLUTION: VideoResolution = "360p";
export const VIDEO_RESOLUTION = DEFAULT_VIDEO_RESOLUTION;
export const VIDEO_RESOLUTION_SIZE: Record<VideoResolution, { width: number; height: number }> = {
  "360p": { width: 640, height: 360 },
  "720p": { width: 1280, height: 720 },
};
export const GEMINI_VIDEO_USD_PER_SECOND = 0.023;

/** Accepts only 360p / 720p; any other or empty value falls back to 360p. */
export function parseVideoResolution(value: unknown): VideoResolution {
  return String(value ?? "").trim().toLowerCase() === "720p" ? "720p" : DEFAULT_VIDEO_RESOLUTION;
}

/** Durations rendered as a single Gemini Omni Flash clip. */
export const VIDEO_DURATION_OPTIONS = [8, 10, 12, 15] as const;
export type VideoDurationSeconds = (typeof VIDEO_DURATION_OPTIONS)[number];
export const DEFAULT_VIDEO_DURATION_SECONDS: VideoDurationSeconds = 8;

/** Longer durations: generated as consecutive segments, then assembled (see shared/video-segments.ts). */
export const LONG_VIDEO_DURATION_OPTIONS = [30, 45, 60, 90, 105, 120] as const;
export type LongVideoDurationSeconds = (typeof LONG_VIDEO_DURATION_OPTIONS)[number];
export const VIDEO_REQUEST_DURATION_OPTIONS = [...VIDEO_DURATION_OPTIONS, ...LONG_VIDEO_DURATION_OPTIONS] as const;
export type VideoRequestDurationSeconds = (typeof VIDEO_REQUEST_DURATION_OPTIONS)[number];
export const MAX_SINGLE_CLIP_SECONDS = 15;
export const MAX_VIDEO_DURATION_SECONDS = 120;

export const videoDurationSchema = z.union([
  z.literal(8),
  z.literal(10),
  z.literal(12),
  z.literal(15),
]);

export const videoRequestDurationSchema = z.union([
  videoDurationSchema,
  z.literal(30),
  z.literal(45),
  z.literal(60),
  z.literal(90),
  z.literal(105),
  z.literal(120),
]);

export function isLongVideoDuration(seconds: number): boolean {
  return seconds > MAX_SINGLE_CLIP_SECONDS;
}
