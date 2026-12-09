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

/**
 * Utilisateur renvoyé au client. `verifiedEmail` vaut null pour un compte créé par Passkey
 * sans email confirmé : rôle toujours « user », jamais administrateur.
 */
export function toAuthUser(user: User, verifiedEmail: string | null, phoneVerified: boolean) {
  if (verifiedEmail === null) {
    return { id: user.id, role: "user" as const, isVerified: true as const, email: null, phoneVerified };
  }
  const email = normalizeVerifiedEmail(verifiedEmail);
  if (!email) throw new Error("L’identité courriel vérifiée est invalide.");
  return {
    id: user.id,
    role: roleForVerifiedEmail(email),
    isVerified: true as const,
    email: email as string | null,
    phoneVerified,
  };
}
