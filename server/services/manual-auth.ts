import { randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import {
  authEmailIdentities,
  authManualCodes,
  authOtpLimits,
  authUserSecurity,
} from "../../drizzle/schema";
import { getDb, writeAuditLog } from "../db";
import { hashManualCode, normalizePhone, phoneDigest, requireSessionSecret } from "./auth-security";
import { isManualCode, MANUAL_CODE_DIGITS } from "../../shared/auth";

export const CODE_TTL_MS = 2 * 60 * 60_000;
const SEND_WINDOW_MS = 60 * 60_000;
const VERIFY_WINDOW_MS = 15 * 60_000;
const SEND_LIMIT = 3;
const VERIFY_LIMIT = 5;
const MIN_SEND_INTERVAL_MS = 60_000;

export class ManualAuthError extends Error {
  constructor(
    message: string,
    readonly kind: "invalid_code" | "rate_limited" | "configuration" | "conflict",
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ManualAuthError";
  }
}

function asDate(value: Date | string | null | undefined): Date | null {
  if (value instanceof Date) return value;
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function safeHashEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && a.length === 32 && timingSafeEqual(a, b);
}

export function manualCodeMatchesTarget(codeTargetUserId: number | null, authenticatedUserId: number): boolean {
  return Number.isSafeInteger(authenticatedUserId) && authenticatedUserId > 0 && codeTargetUserId === authenticatedUserId;
}

export async function issueManualVerificationCode(phoneInput: string, targetUserId: number, adminUserId: number) {
  requireSessionSecret();
  if (!Number.isSafeInteger(targetUserId) || targetUserId <= 0) {
    throw new ManualAuthError("Le compte cible est invalide.", "invalid_code");
  }
  const phone = normalizePhone(phoneInput);
  const db = await getDb();
  if (!db) throw new Error("La base de données n’est pas disponible.");
  const [target] = await db.select({ userId: authEmailIdentities.userId }).from(authEmailIdentities)
    .where(eq(authEmailIdentities.userId, targetUserId)).limit(1);
  if (!target) throw new ManualAuthError("Le compte cible doit d’abord confirmer son adresse courriel.", "invalid_code");

  const phoneHash = phoneDigest(phone);
  const now = new Date();
  const code = randomInt(0, 10 ** MANUAL_CODE_DIGITS).toString().padStart(MANUAL_CODE_DIGITS, "0");
  const codeHash = hashManualCode(phoneHash, code);
  const codeId = randomUUID();
  const expiresAt = new Date(now.getTime() + CODE_TTL_MS);

  const result = await db.transaction(async (tx) => {
    await tx.insert(authOtpLimits).values({ phoneHash }).onConflictDoUpdate({ target: authOtpLimits.phoneHash, set: { updatedAt: now } });
    const [limit] = await tx.select().from(authOtpLimits).where(eq(authOtpLimits.phoneHash, phoneHash)).limit(1).for("update");
    if (!limit) throw new Error("Impossible de réserver la limite d’émission.");

    const windowStart = asDate(limit.sendWindowStartedAt);
    const lastSentAt = asDate(limit.lastSentAt);
    const windowExpired = !windowStart || now.getTime() - windowStart.getTime() >= SEND_WINDOW_MS;
    const count = windowExpired ? 0 : limit.sendCount;
    if (!windowExpired && count >= SEND_LIMIT) {
      return { ok: false as const, retryAfterSeconds: Math.max(1, Math.ceil((windowStart!.getTime() + SEND_WINDOW_MS - now.getTime()) / 1000)) };
    }
    if (lastSentAt && now.getTime() - lastSentAt.getTime() < MIN_SEND_INTERVAL_MS) {
      return { ok: false as const, retryAfterSeconds: Math.max(1, Math.ceil((lastSentAt.getTime() + MIN_SEND_INTERVAL_MS - now.getTime()) / 1000)) };
    }

    await tx.update(authManualCodes).set({ consumedAt: now }).where(and(
      eq(authManualCodes.phoneHash, phoneHash),
      eq(authManualCodes.targetUserId, targetUserId),
      isNull(authManualCodes.consumedAt),
      gt(authManualCodes.expiresAt, now),
    ));
    await tx.insert(authManualCodes).values({
      id: codeId,
      phoneHash,
      codeHash,
      purpose: "verification",
      grantAdmin: false,
      issuedByUserId: adminUserId,
      targetUserId,
      expiresAt,
      attempts: 0,
      createdAt: now,
    });
    await tx.update(authOtpLimits).set({
      sendWindowStartedAt: windowExpired ? now : windowStart,
      sendCount: count + 1,
      lastSentAt: now,
      updatedAt: now,
    }).where(eq(authOtpLimits.phoneHash, phoneHash));
    return { ok: true as const };
  });

  if (!result.ok) {
    throw new ManualAuthError("Trop de demandes de code. Réessayez plus tard.", "rate_limited", result.retryAfterSeconds);
  }
  await writeAuditLog({
    actorUserId: adminUserId,
    action: "auth.manual_code_issued",
    targetType: "phone_hash",
    targetId: phoneHash.slice(0, 16),
    metadata: JSON.stringify({ targetUserId, expiresAt: expiresAt.toISOString() }),
  });
  return { code, expiresAt };
}

export async function verifyManualCode(phoneInput: string, code: string, authenticatedUserId: number): Promise<{ phoneVerified: true }> {
  requireSessionSecret();
  if (!isManualCode(code) || !Number.isSafeInteger(authenticatedUserId) || authenticatedUserId <= 0) {
    throw new ManualAuthError("Code incorrect ou expiré.", "invalid_code");
  }
  const phone = normalizePhone(phoneInput);
  const phoneHash = phoneDigest(phone);
  const db = await getDb();
  if (!db) throw new Error("La base de données n’est pas disponible.");
  const now = new Date();

  const verified = await db.transaction(async (tx) => {
    const [identity] = await tx.select({ userId: authEmailIdentities.userId }).from(authEmailIdentities)
      .where(eq(authEmailIdentities.userId, authenticatedUserId)).limit(1).for("update");
    if (!identity) return { status: "invalid" as const };

    await tx.insert(authOtpLimits).values({ phoneHash }).onConflictDoUpdate({ target: authOtpLimits.phoneHash, set: { updatedAt: now } });
    const [limit] = await tx.select().from(authOtpLimits).where(eq(authOtpLimits.phoneHash, phoneHash)).limit(1).for("update");
    if (!limit) throw new Error("Impossible de réserver la limite de vérification.");

    const windowStart = asDate(limit.verifyWindowStartedAt);
    const windowExpired = !windowStart || now.getTime() - windowStart.getTime() >= VERIFY_WINDOW_MS;
    const count = windowExpired ? 0 : limit.verifyCount;
    if (count >= VERIFY_LIMIT) {
      const retryAfterSeconds = Math.max(1, Math.ceil((windowStart!.getTime() + VERIFY_WINDOW_MS - now.getTime()) / 1000));
      return { status: "rate_limited" as const, retryAfterSeconds };
    }
    await tx.update(authOtpLimits).set({
      verifyWindowStartedAt: windowExpired ? now : windowStart,
      verifyCount: count + 1,
      updatedAt: now,
    }).where(eq(authOtpLimits.phoneHash, phoneHash));

    const [activeCode] = await tx.select().from(authManualCodes).where(and(
      eq(authManualCodes.phoneHash, phoneHash),
      eq(authManualCodes.targetUserId, authenticatedUserId),
      eq(authManualCodes.purpose, "verification"),
      eq(authManualCodes.grantAdmin, false),
      isNull(authManualCodes.consumedAt),
      gt(authManualCodes.expiresAt, now),
    )).orderBy(desc(authManualCodes.createdAt)).limit(1).for("update");
    if (!activeCode || !manualCodeMatchesTarget(activeCode.targetUserId, authenticatedUserId) || activeCode.attempts >= VERIFY_LIMIT) {
      return { status: "invalid" as const };
    }

    const submittedHash = hashManualCode(phoneHash, code);
    if (!safeHashEqual(submittedHash, activeCode.codeHash)) {
      const attempts = activeCode.attempts + 1;
      await tx.update(authManualCodes).set({ attempts, consumedAt: attempts >= VERIFY_LIMIT ? now : null })
        .where(eq(authManualCodes.id, activeCode.id));
      return { status: "invalid" as const };
    }

    const [phoneOwner] = await tx.select().from(authUserSecurity)
      .where(eq(authUserSecurity.phoneHash, phoneHash)).limit(1).for("update");
    if (phoneOwner && phoneOwner.userId !== authenticatedUserId) {
      await tx.update(authManualCodes).set({ consumedAt: now }).where(eq(authManualCodes.id, activeCode.id));
      return { status: "conflict" as const };
    }
    const [currentSecurity] = await tx.select().from(authUserSecurity)
      .where(eq(authUserSecurity.userId, authenticatedUserId)).limit(1).for("update");
    if (currentSecurity) {
      await tx.update(authUserSecurity).set({ phoneHash, isVerified: true, verifiedAt: now, updatedAt: now })
        .where(eq(authUserSecurity.userId, authenticatedUserId));
    } else {
      await tx.insert(authUserSecurity).values({
        userId: authenticatedUserId,
        phoneHash,
        isVerified: true,
        verifiedAt: now,
        createdAt: now,
        updatedAt: now,
      });
    }
    await tx.update(authManualCodes).set({ consumedAt: now }).where(eq(authManualCodes.id, activeCode.id));
    await tx.update(authOtpLimits).set({ verifyCount: 0, verifyWindowStartedAt: now, updatedAt: now })
      .where(eq(authOtpLimits.phoneHash, phoneHash));
    return { status: "verified" as const };
  });

  if (verified.status === "rate_limited") {
    throw new ManualAuthError("Trop de tentatives. Réessayez plus tard.", "rate_limited", verified.retryAfterSeconds);
  }
  if (verified.status === "conflict") throw new ManualAuthError("Ce numéro ne peut pas être associé à ce compte.", "conflict");
  if (verified.status !== "verified") throw new ManualAuthError("Code incorrect ou expiré.", "invalid_code");

  await writeAuditLog({
    actorUserId: authenticatedUserId,
    action: "auth.phone_verified",
    targetType: "user",
    targetId: String(authenticatedUserId),
    metadata: JSON.stringify({ phoneHash: phoneHash.slice(0, 16) }),
  });
  return { phoneVerified: true };
}
