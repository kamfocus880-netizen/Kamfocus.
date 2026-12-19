import { randomBytes, randomUUID } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { and, eq, gt, isNull } from "drizzle-orm";
import { authEmailIdentities, authSessions, authUserSecurity, users, type User } from "../../drizzle/schema";
import { getDb } from "../db";
import { AuthConfigurationError, hashRefreshToken, requireSessionSecret } from "./auth-security";
import { roleForVerifiedEmail, toAuthUser } from "./email-identity";

const ACCESS_TOKEN_TTL = "10m";
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const JWT_ISSUER = "kam-focus";
const JWT_AUDIENCE = "kam-focus-mobile";

export type SessionSource = "supabase-email" | "passkey";
export type AuthenticatedIdentity = {
  user: User;
  sessionId: string;
  isVerified: true;
  /** null pour un compte créé par Passkey qui n’a pas encore lié d’email confirmé. */
  email: string | null;
  phoneVerified: boolean;
};

/** Valeur de users.loginMethod pour un compte créé par Passkey (sans email confirmé au départ). */
export const PASSKEY_LOGIN_METHOD = "passkey";

/** Valeur de users.loginMethod pour un compte social (Facebook, Google) sans email confirmé. */
export const OAUTH_NO_EMAIL_LOGIN_METHOD = "supabase-oauth";
export const SIMPLE_PHONE_LOGIN_METHOD = "phone-simple";

const EMAILLESS_LOGIN_METHODS = new Set([PASSKEY_LOGIN_METHOD, OAUTH_NO_EMAIL_LOGIN_METHOD, SIMPLE_PHONE_LOGIN_METHOD]);

/**
 * Un compte peut ouvrir une session s’il a un email confirmé, ou s’il a été créé par Passkey.
 * Retourne null pour tout autre compte (ancien, supprimé…).
 */
export function accountEmailFor(
  user: Pick<User, "loginMethod">,
  identity: { verifiedEmail: string | null } | null | undefined,
): { email: string | null } | null {
  if (identity?.verifiedEmail) return { email: identity.verifiedEmail.toLowerCase() };
  if (user.loginMethod && EMAILLESS_LOGIN_METHODS.has(user.loginMethod)) return { email: null };
  return null;
}

export type SessionTokenPair = {
  accessToken: string;
  refreshToken: string;
};

export class InvalidSessionError extends Error {
  constructor() {
    super("La session est invalide ou expirée.");
    this.name = "InvalidSessionError";
  }
}

export function isAcceptedSessionSource(source: unknown): source is SessionSource {
  return source === "supabase-email" || source === "passkey";
}

async function signAccessToken(userId: number, sessionId: string): Promise<string> {
  const key = requireSessionSecret();
  return new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(String(userId))
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(ACCESS_TOKEN_TTL)
    .sign(key);
}

async function issueTokenMaterial(userId: number, source: SessionSource, now = new Date()) {
  const sessionId = randomUUID();
  const refreshToken = randomBytes(32).toString("base64url");
  const refreshExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);
  return {
    sessionId,
    source,
    refreshToken,
    refreshTokenHash: hashRefreshToken(refreshToken),
    refreshExpiresAt,
    accessToken: await signAccessToken(userId, sessionId),
    now,
  };
}

export async function createSessionForUser(userId: number, source: SessionSource): Promise<SessionTokenPair> {
  const db = await getDb();
  if (!db) throw new Error("La base de données n’est pas disponible.");
  const material = await issueTokenMaterial(userId, source);
  await db.insert(authSessions).values({
    id: material.sessionId,
    userId,
    source,
    refreshTokenHash: material.refreshTokenHash,
    refreshExpiresAt: material.refreshExpiresAt,
    createdAt: material.now,
    lastUsedAt: material.now,
  });
  return { accessToken: material.accessToken, refreshToken: material.refreshToken };
}

