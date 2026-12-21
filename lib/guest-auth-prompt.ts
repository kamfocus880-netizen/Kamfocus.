
/**
 * Invitation automatique des visiteurs (non connectés) à se connecter ou créer un compte,
 * une seule fois par session de navigation, après un moment de visite. Code testable sans React.
 */

/** Clé de session (sessionStorage sur le web) : l’invitation a déjà été montrée pendant cette session. */
export const GUEST_AUTH_PROMPT_SESSION_KEY = "kam-focus.guest-auth-prompt.shown.v1";
/** Délai de navigation avant l’ouverture automatique. */
export const GUEST_AUTH_PROMPT_DELAY_MS = 60_000;

/** Écrans où l’invitation automatique ne doit jamais s’ouvrir. */
// /profile : l’onglet Profil affiche déjà directement le formulaire Connexion / Créer un compte.
const EXCLUDED_PREFIXES = ["/login", "/oauth", "/auth", "/admin", "/profile", "/privacy", "/terms", "/data-deletion"];

export function isGuestAuthPromptExcludedPath(pathname: string | null | undefined): boolean {
  if (!pathname) return true;
  const path = pathname.split("?")[0].split("#")[0].replace(/\/+$/, "") || "/";
  return EXCLUDED_PREFIXES.some((prefix) => path === prefix || path.startsWith(prefix + "/"));
}

export type GuestAuthPromptInput = {
  pathname: string | null | undefined;
  /** Vérification de la session terminée. */
  authReady: boolean;
  signedIn: boolean;
  /** Temps écoulé depuis l’arrivée du visiteur (ms). */
  elapsedMs: number;
  shownThisSession: boolean;
  /** Une autre fenêtre (règles d’accueil, application Android, invitation…) est affichée. */
  blockedByOtherModal: boolean;
  /** La fenêtre de connexion est déjà ouverte (ouverte par un bouton). */
  authModalOpen: boolean;
};

export function shouldAutoOpenGuestAuthPrompt(input: GuestAuthPromptInput): boolean {
  if (input.shownThisSession) return false;
  if (!input.authReady || input.signedIn) return false;
  if (input.elapsedMs < GUEST_AUTH_PROMPT_DELAY_MS) return false;
  if (isGuestAuthPromptExcludedPath(input.pathname)) return false;
  if (input.blockedByOtherModal || input.authModalOpen) return false;
  return true;
}

let memoryShown = false;

function webSessionStorage(): Storage | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  try { return window.sessionStorage; } catch { return null; }
}

export function wasGuestAuthPromptShown(): boolean {
  const storage = webSessionStorage();
  if (storage) {
    try { return storage.getItem(GUEST_AUTH_PROMPT_SESSION_KEY) === "1" || memoryShown; } catch { /* stockage bloqué */ }
  }
  return memoryShown;
}

export function markGuestAuthPromptShown(): void {
  memoryShown = true;
  const storage = webSessionStorage();
  if (storage) {
    try { storage.setItem(GUEST_AUTH_PROMPT_SESSION_KEY, "1"); } catch { /* stockage bloqué : la mémoire suffit */ }
  }
}
