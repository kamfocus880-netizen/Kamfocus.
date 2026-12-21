/**
 * Fenêtre « Télécharger l’application Kam Focus » proposée aux visiteurs Android du site.
 * Code pur, sans dépendance : testé dans tests/android-app-prompt.test.ts.
 *
 * Depuis la v1.0.25 : la suggestion s’affiche à CHAQUE ouverture (ou rechargement) du site dans un navigateur Android,
 * pour les visiteurs comme pour les comptes connectés. « Plus tard » ou « Télécharger » la ferme seulement pour la
 * visite en cours (état React en mémoire) : rien n’est enregistré dans localStorage, donc rouvrir le site la remontre.
 */
export const ANDROID_APK_PATH = "/kamfocus.apk";
export const ANDROID_APK_FILE_NAME = "kamfocus.apk";
/** Version de l’APK proposé par la suggestion (identique à app.config.ts et shared/app-update.ts). */
export const ANDROID_APK_VERSION = "1.0.25";
export const ANDROID_APK_VERSION_CODE = 10025;
/** Ancienne clé (délai de 24 h après « Plus tard ») : supprimée à l’ouverture pour les visiteurs qui l’avaient. */
export const ANDROID_PROMPT_LEGACY_DISMISSED_KEY = "kamfocus_android_prompt_dismissed_at";

export function isAndroidUserAgent(userAgent: string | null | undefined): boolean {
  return typeof userAgent === "string" && /android/i.test(userAgent.slice(0, 600));
}

/**
 * Vrai à chaque chargement du site pour un navigateur Android (jamais dans l’application installée / PWA,
 * ni sur iPhone ou ordinateur). Aucun délai ni refus enregistré n’entre en compte.
 * dismissedThisVisit : « Plus tard » / « Télécharger » pendant CETTE visite seulement (état en mémoire).
 */
export function shouldShowAndroidPrompt(input: {
  userAgent: string | null | undefined;
  standalone: boolean;
  dismissedThisVisit?: boolean;
}): boolean {
  if (!isAndroidUserAgent(input.userAgent)) return false;
  if (input.standalone) return false;
  return input.dismissedThisVisit !== true;
}
