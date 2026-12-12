/**
 * Fenêtre « Télécharger l’application Kam Focus » proposée aux visiteurs Android du site.
 * Code pur, sans dépendance : testé dans tests/android-app-prompt.test.ts.
 */
export const ANDROID_APK_PATH = "/kamfocus.apk";
export const ANDROID_APK_FILE_NAME = "kamfocus.apk";
export const ANDROID_PROMPT_DISMISSED_KEY = "kamfocus_android_prompt_dismissed_at";
/** « Plus tard » (ou « Télécharger ») masque la fenêtre pendant 24 h. */
export const ANDROID_PROMPT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export function isAndroidUserAgent(userAgent: string | null | undefined): boolean {
  return typeof userAgent === "string" && /android/i.test(userAgent.slice(0, 600));
}

/** Lit l’horodatage enregistré (millisecondes). Une valeur absente ou illisible vaut « jamais refusé ». */
export function parseDismissedAt(raw: string | null | undefined): number | null {
  if (typeof raw !== "string" || !/^\d{1,15}$/.test(raw.trim())) return null;
  const value = Number(raw.trim());
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** Vrai tant que le délai de 24 h depuis le dernier refus n’est pas écoulé (une date future compte comme récente). */
export function isPromptSnoozed(dismissedAt: number | null, now: number): boolean {
  if (dismissedAt === null) return false;
  if (dismissedAt > now) return true;
  return now - dismissedAt < ANDROID_PROMPT_COOLDOWN_MS;
}

export function shouldShowAndroidPrompt(input: {
  userAgent: string | null | undefined;
  standalone: boolean;
  dismissedAt: number | null;
  now: number;
}): boolean {
  if (!isAndroidUserAgent(input.userAgent)) return false;
  if (input.standalone) return false;
  return !isPromptSnoozed(input.dismissedAt, input.now);
}
