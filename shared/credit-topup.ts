import { PAYMENT_MAX_XAF, PAYMENT_MIN_XAF } from "./payments";
import { creditsForXaf } from "./pricing";
import { CRYPTO_MAX_AMOUNT_MICRO, CRYPTO_MAX_TOPUP_CREDITS, CRYPTO_MIN_CREDITS, cryptoCreditsForAmount, formatCryptoAmount, usdtMicroForCredits } from "./crypto-payments";

/**
 * Manual credit top-up: the user types any amount (no fixed packs). 1 credit = 1 FCFA on every
 * method. Mobile Money (Moov, Airtel) accepts PAYMENT_MIN_XAF – PAYMENT_MAX_XAF FCFA; crypto
 * accepts CRYPTO_MIN_CREDITS – CRYPTO_MAX_TOPUP_CREDITS credits, paid in USDT at the configured rate.
 */
export type TopUpProblem = "empty" | "invalid" | "too_low" | "too_high";

export type MobileTopUp =
  | { ok: true; amountXaf: number; credits: number }
  | { ok: false; problem: TopUpProblem };

export type CryptoTopUp =
  | { ok: true; credits: number; amountMicroUnits: number; amountUsdt: string }
  | { ok: false; problem: TopUpProblem };

/** Digits only; spaces (including no-break and narrow no-break spaces used as thousands separators) are ignored. */
function parseWholeNumber(text: string): { ok: true; value: number } | { ok: false; problem: "empty" | "invalid" } {
  const cleaned = text.replace(/[\s\u00a0\u202f]/gu, "");
  if (cleaned === "") return { ok: false, problem: "empty" };
  if (!/^\d{1,9}$/u.test(cleaned)) return { ok: false, problem: "invalid" };
  return { ok: true, value: Number(cleaned) };
}

/** Moov Money / Airtel Money top-up typed in FCFA. */
export function checkMobileTopUp(text: string): MobileTopUp {
  const parsed = parseWholeNumber(text);
  if (!parsed.ok) return parsed;
  if (parsed.value < PAYMENT_MIN_XAF) return { ok: false, problem: "too_low" };
  if (parsed.value > PAYMENT_MAX_XAF) return { ok: false, problem: "too_high" };
  return { ok: true, amountXaf: parsed.value, credits: creditsForXaf(parsed.value) };
}

/** Crypto top-up typed in credits (= FCFA); returns the exact USDT to send at `rateFcfaPerUsdt` and the credits it grants. */
export function checkCryptoTopUp(text: string, rateFcfaPerUsdt: number): CryptoTopUp {
  const parsed = parseWholeNumber(text);
  if (!parsed.ok) return parsed;
  if (parsed.value < CRYPTO_MIN_CREDITS) return { ok: false, problem: "too_low" };
  if (parsed.value > CRYPTO_MAX_TOPUP_CREDITS) return { ok: false, problem: "too_high" };
  try {
    const amountMicroUnits = usdtMicroForCredits(parsed.value, rateFcfaPerUsdt);
    if (amountMicroUnits > CRYPTO_MAX_AMOUNT_MICRO) return { ok: false, problem: "too_high" };
    // Rounding up the USDT amount can never grant fewer credits than requested; the server re-checks this exact pair.
    return { ok: true, credits: cryptoCreditsForAmount(amountMicroUnits, rateFcfaPerUsdt), amountMicroUnits, amountUsdt: formatCryptoAmount(amountMicroUnits) };
  } catch {
    return { ok: false, problem: "invalid" };
  }
}
