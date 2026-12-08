import { createHmac, timingSafeEqual } from "node:crypto";
import { ENV } from "../_core/env";

export const MIN_SECRET_BYTES = 32;

export class AuthConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthConfigurationError";
  }
}

export function isStrongSecret(value: string): boolean {
  return Buffer.byteLength(value, "utf8") >= MIN_SECRET_BYTES;
}

export function hasDistinctStrongAuthSecrets(
  secrets = [ENV.sessionJwtSecret, ENV.phoneIndexSecret],
): boolean {
  return secrets.length === 2 && secrets.every(isStrongSecret) && new Set(secrets).size === 2;
}

export function hasSessionSigningSecret(): boolean {
  return hasDistinctStrongAuthSecrets();
}

export function hasPhoneIndexSecret(): boolean {
  return hasDistinctStrongAuthSecrets();
}

export function requireSessionSecret(): Buffer {
  if (!hasSessionSigningSecret()) {
    throw new AuthConfigurationError("KAM_FOCUS_SESSION_JWT_SECRET et KAM_FOCUS_PHONE_INDEX_SECRET doivent être définies, faire au moins 32 octets et être différentes.");
  }
  return Buffer.from(ENV.sessionJwtSecret, "utf8");
}

function requirePhoneIndexSecret(): Buffer {
  if (!hasPhoneIndexSecret()) {
    throw new AuthConfigurationError("KAM_FOCUS_SESSION_JWT_SECRET et KAM_FOCUS_PHONE_INDEX_SECRET doivent être définies, faire au moins 32 octets et être différentes.");
  }
  return Buffer.from(ENV.phoneIndexSecret, "utf8");
}

function deriveSessionKey(purpose: string): Buffer {
  return createHmac("sha256", requireSessionSecret())
    .update(`kam-focus\0${purpose}\0v1`, "utf8")
    .digest();
}

function derivePhoneIndexKey(): Buffer {
  return createHmac("sha256", requirePhoneIndexSecret())
    .update("kam-focus\0phone-index\0v1", "utf8")
    .digest();
}

export function normalizePhone(input: string): string {
  const normalized = input.trim().replace(/[\s().-]/g, "");
  if (!/^\+[1-9]\d{7,14}$/.test(normalized)) {
    throw new Error("Le numéro doit être au format international, par exemple +XXX12345678.");
  }
  return normalized;
}

export function phoneDigest(phone: string): string {
  const normalized = normalizePhone(phone);
  return createHmac("sha256", derivePhoneIndexKey())
    .update(normalized, "utf8")
    .digest("hex");
}

export function hashManualCode(phoneHash: string, code: string): string {
  return createHmac("sha256", deriveSessionKey("manual-verification-code"))
    .update(`${phoneHash}\0${code}`, "utf8")
    .digest("hex");
}

export function hashRefreshToken(refreshToken: string): string {
  return createHmac("sha256", deriveSessionKey("refresh-token"))
    .update(refreshToken, "utf8")
    .digest("hex");
}

export function isAllowlistedAdminHash(phoneHash: string): boolean {
  return ENV.adminPhones.split(",").map((allowed) => allowed.trim()).filter(Boolean).some((allowed) => {
    try {
      const allowedHash = phoneDigest(allowed);
      const candidate = Buffer.from(phoneHash, "hex");
      const expected = Buffer.from(allowedHash, "hex");
      return candidate.length === expected.length && timingSafeEqual(candidate, expected);
    } catch {
      return false;
    }
  });
}
