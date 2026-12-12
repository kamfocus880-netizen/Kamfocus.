import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import { auditLogs, moovPaymentProofs, moovPaymentRequests, transactions, users, wallets } from "../../drizzle/schema";
import { moovAmountSchema, paymentReferenceSchema, quotedCreditsSchema, resolveMoovAvailability, type MoovRequestStatus } from "../../shared/payments";
import { creditsForXaf, PRICING_VERSION } from "../../shared/pricing";
import { getDb } from "../db";
import { ENV } from "../_core/env";

/**
 * Moov Money manual flow configuration. An unset recipient uses the app default; a recipient that
 * is set but not a plain number disables the flow instead of showing a wrong payee.
 */
export function getMoovConfig(): { enabled: boolean; recipient: string | null; reason: string | null } {
  return resolveMoovAvailability(ENV.moovEnabled !== false, ENV.moovRecipient);
}

const MAX_OPEN_REQUESTS = 1;
const MAX_DAILY_REQUESTS = 10;
const INT32_MAX = 2_147_483_647;
const ACTIVE_STATUSES = ["initiated", "submitted"] as const;
/** Stored on an unpaid Moov request the user replaced by starting a new amount. */
export const REPLACED_REASON = "Remplacée par une nouvelle demande avec un autre montant.";
const LIST_FIELDS = {
  id: moovPaymentRequests.id,
  userId: moovPaymentRequests.userId,
  amountXaf: moovPaymentRequests.amountXaf,
  quotedCredits: moovPaymentRequests.quotedCredits,
  status: moovPaymentRequests.status,
  transactionReference: moovPaymentRequests.transactionReference,
  createdAt: moovPaymentRequests.createdAt,
  submittedAt: moovPaymentRequests.submittedAt,
  reviewedAt: moovPaymentRequests.reviewedAt,
  autoApproved: moovPaymentRequests.autoApproved,
  autoApproveReason: moovPaymentRequests.autoApproveReason,
};

export type MoovPaymentErrorKind = "invalid" | "not_found" | "conflict" | "rate_limit" | "configuration";
export class MoovPaymentError extends Error {
  constructor(readonly kind: MoovPaymentErrorKind) {
    super(kind);
    this.name = "MoovPaymentError";
  }
}

function requireDb() {
  return getDb().then((db) => {
    if (!db) throw new MoovPaymentError("configuration");
    return db;
  });
}
function isDuplicateEntry(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    const candidate = current as { code?: unknown; errno?: unknown; cause?: unknown };
    if (candidate.code === "ER_DUP_ENTRY" || candidate.code === "23505" || candidate.errno === 1062) return true;
    current = candidate.cause;
  }
  return false;
}
function parseAmount(amountXaf: number): number {
  try { return moovAmountSchema.parse(amountXaf); }
  catch { throw new MoovPaymentError("invalid"); }
}
function parseCredits(credits: number): number {
  try { return quotedCreditsSchema.parse(credits); }
  catch { throw new MoovPaymentError("invalid"); }
}
function canonicalReference(reference: string): string {
  try { return paymentReferenceSchema.parse(reference); }
  catch { throw new MoovPaymentError("invalid"); }
}
export function createMoovReferenceDigest(reference: string): string {
  return createHash("sha256").update(canonicalReference(reference), "utf8").digest("hex");
}
function auditMetadata(input: { userId: number; amountXaf: number; credits?: number }): string {
  return JSON.stringify({
    userId: input.userId,
    amountXaf: input.amountXaf,
    ...(input.credits === undefined ? {} : { credits: input.credits }),
    pricingVersion: PRICING_VERSION,
  });
}

export async function listUserMoovRequests(userId: number) {
  const db = await requireDb();
  return db.select(LIST_FIELDS).from(moovPaymentRequests)
    .where(eq(moovPaymentRequests.userId, userId))
    .orderBy(desc(moovPaymentRequests.createdAt)).limit(100);
}

