import { useEffect, useState } from "react";
import { Modal, Platform, StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { FocusMark, KAM } from "@/components/kam-focus-ui";
import { useThemeContext } from "@/lib/theme-provider";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import {
  PUSH_SNOOZED_SESSION_KEY,
  enableWebPush,
  isPushExplicitlyDisabled,
  webPushSupported,
} from "@/lib/web-push";
import { getCachedServerAuthUser, subscribeServerAuth, type ServerAuthUser } from "@/lib/server-auth";

/**
 * Demande d’activation des notifications dès l’entrée sur kamfocus.com.
 * Ne s’affiche plus une fois activées, ni si l’utilisateur les a explicitement désactivées dans son Profil.
 */
export function PushWelcomePrompt() {
  useThemeContext();
  const styles = makeStyles();
  const { isRTL, t, locale } = useLocalization();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [user, setUser] = useState<ServerAuthUser | null>(getCachedServerAuthUser());

  useEffect(() => subscribeServerAuth(setUser), []);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    if (!webPushSupported()) return;
    if (Notification.permission !== "default") return;
    if (isPushExplicitlyDisabled()) return;
    try {
      if (window.sessionStorage.getItem(PUSH_SNOOZED_SESSION_KEY) === "1") return;
    } catch { /* ignore */ }
    // Don't collide with explicit deep-link modals on first paint.
    const params = new URLSearchParams(window.location.search);
    if (params.get("action") === "download-app" || params.get("action") === "invite") return;

    const timer = window.setTimeout(() => {
      if (Notification.permission === "default" && !isPushExplicitlyDisabled()) {
        setOpen(true);
      }
    }, 900);
    return () => window.clearTimeout(timer);
  }, []);

  if (Platform.OS !== "web" || !open) return null;

  const snooze = () => {
    try { window.sessionStorage.setItem(PUSH_SNOOZED_SESSION_KEY, "1"); } catch { /* ignore */ }
    setOpen(false);
  };

  const activate = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await enableWebPush(locale, { sendWelcome: true, authenticated: Boolean(user?.isVerified) });
    } finally {
      setBusy(false);
      setOpen(false);
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={snooze} statusBarTranslucent>
      <View style={[styles.backdrop, { direction: isRTL ? "rtl" : "ltr" }]}>
        <View accessibilityViewIsModal style={styles.card} testID="push-welcome-prompt">
          <View style={styles.iconBadge}>
            <FocusMark size={38} />
            <View style={styles.bellDot}>
              <Ionicons name="notifications" size={14} color={KAM.onPrimary} />
            </View>
          </View>
          <Text accessibilityRole="header" style={styles.title}>{t("Activer les notifications")}</Text>
          <Text style={styles.message}>
            {t("Recevez vos alertes avec son (créations prêtes, application Android et crédits offerts pour vos invitations), même hors de l’application.")}
          </Text>
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => void activate()}
              style={({ pressed }) => [styles.primary, pressed && styles.pressed, busy && styles.disabled]}
            >
              <Ionicons name="notifications-outline" size={18} color={KAM.onPrimary} />
              <Text style={styles.primaryText}>{busy ? t("Activation…") : t("Activer les notifications")}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={snooze}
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
  backdrop: { flex: 1, alignItems: "center", justifyContent: "center", padding: 20, backgroundColor: "rgba(10, 20, 40, 0.62)" },
  card: {
    width: "100%",
    maxWidth: 350,
    alignItems: "center",
    gap: 10,
    padding: 20,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: KAM.border,
    backgroundColor: KAM.surface,
  },
  iconBadge: { position: "relative", padding: 4 },
  bellDot: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: KAM.violet,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: KAM.surface,
  },
  title: { color: KAM.text, fontSize: 18, fontWeight: "800", lineHeight: 24, textAlign: "center" },
  message: { color: KAM.muted, fontSize: 13, lineHeight: 19, textAlign: "center" },
  actions: { alignSelf: "stretch", gap: 8, marginTop: 4 },
  primary: {
    minHeight: 46,
    borderRadius: 12,
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
    backgroundColor: KAM.violet,
  },
  primaryText: { color: KAM.onPrimary, fontSize: 14, fontWeight: "800" },
  secondary: { minHeight: 42, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 14, borderWidth: 1, borderColor: KAM.border },
  secondaryText: { color: KAM.muted, fontSize: 13, fontWeight: "700" },
  pressed: { opacity: 0.85 },
  disabled: { opacity: 0.55 },
});
}
