import { and, eq, inArray, sql } from "drizzle-orm";
import { authEmailIdentities, authUserSecurity, userProfiles, users } from "../../drizzle/schema";
import { getDb } from "../db";
import { ENV } from "../_core/env";
import { isAllowlistedAdminHash, phoneDigest } from "./auth-security";
import { createSessionForUser, OAUTH_NO_EMAIL_LOGIN_METHOD } from "./session-auth";
import { normalizeVerifiedEmail, roleForVerifiedEmail, toAuthUser } from "./email-identity";

const SUPABASE_TIMEOUT_MS = 5_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function supabaseProjectRef(url: URL): string | null {
  if (url.protocol !== "https:" || !url.hostname.endsWith(".supabase.co")) return null;
  const ref = url.hostname.slice(0, -".supabase.co".length);
  if (!/^[a-z0-9]{8,40}$/i.test(ref)) return null;
  return ref;
}

export type SupabasePublicConfig = { url: string; publishableKey: string };
export type SupabaseUserProof = {
  subject: string;
  email: string;
  emailConfirmedAt: Date;
};

export class SupabaseAuthError extends Error {
  constructor(readonly kind: "invalid_token" | "unavailable" | "configuration" | "identity_conflict" | "email_taken" | "already_linked", detail?: string) {
    const message = kind === "invalid_token" ? "La preuve de connexion par courriel est invalide ou non confirmée."
      : kind === "email_taken" ? "Cet email est déjà utilisé par un autre compte Kam Focus. Choisissez une autre adresse."
      : kind === "already_linked" ? "Un email est déjà lié à ce compte."
      : kind === "configuration" ? (detail || "La connexion par courriel n’est pas configurée (EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_KEY).")
        : kind === "identity_conflict" ? "Cette identité ne peut pas être liée au compte existant. Contactez l’administration."
          : "La vérification de connexion est temporairement indisponible. Réessayez plus tard.";
    super(message);
    this.name = "SupabaseAuthError";
  }
}

function isPublishableOrAnonKey(value: string, projectRef: string): boolean {
  if (value.length < 20 || value.length > 2048 || /[\s\r\n\0]/.test(value)) return false;
  if (/^sb_secret_/i.test(value)) return false;
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(value)) return true;
  const parts = value.split(".");
  if (parts.length !== 3) return false;
  try {
    const claims: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (!claims || typeof claims !== "object") return false;
    const payload = claims as Record<string, unknown>;
    return payload.role === "anon" && payload.ref === projectRef;
  } catch {
    return false;
  }
}

export function diagnoseSupabasePublicConfig(): string | null {
  const configuredUrl = ENV.supabaseUrl.trim();
  const publishableKey = ENV.supabasePublishableKey.trim();
  const missing: string[] = [];
  if (!configuredUrl) missing.push("EXPO_PUBLIC_SUPABASE_URL");
  if (!publishableKey) missing.push("EXPO_PUBLIC_SUPABASE_KEY");
  if (missing.length) return `${missing.join(" et ")} manquant : la connexion par courriel est désactivée.`;
  try {
    const parsed = new URL(configuredUrl);
    const ref = supabaseProjectRef(parsed);
    if (!ref || parsed.port || parsed.username || parsed.password || parsed.search || parsed.hash
      || (parsed.pathname !== "" && parsed.pathname !== "/")) {
      return "EXPO_PUBLIC_SUPABASE_URL doit être https://<ref>.supabase.co, sans chemin ni identifiant.";
    }
    if (!isPublishableOrAnonKey(publishableKey, ref)) {
      return "EXPO_PUBLIC_SUPABASE_KEY doit être la clé publishable ou anon de ce projet, pas la clé service_role.";
    }
  } catch {
    return "EXPO_PUBLIC_SUPABASE_URL n’est pas une URL valide.";
  }
  return null;
}

const GOOGLE_CLIENT_ID_PATTERN = /^[0-9]{6,}-[a-z0-9]{8,}\.apps\.googleusercontent\.com$/;

/** ID client Google public pour « Se connecter avec Google » depuis kamfocus.com, ou null (repli : redirection Supabase). */
export function getGoogleIdentityClientId(): string | null {
  const value = ENV.googleWebClientId.trim();
  return GOOGLE_CLIENT_ID_PATTERN.test(value) ? value : null;
}

export function getSupabasePublicConfig(): SupabasePublicConfig | null {
  if (diagnoseSupabasePublicConfig()) return null;
  const parsed = new URL(ENV.supabaseUrl.trim());
  return { url: parsed.origin, publishableKey: ENV.supabasePublishableKey.trim() };
}

