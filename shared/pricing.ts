import { airtelAmountSchema } from "./payments";
import { VIDEO_REQUEST_DURATION_OPTIONS, type VideoRequestDurationSeconds } from "./video-duration";

/** 1 credit = 1 FCFA on every purchase method (Airtel, Moov, crypto). */
export const CREDITS_PER_XAF = 1;
/** Approved 8 Dec 2026: 300 credits (= 300 FCFA) for the default 8-second video, i.e. 37.5 credits per second. */
export const VIDEO_CREDITS_PER_8_SECONDS = 300;
/** Display only (37.5). Prices are computed with integer arithmetic in videoCreditsForDuration(). */
export const VIDEO_CREDITS_PER_SECOND = VIDEO_CREDITS_PER_8_SECONDS / 8;
export const VIDEO_PRICE_CREDITS = VIDEO_CREDITS_PER_8_SECONDS;
export const MUSIC_PRICE_CREDITS = 150;
export const CREDIT_PACK_CREDITS = 1_000;
export const CREDIT_PACK_XAF = CREDIT_PACK_CREDITS / CREDITS_PER_XAF;
/** Suggested purchase amounts in FCFA (credits granted = FCFA paid). Unchanged by pricing v4. */
export const CREDIT_PACK_PRESETS_XAF = [1_000, 2_000, 5_000, 8_400] as const;
export const PRICING_VERSION = "2026-12-08-v4";

export function videoCreditsForDuration(durationSeconds: VideoRequestDurationSeconds): number {
  if (!VIDEO_REQUEST_DURATION_OPTIONS.includes(durationSeconds)) {
    throw new RangeError("La durée vidéo n’est pas prise en charge.");
  }
  // Proportional to 300 credits per 8 s, rounded up to a whole credit:
  // 8 s = 300, 10 s = 375, 12 s = 450, 15 s = 563, 30 s = 1 125, 45 s = 1 688, 60 s = 2 250, 90 s = 3 375, 120 s = 4 500.
  return Math.ceil((durationSeconds * VIDEO_CREDITS_PER_8_SECONDS) / 8);
}

export function creditsForXaf(amountXaf: number): number {
  const amount = airtelAmountSchema.parse(amountXaf);
  return amount * CREDITS_PER_XAF;
}

/** Durations the balance can pay for, in the order of VIDEO_REQUEST_DURATION_OPTIONS. */
export function affordableVideoDurations(balanceCredits: number): VideoRequestDurationSeconds[] {
  return VIDEO_REQUEST_DURATION_OPTIONS.filter((duration) => balanceCredits >= videoCreditsForDuration(duration));
}
