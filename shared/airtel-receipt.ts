import { z } from "zod";
import { AIRTEL_RECIPIENT } from "./payments";

export const RECEIPT_MAX_BYTES = 6 * 1024 * 1024;
export const RECEIPT_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const RECEIPT_MAX_ATTEMPTS = 3;
export const RECEIPT_STATES = ["analysing", "review", "mismatch", "unavailable"] as const;
export type ReceiptState = typeof RECEIPT_STATES[number];
export const RECEIPT_ISSUES = ["unreadable", "unsupported_source", "suspected_edit", "no_transfer", "ambiguous", "invalid_reference", "wrong_recipient", "amount_mismatch", "date_before_request", "future_date", "provider_unavailable", "duplicate_reference"] as const;
export type ReceiptIssue = typeof RECEIPT_ISSUES[number];
export const receiptIssueLabels: Record<ReceiptIssue, string> = {
  unreadable: "Le reçu n’est pas assez lisible.",
  unsupported_source: "Choisissez une capture ou une photo du message Airtel original, pas un texte recopié.",
  suspected_edit: "La preuve présente des signes possibles de modification et nécessite un contrôle direct.",
  no_transfer: "Aucun transfert Airtel Money vers un numéro n’a été retrouvé.",
  ambiguous: "Plusieurs transferts correspondent : la preuve doit montrer clairement le bon paiement.",
  invalid_reference: "La référence du transfert ne peut pas être lue avec certitude.",
  wrong_recipient: "Le destinataire n’est pas le numéro Airtel de Kam Focus.",
  amount_mismatch: "Le montant du transfert ne correspond pas au montant choisi.",
  date_before_request: "Ce transfert est antérieur à cet achat.",
  future_date: "La date du transfert est incohérente.",
  provider_unavailable: "La lecture automatique n’a pas abouti. Votre preuve reste disponible pour l’Admin.",
  duplicate_reference: "Ce transfert est déjà associé à un autre achat.",
};
export const receiptStateLabels: Record<ReceiptState, string> = {
  analysing: "Lecture de la preuve…", review: "À confirmer par l’Admin", mismatch: "Informations non concordantes", unavailable: "Contrôle Admin nécessaire",
};

export const receiptExtractionSchema = z.object({
  source: z.enum(["screenshot", "camera_photo", "other", "unknown"]),
  legible: z.boolean(),
  /** 0 to 1. Omitted by older readings; those stay in the admin queue. */
  confidence: z.number().min(0).max(1).optional(),
  tamperingSuspected: z.boolean(),
  generatedTextSuspected: z.boolean(),
  transfers: z.array(z.object({
    reference: z.string().max(64).nullable(),
    amountXaf: z.number().finite().min(0).max(1_000_000).nullable(),
    recipient: z.string().max(32).nullable(),
    direction: z.enum(["sent", "received", "other", "unknown"]),
  }).strict()).max(5),
}).strict();
export type ReceiptExtraction = z.infer<typeof receiptExtractionSchema>;
export type ReceiptAssessment = {
  status: "review" | "mismatch" | "unavailable";
  issues: ReceiptIssue[];
  reference: string | null;
  amountXaf: number | null;
  transactionAt: Date | null;
  recipientMatches: boolean;
  amountMatches: boolean;
  dateMatches: boolean;
};

/** Airtel TID PP/MP uses YYMMDD.HHmm. The phone's screenshot clock is NOT payment time. */
export function parseAirtelTid(reference: string | null): { reference: string; transactionAt: Date } | null {
  if (!reference) return null;
  const normalized = reference.trim().toUpperCase().replace(/\.$/, "");
  const match = /^(PP|MP)(\d{2})(\d{2})(\d{2})\.(\d{2})(\d{2})\.([A-Z0-9]{4,16})$/.exec(normalized);
  if (!match) return null;
  const year = 2000 + Number(match[2]);
  const month = Number(match[3]);
  const day = Number(match[4]);
  const hour = Number(match[5]);
  const minute = Number(match[6]);
  if (month < 1 || month > 12 || hour > 23 || minute > 59) return null;
  const local = new Date(Date.UTC(year, month - 1, day, hour, minute));
  if (local.getUTCFullYear() !== year || local.getUTCMonth() !== month - 1 || local.getUTCDate() !== day) return null;
  return { reference: normalized, transactionAt: new Date(local.getTime() - 60 * 60 * 1000) };
}

