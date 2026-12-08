import { EmailSignInError } from "./email-sign-in";

/** Supabase "Email OTP length" is set to 8 for Kam Focus (Supabase allows 6 to 10). Texts show 8 digits. */
export const EMAIL_OTP_LENGTH = 8;
/** Validation stays tolerant: any code from 6 to 10 digits is accepted and checked by Supabase. */
export const EMAIL_OTP_MIN_LENGTH = 6;
export const EMAIL_OTP_MAX_LENGTH = 10;
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;
export const PASSWORD_SETUP_STORAGE_KEY = "kam_focus_password_setup";
export type AccountCodePurpose = "signup" | "recovery";
export type PasswordSetup = { email: string; purpose: AccountCodePurpose };
type AccountAuthErrorKind = "invalid_credentials" | "email_unverified" | "invalid_code" | "weak_password" | "setup_expired" | "network" | "rate_limited" | "unavailable" | "identity_conflict" | "session_exchange" | "configuration";

export class AccountAuthError extends Error {
  constructor(readonly kind: AccountAuthErrorKind) {
    super(kind);
    this.name = "AccountAuthError";
  }
}

export function isEmailOtp(value: string): boolean {
  return /^\d{6,10}$/.test(value);
}

export function validateNewPassword(password: string, confirmation: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) return `Choisissez un mot de passe d’au moins ${PASSWORD_MIN_LENGTH} caractères.`;
  if (password.length > PASSWORD_MAX_LENGTH) return `Le mot de passe ne doit pas dépasser ${PASSWORD_MAX_LENGTH} caractères.`;
  if (password.trim().length === 0) return "Le mot de passe ne peut pas être composé uniquement d’espaces.";
  if (password !== confirmation) return "Les deux mots de passe ne sont pas identiques.";
  return null;
}

export function classifyAccountAuthError(value: unknown): AccountAuthError {
  if (value instanceof AccountAuthError) return value;
  if (value instanceof EmailSignInError) {
    if (value.kind === "rate_limited") return new AccountAuthError("rate_limited");
    if (value.kind === "network") return new AccountAuthError("network");
  }
  const error = value && typeof value === "object" ? value as { code?: unknown; status?: unknown; name?: unknown; message?: unknown; data?: unknown } : {};
  const data = error.data && typeof error.data === "object" ? error.data as { code?: unknown } : {};
  const serverCode = typeof data.code === "string" ? data.code : typeof error.code === "string" ? error.code : undefined;
  if (error.message === "email_unverified" || error.code === "email_not_confirmed") return new AccountAuthError("email_unverified");
  if (error.message === "email_session_missing" || error.code === "session_not_found") return new AccountAuthError("setup_expired");
  if (error.status === 429 || error.code === "over_request_rate_limit") return new AccountAuthError("rate_limited");
  if (error.code === "invalid_credentials") return new AccountAuthError("invalid_credentials");
  if (error.code === "otp_expired" || error.code === "otp_disabled" || error.code === "validation_failed") return new AccountAuthError("invalid_code");
  if (error.code === "weak_password") return new AccountAuthError("weak_password");
  if (error.code === "session_not_found" || error.code === "bad_jwt" || error.code === "refresh_token_not_found") return new AccountAuthError("setup_expired");
  if (serverCode === "CONFLICT" || error.message === "Cette identité ne peut pas être liée au compte existant. Contactez l’administration.") {
    return new AccountAuthError("identity_conflict");
  }
  if (serverCode === "PRECONDITION_FAILED" || error.message === "La connexion par courriel n’est pas disponible pour le moment.") {
    return new AccountAuthError("configuration");
  }
  if (serverCode === "UNAUTHORIZED" || error.message === "La preuve de connexion par courriel est invalide ou non confirmée.") {
    return new AccountAuthError("session_exchange");
  }
  if (serverCode === "SERVICE_UNAVAILABLE" || error.status === 503 || error.message === "La vérification de connexion est temporairement indisponible. Réessayez plus tard.") {
    return new AccountAuthError("unavailable");
  }
  if (error.name === "AuthRetryableFetchError" || error.name === "TypeError" || error.status === 0) return new AccountAuthError("network");
  return new AccountAuthError("unavailable");
}

function operatorDetail(value: unknown): string | null {
  const error = value && typeof value === "object" ? value as { message?: unknown } : {};
  const message = typeof error.message === "string" ? error.message.trim() : "";
  if (!message || message.length > 280) return null;
  if (/password|bearer |postgres:\/\//i.test(message)) return null;
  if (/\bsecret\b/i.test(message)) return null;
  if (!/(EXPO_PUBLIC_|DATABASE_URL|GEMINI_API_KEY|HF_TOKEN|HUGGINGFACE_API_KEY|SUPABASE_|KAM_FOCUS_|JWT_SECRET|NOTIFICATION_)/.test(message)) return null;
  return message;
}

export function accountAuthErrorMessage(value: unknown): string {
  const error = classifyAccountAuthError(value);
  const detail = operatorDetail(value);
  const base = accountAuthErrorText(error.kind);
  if (detail && (error.kind === "configuration" || error.kind === "unavailable") && !base.includes(detail)) {
    return `${base} ${detail}`;
  }
  return base;
}

function accountAuthErrorText(kind: AccountAuthErrorKind): string {
  switch (kind) {
    case "invalid_credentials": return "L’adresse e-mail ou le mot de passe est incorrect. Si votre compte utilisait un lien, choisissez « Mot de passe oublié » pour définir votre mot de passe par code.";
    case "email_unverified": return "Votre adresse e-mail doit être confirmée. Choisissez « Créer un compte » et vérifiez le code reçu.";
    case "invalid_code": return "Ce code est incorrect, expiré ou déjà utilisé. Saisissez uniquement le code du courriel le plus récent.";
    case "weak_password": return "Ce mot de passe ne respecte pas les règles de sécurité. Choisissez un mot de passe plus long et difficile à deviner.";
    case "setup_expired": return "La vérification a expiré. Revenez à la saisie de l’e-mail et demandez un nouveau code.";
    case "network": return "La connexion a été interrompue. Vérifiez votre accès Internet puis réessayez, sans renvoyer de code.";
    case "rate_limited": return "Trop de tentatives rapprochées. Patientez avant de réessayer; vos données sont conservées.";
    case "identity_conflict": return "Cette adresse e-mail est déjà associée à une identité différente. Ne créez pas un nouveau compte; contactez l’assistance pour rétablir l’accès sans modifier vos données.";
    case "session_exchange": return "Le fournisseur a accepté la connexion, mais Kam Focus n’a pas pu confirmer la session. Réessayez sans créer un autre compte; vos données sont conservées.";
    case "configuration": return "Le service de connexion n’est pas correctement configuré. Réessayez plus tard ou contactez l’assistance; vos données ne sont pas supprimées.";
    case "unavailable": return "Le service de connexion est temporairement indisponible. Réessayez dans un instant; vos données sont conservées.";
    default: return "La connexion n’a pas pu être terminée. Réessayez dans un instant; votre compte et vos données sont conservés.";
  }
}
