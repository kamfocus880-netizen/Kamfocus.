import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";

/** Même clé que components/home-rules-modal.tsx (« Quelques règles simples »). */
export const HOME_RULES_ACCEPTANCE_KEY = "kam-focus.home-rules.accepted.v2";

type Acceptance = boolean | null;
let current: Acceptance = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function getHomeRulesAccepted(): Acceptance {
  return current;
}

export function setHomeRulesAccepted(value: boolean): void {
  if (current === value) return;
  current = value;
  emit();
}

export function subscribeHomeRulesAccepted(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Lit l’acceptation enregistrée (même stockage que la fenêtre des règles). */
export async function readHomeRulesAccepted(): Promise<boolean> {
  try {
    const value = Platform.OS === "web"
      ? await AsyncStorage.getItem(HOME_RULES_ACCEPTANCE_KEY)
      : await SecureStore.getItemAsync(HOME_RULES_ACCEPTANCE_KEY);
    return Boolean(value);
  } catch {
    return false;
  }
}
