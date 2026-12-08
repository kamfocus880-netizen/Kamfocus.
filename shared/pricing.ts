import { airtelAmountSchema } from "./payments";
import { DEFAULT_VIDEO_DURATION_SECONDS, VIDEO_REQUEST_DURATION_OPTIONS, type VideoRequestDurationSeconds } from "./video-duration";

/** 1 credit = 1 FCFA on every purchase method (Airtel, Moov, crypto). */
export const CREDITS_PER_XAF = 1;
/** 8 400 credits (= 8 400 FCFA) for the maximum 2-minute video: 70 credits per second, linear. */
export const VIDEO_CREDITS_PER_SECOND = 70;
export const VIDEO_PRICE_CREDITS = DEFAULT_VIDEO_DURATION_SECONDS * VIDEO_CREDITS_PER_SECOND;
export const MUSIC_PRICE_CREDITS = 300;
export const CREDIT_PACK_CREDITS = 1_000;
export const CREDIT_PACK_XAF = CREDIT_PACK_CREDITS / CREDITS_PER_XAF;
/** Suggested purchase amounts in FCFA (credits granted = FCFA paid). 8 400 = one 2-minute video. */
export const CREDIT_PACK_PRESETS_XAF = [1_000, 2_000, 5_000, 8_400] as const;
export const PRICING_VERSION = "2026-12-04-v3";

export function videoCreditsForDuration(durationSeconds: VideoRequestDurationSeconds): number {
  if (!VIDEO_REQUEST_DURATION_OPTIONS.includes(durationSeconds)) {
    throw new RangeError("La durée vidéo n’est pas prise en charge.");
  }
  return durationSeconds * VIDEO_CREDITS_PER_SECOND;
}

export function creditsForXaf(amountXaf: number): number {
  const amount = airtelAmountSchema.parse(amountXaf);
  return amount * CREDITS_PER_XAF;
}

/** Durations the balance can pay for, in the order of VIDEO_REQUEST_DURATION_OPTIONS. */
export function affordableVideoDurations(balanceCredits: number): VideoRequestDurationSeconds[] {
  return VIDEO_REQUEST_DURATION_OPTIONS.filter((duration) => balanceCredits >= videoCreditsForDuration(duration));
}
