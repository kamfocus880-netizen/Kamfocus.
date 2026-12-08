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
    expect(VIDEO_CREDITS_PER_SECOND).toBe(37.5);
    expect(VIDEO_PRICE_CREDITS).toBe(300);
    expect(MUSIC_PRICE_CREDITS).toBe(150);
    expect(CREDITS_PER_XAF).toBe(1);
    expect(PRICING_VERSION).toBe("2026-12-08-v4");
  });

  it("génère en 360p, la plus basse résolution de Gemini Omni 1.2 Flash", () => {
    expect(VIDEO_RESOLUTION).toBe("360p");
    expect(GEMINI_VIDEO_USD_PER_SECOND).toBe(0.023);
  });

  it.each([[8, 300], [10, 375], [12, 450], [15, 563], [30, 1_125], [45, 1_688], [60, 2_250], [90, 3_375], [120, 4_500]] as const)(
    "calcule %i secondes à %i crédits (300 crédits pour 8 s, proportionnel, arrondi au crédit supérieur)",
    (durationSeconds, expectedCredits) => {
      expect(videoCreditsForDuration(durationSeconds)).toBe(expectedCredits);
    },
  );

  it("n’impose aucun seuil : chaque durée est payable dès que le solde couvre son prix", () => {
    expect(affordableVideoDurations(0)).toEqual([]);
    expect(affordableVideoDurations(299)).toEqual([]);
    expect(affordableVideoDurations(300)).toEqual([8]);
    expect(affordableVideoDurations(563)).toEqual([8, 10, 12, 15]);
    expect(affordableVideoDurations(1_687)).toEqual([8, 10, 12, 15, 30]);
    expect(affordableVideoDurations(4_500)).toEqual([...VIDEO_REQUEST_DURATION_OPTIONS]);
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

  it("garde les montants d’achat suggérés inchangés (packs non modifiés par la v4)", () => {
    expect([...CREDIT_PACK_PRESETS_XAF]).toEqual([1_000, 2_000, 5_000, 8_400]);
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
