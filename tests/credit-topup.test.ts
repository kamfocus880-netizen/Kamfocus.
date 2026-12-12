import { describe, expect, it } from "vitest";
import { checkCryptoTopUp, checkMobileTopUp } from "../shared/credit-topup";
import { CRYPTO_CREDITS_PER_TOKEN, CRYPTO_MAX_TOPUP_CREDITS, CRYPTO_MIN_CREDITS, cryptoCreditsForAmount } from "../shared/crypto-payments";
import { PAYMENT_MAX_XAF, PAYMENT_MIN_XAF } from "../shared/payments";
import { creditsForXaf } from "../shared/pricing";

describe("rechargement manuel — Mobile Money (Moov, Airtel)", () => {
  it("accepte tout montant entier entre 100 et 50 000 FCFA, 1 FCFA = 1 crédit", () => {
    expect(checkMobileTopUp("100")).toEqual({ ok: true, amountXaf: 100, credits: 100 });
    expect(checkMobileTopUp("1234")).toEqual({ ok: true, amountXaf: 1234, credits: 1234 });
    expect(checkMobileTopUp("7777")).toMatchObject({ ok: true, credits: creditsForXaf(7777) });
    expect(checkMobileTopUp("50000")).toEqual({ ok: true, amountXaf: 50_000, credits: 50_000 });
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
    expect(checkMobileTopUp("99")).toEqual({ ok: false, problem: "too_low" });
    expect(checkMobileTopUp("50001")).toEqual({ ok: false, problem: "too_high" });
    expect(checkMobileTopUp("99999999")).toEqual({ ok: false, problem: "too_high" });
  });

  it("garde les bornes affichées dans les messages en phase avec le serveur", () => {
    expect(PAYMENT_MIN_XAF).toBe(100);
    expect(PAYMENT_MAX_XAF).toBe(50_000);
    expect(CRYPTO_MIN_CREDITS).toBe(100);
    expect(CRYPTO_MAX_TOPUP_CREDITS).toBe(50_000);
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
    for (const [text, customRate] of [["100", 606], ["999", 606], ["5001", 650], ["49999", 590]] as const) {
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
    expect(checkCryptoTopUp("99", rate)).toEqual({ ok: false, problem: "too_low" });
    expect(checkCryptoTopUp("1", rate)).toEqual({ ok: false, problem: "too_low" });
    expect(checkCryptoTopUp("100", rate).ok).toBe(true);
    expect(checkCryptoTopUp("50000", rate).ok).toBe(true);
    expect(checkCryptoTopUp("50001", rate)).toEqual({ ok: false, problem: "too_high" });
    // A very low USDT rate would push the USDT amount above the server ceiling: refused as too high.
    expect(checkCryptoTopUp("50000", 10)).toEqual({ ok: false, problem: "too_high" });
  });
});
