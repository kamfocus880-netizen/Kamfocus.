import { useEffect, useState } from "react";
import { Modal, Platform, StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { AddEmailCard } from "@/components/add-email-card";
import { InlineNotice, KAM, PrimaryButton } from "@/components/kam-focus-ui";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { useThemeContext } from "@/lib/theme-provider";
import { useAuth } from "@/hooks/use-auth";

const OPEN_VERIFY_EMAIL_EVENT = "kamfocus:open-verify-email";

export function openVerifyEmailModal(): void {
  if (Platform.OS === "web" && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_VERIFY_EMAIL_EVENT));
  }
}

/** Fenêtre de confirmation d’email ouverte via ?action=verify-email (notification de rappel J+3 / J+7). */
export function VerifyEmailModal() {
  const { isRTL } = useLocalization();
  useThemeContext();
  const styles = makeStyles();
  const { serverAuthenticated, serverUser, refresh } = useAuth();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    const onOpen = () => { setDone(false); setOpen(true); };
    window.addEventListener(OPEN_VERIFY_EMAIL_EVENT, onOpen);
    const params = new URLSearchParams(window.location.search);
    if (params.get("action") === "verify-email") {
      setOpen(true);
      params.delete("action");
      const next = params.toString();
      const cleanUrl = window.location.pathname + (next ? `?${next}` : "") + window.location.hash;
      try { window.history.replaceState({}, "", cleanUrl); } catch { /* ignore */ }
    }
    return () => window.removeEventListener(OPEN_VERIFY_EMAIL_EVENT, onOpen);
  }, []);

  if (!open || !serverAuthenticated || serverUser?.email) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => setOpen(false)} statusBarTranslucent>
      <View style={[styles.backdrop, { direction: isRTL ? "rtl" : "ltr" }]}>
        <View accessibilityViewIsModal style={styles.card} testID="verify-email-modal">
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>Protéger mon compte</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Fermer" onPress={() => setOpen(false)} style={styles.closeBtn}>
              <Ionicons name="close" size={22} color={KAM.text} />
            </Pressable>
          </View>
          {done ? (
            <View style={{ gap: 10 }}>
              <InlineNotice tone="success">Votre email est confirmé ! Vous pourrez désormais récupérer votre compte après une déconnexion.</InlineNotice>
              <PrimaryButton title="Fermer" onPress={() => setOpen(false)} />
            </View>
          ) : (
            <AddEmailCard
              pendingEmail={null}
              onLinked={() => {
                setDone(true);
                void refresh();
              }}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = () => StyleSheet.create({
  backdrop: { flex: 1, alignItems: "center", justifyContent: "center", padding: 16, backgroundColor: "rgba(10, 20, 40, 0.65)" },
  card: {
    width: "100%",
    maxWidth: 400,
    gap: 10,
    padding: 16,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: KAM.border,
    backgroundColor: KAM.background,
  },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 4 },
  title: { color: KAM.text, fontSize: 18, fontWeight: "800" },
  closeBtn: { width: 34, height: 34, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: KAM.surface },
});
