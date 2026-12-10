import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { detectBrowserEnvironment, type BrowserEnvironment } from "@/shared/in-app-browser";

const NATIVE_APP: BrowserEnvironment = { inApp: false, kind: null, ios: Platform.OS === "ios", android: Platform.OS === "android" };

export function readBrowserEnvironment(): BrowserEnvironment {
  if (Platform.OS !== "web" || typeof navigator === "undefined") return NATIVE_APP;
  return detectBrowserEnvironment(navigator.userAgent);
}

/** Lu après l’affichage initial pour rester identique au HTML exporté (pas d’écart d’hydratation). */
export function useBrowserEnvironment(): BrowserEnvironment {
  const [environment, setEnvironment] = useState<BrowserEnvironment>({ inApp: false, kind: null, ios: false, android: false });
  useEffect(() => { setEnvironment(readBrowserEnvironment()); }, []);
  return environment;
}

/** Copie un texte dans le presse-papiers (API moderne, puis repli pour les navigateurs intégrés). */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || typeof document === "undefined") return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Repli ci-dessous.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "0";
    area.style.opacity = "0";
    area.style.fontSize = "16px";
    document.body.appendChild(area);
    area.focus();
    area.select();
    area.setSelectionRange(0, text.length);
    const done = document.execCommand("copy");
    document.body.removeChild(area);
    return done;
  } catch {
    return false;
  }
}
