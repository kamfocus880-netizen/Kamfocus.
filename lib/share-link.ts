import { Platform, Share } from "react-native";
import * as Clipboard from "expo-clipboard";
import { copyTextToClipboard } from "@/lib/browser-environment";

export type ShareOutcome = "shared" | "copied" | "cancelled" | "failed";

/** Ouvre le menu de partage du système avec le lien kamfocus.com ; sans menu (ordinateur), le lien est copié. */
export async function shareLinkNative(url: string): Promise<ShareOutcome> {
  if (Platform.OS === "web") {
    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    if (nav && typeof nav.share === "function") {
      try {
        await nav.share({ title: "Kam Focus", url });
        return "shared";
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return "cancelled";
        // Safari peut refuser le menu après une attente : on copie le lien à la place.
      }
    }
    return (await copyTextToClipboard(url)) ? "copied" : "failed";
  }
  try {
    const result = await Share.share(Platform.OS === "ios" ? { url } : { message: url });
    return result.action === Share.dismissedAction ? "cancelled" : "shared";
  } catch {
    return "failed";
  }
}

export async function copyShareLink(url: string): Promise<boolean> {
  if (Platform.OS === "web") return copyTextToClipboard(url);
  try {
    return await Clipboard.setStringAsync(url);
  } catch {
    return false;
  }
}