export async function resolveAccessToken(token: string | null): Promise<AuthenticatedIdentity | null> {
  if (!token) return null;
  let payload: Awaited<ReturnType<typeof jwtVerify>>["payload"];
  try {
    const verified = await jwtVerify(token, requireSessionSecret(), {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });
    if (verified.protectedHeader.typ !== "JWT") return null;
    payload = verified.payload;
  } catch {
    return null;
  }

  const sessionId = payload.sid;
  const userId = Number(payload.sub);
  if (typeof sessionId !== "string" || !Number.isSafeInteger(userId) || userId <= 0) return null;
  const db = await getDb();
  if (!db) return null;
  const now = new Date();
  const [session] = await db.select().from(authSessions).where(and(
    eq(authSessions.id, sessionId),
    eq(authSessions.userId, userId),
    isNull(authSessions.revokedAt),
    gt(authSessions.refreshExpiresAt, now),
  )).limit(1);
  if (!session || !isAcceptedSessionSource(session.source)) return null;
  const [[user], [identity], [security]] = await Promise.all([
    db.select().from(users).where(eq(users.id, userId)).limit(1),
    db.select().from(authEmailIdentities).where(eq(authEmailIdentities.userId, userId)).limit(1),
    db.select().from(authUserSecurity).where(eq(authUserSecurity.userId, userId)).limit(1),
  ]);
  const account = user ? accountEmailFor(user, identity) : null;
  if (!user || !account) return null;
  if (now.getTime() - session.lastUsedAt.getTime() > 5 * 60_000) {
    await db.update(authSessions).set({ lastUsedAt: now }).where(eq(authSessions.id, sessionId));
  }
  const email = account.email;
  return {
    user: { ...user, email, role: email ? roleForVerifiedEmail(email) : "user" },
    sessionId,
    isVerified: true,
    email,
    phoneVerified: Boolean(security?.isVerified),
  };
}

export async function rotateRefreshToken(refreshToken: string): Promise<{
  tokens: SessionTokenPair;
  user: ReturnType<typeof toAuthUser>;
}> {
  if (typeof refreshToken !== "string" || refreshToken.length < 40 || refreshToken.length > 128) {
    throw new InvalidSessionError();
  }
  const db = await getDb();
  if (!db) throw new Error("La base de données n’est pas disponible.");
  const oldHash = hashRefreshToken(refreshToken);
  return db.transaction(async (tx) => {
    const [oldSession] = await tx.select().from(authSessions)
      .where(eq(authSessions.refreshTokenHash, oldHash)).limit(1).for("update");
    const now = new Date();
    if (!oldSession || !isAcceptedSessionSource(oldSession.source) || oldSession.revokedAt || oldSession.refreshExpiresAt <= now) {
      throw new InvalidSessionError();
    }
    const [[user], [identity], [security]] = await Promise.all([
      tx.select().from(users).where(eq(users.id, oldSession.userId)).limit(1),
      tx.select().from(authEmailIdentities).where(eq(authEmailIdentities.userId, oldSession.userId)).limit(1),
      tx.select().from(authUserSecurity).where(eq(authUserSecurity.userId, oldSession.userId)).limit(1),
    ]);
    const account = user ? accountEmailFor(user, identity) : null;
    if (!user || !account) throw new InvalidSessionError();

    await tx.update(authSessions).set({ revokedAt: now, lastUsedAt: now }).where(eq(authSessions.id, oldSession.id));
    const material = await issueTokenMaterial(user.id, oldSession.source, now);
    await tx.insert(authSessions).values({
      id: material.sessionId,
      userId: user.id,
      source: oldSession.source,
      refreshTokenHash: material.refreshTokenHash,
      refreshExpiresAt: material.refreshExpiresAt,
      createdAt: now,
      lastUsedAt: now,
    });
    return {
      tokens: { accessToken: material.accessToken, refreshToken: material.refreshToken },
      user: toAuthUser(user, account.email, Boolean(security?.isVerified)),
    };
  });
}

export async function revokeSession(sessionId: string | null): Promise<void> {
  if (!sessionId) return;
  const db = await getDb();
  if (!db) return;
  const now = new Date();
  await db.update(authSessions).set({ revokedAt: now, lastUsedAt: now }).where(and(
    eq(authSessions.id, sessionId),
    isNull(authSessions.revokedAt),
  ));
}

export function hasSessionSecretConfigured(): boolean {
  try {
    requireSessionSecret();
    return true;
  } catch (error) {
    if (error instanceof AuthConfigurationError) return false;
    throw error;
  }
}
