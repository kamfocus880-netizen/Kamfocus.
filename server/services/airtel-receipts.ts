import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { airtelPaymentProofs, airtelPaymentRequests, airtelReceiptHashes, auditLogs } from "../../drizzle/schema";
import { assessAirtelReceipt, parseAirtelTid, RECEIPT_CONTENT_TYPES, RECEIPT_ISSUES, RECEIPT_MAX_ATTEMPTS, RECEIPT_MAX_BYTES, type ReceiptAssessment, type ReceiptExtraction, type ReceiptIssue, type ReceiptState } from "../../shared/airtel-receipt";
import { decideReceiptAutoApproval } from "../../shared/receipt-auto-approve";
import { airtelMerchantNumber, receiptAutoApproveEnabled, tryAutoCredit } from "./payment-auto-approve";
import { getDb } from "../db";
import { storagePut, storageGetSignedUrl } from "../storage";
import { AirtelPaymentError, createAirtelReferenceDigest } from "./airtel-payments";
import { ENV } from "../_core/env";
import { readReceiptWithVision } from "./airtel-receipt-vision";

type Proof = typeof airtelPaymentProofs.$inferSelect;
export type ReceiptView = {
  hash: string; state: ReceiptState; issues: ReceiptIssue[]; reference: string | null;
  amountXaf: number | null; transactionAt: Date | null; recipientMatches: boolean;
  amountMatches: boolean; dateMatches: boolean; attempts: number; mediaUrl: string | null;
  autoApproved?: boolean; autoApproveReason?: string | null;
};
async function requireDb() {
  const db = await getDb();
  if (!db) throw new AirtelPaymentError("configuration");
  return db;
}
async function requireRequest(requestId: string, userId: number | null) {
  const db = await requireDb();
  const [request] = await db.select().from(airtelPaymentRequests).where(and(
    eq(airtelPaymentRequests.id, requestId), userId === null ? undefined : eq(airtelPaymentRequests.userId, userId),
  )).limit(1);
  if (!request) throw new AirtelPaymentError("not_found");
  return request;
}
function toView(proof: Proof): ReceiptView {
  const expired = proof.state === "analysing" && (!proof.lockedUntil || proof.lockedUntil.getTime() <= Date.now());
  let issues: ReceiptIssue[] = [];
  try {
    const raw: unknown = JSON.parse(proof.issues ?? "[]");
    issues = Array.isArray(raw) ? raw.filter((value): value is ReceiptIssue => RECEIPT_ISSUES.includes(value)) : [];
  } catch { issues = ["provider_unavailable"]; }
  return { hash: proof.imageHash, state: expired ? "unavailable" : proof.state, issues: expired ? ["provider_unavailable"] : issues,
    reference: proof.extractedReference, amountXaf: proof.extractedAmountXaf, transactionAt: proof.transactionAt,
    recipientMatches: proof.recipientMatches, amountMatches: proof.amountMatches, dateMatches: proof.dateMatches, attempts: proof.attempts, mediaUrl: null };
}

/** A null userId is supplied only inside the adminProcedure, never by a caller-controlled flag. */
export async function getAirtelProof(input: { requestId: string; userId: number | null }): Promise<ReceiptView | null> {
  await requireRequest(input.requestId, input.userId);
  const db = await requireDb();
  const [proof] = await db.select().from(airtelPaymentProofs).where(eq(airtelPaymentProofs.requestId, input.requestId)).limit(1);
  if (!proof) return null;
  const view = toView(proof);
  try { view.mediaUrl = await storageGetSignedUrl(proof.mediaKey); } catch { view.mediaUrl = null; }
  return view;
}

export function hasReceiptSignature(data: Buffer, contentType: string): boolean {
  if (contentType === "image/jpeg") return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (contentType === "image/png") return data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (contentType === "image/webp") return data.length >= 12 && data.subarray(0, 4).toString() === "RIFF" && data.subarray(8, 12).toString() === "WEBP";
  return false;
}
export function decodeReceipt(dataBase64: string, contentType: string): Buffer {
  if (!(RECEIPT_CONTENT_TYPES as readonly string[]).includes(contentType) || dataBase64.length > Math.ceil(RECEIPT_MAX_BYTES / 3) * 4 || dataBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(dataBase64)) throw new AirtelPaymentError("invalid");
  const data = Buffer.from(dataBase64, "base64");
  if (!data.length || data.length > RECEIPT_MAX_BYTES || data.toString("base64") !== dataBase64 || !hasReceiptSignature(data, contentType)) throw new AirtelPaymentError("invalid");
  return data;
}
function unavailableAssessment(): ReceiptAssessment {
  return { status: "unavailable", issues: ["provider_unavailable"], reference: null, amountXaf: null, transactionAt: null, recipientMatches: false, amountMatches: false, dateMatches: false };
}

