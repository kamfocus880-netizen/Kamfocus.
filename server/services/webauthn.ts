import { createHash, randomUUID } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
  WebAuthnCredential,
} from "@simplewebauthn/server";
import {
  authEmailIdentities,
  authPasskeys,
  authUserSecurity,
  authWebAuthnChallenges,
  users,
} from "../../drizzle/schema";
import { getDb, writeAuditLog } from "../db";
import { ENV } from "../_core/env";
import { createSessionForUser } from "./session-auth";
import { toAuthUser } from "./email-identity";

const CHALLENGE_TTL_MS = 5 * 60_000;
const WEBAUTHN_TIMEOUT_MS = 60_000;

export class WebAuthnError extends Error {
  constructor(
    message: string,
    readonly kind: "configuration" | "invalid" | "not_found" | "no_credentials",
  ) {
    super(message);
    this.name = "WebAuthnError";
  }
}

export function hasWebAuthnConfig(): boolean {
  return /^[a-z0-9.-]+$/i.test(ENV.webauthnRpId)
    && ENV.webauthnOrigins.length > 0
    && ENV.webauthnOrigins.every((origin) => origin.length <= 512 && !/[\r\n\0]/.test(origin) && origin !== "*");
}

function requireWebAuthnConfig(): { rpId: string; origins: string[] } {
  if (!hasWebAuthnConfig()) {
    throw new WebAuthnError(
      "Les associations de domaine et les origines natives Passkey ne sont pas encore configurées côté serveur.",
      "configuration",
    );
  }
  return { rpId: ENV.webauthnRpId, origins: ENV.webauthnOrigins };
}

function parseTransports(value: string | null): string[] | undefined {
  if (!value) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) return parsed;
  } catch {
    return undefined;
  }
  return undefined;
}

async function consumeChallenge(input: {
  challengeId: string;
  ceremony: "registration" | "authentication";
  userId: number | null;
}): Promise<string> {
  const db = await getDb();
  if (!db) throw new Error("La base de données n’est pas disponible.");
  return db.transaction(async (tx) => {
    const [challenge] = await tx.select().from(authWebAuthnChallenges).where(and(
      eq(authWebAuthnChallenges.id, input.challengeId),
      eq(authWebAuthnChallenges.ceremony, input.ceremony),
      isNull(authWebAuthnChallenges.consumedAt),
      gt(authWebAuthnChallenges.expiresAt, new Date()),
      input.userId === null
        ? isNull(authWebAuthnChallenges.userId)
        : eq(authWebAuthnChallenges.userId, input.userId),
    )).limit(1).for("update");
    if (!challenge) throw new WebAuthnError("Le challenge Passkey est expiré, déjà utilisé ou ne correspond pas à cette opération.", "invalid");
    await tx.update(authWebAuthnChallenges).set({ consumedAt: new Date() }).where(eq(authWebAuthnChallenges.id, input.challengeId));
    return challenge.challenge;
  });
}

export async function createRegistrationChallenge(userId: number) {
  const { rpId } = requireWebAuthnConfig();
  const db = await getDb();
  if (!db) throw new Error("La base de données n’est pas disponible.");
  const [identity] = await db.select({ userId: authEmailIdentities.userId }).from(authEmailIdentities)
    .where(eq(authEmailIdentities.userId, userId)).limit(1);
  if (!identity) throw new WebAuthnError("Une identité par courriel confirmée est requise pour les Passkeys.", "invalid");
  const credentials = await db.select().from(authPasskeys).where(eq(authPasskeys.userId, userId));
  const options = await generateRegistrationOptions({
    rpName: "Kam Focus",
    rpID: rpId,
    userID: new TextEncoder().encode(`kam-focus:${userId}`),
    userName: `kam-focus-user-${userId}`,
    userDisplayName: "Kam Focus",
    attestationType: "none",
    timeout: WEBAUTHN_TIMEOUT_MS,
    authenticatorSelection: {
      residentKey: "required",
      requireResidentKey: true,
      userVerification: "required",
    },
    excludeCredentials: credentials.map((credential) => ({
      id: credential.credentialId,
      type: "public-key" as const,
      transports: parseTransports(credential.transports) as never,
    })),
  });
  const challengeId = randomUUID();
  const now = new Date();
  await db.insert(authWebAuthnChallenges).values({
    id: challengeId,
    userId,
    challenge: options.challenge,
    ceremony: "registration",
    expiresAt: new Date(now.getTime() + CHALLENGE_TTL_MS),
    createdAt: now,
  });
  return { challengeId, options };
}

