import { z } from "zod";

export const SIMPLE_SIGNUP_LOGIN_METHOD = "phone-simple";
export const EMAIL_REMINDER_DELAY_DAYS = 3;
export const EMAIL_REMINDER_SECOND_DELAY_DAYS = 7;
export const EMAIL_REMINDER_DELAY_MS = EMAIL_REMINDER_DELAY_DAYS * 24 * 60 * 60 * 1000;

export function normalizeFullName(raw: string): string {
  return String(raw ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizePhoneNumber(raw: string): string | null {
  const cleaned = String(raw ?? "").trim().replace(/[\s().-]+/g, "");
  if (!cleaned) return null;
  const hasPlus = cleaned.startsWith("+");
  const digits = hasPlus ? cleaned.slice(1) : cleaned;
  if (!/^\d{6,15}$/.test(digits)) return null;
  return hasPlus ? `+${digits}` : digits;
}

export const simpleSignupSchema = z.object({
  fullName: z.string().trim().min(2, "Saisissez votre nom complet (au moins 2 caractères).").max(80, "Le nom complet est trop long."),
  phone: z.string().trim().min(6, "Saisissez un numéro de téléphone valide.").max(32, "Le numéro de téléphone est trop long."),
}).strict();

export type SimpleSignupInput = z.infer<typeof simpleSignupSchema>;

export function shouldShowEmailReminderBanner(
  createdAt: Date | string | null | undefined,
  hasConfirmedEmail: boolean,
  now = Date.now(),
): boolean {
  if (hasConfirmedEmail || !createdAt) return false;
  const ts = createdAt instanceof Date ? createdAt.getTime() : Date.parse(createdAt);
  if (!Number.isFinite(ts)) return false;
  return now - ts >= EMAIL_REMINDER_DELAY_MS;
}
