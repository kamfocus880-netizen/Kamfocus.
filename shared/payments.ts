import { z } from "zod";

export const AIRTEL_RECIPIENT = "66698848";
/**
 * Historical example only. The live app never pays this number.
 * The merchant number is KAM_FOCUS_MOOV_RECIPIENT.
 */
export const MOOV_RECIPIENT = "30471361";
export const PAYMENT_MIN_XAF = 350;
export const PAYMENT_MAX_XAF = 500_000;
export const AIRTEL_MIN_XAF = PAYMENT_MIN_XAF;
export const AIRTEL_MAX_XAF = PAYMENT_MAX_XAF;
export const MAX_QUOTED_CREDITS = 1_000_000;
export const paymentAmountSchema = z.number().int().min(PAYMENT_MIN_XAF).max(PAYMENT_MAX_XAF);
export const airtelAmountSchema = paymentAmountSchema;
export const moovAmountSchema = paymentAmountSchema;
export const quotedCreditsSchema = z.number().int().min(1).max(MAX_QUOTED_CREDITS);
export const paymentReferenceSchema = z.string().trim().min(6).max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9.-]*[A-Za-z0-9]\.?$/, "Saisissez uniquement la référence de transaction reçue.")
  .transform((value) => value.replace(/\.$/, ""))
  .transform((value) => value.toUpperCase())
  .refine((value) => !/^(?:235)?\d{8}$/.test(value), "Ne saisissez pas un numéro de téléphone.");
export const AIRTEL_REQUEST_STATUSES = ["awaiting_quote", "quoted", "submitted", "approved", "rejected", "cancelled"] as const;
export type AirtelRequestStatus = typeof AIRTEL_REQUEST_STATUSES[number];
export const airtelStatusLabel: Record<AirtelRequestStatus, string> = {
  awaiting_quote: "Tarif demandé", quoted: "Tarif proposé", submitted: "Paiement à vérifier",
  approved: "Crédits ajoutés", rejected: "Demande refusée", cancelled: "Demande annulée",
};

export const MOOV_REQUEST_STATUSES = ["initiated", "submitted", "approved", "rejected"] as const;
export type MoovRequestStatus = typeof MOOV_REQUEST_STATUSES[number];
export const moovStatusLabel: Record<MoovRequestStatus, string> = {
  initiated: "USSD lancé · paiement à confirmer",
  submitted: "Paiement à vérifier",
  approved: "Crédits ajoutés",
  rejected: "Demande refusée",
};

export function parsePaymentAmount(text: string): number {
  if (!/^\d{1,6}$/.test(text.trim())) throw new Error("Saisissez un montant entier en FCFA, sans espace ni virgule.");
  return paymentAmountSchema.parse(Number(text.trim()));
}

export function parseAirtelAmount(text: string): number {
  return parsePaymentAmount(text);
}

export function parseMoovAmount(text: string): number {
  return parsePaymentAmount(text);
}

export function buildAirtelUssd(amountXaf: number): string {
  const amount = airtelAmountSchema.parse(amountXaf);
  return `*436*3*1*1*${AIRTEL_RECIPIENT}*${amount}*1*1#`;
}

export function buildAirtelDialUri(amountXaf: number): string {
  return `tel:${encodeURIComponent(buildAirtelUssd(amountXaf))}`;
}

/**
 * Normalises a Moov Money merchant/recipient number from configuration. Returns null when the
 * value is not a plain number, so a typo can never inject `*`, `#` or other USSD characters.
 */
export function normalizeMoovRecipient(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  let digits = value.trim().replace(/[\s.-]/g, "");
  if (/^(?:\+235|00235)\d{8,}$/.test(digits)) digits = digits.replace(/^(?:\+235|00235)/, "");
  return /^\d{4,12}$/.test(digits) ? digits : null;
}

export function buildMoovUssd(amountXaf: number, recipient: string = MOOV_RECIPIENT): string {
  const amount = moovAmountSchema.parse(amountXaf);
  const number = normalizeMoovRecipient(recipient);
  if (!number) throw new Error("Numéro de destinataire Moov invalide.");
  return `*800*1*${number}*${amount}#`;
}

export function buildMoovDialUri(amountXaf: number, recipient: string = MOOV_RECIPIENT): string {
  return `tel:${encodeURIComponent(buildMoovUssd(amountXaf, recipient))}`;
}

/** Live Moov switch. An empty or invalid merchant number hides the payment instead of using a built-in number. */
export function resolveMoovAvailability(enabledFlag: boolean, recipientRaw: string | null | undefined): {
  enabled: boolean;
  recipient: string | null;
  reason: string | null;
} {
  if (!enabledFlag) {
    return {
      enabled: false,
      recipient: null,
      reason: "KAM_FOCUS_MOOV_ENABLED=false : les paiements Moov Money sont désactivés.",
    };
  }
  const raw = (recipientRaw ?? "").trim();
  if (!raw) {
    return {
      enabled: false,
      recipient: null,
      reason: "KAM_FOCUS_MOOV_RECIPIENT manquant : mettez votre propre numéro Moov marchand. Le paiement Moov reste masqué tant que ce numéro n’est pas défini.",
    };
  }
  const recipient = normalizeMoovRecipient(raw);
  if (!recipient) {
    return {
      enabled: false,
      recipient: null,
      reason: "KAM_FOCUS_MOOV_RECIPIENT n’est pas un numéro Moov valide (4 à 12 chiffres). Le paiement Moov est désactivé.",
    };
  }
  return { enabled: true, recipient, reason: null };
}