export async function completeRegistration(input: {
  userId: number;
  challengeId: string;
  response: RegistrationResponseJSON;
}): Promise<void> {
  const { rpId, origins } = requireWebAuthnConfig();
  const db = await getDb();
  if (!db) throw new Error("La base de données n’est pas disponible.");
  const [identity] = await db.select({ userId: authEmailIdentities.userId }).from(authEmailIdentities)
    .where(eq(authEmailIdentities.userId, input.userId)).limit(1);
  if (!identity) throw new WebAuthnError("Une identité par courriel confirmée est requise pour les Passkeys.", "invalid");
  const expectedChallenge = await consumeChallenge({
    challengeId: input.challengeId,
    ceremony: "registration",
    userId: input.userId,
  });
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: input.response,
      expectedChallenge,
      expectedOrigin: origins,
      expectedRPID: rpId,
      requireUserVerification: true,
    });
  } catch {
    throw new WebAuthnError("La réponse d’inscription Passkey n’a pas pu être vérifiée.", "invalid");
  }
  if (!verification.verified || !verification.registrationInfo) {
    throw new WebAuthnError("La réponse d’inscription Passkey n’a pas été validée.", "invalid");
  }

  const credential = verification.registrationInfo.credential;
  const credentialId = credential.id || input.response.id;
  if (!credentialId || credentialId.length > 512) {
    throw new WebAuthnError("L’identifiant de credential Passkey est invalide.", "invalid");
  }
  try {
    await db.insert(authPasskeys).values({
      credentialId,
      userId: input.userId,
      publicKey: Buffer.from(credential.publicKey).toString("base64"),
      counter: credential.counter,
      transports: JSON.stringify(credential.transports ?? input.response.response.transports ?? []),
      deviceType: verification.registrationInfo.credentialDeviceType,
      backedUp: verification.registrationInfo.credentialBackedUp,
      createdAt: new Date(),
    });
  } catch {
    throw new WebAuthnError("Cette Passkey est déjà associée ou n’a pas pu être enregistrée.", "invalid");
  }
  await writeAuditLog({
    actorUserId: input.userId,
    action: "auth.passkey_registered",
    targetType: "passkey",
    targetId: credentialId.slice(0, 24),
    metadata: JSON.stringify({ deviceType: verification.registrationInfo.credentialDeviceType }),
  });
}

export async function createAuthenticationChallenge() {
  const { rpId } = requireWebAuthnConfig();
  const db = await getDb();
  if (!db) throw new Error("La base de données n’est pas disponible.");
  const options = await generateAuthenticationOptions({
    rpID: rpId,
    timeout: WEBAUTHN_TIMEOUT_MS,
    userVerification: "required",
  });
  const challengeId = randomUUID();
  const now = new Date();
  await db.insert(authWebAuthnChallenges).values({
    id: challengeId,
    userId: null,
    challenge: options.challenge,
    ceremony: "authentication",
    expiresAt: new Date(now.getTime() + CHALLENGE_TTL_MS),
    createdAt: now,
  });
  return { challengeId, options };
}