export function validateSupabaseUserProof(value: unknown, now = new Date()): SupabaseUserProof {
  if (!value || typeof value !== "object") throw new SupabaseAuthError("invalid_token");
  const user = value as Record<string, unknown>;
  if (typeof user.id !== "string" || !UUID_PATTERN.test(user.id)
    || typeof user.email !== "string" || user.email_confirmed_at == null
    || user.is_anonymous === true) {
    throw new SupabaseAuthError("invalid_token");
  }
  const email = normalizeVerifiedEmail(user.email);
  const emailConfirmedAt = typeof user.email_confirmed_at === "string" ? new Date(user.email_confirmed_at) : new Date(NaN);
  if (!email || Number.isNaN(emailConfirmedAt.getTime()) || emailConfirmedAt.getTime() > now.getTime() + 60_000) {
    throw new SupabaseAuthError("invalid_token");
  }
  return { subject: user.id.toLowerCase(), email, emailConfirmedAt };
}

export function selectUniqueLegacyAdminCandidate(candidateUserIds: number[]): number | null {
  const unique = [...new Set(candidateUserIds)];
  if (unique.length > 1) throw new SupabaseAuthError("identity_conflict");
  return unique[0] ?? null;
}

async function fetchSupabaseUser(accessToken: string): Promise<unknown> {
  if (typeof accessToken !== "string" || accessToken.length < 20 || accessToken.length > 8_192
    || /[\s\r\n\0]/.test(accessToken)) {
    throw new SupabaseAuthError("invalid_token");
  }
  const config = getSupabasePublicConfig();
  if (!config) throw new SupabaseAuthError("configuration", diagnoseSupabasePublicConfig() ?? undefined);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SUPABASE_TIMEOUT_MS);
  timeout.unref?.();
  try {
    const response = await fetch(`${config.url}/auth/v1/user`, {
      method: "GET",
      headers: {
        apikey: config.publishableKey,
        Authorization: `Bearer ${accessToken}`,
      },
      signal: controller.signal,
    });
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel().catch(() => undefined);
      throw new SupabaseAuthError("invalid_token");
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new SupabaseAuthError("unavailable");
    }
    try {
      return await response.json();
    } catch {
      throw new SupabaseAuthError("invalid_token");
    }
  } catch (error) {
    if (error instanceof SupabaseAuthError) throw error;
    throw new SupabaseAuthError("unavailable");
  } finally {
    clearTimeout(timeout);
  }
}

export async function verifySupabaseAccessToken(accessToken: string): Promise<SupabaseUserProof> {
  return validateSupabaseUserProof(await fetchSupabaseUser(accessToken));
}

/** Fournisseurs sociaux acceptés pour un compte sans email confirmé (identifié par le sujet Supabase uniquement). */
const SOCIAL_PROVIDERS = new Set(["facebook", "google"]);

export type SocialUserProof = {
  subject: string;
  /** Email confirmé uniquement ; null si le fournisseur n’en a pas renvoyé ou s’il n’est pas confirmé. */
  email: string | null;
  emailConfirmedAt: Date | null;
  provider: string | null;
};

function providerNames(user: Record<string, unknown>): string[] {
  const names: string[] = [];
  const meta = user.app_metadata;
  if (meta && typeof meta === "object") {
    const appMeta = meta as Record<string, unknown>;
    if (typeof appMeta.provider === "string") names.push(appMeta.provider);
    if (Array.isArray(appMeta.providers)) {
      for (const value of appMeta.providers) if (typeof value === "string") names.push(value);
    }
  }
  if (Array.isArray(user.identities)) {
    for (const identity of user.identities) {
      const provider = identity && typeof identity === "object" ? (identity as Record<string, unknown>).provider : null;
      if (typeof provider === "string") names.push(provider);
    }
  }
  return names.map((name) => name.toLowerCase());
}

/**
 * Preuve pour l’échange de session. Un email confirmé suit le chemin habituel.
 * Sans email confirmé, seul un compte issu d’un fournisseur social (Facebook, Google) est accepté :
 * il est alors identifié par son sujet Supabase, jamais par un email.
 */
