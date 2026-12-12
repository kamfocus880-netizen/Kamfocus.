import { describe, expect, it } from "vitest";
import { checkCryptoTopUp, checkMobileTopUp } from "../shared/credit-topup";
import { CRYPTO_CREDITS_PER_TOKEN, CRYPTO_MAX_TOPUP_CREDITS, CRYPTO_MIN_CREDITS, cryptoCreditsForAmount } from "../shared/crypto-payments";
import { PAYMENT_MAX_XAF, PAYMENT_MIN_XAF } from "../shared/payments";
import { creditsForXaf } from "../shared/pricing";

describe("rechargement manuel — Mobile Money (Moov, Airtel)", () => {
  it("accepte tout montant entier entre 350 et 500 000 FCFA, 1 FCFA = 1 crédit", () => {
    expect(checkMobileTopUp("350")).toEqual({ ok: true, amountXaf: 350, credits: 350 });
    expect(checkMobileTopUp("1234")).toEqual({ ok: true, amountXaf: 1234, credits: 1234 });
    expect(checkMobileTopUp("7777")).toMatchObject({ ok: true, credits: creditsForXaf(7777) });
    expect(checkMobileTopUp("500000")).toEqual({ ok: true, amountXaf: 500_000, credits: 500_000 });
  });

  it("ignore les espaces utilisés comme séparateurs de milliers", () => {
    expect(checkMobileTopUp(" 12 500 ")).toMatchObject({ ok: true, amountXaf: 12_500 });
    expect(checkMobileTopUp("12\u00a0500")).toMatchObject({ ok: true, amountXaf: 12_500 });
  });

  it("refuse un champ vide, un montant non entier et les montants hors limites", () => {
    expect(checkMobileTopUp("")).toEqual({ ok: false, problem: "empty" });
    expect(checkMobileTopUp("   ")).toEqual({ ok: false, problem: "empty" });
    for (const text of ["12,5", "12.5", "abc", "-500", "1e3", "5000 FCFA"]) expect(checkMobileTopUp(text)).toEqual({ ok: false, problem: "invalid" });
    expect(checkMobileTopUp("0")).toEqual({ ok: false, problem: "too_low" });
    expect(checkMobileTopUp("349")).toEqual({ ok: false, problem: "too_low" });
    expect(checkMobileTopUp("500001")).toEqual({ ok: false, problem: "too_high" });
    expect(checkMobileTopUp("99999999")).toEqual({ ok: false, problem: "too_high" });
  });

  it("garde les bornes affichées dans les messages en phase avec le serveur", () => {
    expect(PAYMENT_MIN_XAF).toBe(350);
    expect(PAYMENT_MAX_XAF).toBe(500_000);
    expect(CRYPTO_MIN_CREDITS).toBe(350);
    expect(CRYPTO_MAX_TOPUP_CREDITS).toBe(500_000);
  });
});

describe("rechargement manuel — crypto USDT", () => {
  const rate = CRYPTO_CREDITS_PER_TOKEN;

  it("calcule l’USDT exact à payer et les crédits reçus pour un montant libre", () => {
    expect(checkCryptoTopUp("606", rate)).toEqual({ ok: true, credits: 606, amountMicroUnits: 1_000_000, amountUsdt: "1" });
    const custom = checkCryptoTopUp("1000", rate);
    expect(custom).toMatchObject({ ok: true, credits: 1000, amountMicroUnits: 1_650_166, amountUsdt: "1.650166" });
  });

  it("ne donne jamais moins de crédits que demandé et respecte le taux configuré", () => {
    for (const [text, customRate] of [["350", 606], ["999", 606], ["5001", 650], ["123457", 590]] as const) {
      const result = checkCryptoTopUp(text, customRate);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.credits).toBeGreaterThanOrEqual(Number(text));
        expect(result.credits).toBe(cryptoCreditsForAmount(result.amountMicroUnits, customRate));
      }
    }
    const a = checkCryptoTopUp("6060", 606);
    const b = checkCryptoTopUp("6060", 650);
    expect(a.ok && b.ok && a.amountMicroUnits > b.amountMicroUnits).toBe(true);
  });

  it("refuse les montants invalides, trop faibles ou trop élevés", () => {
    expect(checkCryptoTopUp("", rate)).toEqual({ ok: false, problem: "empty" });
    expect(checkCryptoTopUp("12,5", rate)).toEqual({ ok: false, problem: "invalid" });
    expect(checkCryptoTopUp("349", rate)).toEqual({ ok: false, problem: "too_low" });
    expect(checkCryptoTopUp("1", rate)).toEqual({ ok: false, problem: "too_low" });
    expect(checkCryptoTopUp("350", rate).ok).toBe(true);
    expect(checkCryptoTopUp("500000", rate).ok).toBe(true);
    expect(checkCryptoTopUp("500001", rate)).toEqual({ ok: false, problem: "too_high" });
    // A very low USDT rate would push the USDT amount above the server ceiling: refused as too high.
    expect(checkCryptoTopUp("500000", 100)).toEqual({ ok: false, problem: "too_high" });
  });
});