function recipientMatches(value: string | null): boolean {
  if (!value || !/^[+\d\s]+$/.test(value)) return false;
  const compact = value.replace(/[+\s]/g, "");
  return compact === AIRTEL_RECIPIENT || compact === `235${AIRTEL_RECIPIENT}`;
}

export function assessAirtelReceipt(raw: unknown, expected: { amountXaf: number; acceptedAt: Date; now: Date }): ReceiptAssessment {
  const parsed = receiptExtractionSchema.safeParse(raw);
  const empty: ReceiptAssessment = { status: "mismatch", issues: [], reference: null, amountXaf: null, transactionAt: null, recipientMatches: false, amountMatches: false, dateMatches: false };
  if (!parsed.success) return { ...empty, status: "unavailable", issues: ["provider_unavailable"] };
  const extraction = parsed.data;
  const issues: ReceiptIssue[] = [];
  if (!extraction.legible) issues.push("unreadable");
  if (extraction.source !== "screenshot" && extraction.source !== "camera_photo") issues.push("unsupported_source");
  if (extraction.tamperingSuspected || extraction.generatedTextSuspected) issues.push("suspected_edit");
  const transfers = extraction.transfers.filter(item => item.direction === "sent");
  if (!transfers.length) return { ...empty, issues: [...issues, "no_transfer"] };
  const candidates = transfers.map(item => {
    const tid = parseAirtelTid(item.reference);
    return { item, tid, recipient: recipientMatches(item.recipient), amount: item.amountXaf === expected.amountXaf,
      date: Boolean(tid && tid.transactionAt.getTime() >= expected.acceptedAt.getTime() - 2 * 60_000 && tid.transactionAt.getTime() <= expected.now.getTime() + 2 * 60_000) };
  });
  const matching = candidates.filter(item => item.tid && item.recipient && item.amount && item.date);
  if (matching.length > 1) return { ...empty, issues: [...issues, "ambiguous"] };
  // Prefer recipient+amount, then the latest readable transfer. Never combine fields across SMS bubbles.
  const chosen = matching[0] ?? candidates.find(item => item.recipient && item.amount) ?? [...candidates].sort((a, b) => (b.tid?.transactionAt.getTime() ?? 0) - (a.tid?.transactionAt.getTime() ?? 0))[0];
  if (!chosen.tid) issues.push("invalid_reference");
  if (!chosen.recipient) issues.push("wrong_recipient");
  if (!chosen.amount) issues.push("amount_mismatch");
  if (chosen.tid && chosen.tid.transactionAt.getTime() < expected.acceptedAt.getTime() - 2 * 60_000) issues.push("date_before_request");
  if (chosen.tid && chosen.tid.transactionAt.getTime() > expected.now.getTime() + 2 * 60_000) issues.push("future_date");
  return { status: issues.length ? "mismatch" : "review", issues: [...new Set(issues)], reference: chosen.tid?.reference ?? null,
    amountXaf: chosen.item.amountXaf, transactionAt: chosen.tid?.transactionAt ?? null,
    recipientMatches: chosen.recipient, amountMatches: chosen.amount, dateMatches: chosen.date };
}

export function isOwnedReceiptKey(userId: number, requestId: string, key: string): boolean {
  const prefix = `kam-focus/payment-proofs/${userId}/${requestId}/`;
  if (!key.startsWith(prefix) || key.length > 512) return false;
  return /^[a-f0-9-]{36}_[a-f0-9]{8}\.(jpg|png|webp)$/.test(key.slice(prefix.length));
}
