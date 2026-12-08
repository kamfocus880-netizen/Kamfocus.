import { createHmac, randomUUID } from "node:crypto";
import { and, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import {
  airtelPaymentRequests,
  airtelPaymentProofs,
  auditLogs,
  transactions,
  users,
  wallets,
} from "../../drizzle/schema";
import { airtelAmountSchema, paymentReferenceSchema, quotedCreditsSchema } from "../../shared/payments";
import { creditsForXaf, PRICING_VERSION } from "../../shared/pricing";
import { parseAirtelTid } from "../../shared/airtel-receipt";
import { ENV } from "../_core/env";
import { hasPhoneIndexSecret } from "./auth-security";
import { getDb } from "../db";

const MAX_OPEN_REQUESTS = 3;
const MAX_DAILY_REQUESTS = 10;
const INT32_MAX = 2_147_483_647;
const OPEN_STATUSES = ["awaiting_quote", "quoted", "submitted"] as const;
const LIST_FIELDS = {
  id: airtelPaymentRequests.id,
  userId: airtelPaymentRequests.userId,
  amountXaf: airtelPaymentRequests.amountXaf,
  quotedCredits: airtelPaymentRequests.quotedCredits,
  status: airtelPaymentRequests.status,
  transactionReference: airtelPaymentRequests.transactionReference,
  requiresReceipt: airtelPaymentRequests.requiresReceipt,
  createdAt: airtelPaymentRequests.createdAt,
  quoteExpiresAt: airtelPaymentRequests.quoteExpiresAt,
  acceptedAt: airtelPaymentRequests.acceptedAt,
  reviewedAt: airtelPaymentRequests.reviewedAt,
  autoApproved: airtelPaymentRequests.autoApproved,
  autoApproveReason: airtelPaymentRequests.autoApproveReason,
};

export type AirtelPaymentErrorKind = "invalid" | "not_found" | "conflict" | "rate_limit" | "configuration";

export class AirtelPaymentError extends Error {
  constructor(readonly kind: AirtelPaymentErrorKind) {
    super(kind);
    this.name = "AirtelPaymentError";
  }
}

function requireDb() {
  return getDb().then((db) => {
    if (!db) throw new AirtelPaymentError("configuration");
    return db;
  });
}

function isDuplicateEntry(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    const candidate = current as { code?: unknown; errno?: unknown; cause?: unknown };
    if (candidate.code === "ER_DUP_ENTRY" || candidate.errno === 1062) return true;
    current = candidate.cause;
  }
  return false;
}

function canonicalReference(reference: string): string {
  try {
    return paymentReferenceSchema.parse(reference);
  } catch {
    throw new AirtelPaymentError("invalid");
  }
}

/** Deterministic HMAC helper; the caller supplies the phone-index secret. */
export function createAirtelReferenceDigest(reference: string, phoneIndexSecret: string): string {
  const canonical = canonicalReference(reference);
  if (Buffer.byteLength(phoneIndexSecret, "utf8") < 32) throw new AirtelPaymentError("configuration");
  const key = createHmac("sha256", phoneIndexSecret)
    .update("kam-focus\0airtel-payment-reference\0v1", "utf8")
    .digest();
  return createHmac("sha256", key).update(canonical, "utf8").digest("hex");
}

function requireReferenceDigest(reference: string): string {
  if (!hasPhoneIndexSecret() || Buffer.byteLength(ENV.phoneIndexSecret, "utf8") < 32) {
    throw new AirtelPaymentError("configuration");
  }
  return createAirtelReferenceDigest(reference, ENV.phoneIndexSecret);
}

function parseAmount(amountXaf: number): number {
  try {
    return airtelAmountSchema.parse(amountXaf);
  } catch {
    throw new AirtelPaymentError("invalid");
  }
}

function parseCredits(credits: number): number {
  try {
    return quotedCreditsSchema.parse(credits);
  } catch {
    throw new AirtelPaymentError("invalid");
  }
}

function auditMetadata(input: { userId: number; amountXaf: number; credits?: number; pricingVersion?: string }): string {
  return JSON.stringify({
    userId: input.userId,
    amountXaf: input.amountXaf,
    ...(input.credits === undefined ? {} : { credits: input.credits }),
    ...(input.pricingVersion === undefined ? {} : { pricingVersion: input.pricingVersion }),
  });
}