export async function completeAuthentication(input: {
  challengeId: string;
  response: AuthenticationResponseJSON;
}): Promise<{
  tokens: { accessToken: string; refreshToken: string };
  user: ReturnType<typeof toAuthUser>;
}> {
  const { rpId, origins } = requireWebAuthnConfig();
  const expectedChallenge = await consumeChallenge({
    challengeId: input.challengeId,
    ceremony: "authentication",
    userId: null,
  });
  const db = await getDb();
  if (!db) throw new Error("La base de données n’est pas disponible.");
  const credentialId = input.response.id;
  const [stored] = await db.select().from(authPasskeys)
    .where(eq(authPasskeys.credentialId, credentialId)).limit(1);
  if (!stored) throw new WebAuthnError("Aucune Passkey Kam Focus correspondante n’a été trouvée.", "no_credentials");
  const [[user], [identity], [security]] = await Promise.all([
    db.select().from(users).where(eq(users.id, stored.userId)).limit(1),
    db.select().from(authEmailIdentities).where(eq(authEmailIdentities.userId, stored.userId)).limit(1),
    db.select().from(authUserSecurity).where(eq(authUserSecurity.userId, stored.userId)).limit(1),
  ]);
  if (!user || !identity?.verifiedEmail) throw new WebAuthnError("Le compte associé à cette Passkey n’a pas d’identité courriel confirmée.", "invalid");

  const userHandle = input.response.response.userHandle;
  if (userHandle && Buffer.from(userHandle, "base64url").toString("utf8") !== `kam-focus:${user.id}`) {
    throw new WebAuthnError("L’identifiant de compte de cette Passkey ne correspond pas.", "invalid");
  }
  const credential: WebAuthnCredential = {
    id: stored.credentialId,
    publicKey: new Uint8Array(Buffer.from(stored.publicKey, "base64")),
    counter: stored.counter,
    transports: parseTransports(stored.transports),
  };
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: input.response,
      expectedChallenge,
      expectedOrigin: origins,
      expectedRPID: rpId,
      credential,
      requireUserVerification: true,
    });
  } catch {
    throw new WebAuthnError("La réponse d’authentification Passkey n’a pas pu être vérifiée.", "invalid");
  }
  if (!verification.verified) throw new WebAuthnError("La Passkey n’a pas été validée.", "invalid");

  await db.update(authPasskeys).set({
    counter: verification.authenticationInfo.newCounter,
    deviceType: verification.authenticationInfo.credentialDeviceType,
    backedUp: verification.authenticationInfo.credentialBackedUp,
    lastUsedAt: new Date(),
  }).where(eq(authPasskeys.credentialId, credentialId));
  await db.update(users).set({ lastSignedIn: new Date() }).where(eq(users.id, user.id));
  const tokens = await createSessionForUser(user.id, "passkey");
  await writeAuditLog({
    actorUserId: user.id,
    action: "auth.passkey_authenticated",
    targetType: "passkey",
    targetId: credentialId.slice(0, 24),
    metadata: JSON.stringify({ deviceType: verification.authenticationInfo.credentialDeviceType }),
  });
  return { tokens, user: toAuthUser(user, identity.verifiedEmail, Boolean(security?.isVerified)) };
}

export async function listUserPasskeys(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("La base de données n’est pas disponible.");
  const rows = await db.select({
    credentialId: authPasskeys.credentialId,
    createdAt: authPasskeys.createdAt,
    lastUsedAt: authPasskeys.lastUsedAt,
    deviceType: authPasskeys.deviceType,
    backedUp: authPasskeys.backedUp,
  }).from(authPasskeys).where(eq(authPasskeys.userId, userId));
  // L’identifiant de credential complet n’est jamais renvoyé au client : on expose une
  // empreinte courte (handle) qui sert aussi à la suppression.
  return rows.map((row) => ({
    id: passkeyHandle(row.credentialId),
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    deviceType: row.deviceType,
    backedUp: row.backedUp,
  }));
}

export function passkeyHandle(credentialId: string): string {
  return createHash("sha256").update(`kam-focus-passkey:${credentialId}`).digest("hex").slice(0, 16);
}

/** Supprime une Passkey de l’utilisateur (identifiée par son handle). */
export async function deleteUserPasskey(userId: number, handle: string): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("La base de données n’est pas disponible.");
  const rows = await db.select({ credentialId: authPasskeys.credentialId }).from(authPasskeys).where(eq(authPasskeys.userId, userId));
  const match = rows.find((row) => passkeyHandle(row.credentialId) === handle);
  if (!match) throw new WebAuthnError("Cette Passkey est introuvable.", "not_found");
  await db.delete(authPasskeys).where(and(eq(authPasskeys.userId, userId), eq(authPasskeys.credentialId, match.credentialId)));
  await writeAuditLog({
    actorUserId: userId,
    action: "auth.passkey_deleted",
    targetType: "passkey",
    targetId: match.credentialId.slice(0, 24),
    metadata: "{}",
  });
}
