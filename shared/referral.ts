export const REFERRER_REWARD_CREDITS = 50;
export const REFERRED_BONUS_CREDITS = 25;
export const REFERRAL_STORAGE_KEY = "kamfocus_ref_code";
export const REFERRAL_CODE_PATTERN = /^KF[0-9A-Z]{4,14}$/;
export const CANONICAL_APP_ORIGIN = "https://kamfocus.com";

function checksumFor(userId: number): string {
  // Deterministic 3-char base36 check tag so random guesses do not match valid codes.
  const mixed = ((((userId * 2654435761) >>> 0) ^ 0x5a17c3) >>> 0);
  return (mixed % 46656).toString(36).toUpperCase().padStart(3, "0");
}

export function referralCodeForUserId(userId: number): string {
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new RangeError("Identifiant utilisateur invalide pour le parrainage.");
  }
  const encoded = (userId + 1024).toString(36).toUpperCase();
  return `KF${encoded}${checksumFor(userId)}`;
}

export function parseReferralCode(raw: string | null | undefined): { code: string; referrerUserId: number } | null {
  const code = String(raw ?? "").trim().toUpperCase();
  if (!REFERRAL_CODE_PATTERN.test(code) || code.length < 6) return null;
  const body = code.slice(2, -3);
  const tag = code.slice(-3);
  const decoded = Number.parseInt(body, 36) - 1024;
  if (!Number.isSafeInteger(decoded) || decoded <= 0) return null;
  if (checksumFor(decoded) !== tag) return null;
  return { code, referrerUserId: decoded };
}

export function referralLinkForCode(code: string, origin = CANONICAL_APP_ORIGIN): string {
  const cleanOrigin = origin.replace(/\/+$/, "");
  return `${cleanOrigin}/?ref=${encodeURIComponent(code)}`;
}