export async function listUserAirtelRequests(userId: number) {
  const db = await requireDb();
  return db.select(LIST_FIELDS).from(airtelPaymentRequests)
    .where(eq(airtelPaymentRequests.userId, userId))
    .orderBy(desc(airtelPaymentRequests.createdAt)).limit(100);
}

export async function listAdminAirtelRequests(input: { filter?: "pending" | "history" | "all"; cursor?: { createdAt: Date; id: string } } = {}) {
  const db = await requireDb();
  const filter = input.filter ?? "pending";
  const statusFilter = filter === "pending" ? inArray(airtelPaymentRequests.status, [...OPEN_STATUSES])
    : filter === "history" ? inArray(airtelPaymentRequests.status, ["approved", "rejected", "cancelled"]) : undefined;
  const cursorFilter = input.cursor ? or(lt(airtelPaymentRequests.createdAt, input.cursor.createdAt), and(
    eq(airtelPaymentRequests.createdAt, input.cursor.createdAt), lt(airtelPaymentRequests.id, input.cursor.id),
  )) : undefined;
  const rows = await db.select({ ...LIST_FIELDS, userName: users.name, userEmail: users.email })
    .from(airtelPaymentRequests)
    .leftJoin(users, eq(users.id, airtelPaymentRequests.userId))
    .where(and(statusFilter, cursorFilter))
    .orderBy(desc(airtelPaymentRequests.createdAt), desc(airtelPaymentRequests.id)).limit(26);
  const items = rows.slice(0, 25);
  const last = items[items.length - 1];
  return { items, nextCursor: rows.length > 25 && last ? { createdAt: last.createdAt, id: last.id } : null };
}

export async function requestAirtelQuote(input: { userId: number; amountXaf: number; requestKey: string }): Promise<{ id: string }> {
  const amountXaf = parseAmount(input.amountXaf);
  const db = await requireDb();
  try {
    return await db.transaction(async (tx) => {
      const [user] = await tx.select({ id: users.id }).from(users)
        .where(eq(users.id, input.userId)).limit(1).for("update");
      if (!user) throw new AirtelPaymentError("not_found");

      const [existing] = await tx.select({ id: airtelPaymentRequests.id, userId: airtelPaymentRequests.userId, amountXaf: airtelPaymentRequests.amountXaf })
        .from(airtelPaymentRequests).where(eq(airtelPaymentRequests.requestKey, input.requestKey)).limit(1).for("update");
      if (existing) {
        if (existing.userId !== input.userId || existing.amountXaf !== amountXaf) throw new AirtelPaymentError("conflict");
        return { id: existing.id };
      }

      const now = new Date();
      const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
      const [activeCount] = await tx.select({ value: sql<number>`count(*)` }).from(airtelPaymentRequests)
        .where(and(eq(airtelPaymentRequests.userId, input.userId), inArray(airtelPaymentRequests.status, [...OPEN_STATUSES])));
      if (Number(activeCount?.value ?? 0) >= MAX_OPEN_REQUESTS) throw new AirtelPaymentError("rate_limit");
      const [dailyCount] = await tx.select({ value: sql<number>`count(*)` }).from(airtelPaymentRequests)
        .where(and(
          eq(airtelPaymentRequests.userId, input.userId),
          gte(airtelPaymentRequests.createdAt, dayStart),
          lt(airtelPaymentRequests.createdAt, dayEnd),
        ));
      if (Number(dailyCount?.value ?? 0) >= MAX_DAILY_REQUESTS) throw new AirtelPaymentError("rate_limit");

      const id = randomUUID();
      const quotedCredits = creditsForXaf(amountXaf);
      const quoteExpiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      await tx.insert(airtelPaymentRequests).values({
        id,
        requestKey: input.requestKey,
        userId: input.userId,
        amountXaf,
        requiresReceipt: true,
        quotedCredits,
        status: "quoted",
        createdAt: now,
        quotedByUserId: null,
        quotedAt: now,
        quoteExpiresAt,
      });
      await tx.insert(auditLogs).values({
        actorUserId: input.userId,
        action: "airtel.quote_calculated",
        targetType: "airtel_payment_request",
        targetId: id,
        metadata: auditMetadata({ userId: input.userId, amountXaf, credits: quotedCredits, pricingVersion: PRICING_VERSION }),
      });
      return { id };
    });
  } catch (error) {
    if (isDuplicateEntry(error)) throw new AirtelPaymentError("conflict");
    throw error;
  }
}

