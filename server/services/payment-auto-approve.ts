import { createHash } from "node:crypto";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { AIRTEL_RECIPIENT } from "../../shared/payments";
import { autoApproveDailyCap } from "../../shared/receipt-auto-approve";
import { airtelPaymentRequests, auditLogs, cryptoPaymentRequests, moovPaymentRequests, paymentReferenceClaims, transactions, wallets } from "../../drizzle/schema";
import { ENV } from "../_core/env";
import { getDb } from "../db";
import { notifyCreditReceived } from "./notifications";

type AutoCreditResult = { credited: true } | { credited: false; reason: string };

const AUTO_ACTIONS = ["airtel.payment_auto_approved", "moov.payment_auto_approved", "crypto.payment_auto_approved"] as const;

export function referenceClaimKey(reference: string): string {
  return createHash("sha256").update(reference.trim().toUpperCase(), "utf8").digest("hex");
}

export function airtelMerchantNumber(): string {
  const configured = ENV.airtelRecipient?.trim() ?? "";
  return configured || AIRTEL_RECIPIENT;
}

/** Default on when Gemini can read a receipt, unless the flag is explicitly false. */
export function receiptAutoApproveEnabled(flag: string | undefined): boolean {
  if (!ENV.geminiApiKey?.trim()) return false;
  return (flag ?? "").trim().toLowerCase() !== "false";
}

function dayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export async function tryAutoCredit(input: {
  operator: "airtel" | "moov";
  requestId: string;
  userId: number;
  credits: number;
  amountXaf: number;
  reference: string;
}): Promise<{ credited: true } | { credited: false; reason: string }> {
  const cap = autoApproveDailyCap(ENV.autoApproveDailyCap);
  const db = await getDb();
  if (!db) return { credited: false, reason: "La base de données n’est pas disponible pour créditer automatiquement." };
  const key = referenceClaimKey(input.reference);
  try {
    const result = await db.transaction(async (tx): Promise<AutoCreditResult> => {
      const table = input.operator === "airtel" ? airtelPaymentRequests : moovPaymentRequests;
      const [request] = await tx.select().from(table).where(eq(table.id, input.requestId)).limit(1).for("update");
      if (!request || request.userId !== input.userId) return { credited: false, reason: "La demande est introuvable." };
      if (request.status === "approved") return { credited: false, reason: "Cette demande est déjà créditée." };
      if (request.status === "rejected") return { credited: false, reason: "Cette demande a été refusée." };
      const [usedToday] = await tx.select({ value: sql<number>`count(*)` }).from(auditLogs).where(and(
        eq(auditLogs.actorUserId, input.userId),
        inArray(auditLogs.action, [...AUTO_ACTIONS]),
        gte(auditLogs.createdAt, dayStart(new Date())),
      ));
      if (Number(usedToday?.value ?? 0) >= cap) {
        return { credited: false, reason: `Limite de ${cap} crédits automatiques par jour atteinte.` };
      }
      const [airtelHit] = await tx.select({ id: airtelPaymentRequests.id }).from(airtelPaymentRequests)
        .where(eq(airtelPaymentRequests.transactionReference, input.reference)).limit(1);
      const [moovHit] = await tx.select({ id: moovPaymentRequests.id }).from(moovPaymentRequests)
        .where(eq(moovPaymentRequests.transactionReference, input.reference)).limit(1);
      if ((airtelHit && airtelHit.id !== input.requestId) || (moovHit && moovHit.id !== input.requestId)) {
        return { credited: false, reason: "Cette référence a déjà servi pour un autre achat." };
      }
      await tx.insert(paymentReferenceClaims).values({
        referenceKey: key, operator: input.operator, requestId: input.requestId, userId: input.userId,
      });
      await tx.insert(wallets).values({ userId: input.userId, balanceCredits: 0 }).onConflictDoNothing({ target: wallets.userId });
      const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, input.userId)).limit(1).for("update");
      if (!wallet) return { credited: false, reason: "Le portefeuille est introuvable." };
      const idempotencyKey = `${input.operator}:${input.requestId}`;
      const [existingLedger] = await tx.select().from(transactions).where(eq(transactions.idempotencyKey, idempotencyKey)).limit(1);
      if (!existingLedger) {
        const next = wallet.balanceCredits + input.credits;
        if (!Number.isSafeInteger(next) || next > 2_147_483_647) return { credited: false, reason: "Le solde dépasserait la limite." };
        await tx.update(wallets).set({ balanceCredits: next }).where(eq(wallets.userId, input.userId));
        await tx.insert(transactions).values({
          userId: input.userId, kind: "credit", amountCredits: input.credits, idempotencyKey,
          referenceId: input.requestId,
          metadata: JSON.stringify({ provider: input.operator, autoApproved: true, reference: input.reference, amountXaf: input.amountXaf }),
        });
      }
      const now = new Date();
      await tx.update(table).set({
        status: "approved",
        transactionReference: input.reference,
        transactionReferenceHash: key,
        autoApproved: true,
        autoApproveReason: null,
        reviewedAt: now,
        ...(input.operator === "moov" ? { submittedAt: now } : {}),
      }).where(eq(table.id, input.requestId));
      await tx.insert(auditLogs).values({
        actorUserId: input.userId,
        action: `${input.operator}.payment_auto_approved`,
        targetType: `${input.operator}_payment_request`,
        targetId: input.requestId,
        metadata: JSON.stringify({ amountXaf: input.amountXaf, credits: input.credits, reference: input.reference }),
      });
      return { credited: true };
    });
    if (result.credited) notifyCreditReceived({ userId: input.userId, credits: input.credits, requestId: input.requestId, source: input.operator, automatic: true });
    return result;
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "23505" || code === "ER_DUP_ENTRY") return { credited: false, reason: "Cette référence a déjà servi pour un autre achat." };
    return { credited: false, reason: "Le crédit automatique n’a pas pu être enregistré. La demande reste pour l’Admin." };
  }
}

