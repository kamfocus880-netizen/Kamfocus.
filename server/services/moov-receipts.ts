import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { auditLogs, moovPaymentProofs, moovPaymentRequests } from "../../drizzle/schema";
import { decideReceiptAutoApproval } from "../../shared/receipt-auto-approve";
import { decodeReceipt } from "./airtel-receipts";
import { getMoovConfig, MoovPaymentError } from "./moov-payments";
import { readMoovReceipt } from "./moov-receipt-vision";
import { ENV } from "../_core/env";
import { getDb } from "../db";
import { storagePut, storageGetClientUrl } from "../storage";
import { receiptAutoApproveEnabled, tryAutoCredit } from "./payment-auto-approve";

export async function submitMoovProof(input: {
  userId: number; requestId: string; contentType: string; dataBase64: string;
}): Promise<{ autoApproved: boolean; reason: string | null; reference: string | null }> {
  const moov = getMoovConfig();
  if (!moov.enabled || !moov.recipient) throw new MoovPaymentError("configuration");
  const data = decodeReceipt(input.dataBase64, input.contentType);
  const hash = createHash("sha256").update(data).digest("hex");
  const extension = input.contentType === "image/jpeg" ? "jpg" : input.contentType === "image/png" ? "png" : "webp";
  const db = await getDb();
  if (!db) throw new MoovPaymentError("configuration");
  const [request] = await db.select().from(moovPaymentRequests).where(and(
    eq(moovPaymentRequests.id, input.requestId), eq(moovPaymentRequests.userId, input.userId),
  )).limit(1);
  if (!request || request.status === "rejected") throw new MoovPaymentError("conflict");
  if (request.status === "approved") return { autoApproved: Boolean(request.autoApproved), reason: null, reference: request.transactionReference };
  const [previous] = await db.select().from(moovPaymentProofs).where(eq(moovPaymentProofs.imageHash, hash)).limit(1);
  if (previous && previous.requestId !== input.requestId) throw new MoovPaymentError("conflict");

  let extraction = null as Awaited<ReturnType<typeof readMoovReceipt>> | null;
  let reason = "La lecture du reçu Moov n’a pas abouti. L’Admin vérifiera l’image.";
  try {
    const stored = await storagePut(`kam-focus/payment-proofs/moov/${input.userId}/${input.requestId}/${randomUUID()}.${extension}`, data, input.contentType);
    extraction = await readMoovReceipt(data, input.contentType);
    const paidAt = extraction.paidAt ? new Date(extraction.paidAt) : null;
    const decision = decideReceiptAutoApproval({
      legible: extraction.legible,
      confidence: extraction.confidence,
      source: extraction.source,
      direction: extraction.direction,
      recipient: extraction.recipient,
      amountXaf: Number.isInteger(extraction.amountXaf) ? extraction.amountXaf : null,
      reference: extraction.reference,
      paidAt: paidAt && !Number.isNaN(paidAt.getTime()) ? paidAt : null,
      expectedAmountXaf: request.amountXaf,
      merchantNumber: moov.recipient,
      requestStartedAt: request.createdAt,
      now: new Date(),
    });
    const values = {
      mediaKey: stored.key, contentType: input.contentType, sizeBytes: data.length, imageHash: hash,
      state: decision.ok ? "review" as const : "mismatch" as const,
      issues: JSON.stringify(decision.ok ? [] : [decision.reason]),
      extractedReference: decision.ok ? decision.reference : extraction.reference,
      extractedAmountXaf: Number.isInteger(extraction.amountXaf) ? extraction.amountXaf : null,
      transactionAt: decision.ok ? decision.paidAt : null,
      recipientMatches: decision.ok,
      amountMatches: decision.ok,
      dateMatches: decision.ok,
      updatedAt: new Date(),
    };
    if (previous) await db.update(moovPaymentProofs).set(values).where(eq(moovPaymentProofs.requestId, input.requestId));
    else await db.insert(moovPaymentProofs).values({ requestId: input.requestId, ...values });
    if (!decision.ok) {
      await db.update(moovPaymentRequests).set({ status: "submitted", submittedAt: new Date(), autoApproveReason: decision.reason }).where(eq(moovPaymentRequests.id, input.requestId));
      await db.insert(auditLogs).values({ actorUserId: input.userId, action: "moov.proof_submitted", targetType: "moov_payment_request", targetId: input.requestId, metadata: JSON.stringify({ reason: decision.reason, imageHash: hash }) });
      return { autoApproved: false, reason: decision.reason, reference: extraction.reference };
    }
    if (!receiptAutoApproveEnabled(ENV.moovAutoApprove)) {
      await db.update(moovPaymentRequests).set({
        status: "submitted", submittedAt: new Date(), transactionReference: decision.reference,
        autoApproveReason: "Le crédit automatique Moov est désactivé.",
      }).where(eq(moovPaymentRequests.id, input.requestId));
      return { autoApproved: false, reason: "Le crédit automatique Moov est désactivé.", reference: decision.reference };
    }
    const granted = await tryAutoCredit({
      operator: "moov", requestId: input.requestId, userId: input.userId,
      credits: request.quotedCredits, amountXaf: request.amountXaf, reference: decision.reference,
    });
    if (!granted.credited) {
      await db.update(moovPaymentRequests).set({ status: "submitted", submittedAt: new Date(), transactionReference: decision.reference, autoApproveReason: granted.reason })
        .where(eq(moovPaymentRequests.id, input.requestId));
    }
    return { autoApproved: granted.credited, reason: granted.credited ? null : granted.reason, reference: decision.reference };
  } catch {
    if (!extraction) {
      await db.update(moovPaymentRequests).set({ status: "submitted", submittedAt: new Date(), autoApproveReason: reason }).where(eq(moovPaymentRequests.id, input.requestId));
    }
    return { autoApproved: false, reason, reference: null };
  }
}

export async function getMoovProof(input: { requestId: string; userId: number | null }) {
  const db = await getDb();
  if (!db) throw new MoovPaymentError("configuration");
  const [request] = await db.select({ id: moovPaymentRequests.id }).from(moovPaymentRequests).where(and(
    eq(moovPaymentRequests.id, input.requestId),
    input.userId === null ? undefined : eq(moovPaymentRequests.userId, input.userId),
  )).limit(1);
  if (!request) throw new MoovPaymentError("not_found");
  const [proof] = await db.select().from(moovPaymentProofs).where(eq(moovPaymentProofs.requestId, input.requestId)).limit(1);
  if (!proof) return null;
  let mediaUrl: string | null = null;
  try { mediaUrl = await storageGetClientUrl(proof.mediaKey); } catch { mediaUrl = null; }
  return { imageHash: proof.imageHash, issues: proof.issues, mediaUrl, reference: proof.extractedReference };
}