export async function quoteAirtel(input: {
  requestId: string;
  credits: number;
  expectedAmountXaf: number;
  adminUserId: number;
}): Promise<{ success: true }> {
  const credits = parseCredits(input.credits);
  const expectedAmountXaf = parseAmount(input.expectedAmountXaf);
  if (credits !== creditsForXaf(expectedAmountXaf)) throw new AirtelPaymentError("invalid");
  const db = await requireDb();
  return db.transaction(async (tx) => {
    const [request] = await tx.select().from(airtelPaymentRequests)
      .where(eq(airtelPaymentRequests.id, input.requestId)).limit(1).for("update");
    if (!request) throw new AirtelPaymentError("not_found");
    const oldQuoteExpired = request.status === "quoted" && !request.acceptedAt
      && (!request.quoteExpiresAt || request.quoteExpiresAt.getTime() <= Date.now());
    if ((request.status !== "awaiting_quote" && !oldQuoteExpired) || request.amountXaf !== expectedAmountXaf) throw new AirtelPaymentError("conflict");
    const now = new Date();
    await tx.update(airtelPaymentRequests).set({
      status: "quoted",
      quotedCredits: credits,
      quotedByUserId: input.adminUserId,
      quotedAt: now,
      quoteExpiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
    }).where(eq(airtelPaymentRequests.id, input.requestId));
    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId,
      action: "airtel.quote_calculated",
      targetType: "airtel_payment_request",
      targetId: request.id,
      metadata: auditMetadata({ userId: request.userId, amountXaf: request.amountXaf, credits, pricingVersion: PRICING_VERSION }),
    });
    return { success: true };
  });
}

/** Persist consent before opening the dialler. Expiry applies before consent, never after a transfer. */
export async function acceptAirtelQuote(input: { userId: number; requestId: string; expectedCredits: number }): Promise<{ success: true }> {
  const credits = parseCredits(input.expectedCredits);
  const db = await requireDb();
  return db.transaction(async (tx) => {
    const [request] = await tx.select().from(airtelPaymentRequests).where(and(eq(airtelPaymentRequests.id, input.requestId), eq(airtelPaymentRequests.userId, input.userId))).limit(1).for("update");
    if (!request) throw new AirtelPaymentError("not_found");
    if (request.status !== "quoted" || request.quotedCredits !== credits) throw new AirtelPaymentError("conflict");
    if (request.acceptedAt) return { success: true };
    if (!request.quoteExpiresAt || request.quoteExpiresAt.getTime() <= Date.now()) throw new AirtelPaymentError("conflict");
    const now = new Date();
    await tx.update(airtelPaymentRequests).set({ acceptedAt: now }).where(eq(airtelPaymentRequests.id, request.id));
    await tx.insert(auditLogs).values({ actorUserId: input.userId, action: "airtel.quote_accepted", targetType: "airtel_payment_request", targetId: request.id, metadata: auditMetadata({ userId: input.userId, amountXaf: request.amountXaf, credits }) });
    return { success: true };
  });
}

export async function submitAirtelPayment(input: {
  userId: number;
  requestId: string;
  transactionReference: string;
  acceptedQuotedCredits: number;
}): Promise<{ success: true }> {
  const transactionReference = canonicalReference(input.transactionReference);
  const acceptedQuotedCredits = parseCredits(input.acceptedQuotedCredits);
  const transactionReferenceHash = requireReferenceDigest(transactionReference);
  const db = await requireDb();
  try {
    return await db.transaction(async (tx) => {
      const [request] = await tx.select().from(airtelPaymentRequests).where(and(
        eq(airtelPaymentRequests.id, input.requestId),
        eq(airtelPaymentRequests.userId, input.userId),
      )).limit(1).for("update");
      if (!request) throw new AirtelPaymentError("not_found");
      if (request.requiresReceipt) throw new AirtelPaymentError("invalid");
      if (request.status === "submitted" && request.transactionReference === transactionReference && request.quotedCredits === acceptedQuotedCredits) {
        return { success: true };
      }
      if (request.status !== "quoted" || !request.acceptedAt || request.quotedCredits !== acceptedQuotedCredits) throw new AirtelPaymentError("conflict");
      await tx.update(airtelPaymentRequests).set({
        status: "submitted",
        transactionReference,
        transactionReferenceHash,
        submittedAt: new Date(),
      }).where(eq(airtelPaymentRequests.id, input.requestId));
      return { success: true };
    });
  } catch (error) {
    if (isDuplicateEntry(error)) throw new AirtelPaymentError("conflict");
    throw error;
  }
}

