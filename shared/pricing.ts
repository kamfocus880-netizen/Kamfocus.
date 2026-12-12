import { airtelAmountSchema } from "./payments";
import { VIDEO_REQUEST_DURATION_OPTIONS, type VideoRequestDurationSeconds } from "./video-duration";

/** 1 credit = 1 FCFA on every purchase method (Airtel, Moov, crypto). */
export const CREDITS_PER_XAF = 1;
/** Approved 12 Dec 2026: 1 000 credits (= 1 000 FCFA) generate 1 min 45 s (105 s = 7 clips of 15 s) of video. */
export const VIDEO_CREDITS_PER_105_SECONDS = 1_000;
export const VIDEO_PRICE_REFERENCE_SECONDS = 105;
/** Display only (≈ 9.52). Prices are computed with integer arithmetic in videoCreditsForDuration(). */
export const VIDEO_CREDITS_PER_SECOND = VIDEO_CREDITS_PER_105_SECONDS / VIDEO_PRICE_REFERENCE_SECONDS;
export const MUSIC_PRICE_CREDITS = 150;
export const CREDIT_PACK_CREDITS = 1_000;
export const CREDIT_PACK_XAF = CREDIT_PACK_CREDITS / CREDITS_PER_XAF;
/** Suggested purchase amounts in FCFA (credits granted = FCFA paid). Unchanged by pricing v4. */
export const CREDIT_PACK_PRESETS_XAF = [1_000, 2_000, 5_000, 8_400] as const;
export const PRICING_VERSION = "2026-12-12-v5";

export function videoCreditsForDuration(durationSeconds: VideoRequestDurationSeconds): number {
  if (!VIDEO_REQUEST_DURATION_OPTIONS.includes(durationSeconds)) {
    throw new RangeError("La durée vidéo n’est pas prise en charge.");
  }
  // Proportional to 1 000 credits per 105 s (1 min 45 s), rounded up to a whole credit:
  // 8 s = 77, 10 s = 96, 12 s = 115, 15 s = 143, 30 s = 286, 45 s = 429, 60 s = 572, 90 s = 858, 105 s = 1 000, 120 s = 1 143.
  return Math.ceil((durationSeconds * VIDEO_CREDITS_PER_105_SECONDS) / VIDEO_PRICE_REFERENCE_SECONDS);
}

/** Price of the default 8-second video (77 credits). */
export const VIDEO_PRICE_CREDITS = videoCreditsForDuration(8);

export function creditsForXaf(amountXaf: number): number {
  const amount = airtelAmountSchema.parse(amountXaf);
  return amount * CREDITS_PER_XAF;
}

/** Durations the balance can pay for, in the order of VIDEO_REQUEST_DURATION_OPTIONS. */
export function affordableVideoDurations(balanceCredits: number): VideoRequestDurationSeconds[] {
  return VIDEO_REQUEST_DURATION_OPTIONS.filter((duration) => balanceCredits >= videoCreditsForDuration(duration));
}
