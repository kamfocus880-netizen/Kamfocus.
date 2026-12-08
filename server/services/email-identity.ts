import type { User } from "../../drizzle/schema";
import { ENV } from "../_core/env";

const EMAIL_PATTERN = /^[^\s@]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function normalizeVerifiedEmail(email: unknown): string | null {
  if (typeof email !== "string" || email.length === 0 || email.length > 320 || email.trim() !== email) return null;
  const normalized = email.toLowerCase();
  return EMAIL_PATTERN.test(normalized) ? normalized : null;
}

export function roleForVerifiedEmail(email: string): "user" | "admin" {
  const normalized = normalizeVerifiedEmail(email);
  if (!normalized) return "user";
  const allowed = ENV.adminEmails.split(",").map((candidate) => normalizeVerifiedEmail(candidate.trim())).filter(Boolean);
  return allowed.includes(normalized) ? "admin" : "user";
}

export function toAuthUser(user: User, verifiedEmail: string, phoneVerified: boolean) {
  const email = normalizeVerifiedEmail(verifiedEmail);
  if (!email) throw new Error("L’identité courriel vérifiée est invalide.");
  return {
    id: user.id,
    role: roleForVerifiedEmail(email),
    isVerified: true as const,
    email,
    phoneVerified,
  };
}