export async function cancelAirtelRequest(input: { userId: number; requestId: string }): Promise<{ success: true }> {
  const db = await requireDb();
  return db.transaction(async (tx) => {
    const [request] = await tx.select().from(airtelPaymentRequests).where(and(
      eq(airtelPaymentRequests.id, input.requestId),
      eq(airtelPaymentRequests.userId, input.userId),
    )).limit(1).for("update");
    if (!request) throw new AirtelPaymentError("not_found");
    if (request.status === "cancelled") return { success: true };
    if (request.acceptedAt || (request.status !== "awaiting_quote" && request.status !== "quoted")) throw new AirtelPaymentError("conflict");
    await tx.update(airtelPaymentRequests).set({ status: "cancelled", cancelledAt: new Date() })
      .where(eq(airtelPaymentRequests.id, input.requestId));
    return { success: true };
  });
}

/** One UI action: validate the displayed price, persist the quote and consent, then let the UI dial. */
export async function startAirtelPayment(input: { userId: number; amountXaf: number; expectedCredits: number; requestKey: string }) {
  const amountXaf = parseAmount(input.amountXaf);
  const quotedCredits = parseCredits(input.expectedCredits);
  if (creditsForXaf(amountXaf) !== quotedCredits) throw new AirtelPaymentError("conflict");
  const { id } = await requestAirtelQuote(input);
  await acceptAirtelQuote({ userId: input.userId, requestId: id, expectedCredits: quotedCredits });
  return { id, amountXaf, quotedCredits };
}