export async function tryAutoCreditCrypto(input: {
  requestId: string;
  userId: number;
  credits: number;
  transactionHash: string;
}): Promise<{ credited: true } | { credited: false; reason: string }> {
  const cap = autoApproveDailyCap(ENV.autoApproveDailyCap);
  const db = await getDb();
  if (!db) return { credited: false, reason: "La base de données n’est pas disponible pour créditer automatiquement." };
  try {
    const result = await db.transaction(async (tx): Promise<AutoCreditResult> => {
      const [request] = await tx.select().from(cryptoPaymentRequests).where(eq(cryptoPaymentRequests.id, input.requestId)).limit(1).for("update");
      if (!request || request.userId !== input.userId) return { credited: false, reason: "La demande est introuvable." };
      if (request.status === "approved") return { credited: false, reason: "Cette demande est déjà créditée." };
      if (request.transactionHash && request.transactionHash !== input.transactionHash) {
        return { credited: false, reason: "Le TxID ne correspond pas à la demande." };
      }
      const [usedToday] = await tx.select({ value: sql<number>`count(*)` }).from(auditLogs).where(and(
        eq(auditLogs.actorUserId, input.userId),
        inArray(auditLogs.action, [...AUTO_ACTIONS]),
        gte(auditLogs.createdAt, dayStart(new Date())),
      ));
      if (Number(usedToday?.value ?? 0) >= cap) {
        return { credited: false, reason: `Limite de ${cap} crédits automatiques par jour atteinte.` };
      }
      const [other] = await tx.select({ id: cryptoPaymentRequests.id }).from(cryptoPaymentRequests)
        .where(eq(cryptoPaymentRequests.transactionHash, input.transactionHash)).limit(1);
      if (other && other.id !== input.requestId) return { credited: false, reason: "Ce TxID a déjà servi pour un autre achat." };
      const idempotencyKey = `crypto:${input.requestId}`;
      await tx.insert(wallets).values({ userId: input.userId, balanceCredits: 0 }).onConflictDoNothing({ target: wallets.userId });
      const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, input.userId)).limit(1).for("update");
      if (!wallet) return { credited: false, reason: "Le portefeuille est introuvable." };
      const [existingLedger] = await tx.select().from(transactions).where(eq(transactions.idempotencyKey, idempotencyKey)).limit(1);
      if (!existingLedger) {
        const next = wallet.balanceCredits + input.credits;
        if (!Number.isSafeInteger(next) || next > 2_147_483_647) return { credited: false, reason: "Le solde dépasserait la limite." };
        await tx.update(wallets).set({ balanceCredits: next }).where(eq(wallets.userId, input.userId));
        await tx.insert(transactions).values({
          userId: input.userId, kind: "credit", amountCredits: input.credits, idempotencyKey, referenceId: input.requestId,
          metadata: JSON.stringify({ provider: "crypto_usdt", autoApproved: true, transactionHash: input.transactionHash }),
        });
      }
      await tx.update(cryptoPaymentRequests).set({
        status: "approved", transactionHash: input.transactionHash, autoApproved: true, autoApproveReason: null,
        chainStatus: "matched", reviewedAt: new Date(),
      }).where(eq(cryptoPaymentRequests.id, input.requestId));
      await tx.insert(auditLogs).values({
        actorUserId: input.userId, action: "crypto.payment_auto_approved", targetType: "crypto_payment_request", targetId: input.requestId,
        metadata: JSON.stringify({ credits: input.credits, transactionHash: input.transactionHash }),
      });
      return { credited: true };
    });
    if (result.credited) notifyCreditReceived({ userId: input.userId, credits: input.credits, requestId: input.requestId, source: "crypto", automatic: true });
    return result;
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "23505" || code === "ER_DUP_ENTRY") return { credited: false, reason: "Ce TxID a déjà servi pour un autre achat." };
    return { credited: false, reason: "Le crédit automatique n’a pas pu être enregistré. La demande reste pour l’Admin." };
  }
}

