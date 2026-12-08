import { describe, expect, it } from "vitest";
import {
  CREDITS_PER_XAF,
  CREDIT_PACK_PRESETS_XAF,
  MUSIC_PRICE_CREDITS,
  PRICING_VERSION,
  VIDEO_CREDITS_PER_SECOND,
  VIDEO_PRICE_CREDITS,
  affordableVideoDurations,
  creditsForXaf,
  videoCreditsForDuration,
} from "../shared/pricing";
import { GEMINI_VIDEO_USD_PER_SECOND, VIDEO_REQUEST_DURATION_OPTIONS, VIDEO_RESOLUTION } from "../shared/video-duration";
import { CRYPTO_CREDITS_PER_TOKEN } from "../shared/crypto-payments";

describe("shared pricing", () => {
  it("exports the approved, versioned prices", () => {
    expect(VIDEO_CREDITS_PER_SECOND).toBe(70);
    expect(VIDEO_PRICE_CREDITS).toBe(560);
    expect(MUSIC_PRICE_CREDITS).toBe(300);
    expect(CREDITS_PER_XAF).toBe(1);
    expect(PRICING_VERSION).toBe("2026-12-04-v3");
  });

  it("génère en 360p, la plus basse résolution de Gemini Omni 1.2 Flash", () => {
    expect(VIDEO_RESOLUTION).toBe("360p");
    expect(GEMINI_VIDEO_USD_PER_SECOND).toBe(0.023);
  });

  it.each([[8, 560], [10, 700], [12, 840], [15, 1_050], [30, 2_100], [45, 3_150], [60, 4_200], [90, 6_300], [120, 8_400]] as const)(
    "calcule %i secondes à %i crédits (70 crédits par seconde, linéaire)",
    (durationSeconds, expectedCredits) => {
      expect(videoCreditsForDuration(durationSeconds)).toBe(expectedCredits);
    },
  );

  it("n’impose aucun seuil : chaque durée est payable dès que le solde couvre son prix", () => {
    expect(affordableVideoDurations(0)).toEqual([]);
    expect(affordableVideoDurations(559)).toEqual([]);
    expect(affordableVideoDurations(560)).toEqual([8]);
    expect(affordableVideoDurations(1_050)).toEqual([8, 10, 12, 15]);
    expect(affordableVideoDurations(3_499)).toEqual([8, 10, 12, 15, 30, 45]);
    expect(affordableVideoDurations(8_400)).toEqual([...VIDEO_REQUEST_DURATION_OPTIONS]);
  });

  it.each([
    [350, 350],
    [580, 580],
    [1_000, 1_000],
    [8_400, 8_400],
    [500_000, 500_000],
  ])("1 FCFA = 1 crédit : %i FCFA donnent %i crédits", (amountXaf, expectedCredits) => {
    expect(creditsForXaf(amountXaf)).toBe(expectedCredits);
  });

  it("propose des montants dont le dernier achète exactement une vidéo de 2 minutes", () => {
    expect(CREDIT_PACK_PRESETS_XAF.at(-1)).toBe(videoCreditsForDuration(120));
    for (const amount of CREDIT_PACK_PRESETS_XAF) expect(creditsForXaf(amount)).toBe(amount);
  });

  it("la conversion crypto suit le cours du franc CFA (≈ 606 FCFA par dollar)", () => {
    expect(CRYPTO_CREDITS_PER_TOKEN).toBe(606);
  });

  it.each([0, 349, 500_001, 350.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid amount %s",
    (amountXaf) => {
      expect(() => creditsForXaf(amountXaf)).toThrow();
    },
  );
});