export function validateSupabaseSessionProof(value: unknown, now = new Date()): SocialUserProof {
  if (!value || typeof value !== "object") throw new SupabaseAuthError("invalid_token");
  const user = value as Record<string, unknown>;
  if (typeof user.id !== "string" || !UUID_PATTERN.test(user.id) || user.is_anonymous === true) {
    throw new SupabaseAuthError("invalid_token");
  }
  const providers = providerNames(user);
  const social = providers.find((name) => SOCIAL_PROVIDERS.has(name)) ?? null;
  const email = typeof user.email === "string" ? normalizeVerifiedEmail(user.email) : null;
  const confirmedAt = typeof user.email_confirmed_at === "string" ? new Date(user.email_confirmed_at) : new Date(NaN);
  const confirmed = Boolean(email) && !Number.isNaN(confirmedAt.getTime()) && confirmedAt.getTime() <= now.getTime() + 60_000;
  if (confirmed && email) {
    return { subject: user.id.toLowerCase(), email, emailConfirmedAt: confirmedAt, provider: social };
  }
  if (!social) throw new SupabaseAuthError("invalid_token");
  return { subject: user.id.toLowerCase(), email: null, emailConfirmedAt: null, provider: social };
}

async function findLegacyAdminCandidate(tx: any): Promise<number | null> {
  const currentAdmins = await tx.select({ userId: users.id }).from(users).where(eq(users.role, "admin")).limit(2);
  const uniqueCurrentAdminId = selectUniqueLegacyAdminCandidate(currentAdmins.map((admin: { userId: number }) => admin.userId));
  const allowedHashes = ENV.adminPhones.split(",").map((phone) => phone.trim()).filter(Boolean).map(phoneDigest);
  if (!allowedHashes.length) {
    if (uniqueCurrentAdminId !== null) throw new SupabaseAuthError("identity_conflict");
    return null;
  }
  const candidates = await tx.select({ userId: users.id, phoneHash: authUserSecurity.phoneHash }).from(users)
    .innerJoin(authUserSecurity, eq(authUserSecurity.userId, users.id))
    .where(and(
      eq(users.loginMethod, "whatsapp-manual"),
      eq(authUserSecurity.isVerified, true),
      inArray(authUserSecurity.phoneHash, allowedHashes),
    )).limit(2);
  // The confirmed Admin email grants the role; this HMAC match only preserves the former account's data.
  const allowlistedCandidates = candidates.filter((candidate: { userId: number; phoneHash: string }) => isAllowlistedAdminHash(candidate.phoneHash));
  const userId = selectUniqueLegacyAdminCandidate(allowlistedCandidates.map((candidate: { userId: number }) => candidate.userId));
  if (uniqueCurrentAdminId !== null && uniqueCurrentAdminId !== userId) throw new SupabaseAuthError("identity_conflict");
  if (uniqueCurrentAdminId !== null && userId === null) throw new SupabaseAuthError("identity_conflict");
  if (userId === null) return null;
  const [linked] = await tx.select({ userId: authEmailIdentities.userId }).from(authEmailIdentities)
    .where(eq(authEmailIdentities.userId, userId)).limit(1);
  if (linked) throw new SupabaseAuthError("identity_conflict");
  return userId;
}

function supabaseOpenId(subject: string): string {
  return `supabase_${subject}`;
}

