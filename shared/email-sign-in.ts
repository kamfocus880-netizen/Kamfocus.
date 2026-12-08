export const EMAIL_RESEND_DELAY_SECONDS = 60;
export const EMAIL_RESEND_STORAGE_KEY = "kam_focus_email_resend_at";

export type EmailSignInErrorKind = "rate_limited" | "network" | "unavailable";

export class EmailSignInError extends Error {
  constructor(readonly kind: EmailSignInErrorKind, readonly retryAfterSeconds = 0) {
    super(kind);
    this.name = "EmailSignInError";
  }
}

export function emailResendSeconds(value: string | null, now = Date.now()): number {
  const deadline = Number(value);
  if (!Number.isFinite(deadline) || deadline <= now) return 0;
  // This value only controls the UI; Supabase still enforces its own limits.
  return Math.min(3600, Math.ceil((deadline - now) / 1000));
}

export function classifyEmailSendError(value: unknown): EmailSignInError {
  const error = value && typeof value === "object"
    ? value as { code?: unknown; status?: unknown; name?: unknown; message?: unknown }
    : {};
  if (error.status === 429 || error.code === "over_email_send_rate_limit" || error.code === "over_request_rate_limit") {
    const match = typeof error.message === "string" ? /after (\d+) seconds/i.exec(error.message) : null;
    const seconds = match ? Math.max(1, Math.min(3600, Number(match[1]))) : EMAIL_RESEND_DELAY_SECONDS;
    return new EmailSignInError("rate_limited", seconds);
  }
  if (error.name === "AuthRetryableFetchError" || error.name === "TypeError" || error.status === 0) {
    return new EmailSignInError("network");
  }
  return new EmailSignInError("unavailable");
}

export function emailSendErrorMessage(error: unknown): string {
  if (error instanceof EmailSignInError) {
    if (error.kind === "rate_limited") return "Une demande vient déjà d’être faite. Attendez la fin du compte à rebours, puis ouvrez seulement le courriel le plus récent.";
    if (error.kind === "network") return "La demande n’a pas atteint le service. Vérifiez votre accès Internet, puis réessayez.";
  }
  return "L’envoi du courriel est momentanément indisponible. Réessayez plus tard. Votre compte et vos données sont conservés.";
}

/** Decode expiry only to schedule refresh, never to trust an identity or role. */
export function accessTokenNeedsRefresh(token: string, now = Date.now()): boolean {
  try {
    const payload = token.split(".")[1];
    if (!payload) return true;
    const json = globalThis.atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const claims: unknown = JSON.parse(json);
    if (!claims || typeof claims !== "object") return true;
    const expiry = (claims as { exp?: unknown }).exp;
    return typeof expiry !== "number" || !Number.isFinite(expiry) || expiry * 1000 <= now + 30_000;
  } catch {
    return true;
  }
}