export async function reverseAutoCredit(input: {
  operator: "airtel" | "moov" | "crypto";
  requestId: string;
  adminUserId: number;
}): Promise<{ reversed: true; debited: number } | { reversed: false; reason: string }> {
  const db = await getDb();
  if (!db) return { reversed: false, reason: "La base de données n’est pas disponible." };
  return db.transaction(async (tx) => {
    const table = input.operator === "airtel" ? airtelPaymentRequests : input.operator === "moov" ? moovPaymentRequests : cryptoPaymentRequests;
    const [request] = await tx.select().from(table).where(eq(table.id, input.requestId)).limit(1).for("update");
    if (!request) return { reversed: false, reason: "Demande introuvable." };
    if (!request.autoApproved || request.status !== "approved") return { reversed: false, reason: "Seuls les crédits automatiques encore actifs peuvent être annulés." };
    const credits = request.quotedCredits ?? 0;
    const idempotencyKey = `reverse:${input.operator}:${input.requestId}`;
    const [already] = await tx.select({ id: transactions.id }).from(transactions).where(eq(transactions.idempotencyKey, idempotencyKey)).limit(1);
    if (already) return { reversed: false, reason: "Cette annulation est déjà enregistrée." };
    const [wallet] = await tx.select().from(wallets).where(eq(wallets.userId, request.userId)).limit(1).for("update");
    if (!wallet || wallet.balanceCredits < credits) return { reversed: false, reason: "Le solde est trop bas pour retirer ces crédits." };
    await tx.update(wallets).set({ balanceCredits: wallet.balanceCredits - credits }).where(eq(wallets.userId, request.userId));
    await tx.insert(transactions).values({
      userId: request.userId, kind: "debit", amountCredits: -credits, idempotencyKey, referenceId: input.requestId,
      metadata: JSON.stringify({ provider: input.operator, reversedAutoApproval: true, adminUserId: input.adminUserId }),
    });
    await tx.update(table).set({ status: "rejected", autoApproveReason: "Crédit automatique annulé par l’Admin.", reviewedByUserId: input.adminUserId, reviewedAt: new Date() })
      .where(eq(table.id, input.requestId));
    await tx.insert(auditLogs).values({
      actorUserId: input.adminUserId, action: `${input.operator}.payment_auto_reversed`,
      targetType: `${input.operator}_payment_request`, targetId: input.requestId,
      metadata: JSON.stringify({ credits, userId: request.userId }),
    });
    return { reversed: true, debited: credits };
  });
}