export async function reviewAirtel(input: {
  requestId: string;
  decision: "approved" | "rejected";
  confirmedAmountXaf?: number;
  expectedCredits?: number;
  expectedReference?: string;
  adminUserId: number;
  proofHash?: string;
  receivedInAirtel?: boolean;
  adminManualOverride?: boolean;
}): Promise<{ success: true; credited: number }> {
  const confirmedAmountXaf = input.confirmedAmountXaf === undefined ? undefined : parseAmount(input.confirmedAmountXaf);
  const expectedCredits = input.expectedCredits === undefined ? undefined : parseCredits(input.expectedCredits);
  const expectedReference = input.expectedReference === undefined ? undefined : canonicalReference(input.expectedReference);
  const db = await requireDb();
  return db.transaction(async (tx) => {
    let [request] = await tx.select().from(airtelPaymentRequests)
      .where(eq(airtelPaymentRequests.id, input.requestId)).limit(1).for("update");
    if (!request) throw new AirtelPaymentError("not_found");

    let proofReferenceHash: string | null = null;
    if (input.decision === "approved") {
      if (input.receivedInAirtel !== true) throw new AirtelPaymentError("conflict");
      if (!expectedReference || !parseAirtelTid(expectedReference)) throw new AirtelPaymentError("invalid");
      const [proof] = await tx.select().from(airtelPaymentProofs).where(eq(airtelPaymentProofs.requestId, request.id)).limit(1).for("update");
      if (proof) {
        const currentProofHashConfirmed = proof.imageHash === input.proofHash;
        const serverCheckedManualFallback = input.adminManualOverride === true && input.proofHash === undefined;
        if ((!currentProofHashConfirmed && !serverCheckedManualFallback) || input.receivedInAirtel !== true || !expectedReference || !parseAirtelTid(expectedReference)) throw new AirtelPaymentError("conflict");
        proofReferenceHash = requireReferenceDigest(expectedReference);
        if (request.status === "approved" && request.transactionReference !== expectedReference) throw new AirtelPaymentError("conflict");
        request = { ...request, transactionReference: expectedReference, transactionReferenceHash: proofReferenceHash };
      } else if (input.proofHash || request.requiresReceipt) throw new AirtelPaymentError("conflict");
    }
    if (input.decision === "rejected" && request.status === "rejected") return { success: true, credited: 0 };
    const approvalMatches = confirmedAmountXaf !== undefined
      && expectedCredits !== undefined
      && expectedReference !== undefined
      && request.quotedCredits !== null
      && request.transactionReference !== null
      && request.amountXaf === confirmedAmountXaf
      && request.quotedCredits === expectedCredits
      && request.transactionReference === expectedReference
      && request.transactionReferenceHash !== null;
    if (input.decision === "approved" && request.status === "approved") {
      if (!approvalMatches) throw new AirtelPaymentError("conflict");
      return { success: true, credited: 0 };
    }
    const closeUnpaidAcceptedRequest = input.decision === "rejected" && request.status === "quoted" && request.acceptedAt;
    if (request.status !== "submitted" && !closeUnpaidAcceptedRequest) throw new AirtelPaymentError("conflict");

    if (input.decision === "rejected") {
      const now = new Date();
      await tx.update(airtelPaymentRequests).set({
        status: "rejected",
        reviewedByUserId: input.adminUserId,
        reviewedAt: now,
      }).where(eq(airtelPaymentRequests.id, input.requestId));
      await tx.insert(auditLogs).values({
        actorUserId: input.adminUserId,
        action: "airtel.payment_rejected",
        targetType: "airtel_payment_request",
        targetId: request.id,
        metadata: auditMetadata({ userId: request.userId, amountXaf: request.amountXaf }),
      });
      return { success: true, credited: 0 };
    }

    if (!approvalMatches) throw new AirtelPaymentError("invalid");
    if (proofReferenceHash) {
      const [duplicate] = await tx.select({ id: airtelPaymentRequests.id }).from(airtelPaymentRequests).where(eq(airtelPaymentRequests.transactionReferenceHash, proofReferenceHash)).limit(1);
      if (duplicate && duplicate.id !== request.id) throw new AirtelPaymentError("conflict");
      await tx.update(airtelPaymentRequests).set({ transactionReference: expectedReference, transactionReferenceHash: proofReferenceHash }).where(eq(airtelPaymentRequests.id, request.id));
    }
    const credits = request.quotedCredits!;
    const idempotencyKey = `airtel:${request.id}`;
    await tx.insert(wallets).values({ userId: request.userId, balanceCredits: 0 })
      .onConflictDoNothing({ target: wallets.userId });
    const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, request.userId)).limit(1).for("update");
    if (!wallet) throw new AirtelPaymentError("configuration");

    const [existingLedger] = await tx.select().from(transactions)
      .where(eq(transactions.idempotencyKey, idempotencyKey)).limit(1);
    let credited = 0;
    if (existingLedger) {
      if (existingLedger.userId !== request.userId || existingLedger.kind !== "credit" || existingLedger.amountCredits !== credits || existingLedger.referenceId !== request.id) {
        throw new AirtelPaymentError("conflict");
      }
    } else {
      const nextBalance = wallet.balanceCredits + credits;
      if (!Number.isSafeInteger(nextBalance) || nextBalance > INT32_MAX) throw new AirtelPaymentError("invalid");
      await tx.update(wallets).set({ balanceCredits: nextBalance }).where(eq(wallets.userId, request.userId));
      await tx.insert(transactions).values({
        userId: request.userId,
        kind: "credit",
        amountCredits: credits,
        idempotencyKey,
        referenceId: request.id,
        metadata: JSON.stringify({ provider: "airtel_money", paymentRequestId: request.id }),
      });
      credited = credits;
    }

    const now = new Date();
    await tx.update(airtelPaymentRequests).set({
      status: "approved",
      reviewedByUserId: input.adminUserId,
      reviewedAt: now,
    }).where(eq(airtelPaymentRequests.id, request.id));
    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId,
      action: "airtel.payment_approved",
      targetType: "airtel_payment_request",
      targetId: request.id,
      metadata: JSON.stringify({
        userId: request.userId,
        amountXaf: request.amountXaf,
        credits,
        manualProofFallback: input.adminManualOverride === true,
        proofHashAvailable: Boolean(proofReferenceHash),
      }),
    });
    return { success: true, credited };
  });
}