export async function startMoovPayment(input: {
  userId: number;
  amountXaf: number;
  expectedCredits: number;
  requestKey: string;
}): Promise<{
  id: string;
  amountXaf: number;
  quotedCredits: number;
  status: MoovRequestStatus;
  transactionReference: string | null;
  createdAt: Date;
  submittedAt: Date | null;
}> {
  if (!getMoovConfig().enabled) throw new MoovPaymentError("configuration");
  const amountXaf = parseAmount(input.amountXaf);
  const quotedCredits = parseCredits(input.expectedCredits);
  if (creditsForXaf(amountXaf) !== quotedCredits) throw new MoovPaymentError("conflict");
  const db = await requireDb();
  try {
    return await db.transaction(async (tx) => {
      const [user] = await tx.select({ id: users.id }).from(users)
        .where(eq(users.id, input.userId)).limit(1).for("update");
      if (!user) throw new MoovPaymentError("not_found");

      const [existing] = await tx.select({
        id: moovPaymentRequests.id,
        userId: moovPaymentRequests.userId,
        amountXaf: moovPaymentRequests.amountXaf,
        quotedCredits: moovPaymentRequests.quotedCredits,
        status: moovPaymentRequests.status,
        transactionReference: moovPaymentRequests.transactionReference,
        createdAt: moovPaymentRequests.createdAt,
        submittedAt: moovPaymentRequests.submittedAt,
      }).from(moovPaymentRequests)
        .where(eq(moovPaymentRequests.requestKey, input.requestKey)).limit(1).for("update");
      if (existing) {
        if (existing.userId !== input.userId || existing.amountXaf !== amountXaf || existing.quotedCredits !== quotedCredits) {
          throw new MoovPaymentError("conflict");
        }
        return {
          id: existing.id,
          amountXaf,
          quotedCredits,
          status: existing.status,
          transactionReference: existing.transactionReference,
          createdAt: existing.createdAt,
          submittedAt: existing.submittedAt,
        };
      }

      const now = new Date();
      const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
      const openSince = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const [activeCount] = await tx.select({ value: sql<number>`count(*)` }).from(moovPaymentRequests)
        .where(and(
          eq(moovPaymentRequests.userId, input.userId),
          inArray(moovPaymentRequests.status, [...ACTIVE_STATUSES]),
          gte(moovPaymentRequests.createdAt, openSince),
        ));
      if (Number(activeCount?.value ?? 0) >= MAX_OPEN_REQUESTS) {
        // Manual amount: an unpaid request that was only started (never submitted, no proof) can be
        // replaced by a new amount instead of locking the user on the previous one for 24 h.
        const active = await tx.select({ id: moovPaymentRequests.id, status: moovPaymentRequests.status })
          .from(moovPaymentRequests)
          .where(and(
            eq(moovPaymentRequests.userId, input.userId),
            inArray(moovPaymentRequests.status, [...ACTIVE_STATUSES]),
            gte(moovPaymentRequests.createdAt, openSince),
          )).for("update");
        const replaceable: string[] = [];
        for (const row of active) {
          if (row.status !== "initiated") continue;
          const [proof] = await tx.select({ requestId: moovPaymentProofs.requestId }).from(moovPaymentProofs)
            .where(eq(moovPaymentProofs.requestId, row.id)).limit(1);
          if (!proof) replaceable.push(row.id);
        }
        if (active.length === 0 || replaceable.length !== active.length) throw new MoovPaymentError("rate_limit");
        const replacedAt = new Date();
        for (const id of replaceable) {
          await tx.update(moovPaymentRequests).set({ status: "rejected", reviewedAt: replacedAt, autoApproveReason: REPLACED_REASON })
            .where(eq(moovPaymentRequests.id, id));
          await tx.insert(auditLogs).values({
            actorUserId: input.userId,
            action: "moov.payment_replaced",
            targetType: "moov_payment_request",
            targetId: id,
            metadata: auditMetadata({ userId: input.userId, amountXaf }),
          });
        }
      }

      const [dailyCount] = await tx.select({ value: sql<number>`count(*)` }).from(moovPaymentRequests)
        .where(and(
          eq(moovPaymentRequests.userId, input.userId),
          gte(moovPaymentRequests.createdAt, dayStart),
          lt(moovPaymentRequests.createdAt, dayEnd),
        ));
      if (Number(dailyCount?.value ?? 0) >= MAX_DAILY_REQUESTS) throw new MoovPaymentError("rate_limit");

      const id = randomUUID();
      await tx.insert(moovPaymentRequests).values({
        id,
        requestKey: input.requestKey,
        userId: input.userId,
        amountXaf,
        quotedCredits,
        status: "initiated",
        createdAt: now,
      });
      await tx.insert(auditLogs).values({
        actorUserId: input.userId,
        action: "moov.payment_initiated",
        targetType: "moov_payment_request",
        targetId: id,
        metadata: auditMetadata({ userId: input.userId, amountXaf, credits: quotedCredits }),
      });
      return { id, amountXaf, quotedCredits, status: "initiated" as MoovRequestStatus, transactionReference: null, createdAt: now, submittedAt: null };
    });
  } catch (error) {
    if (isDuplicateEntry(error)) throw new MoovPaymentError("conflict");
    throw error;
  }
}

