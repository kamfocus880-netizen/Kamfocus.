/**
 * Fenêtre unifiée « Connexion / Créer un compte » : petit état partagé (sans React côté appelant).
 * Les boutons des visiteurs appellent openAuthModal() au lieu de naviguer vers /login,
 * pour rester sur l’écran en cours (et garder le texte déjà saisi).
 */
export type AuthModalMode = "signin" | "signup";

export type AuthModalState = {
  open: boolean;
  mode: AuthModalMode;
  /** Incrémenté à chaque ouverture : la fenêtre recrée le formulaire avec le bon onglet. */
  nonce: number;
};

let state: AuthModalState = { open: false, mode: "signin", nonce: 0 };
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function getAuthModalState(): AuthModalState {
  return state;
}

export function subscribeAuthModal(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function openAuthModal(initialMode: AuthModalMode = "signin"): void {
  state = { open: true, mode: initialMode === "signup" ? "signup" : "signin", nonce: state.nonce + 1 };
  emit();
}

export function closeAuthModal(): void {
  if (!state.open) return;
  state = { ...state, open: false };
  emit();
}