async function upsertVerifiedIdentity(proof: SupabaseUserProof): Promise<number> {
  const db = await getDb();
  if (!db) throw new SupabaseAuthError("unavailable", "DATABASE_URL est absent ou la connexion Postgres a échoué.");
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(authEmailIdentities)
      .where(eq(authEmailIdentities.subject, proof.subject)).limit(1).for("update");
    const role = roleForVerifiedEmail(proof.email);
    const now = new Date();
    if (existing) {
      const [sameEmail] = await tx.select({ subject: authEmailIdentities.subject }).from(authEmailIdentities)
        .where(eq(authEmailIdentities.verifiedEmail, proof.email)).limit(1);
      if (sameEmail && sameEmail.subject !== proof.subject) throw new SupabaseAuthError("identity_conflict");
      await tx.update(authEmailIdentities).set({ verifiedEmail: proof.email, verifiedAt: proof.emailConfirmedAt, updatedAt: now })
        .where(eq(authEmailIdentities.subject, proof.subject));
      await tx.update(users).set({ email: proof.email, role, loginMethod: "supabase-email", lastSignedIn: now })
        .where(eq(users.id, existing.userId));
      return existing.userId;
    }

    const [sameEmail] = await tx.select({ userId: authEmailIdentities.userId }).from(authEmailIdentities)
      .where(eq(authEmailIdentities.verifiedEmail, proof.email)).limit(1);

    // Compte créé plus tôt par ce même sujet social sans email (ex. Facebook sans email) : on lui ajoute l’email confirmé.
    const openId = supabaseOpenId(proof.subject);
    if (sameEmail) {
      const [owner] = await tx.select({ openId: users.openId, loginMethod: users.loginMethod }).from(users)
        .where(eq(users.id, sameEmail.userId)).limit(1);
      // Seulement si ce compte a été créé par CE sujet social (ex. email ajouté ensuite dans Profil). Jamais par email seul.
      if (!owner || owner.openId !== openId || owner.loginMethod === "deleted") throw new SupabaseAuthError("identity_conflict");
      await tx.update(users).set({ lastSignedIn: now }).where(eq(users.id, sameEmail.userId));
      return sameEmail.userId;
    }
    const [sameSubjectAccount] = await tx.select({ id: users.id, loginMethod: users.loginMethod }).from(users)
      .where(eq(users.openId, openId)).limit(1).for("update");
    if (sameSubjectAccount) {
      if (sameSubjectAccount.loginMethod === "deleted") throw new SupabaseAuthError("invalid_token");
      const [legacy] = await tx.select({ id: users.id }).from(users)
        .where(sql`lower(${users.email}) = ${proof.email} and ${users.id} <> ${sameSubjectAccount.id}`).limit(1);
      if (legacy) throw new SupabaseAuthError("identity_conflict");
      await tx.update(users).set({ email: proof.email, role, loginMethod: "supabase-email", lastSignedIn: now })
        .where(eq(users.id, sameSubjectAccount.id));
      await tx.insert(authEmailIdentities).values({
        subject: proof.subject,
        userId: sameSubjectAccount.id,
        verifiedEmail: proof.email,
        verifiedAt: proof.emailConfirmedAt,
        createdAt: now,
        updatedAt: now,
      });
      return sameSubjectAccount.id;
    }

    let userId: number | null = null;
    if (role === "admin") userId = await findLegacyAdminCandidate(tx);
    if (userId === null) {
      await tx.insert(users).values({ openId, email: proof.email, loginMethod: "supabase-email", role, lastSignedIn: now });
      const [created] = await tx.select({ id: users.id }).from(users).where(eq(users.openId, openId)).limit(1);
      if (!created) throw new SupabaseAuthError("unavailable");
      userId = created.id;
    } else {
      await tx.update(users).set({ email: proof.email, role, loginMethod: "supabase-email", lastSignedIn: now })
        .where(eq(users.id, userId));
    }
    await tx.insert(authEmailIdentities).values({
      subject: proof.subject,
      userId,
      verifiedEmail: proof.email,
      verifiedAt: proof.emailConfirmedAt,
      createdAt: now,
      updatedAt: now,
    });
    return userId;
  });
}

/**
 * Compte social (Facebook, Google) sans email confirmé : retrouvé ou créé par son sujet Supabase
 * (users.openId = supabase_<sujet>). Aucun rapprochement par email n’est fait.
 */
async function upsertSocialAccountWithoutEmail(proof: SocialUserProof): Promise<number> {
  const db = await getDb();
  if (!db) throw new SupabaseAuthError("unavailable", "DATABASE_URL est absent ou la connexion Postgres a échoué.");
  return db.transaction(async (tx) => {
    const now = new Date();
    const [identity] = await tx.select({ userId: authEmailIdentities.userId }).from(authEmailIdentities)
      .where(eq(authEmailIdentities.subject, proof.subject)).limit(1).for("update");
    if (identity) {
      await tx.update(users).set({ lastSignedIn: now }).where(eq(users.id, identity.userId));
      return identity.userId;
    }
    const openId = supabaseOpenId(proof.subject);
    const [account] = await tx.select({ id: users.id, loginMethod: users.loginMethod }).from(users)
      .where(eq(users.openId, openId)).limit(1).for("update");
    if (account) {
      if (account.loginMethod === "deleted") throw new SupabaseAuthError("invalid_token");
      await tx.update(users).set({ lastSignedIn: now }).where(eq(users.id, account.id));
      return account.id;
    }
    await tx.insert(users).values({ openId, email: null, loginMethod: OAUTH_NO_EMAIL_LOGIN_METHOD, role: "user", lastSignedIn: now });
    const [created] = await tx.select({ id: users.id }).from(users).where(eq(users.openId, openId)).limit(1);
    if (!created) throw new SupabaseAuthError("unavailable");
    return created.id;
  });
}

