import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { users, wallets } from "../../drizzle/schema";
import { getDb } from "../db";
import { RateLimiter } from "../_core/security";
import {
  SIMPLE_SIGNUP_LOGIN_METHOD,
  normalizeFullName,
  normalizePhoneNumber,
  simpleSignupSchema,
} from "../../shared/simple-signup";
import { createSessionForUser, type SessionTokenPair } from "./session-auth";
import { toAuthUser } from "./email-identity";

export type SimpleSignupErrorKind = "invalid" | "conflict" | "rate_limit" | "configuration";

export class SimpleSignupError extends Error {
  constructor(message: string, readonly kind: SimpleSignupErrorKind) {
    super(message);
    this.name = "SimpleSignupError";
  }
}

const ipSignupLimiter = new RateLimiter(5, 15 * 60_000, 20_000);
const phoneSignupLimiter = new RateLimiter(2, 60 * 60_000, 20_000);

export function resetSimpleSignupRateLimits(): void {
  // Helper for deterministic tests when needed.
}

export async function registerSimplePhoneAccount(input: {
  fullName: string;
  phone: string;
  ip: string;
  now?: number;
}): Promise<{ user: ReturnType<typeof toAuthUser>; tokens: SessionTokenPair }> {
  const parsed = simpleSignupSchema.safeParse({ fullName: input.fullName, phone: input.phone });
  if (!parsed.success) {
    const first = parsed.error.issues[0]?.message ?? "Vérifiez votre nom complet et votre numéro de téléphone.";
    throw new SimpleSignupError(first, "invalid");
  }
  const fullName = normalizeFullName(parsed.data.fullName);
  if (fullName.length < 2 || fullName.length > 80) {
    throw new SimpleSignupError("Saisissez votre nom complet (au moins 2 caractères).", "invalid");
  }
  const normalizedPhone = normalizePhoneNumber(parsed.data.phone);
  if (!normalizedPhone) {
    throw new SimpleSignupError("Saisissez un numéro de téléphone valide (6 à 15 chiffres).", "invalid");
  }

  const nowMs = input.now ?? Date.now();
  const ipCheck = ipSignupLimiter.hit(`ip:${input.ip || "unknown"}`, 1, nowMs);
  if (!ipCheck.allowed) {
    throw new SimpleSignupError("Trop de créations de compte depuis cet appareil. Réessayez dans quelques minutes.", "rate_limit");
  }
  const phoneCheck = phoneSignupLimiter.hit(`phone:${normalizedPhone}`, 1, nowMs);
  if (!phoneCheck.allowed) {
    throw new SimpleSignupError("Trop de tentatives pour ce numéro. Réessayez plus tard.", "rate_limit");
  }

  const db = await getDb();
  if (!db) {
    throw new SimpleSignupError("Le service d’inscription est momentanément indisponible.", "configuration");
  }

  const [existing] = await db.select({ id: users.id }).from(users)
    .where(eq(users.phone, normalizedPhone))
    .limit(1);
  if (existing) {
    throw new SimpleSignupError(
      "Ce numéro est déjà associé à un compte. Si vous avez confirmé un email, connectez-vous avec votre adresse courriel.",
      "conflict",
    );
  }

  const openId = `phone:${randomUUID()}`;
  const now = new Date(nowMs);
  const [created] = await db.insert(users).values({
    openId,
    name: fullName,
    email: null,
    phone: normalizedPhone,
    loginMethod: SIMPLE_SIGNUP_LOGIN_METHOD,
    role: "user",
    lastSignedIn: now,
  }).returning();

  if (!created) {
    throw new SimpleSignupError("Impossible de créer le compte pour le moment.", "configuration");
  }

  await db.insert(wallets).values({ userId: created.id, balanceCredits: 0 })
    .onConflictDoNothing({ target: wallets.userId });

  const tokens = await createSessionForUser(created.id, "passkey");
  const authUser = toAuthUser({ ...created, email: null, role: "user" }, null, false);
  return { user: authUser, tokens };
}
