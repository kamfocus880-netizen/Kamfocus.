import { Platform } from "react-native";
import { PHOTO_SUGGESTION_NEXT_KEY, PHOTO_SUGGESTION_SESSION_KEY } from "@/shared/photo-suggestion";

/** Web : sessionStorage (une ouverture = un onglet / une session). Mobile : mémoire (une ouverture = un lancement). */
let memoryShown = false;
let memoryNext: string | null = null;

function webSessionStorage(): Storage | null {
  if (Platform.OS !== "web" || typeof window === "undefined") return null;
  try { return window.sessionStorage; } catch { return null; }
}

export function wasPhotoSuggestionShown(): boolean {
  const storage = webSessionStorage();
  if (storage) {
    try { return storage.getItem(PHOTO_SUGGESTION_SESSION_KEY) === "1" || memoryShown; } catch { /* stockage bloqué */ }
  }
  return memoryShown;
}

export function markPhotoSuggestionShown(): void {
  memoryShown = true;
  const storage = webSessionStorage();
  if (storage) {
    try { storage.setItem(PHOTO_SUGGESTION_SESSION_KEY, "1"); } catch { /* stockage bloqué : la mémoire suffit */ }
  }
}

export function rememberPhotoGeneratorAfterLogin(): void {
  memoryNext = "photos";
  const storage = webSessionStorage();
  if (storage) {
    try { storage.setItem(PHOTO_SUGGESTION_NEXT_KEY, "photos"); } catch { /* ignore */ }
  }
}

/** Lit et efface l’intention « ouvrir le générateur de photos après connexion ». */
export function consumePhotoGeneratorAfterLogin(): boolean {
  let pending = memoryNext === "photos";
  memoryNext = null;
  const storage = webSessionStorage();
  if (storage) {
    try {
      if (storage.getItem(PHOTO_SUGGESTION_NEXT_KEY) === "photos") pending = true;
      storage.removeItem(PHOTO_SUGGESTION_NEXT_KEY);
    } catch { /* ignore */ }
  }
  return pending;
}