export async function exchangeSupabaseAccessToken(accessToken: string): Promise<{
  accessToken: string;
  refreshToken: string;
  user: ReturnType<typeof toAuthUser>;
}> {
  const proof = validateSupabaseSessionProof(await fetchSupabaseUser(accessToken));
  const db = await getDb();
  if (!db) throw new SupabaseAuthError("unavailable", "DATABASE_URL est absent ou la connexion Postgres a échoué.");
  if (proof.email === null || proof.emailConfirmedAt === null) {
    const userId = await upsertSocialAccountWithoutEmail(proof);
    const [[user], [identity], [security]] = await Promise.all([
      db.select().from(users).where(eq(users.id, userId)).limit(1),
      db.select().from(authEmailIdentities).where(eq(authEmailIdentities.userId, userId)).limit(1),
      db.select().from(authUserSecurity).where(eq(authUserSecurity.userId, userId)).limit(1),
    ]);
    if (!user || user.loginMethod === "deleted") throw new SupabaseAuthError("invalid_token");
    const tokens = await createSessionForUser(userId, "supabase-email");
    return { ...tokens, user: toAuthUser(user, identity?.verifiedEmail ?? null, Boolean(security?.isVerified)) };
  }
  const userId = await upsertVerifiedIdentity({ subject: proof.subject, email: proof.email, emailConfirmedAt: proof.emailConfirmedAt });
  const [[user], [identity], [security]] = await Promise.all([
    db.select().from(users).where(eq(users.id, userId)).limit(1),
    db.select().from(authEmailIdentities).where(eq(authEmailIdentities.userId, userId)).limit(1),
    db.select().from(authUserSecurity).where(eq(authUserSecurity.userId, userId)).limit(1),
  ]);
  // Le sujet peut différer si l’email a été ajouté plus tard (code courriel = autre sujet Supabase),
  // à condition que le compte ait été créé par ce même sujet social (openId supabase_<sujet>).
  const sameSubject = Boolean(identity) && (identity.subject === proof.subject || user?.openId === supabaseOpenId(proof.subject));
  if (!user || !identity || !sameSubject || identity.verifiedEmail !== proof.email) {
    throw new SupabaseAuthError("identity_conflict");
  }
  const tokens = await createSessionForUser(userId, "supabase-email");
  return {
    ...tokens,
    user: toAuthUser(user, identity.verifiedEmail, Boolean(security?.isVerified)),
  };
}

/**
 * Lie un email confirmé (preuve Supabase obtenue par code) à un compte créé par Passkey.
 * Jamais de fusion : un email déjà lié à un autre compte, ou réservé à l’administration, est refusé.
 */
export async function linkVerifiedEmailToAccount(userId: number, accessToken: string): Promise<ReturnType<typeof toAuthUser>> {
  const proof = await verifySupabaseAccessToken(accessToken);
  if (roleForVerifiedEmail(proof.email) === "admin") throw new SupabaseAuthError("email_taken");
  const db = await getDb();
  if (!db) throw new SupabaseAuthError("unavailable", "DATABASE_URL est absent ou la connexion Postgres a échoué.");
  const now = new Date();
  await db.transaction(async (tx) => {
    const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1).for("update");
    if (!user) throw new SupabaseAuthError("invalid_token");
    const [own] = await tx.select({ subject: authEmailIdentities.subject }).from(authEmailIdentities)
      .where(eq(authEmailIdentities.userId, userId)).limit(1);
    if (own) throw new SupabaseAuthError("already_linked");
    const [bySubject] = await tx.select({ userId: authEmailIdentities.userId }).from(authEmailIdentities)
      .where(eq(authEmailIdentities.subject, proof.subject)).limit(1);
    const [byEmail] = await tx.select({ userId: authEmailIdentities.userId }).from(authEmailIdentities)
      .where(eq(authEmailIdentities.verifiedEmail, proof.email)).limit(1);
    // Autre compte portant cet email, ou compte social créé par ce même sujet Supabase (même sans email) : pas de fusion.
    const [legacy] = await tx.select({ id: users.id }).from(users)
      .where(sql`(lower(${users.email}) = ${proof.email} or ${users.openId} = ${supabaseOpenId(proof.subject)}) and ${users.id} <> ${userId}`).limit(1);
    if (bySubject || byEmail || legacy) throw new SupabaseAuthError("email_taken");
    await tx.insert(authEmailIdentities).values({
      subject: proof.subject,
      userId,
      verifiedEmail: proof.email,
      verifiedAt: proof.emailConfirmedAt,
      createdAt: now,
      updatedAt: now,
    });
    await tx.update(users).set({ email: proof.email, updatedAt: now }).where(eq(users.id, userId));
    await tx.update(userProfiles).set({ pendingEmail: null, updatedAt: now }).where(eq(userProfiles.userId, userId));
  });
  const [[user], [security]] = await Promise.all([
    db.select().from(users).where(eq(users.id, userId)).limit(1),
    db.select().from(authUserSecurity).where(eq(authUserSecurity.userId, userId)).limit(1),
  ]);
  if (!user) throw new SupabaseAuthError("unavailable");
  return toAuthUser(user, proof.email, Boolean(security?.isVerified));
}
