/**
 * Suggestion « Créez des photos gratuitement » affichée une fois par ouverture de l’application.
 * Code pur (sans React) pour pouvoir le tester.
 *
 * Gratuité : les photos (création, amélioration, fusion) ne réservent aucun crédit
 * (server/routers.ts media.createImage / media.editPhoto → createJob sans creditCost ; docs/pricing.md
 * « Photos : gratuites »). Un compte connecté est toutefois nécessaire pour générer.
 */

/** Clé de session (sessionStorage sur le web) : la suggestion a déjà été montrée pendant cette ouverture. */
export const PHOTO_SUGGESTION_SESSION_KEY = "kam-focus.photo-suggestion.shown.v1";
/** Intention gardée pour les visiteurs : après inscription / connexion, ouvrir le générateur de photos. */
export const PHOTO_SUGGESTION_NEXT_KEY = "kam-focus.photo-suggestion.next.v1";
export const PHOTO_GENERATOR_PATH = "/(tabs)/photos";


/** Écrans où la suggestion ne doit jamais apparaître : connexion, Admin, retour d’authentification, pages légales. */
const EXCLUDED_PREFIXES = ["/login", "/admin", "/auth", "/privacy", "/terms", "/data-deletion"];

export function isPhotoSuggestionExcludedPath(pathname: string | null | undefined): boolean {
  if (!pathname) return true;
  const path = pathname.split("?")[0].split("#")[0].replace(/\/+$/, "") || "/";
  return EXCLUDED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

export type PhotoSuggestionInput = {
  pathname: string | null | undefined;
  /** Vérification de la session terminée (évite un affichage pendant le chargement). */
  authReady: boolean;
  signedIn: boolean;
  /** Règles d’accueil (« J’ai compris et j’accepte ») acceptées sur cet appareil ; null = pas encore lu. */
  rulesAccepted: boolean | null;
  shownThisSession: boolean;
};

/**
 * - Une seule fois par ouverture (shownThisSession).
 * - Jamais sur connexion / Admin / pages légales.
 * - Jamais tant que la fenêtre des règles (acceptation) est affichée ou pas encore lue, pour un membre connecté.
 * - Les visiteurs (non connectés) ne voient que la connexion, donc pas la suggestion ; s’ils touchent « Essayer »
 *   (cas où un écran public l’afficherait), ils passent par l’inscription puis le générateur.
 */
export function shouldShowPhotoSuggestion(input: PhotoSuggestionInput): boolean {
  if (input.shownThisSession) return false;
  if (!input.authReady) return false;
  if (isPhotoSuggestionExcludedPath(input.pathname)) return false;
  if (!input.signedIn) return false;
  if (input.rulesAccepted !== true) return false;
  return true;
}

/** Destination du bouton « Essayer ». */
export function photoSuggestionTryTarget(signedIn: boolean): { path: string; rememberNext: boolean } {
  return signedIn ? { path: PHOTO_GENERATOR_PATH, rememberNext: false } : { path: "/login?mode=signup", rememberNext: true };
}