/** Records a user-submitted transaction reference; never credits the wallet. */
export async function submitMoovPayment(input: {
  userId: number;
  requestId: string;
  transactionReference: string;
}): Promise<{ success: true }> {
  const transactionReference = canonicalReference(input.transactionReference);
  const transactionReferenceHash = createMoovReferenceDigest(transactionReference);
  const db = await requireDb();
  try {
    return await db.transaction(async (tx) => {
      const [request] = await tx.select().from(moovPaymentRequests).where(and(
        eq(moovPaymentRequests.id, input.requestId),
        eq(moovPaymentRequests.userId, input.userId),
      )).limit(1).for("update");
      if (!request) throw new MoovPaymentError("not_found");
      if (request.status === "submitted" && request.transactionReference === transactionReference
        && request.transactionReferenceHash === transactionReferenceHash) return { success: true };
      if (request.status !== "initiated") throw new MoovPaymentError("conflict");
      await tx.update(moovPaymentRequests).set({
        status: "submitted",
        transactionReference,
        transactionReferenceHash,
        submittedAt: new Date(),
      }).where(eq(moovPaymentRequests.id, request.id));
      await tx.insert(auditLogs).values({
        actorUserId: input.userId,
        action: "moov.payment_submitted",
        targetType: "moov_payment_request",
        targetId: request.id,
        metadata: auditMetadata({ userId: input.userId, amountXaf: request.amountXaf, credits: request.quotedCredits }),
      });
      return { success: true };
    });
  } catch (error) {
    if (isDuplicateEntry(error)) throw new MoovPaymentError("conflict");
    throw error;
  }
}

export async function listAdminMoovRequests(input: {
  filter?: "pending" | "history" | "all";
  cursor?: { createdAt: Date; id: string };
} = {}) {
  const db = await requireDb();
  const filter = input.filter ?? "pending";
  const statusFilter = filter === "pending" ? eq(moovPaymentRequests.status, "submitted")
    : filter === "history" ? inArray(moovPaymentRequests.status, ["approved", "rejected"])
      : undefined;
  const cursorFilter = input.cursor ? or(
    lt(moovPaymentRequests.createdAt, input.cursor.createdAt),
    and(eq(moovPaymentRequests.createdAt, input.cursor.createdAt), lt(moovPaymentRequests.id, input.cursor.id)),
  ) : undefined;
  const rows = await db.select({ ...LIST_FIELDS, userName: users.name, userEmail: users.email })
    .from(moovPaymentRequests)
    .leftJoin(users, eq(users.id, moovPaymentRequests.userId))
    .where(and(statusFilter, cursorFilter))
    .orderBy(desc(moovPaymentRequests.createdAt), desc(moovPaymentRequests.id)).limit(26);
  const items = rows.slice(0, 25);
  const last = items[items.length - 1];
  return { items, nextCursor: rows.length > 25 && last ? { createdAt: last.createdAt, id: last.id } : null };
}

