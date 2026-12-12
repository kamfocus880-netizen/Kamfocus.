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
    expect(VIDEO_CREDITS_PER_SECOND).toBeCloseTo(1_000 / 105, 10);
    expect(VIDEO_PRICE_CREDITS).toBe(77);
    expect(MUSIC_PRICE_CREDITS).toBe(150);
    expect(CREDITS_PER_XAF).toBe(1);
    expect(PRICING_VERSION).toBe("2026-12-12-v5");
  });

  it("génère en 360p, la plus basse résolution de Gemini Omni 1.2 Flash", () => {
    expect(VIDEO_RESOLUTION).toBe("360p");
    expect(GEMINI_VIDEO_USD_PER_SECOND).toBe(0.023);
  });

  it.each([[8, 77], [10, 96], [12, 115], [15, 143], [30, 286], [45, 429], [60, 572], [90, 858], [105, 1_000], [120, 1_143]] as const)(
    "calcule %i secondes à %i crédits (1 000 crédits pour 105 s, proportionnel, arrondi au crédit supérieur)",
    (durationSeconds, expectedCredits) => {
      expect(videoCreditsForDuration(durationSeconds)).toBe(expectedCredits);
    },
  );

  it("n’impose aucun seuil : chaque durée est payable dès que le solde couvre son prix", () => {
    expect(affordableVideoDurations(0)).toEqual([]);
    expect(affordableVideoDurations(76)).toEqual([]);
    expect(affordableVideoDurations(77)).toEqual([8]);
    expect(affordableVideoDurations(143)).toEqual([8, 10, 12, 15]);
    expect(affordableVideoDurations(428)).toEqual([8, 10, 12, 15, 30]);
    expect(affordableVideoDurations(1_143)).toEqual([...VIDEO_REQUEST_DURATION_OPTIONS]);
  });

  it("1 000 crédits génèrent exactement 1 min 45 s (105 s = 7 clips de 15 s), et 999 ne suffisent pas", () => {
    expect(videoCreditsForDuration(105)).toBe(1_000);
    expect(affordableVideoDurations(1_000)).toEqual([8, 10, 12, 15, 30, 45, 60, 90, 105]);
    expect(affordableVideoDurations(999)).not.toContain(105);
    expect(affordableVideoDurations(1_000).at(-1)).toBe(105);
    // Plus aucune durée proposée n’est facturée plus de 1 000 / 105 crédits par seconde (arrondi au crédit supérieur).
    for (const seconds of VIDEO_REQUEST_DURATION_OPTIONS) {
      expect(videoCreditsForDuration(seconds)).toBeLessThanOrEqual(Math.ceil((seconds * 1_000) / 105));
      expect(videoCreditsForDuration(seconds)).toBeGreaterThanOrEqual((seconds * 1_000) / 105);
    }
  });

  it.each([
    [100, 100],
    [580, 580],
    [1_000, 1_000],
    [8_400, 8_400],
    [50_000, 50_000],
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

  it.each([0, 99, 50_001, 100.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects invalid amount %s",
    (amountXaf) => {
      expect(() => creditsForXaf(amountXaf)).toThrow();
    },
  );
});