export async function submitAirtelProof(input: { userId: number; requestId: string; contentType: string; dataBase64: string }): Promise<ReceiptView> {
  const request = await requireRequest(input.requestId, input.userId);
  if (!request.acceptedAt || !request.quotedCredits || !["quoted", "submitted"].includes(request.status)) throw new AirtelPaymentError("conflict");
  const data = decodeReceipt(input.dataBase64, input.contentType);
  const hash = createHash("sha256").update(data).digest("hex");
  const extension = input.contentType === "image/jpeg" ? "jpg" : input.contentType === "image/png" ? "png" : "webp";
  const proposedKey = `kam-focus/payment-proofs/${input.userId}/${input.requestId}/${randomUUID()}.${extension}`;
  const db = await requireDb();
  let claimed: { token: string | null; cached: Proof | null };
  try {
    claimed = await db.transaction(async tx => {
      const [current] = await tx.select().from(airtelPaymentRequests).where(and(eq(airtelPaymentRequests.id, input.requestId), eq(airtelPaymentRequests.userId, input.userId))).limit(1).for("update");
      if (!current?.acceptedAt || !["quoted", "submitted"].includes(current.status)) throw new AirtelPaymentError("conflict");
      const [previous] = await tx.select().from(airtelPaymentProofs).where(eq(airtelPaymentProofs.requestId, input.requestId)).limit(1).for("update");
      if (previous?.imageHash === hash && previous.state !== "analysing") return { token: null, cached: previous };
      if (previous?.state === "analysing" && previous.lockedUntil && previous.lockedUntil.getTime() > Date.now()) throw new AirtelPaymentError("conflict");
      if (previous && previous.attempts >= RECEIPT_MAX_ATTEMPTS) throw new AirtelPaymentError("rate_limit");
      const [oldHash] = await tx.select().from(airtelReceiptHashes).where(eq(airtelReceiptHashes.imageHash, hash)).limit(1).for("update");
      if (oldHash && oldHash.requestId !== input.requestId) throw new AirtelPaymentError("conflict");
      if (!oldHash) await tx.insert(airtelReceiptHashes).values({ imageHash: hash, requestId: input.requestId });
      const token = randomUUID();
      const now = new Date();
      const values = { mediaKey: proposedKey, contentType: input.contentType, sizeBytes: data.length, imageHash: hash,
        state: "analysing" as const, issues: null, extractedReference: null, extractedAmountXaf: null, transactionAt: null,
        recipientMatches: false, amountMatches: false, dateMatches: false, attempts: (previous?.attempts ?? 0) + 1,
        analysisToken: token, lockedUntil: new Date(now.getTime() + 2 * 60_000), analysedAt: null, updatedAt: now };
      if (previous) await tx.update(airtelPaymentProofs).set(values).where(eq(airtelPaymentProofs.requestId, input.requestId));
      else await tx.insert(airtelPaymentProofs).values({ requestId: input.requestId, ...values });
      await tx.update(airtelPaymentRequests).set({ status: "submitted", submittedAt: now, transactionReference: null, transactionReferenceHash: null }).where(eq(airtelPaymentRequests.id, input.requestId));
      await tx.insert(auditLogs).values({ actorUserId: input.userId, action: "airtel.proof_submitted", targetType: "airtel_payment_request", targetId: input.requestId, metadata: JSON.stringify({ imageHash: hash, sizeBytes: data.length }) });
      return { token, cached: null };
    });
  } catch (error) { if (isDuplicate(error)) throw new AirtelPaymentError("conflict"); throw error; }
  if (claimed.cached) return toView(claimed.cached);
  let assessment = unavailableAssessment();
  let extraction: ReceiptExtraction | null = null;
  try {
    // The caller never receives a PUT URL. Only this validated buffer is stored, once per claimed attempt.
    const stored = await withStorageTimeout(storagePut(proposedKey, data, input.contentType));
    await db.update(airtelPaymentProofs).set({ mediaKey: stored.key }).where(and(eq(airtelPaymentProofs.requestId, input.requestId), eq(airtelPaymentProofs.analysisToken, claimed.token!)));
    extraction = await readReceiptWithVision(data, input.contentType);
    assessment = assessAirtelReceipt(extraction, { amountXaf: request.amountXaf, acceptedAt: request.acceptedAt, now: new Date() });
  } catch { /* No raw provider error, receipt text or retry loop. Preserve the uploaded image for Admin. */ }
  await db.transaction(async tx => {
    const [current] = await tx.select().from(airtelPaymentRequests).where(eq(airtelPaymentRequests.id, input.requestId)).limit(1).for("update");
    const [proof] = await tx.select().from(airtelPaymentProofs).where(eq(airtelPaymentProofs.requestId, input.requestId)).limit(1).for("update");
    if (!current || !proof || proof.analysisToken !== claimed.token || current.status !== "submitted") return;
    if (assessment.status === "review" && assessment.reference) {
      try {
        const digest = createAirtelReferenceDigest(assessment.reference, ENV.phoneIndexSecret);
        const [duplicate] = await tx.select({ id: airtelPaymentRequests.id }).from(airtelPaymentRequests).where(eq(airtelPaymentRequests.transactionReferenceHash, digest)).limit(1);
        if (duplicate && duplicate.id !== current.id) assessment = { ...assessment, status: "mismatch", issues: ["duplicate_reference"] };
        else await tx.update(airtelPaymentRequests).set({ transactionReference: assessment.reference, transactionReferenceHash: digest }).where(eq(airtelPaymentRequests.id, current.id));
      } catch { assessment = unavailableAssessment(); }
    }
    await tx.update(airtelPaymentProofs).set({ state: assessment.status, issues: JSON.stringify(assessment.issues),
      extractedReference: assessment.reference, extractedAmountXaf: Number.isInteger(assessment.amountXaf) ? assessment.amountXaf : null,
      transactionAt: assessment.transactionAt, recipientMatches: assessment.recipientMatches, amountMatches: assessment.amountMatches,
      dateMatches: assessment.dateMatches, lockedUntil: null, analysedAt: new Date(), updatedAt: new Date(),
    }).where(eq(airtelPaymentProofs.requestId, input.requestId));
    await tx.insert(auditLogs).values({ actorUserId: null, action: "airtel.proof_analysed", targetType: "airtel_payment_request", targetId: input.requestId, metadata: JSON.stringify({ state: assessment.status, issues: assessment.issues }) });
  });
  let autoApproved = false;
  let autoApproveReason: string | null = null;
  if (receiptAutoApproveEnabled(ENV.airtelAutoApprove) && extraction && request.quotedCredits) {
    const sent = extraction.transfers.filter((item) => item.direction === "sent");
    const only = sent.length === 1 ? sent[0] : null;
    const tid = parseAirtelTid(only?.reference ?? null);
    const decision = sent.length === 1
      ? decideReceiptAutoApproval({
        legible: extraction.legible,
        confidence: extraction.confidence ?? 0,
        source: extraction.source,
        direction: "sent",
        recipient: only?.recipient ?? null,
        amountXaf: only?.amountXaf ?? null,
        reference: tid?.reference ?? null,
        paidAt: tid?.transactionAt ?? null,
        expectedAmountXaf: request.amountXaf,
        merchantNumber: airtelMerchantNumber(),
        requestStartedAt: request.acceptedAt,
        now: new Date(),
      })
      : { ok: false as const, reason: sent.length > 1 ? "Plusieurs transferts sont visibles." : "Aucun transfert envoyé n’est lisible." };
    if (decision.ok) {
      const granted = await tryAutoCredit({
        operator: "airtel", requestId: input.requestId, userId: input.userId,
        credits: request.quotedCredits, amountXaf: request.amountXaf, reference: decision.reference,
      });
      autoApproved = granted.credited;
      autoApproveReason = granted.credited ? null : granted.reason;
    } else autoApproveReason = decision.reason;
    if (!autoApproved && autoApproveReason) {
      await db.update(airtelPaymentRequests).set({ autoApproveReason }).where(eq(airtelPaymentRequests.id, input.requestId));
    }
  }
  const [finished] = await db.select().from(airtelPaymentProofs).where(eq(airtelPaymentProofs.requestId, input.requestId)).limit(1);
  if (!finished) throw new AirtelPaymentError("configuration");
  return { ...toView(finished), autoApproved, autoApproveReason };
}
function isDuplicate(error: unknown): boolean {
  let candidate: unknown = error;
  for (let depth = 0; candidate && depth < 4; depth += 1) {
    const value = candidate as { code?: unknown; errno?: unknown; cause?: unknown };
    if (value.code === "ER_DUP_ENTRY" || value.errno === 1062) return true;
    candidate = value.cause;
  }
  return false;
}

async function withStorageTimeout<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("receipt_storage_unavailable")), 30_000); })]);
  } finally { if (timer) clearTimeout(timer); }
}