export async function reviewMoov(input: {
  requestId: string;
  decision: "approved" | "rejected";
  confirmedAmountXaf?: number;
  expectedCredits?: number;
  expectedReference?: string;
  verifiedInMoov?: boolean;
  adminUserId: number;
}): Promise<{ success: true; credited: number }> {
  const confirmedAmountXaf = input.confirmedAmountXaf === undefined ? undefined : parseAmount(input.confirmedAmountXaf);
  const expectedCredits = input.expectedCredits === undefined ? undefined : parseCredits(input.expectedCredits);
  const expectedReference = input.expectedReference === undefined ? undefined : canonicalReference(input.expectedReference);
  const expectedReferenceHash = expectedReference ? createMoovReferenceDigest(expectedReference) : null;
  const db = await requireDb();
  return db.transaction(async (tx) => {
    const [request] = await tx.select().from(moovPaymentRequests)
      .where(eq(moovPaymentRequests.id, input.requestId)).limit(1).for("update");
    if (!request) throw new MoovPaymentError("not_found");

    if (input.decision === "rejected" && request.status === "rejected") return { success: true, credited: 0 };
    const approvalMatches = input.verifiedInMoov === true
      && confirmedAmountXaf !== undefined
      && expectedCredits !== undefined
      && expectedReference !== undefined
      && expectedReferenceHash !== null
      && request.amountXaf === confirmedAmountXaf
      && request.quotedCredits === expectedCredits
      && request.transactionReference === expectedReference
      && request.transactionReferenceHash === expectedReferenceHash;
    if (input.decision === "approved" && request.status === "approved") {
      if (!approvalMatches) throw new MoovPaymentError("conflict");
      return { success: true, credited: 0 };
    }
    if (request.status !== "submitted") throw new MoovPaymentError("conflict");

    if (input.decision === "rejected") {
      const now = new Date();
      await tx.update(moovPaymentRequests).set({
        status: "rejected",
        reviewedByUserId: input.adminUserId,
        reviewedAt: now,
      }).where(eq(moovPaymentRequests.id, request.id));
      await tx.insert(auditLogs).values({
        actorUserId: input.adminUserId,
        action: "moov.payment_rejected",
        targetType: "moov_payment_request",
        targetId: request.id,
        metadata: auditMetadata({ userId: request.userId, amountXaf: request.amountXaf, credits: request.quotedCredits }),
      });
      return { success: true, credited: 0 };
    }

    if (!approvalMatches || !expectedReferenceHash) throw new MoovPaymentError("invalid");
    const [duplicate] = await tx.select({ id: moovPaymentRequests.id }).from(moovPaymentRequests)
      .where(eq(moovPaymentRequests.transactionReferenceHash, expectedReferenceHash)).limit(1);
    if (duplicate && duplicate.id !== request.id) throw new MoovPaymentError("conflict");

    const credits = request.quotedCredits;
    const idempotencyKey = `moov:${request.id}`;
    await tx.insert(wallets).values({ userId: request.userId, balanceCredits: 0 })
      .onConflictDoNothing({ target: wallets.userId });
    const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, request.userId)).limit(1).for("update");
    if (!wallet) throw new MoovPaymentError("configuration");

    const [existingLedger] = await tx.select().from(transactions)
      .where(eq(transactions.idempotencyKey, idempotencyKey)).limit(1);
    let credited = 0;
    if (existingLedger) {
      if (existingLedger.userId !== request.userId || existingLedger.kind !== "credit"
        || existingLedger.amountCredits !== credits || existingLedger.referenceId !== request.id) {
        throw new MoovPaymentError("conflict");
      }
    } else {
      const nextBalance = wallet.balanceCredits + credits;
      if (!Number.isSafeInteger(nextBalance) || nextBalance > INT32_MAX) throw new MoovPaymentError("invalid");
      await tx.update(wallets).set({ balanceCredits: nextBalance }).where(eq(wallets.userId, request.userId));
      await tx.insert(transactions).values({
        userId: request.userId,
        kind: "credit",
        amountCredits: credits,
        idempotencyKey,
        referenceId: request.id,
        metadata: JSON.stringify({ provider: "moov_money", paymentRequestId: request.id }),
      });
      credited = credits;
    }

    await tx.update(moovPaymentRequests).set({
      status: "approved",
      reviewedByUserId: input.adminUserId,
      reviewedAt: new Date(),
    }).where(eq(moovPaymentRequests.id, request.id));
    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId,
      action: "moov.payment_approved",
      targetType: "moov_payment_request",
      targetId: request.id,
      metadata: auditMetadata({ userId: request.userId, amountXaf: request.amountXaf, credits }),
    });
    return { success: true, credited };
  });
}
