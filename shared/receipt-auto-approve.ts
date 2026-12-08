import { paymentReferenceSchema, normalizeMoovRecipient } from "./payments";

/** A clearly readable receipt can credit immediately. The owner accepts that a fake screenshot may pass. */
export const AUTO_APPROVE_MIN_CONFIDENCE = 0.85;
export const AUTO_APPROVE_MAX_AGE_MS = 48 * 60 * 60 * 1000;
export const AUTO_APPROVE_CLOCK_SKEW_MS = 15 * 60 * 1000;
export const DEFAULT_AUTO_APPROVE_DAILY_CAP = 5;

export type ReceiptAutoDecision =
  | { ok: true; reference: string; amountXaf: number; paidAt: Date }
  | { ok: false; reason: string };

export function merchantDigits(value: string | null | undefined): string | null {
  return normalizeMoovRecipient(value);
}

export function sameMerchant(seen: string | null | undefined, configured: string | null | undefined): boolean {
  const left = merchantDigits(seen);
  const right = merchantDigits(configured);
  if (!left || !right) return false;
  return left === right || left === `235${right}` || right === `235${left}`;
}

export function decideReceiptAutoApproval(input: {
  legible: boolean;
  confidence: number;
  source: string;
  direction: string;
  recipient: string | null;
  amountXaf: number | null;
  reference: string | null;
  paidAt: Date | null;
  expectedAmountXaf: number;
  merchantNumber: string;
  requestStartedAt: Date;
  now: Date;
}): ReceiptAutoDecision {
  if (!input.legible || input.confidence < AUTO_APPROVE_MIN_CONFIDENCE) {
    return { ok: false, reason: "Le reçu n’est pas assez net pour un crédit immédiat." };
  }
  if (input.source !== "screenshot" && input.source !== "camera_photo") {
    return { ok: false, reason: "La preuve n’est pas une capture ou une photo du reçu." };
  }
  if (input.direction !== "sent") {
    return { ok: false, reason: "Le reçu ne montre pas un transfert envoyé." };
  }
  const reference = paymentReferenceSchema.safeParse(input.reference ?? "");
  if (!reference.success) return { ok: false, reason: "La référence du transfert n’est pas lisible." };
  if (!sameMerchant(input.recipient, input.merchantNumber)) {
    return { ok: false, reason: "Le destinataire lu ne correspond pas au numéro marchand configuré." };
  }
  const amountXaf = input.amountXaf;
  if (!Number.isInteger(amountXaf) || amountXaf === null || amountXaf < input.expectedAmountXaf) {
    return { ok: false, reason: "Le montant lu est inférieur au montant demandé." };
  }
  if (!input.paidAt || Number.isNaN(input.paidAt.getTime())) {
    return { ok: false, reason: "La date du transfert n’est pas lisible." };
  }
  if (input.paidAt.getTime() < input.requestStartedAt.getTime() - AUTO_APPROVE_CLOCK_SKEW_MS) {
    return { ok: false, reason: "Ce transfert est antérieur à la demande." };
  }
  if (input.paidAt.getTime() > input.now.getTime() + AUTO_APPROVE_CLOCK_SKEW_MS) {
    return { ok: false, reason: "La date du transfert est dans le futur." };
  }
  if (input.now.getTime() - input.paidAt.getTime() > AUTO_APPROVE_MAX_AGE_MS) {
    return { ok: false, reason: "Ce transfert a plus de 48 heures." };
  }
  return { ok: true, reference: reference.data, amountXaf, paidAt: input.paidAt };
}

export function autoApproveDailyCap(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_AUTO_APPROVE_DAILY_CAP;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 100) return DEFAULT_AUTO_APPROVE_DAILY_CAP;
  return value;
}
