import { useEffect, useState } from "react";
import { Modal, Platform, StyleSheet, View } from "react-native";
import { FocusMark, KAM } from "@/components/kam-focus-ui";
import { useThemeContext } from "@/lib/theme-provider";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import {
  ANDROID_APK_FILE_NAME,
  ANDROID_APK_PATH,
  ANDROID_APK_VERSION,
  ANDROID_PROMPT_LEGACY_DISMISSED_KEY,
  shouldShowAndroidPrompt,
} from "@/shared/android-app-prompt";

/** Efface l’ancien refus de 24 h enregistré par les versions précédentes du site (plus utilisé). */
function forgetLegacyDismissal() {
  try {
    window.localStorage.removeItem(ANDROID_PROMPT_LEGACY_DISMISSED_KEY);
  } catch {
    // Stockage indisponible (navigation privée) : sans importance, rien n’est lu.
  }
}

function isStandalone(): boolean {
  try {
    return window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  } catch {
    return false;
  }
}

/**
 * Petite fenêtre proposant l’application Android (kamfocus.apk) aux visiteurs du site depuis un navigateur Android.
 * Jamais sur iPhone, ordinateur ou application installée. Affichée à CHAQUE ouverture ou rechargement du site,
 * visiteurs sans compte compris ; « Plus tard » la ferme seulement pour la visite en cours (état en mémoire).
 */
export function AndroidAppPrompt() {
  useThemeContext();
  const styles = makeStyles();
  const { isRTL, t } = useLocalization();
  const [open, setOpen] = useState(false);
  // Fermeture valable uniquement pour cette visite : un rechargement ou une réouverture du site remet false.
  const [dismissedThisVisit, setDismissedThisVisit] = useState(false);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined" || typeof navigator === "undefined") return;
    forgetLegacyDismissal();
    const params = new URLSearchParams(window.location.search);
    if (params.get("action") === "download-app") {
      setOpen(true);
      params.delete("action");
      const next = params.toString();
      const cleanUrl = window.location.pathname + (next ? `?${next}` : "") + window.location.hash;
      try { window.history.replaceState({}, "", cleanUrl); } catch { /* ignore */ }
    } else {
      setOpen(
        shouldShowAndroidPrompt({
          userAgent: navigator.userAgent,
          standalone: isStandalone(),
          dismissedThisVisit: false,
        }),
      );
    }
    // Ouverture demandée explicitement (bouton de téléchargement) : rouvrir même après « Plus tard » pendant la visite.
    const onOpen = () => {
      setDismissedThisVisit(false);
      setOpen(true);
    };
    window.addEventListener("kamfocus:open-download-app", onOpen);
    return () => window.removeEventListener("kamfocus:open-download-app", onOpen);
  }, []);

  if (Platform.OS !== "web" || !open || dismissedThisVisit) return null;

  const later = () => {
    setDismissedThisVisit(true);
    setOpen(false);
  };

  const download = () => {
    const link = document.createElement("a");
    link.href = ANDROID_APK_PATH;
    link.download = ANDROID_APK_FILE_NAME;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setDismissedThisVisit(true);
    setOpen(false);
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={later} statusBarTranslucent>
      <View style={[styles.backdrop, { direction: isRTL ? "rtl" : "ltr" }]}>
        <View accessibilityViewIsModal style={styles.card} testID="android-app-prompt">
          <FocusMark size={48} />
          <Text accessibilityRole="header" style={styles.title}>{t("Télécharger l’application Kam Focus")}</Text>
          <Text style={styles.version} testID="android-app-prompt-version">{`v${ANDROID_APK_VERSION}`}</Text>
          <Text style={styles.message}>
            {t("Téléchargez l’application Kam Focus pour vous connecter facilement à vos projets et vivre une meilleure expérience avec Kam Focus.")}
          </Text>
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              onPress={download}
              style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
            >
              <Text style={styles.primaryText}>{t("Télécharger")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={later}
              style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
            >
              <Text style={styles.secondaryText}>{t("Plus tard")}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function makeStyles() {
  return StyleSheet.create({
  backdrop: { flex: 1, alignItems: "center", justifyContent: "center", padding: 20, backgroundColor: "rgba(10, 20, 40, 0.6)" },
  card: {
    width: "100%",
    maxWidth: 340,
    alignItems: "center",
    gap: 10,
    padding: 18,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: KAM.border,
    backgroundColor: KAM.surface,
  },
  title: { color: KAM.text, fontSize: 17, fontWeight: "800", lineHeight: 23, textAlign: "center" },
  version: { color: KAM.violet, fontSize: 12, fontWeight: "800", letterSpacing: 0.4 },
  message: { color: KAM.muted, fontSize: 13, lineHeight: 19, textAlign: "center" },
  actions: { alignSelf: "stretch", gap: 8, marginTop: 4 },
  primary: { minHeight: 46, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 14, backgroundColor: KAM.violet },
  primaryText: { color: KAM.onPrimary, fontSize: 14, fontWeight: "800" },
  secondary: { minHeight: 44, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 14, borderWidth: 1, borderColor: KAM.border },
  secondaryText: { color: KAM.muted, fontSize: 13, fontWeight: "700" },
  pressed: { opacity: 0.85 },
});
}
