import { Suspense, lazy, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Modal, Platform, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { usePathname } from "expo-router";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { useThemeContext } from "@/lib/theme-provider";
import { KAM } from "@/components/kam-focus-ui";
const LazyAuthPanel = lazy(() => import("@/components/auth-panel").then((mod) => ({ default: mod.AuthPanel })));
import { useAuth } from "@/hooks/use-auth";
import { closeAuthModal, getAuthModalState, openAuthModal, subscribeAuthModal } from "@/lib/auth-modal-store";
import {
  GUEST_AUTH_PROMPT_DELAY_MS,
  markGuestAuthPromptShown,
  shouldAutoOpenGuestAuthPrompt,
  wasGuestAuthPromptShown,
} from "@/lib/guest-auth-prompt";

export { closeAuthModal, openAuthModal } from "@/lib/auth-modal-store";

/** Web : une autre fenêtre (règles, application Android, suggestion…) est-elle affichée ? */
function otherModalVisible(): boolean {
  if (Platform.OS !== "web" || typeof document === "undefined") return false;
  try {
    // La fenêtre de connexion elle-même n’est pas rendue tant qu’elle est fermée : toute fenêtre aria-modal est donc une autre fenêtre.
    return document.querySelectorAll('[aria-modal="true"]').length > 0;
  } catch {
    return false;
  }
}

/**
 * Fenêtre globale « Connexion / Créer un compte ».
 * - Ouverte à la demande par openAuthModal() (boutons des visiteurs).
 * - Ouverte automatiquement une fois par session, après 60 s de navigation, pour un visiteur non connecté.
 * - Toujours fermable (« Plus tard » / ✕) ; après connexion, elle se ferme et le visiteur reste sur son écran.
 */
export function AuthModal() {
  useThemeContext();
  const styles = makeStyles();
  const { isRTL } = useLocalization();
  const pathname = usePathname();
  const { width } = useWindowDimensions();
  const { serverAuthenticated, serverAuthLoading } = useAuth();
  const modal = useSyncExternalStore(subscribeAuthModal, getAuthModalState, getAuthModalState);
  const startedAt = useRef(Date.now());
  const [, forceTick] = useState(0);

  // Une fois la session ouverte, fermer la fenêtre (le visiteur reste sur l’écran en cours).
  useEffect(() => {
    if (serverAuthenticated && modal.open) closeAuthModal();
  }, [serverAuthenticated, modal.open]);

  // Ouverture manuelle : compter comme « déjà montrée » pour la session (pas de seconde invitation automatique).
  useEffect(() => {
    if (modal.open) markGuestAuthPromptShown();
  }, [modal.open]);

  useEffect(() => {
    if (serverAuthLoading || serverAuthenticated) return;
    if (wasGuestAuthPromptShown()) return;
    const check = () => {
      const open = shouldAutoOpenGuestAuthPrompt({
        pathname,
        authReady: !serverAuthLoading,
        signedIn: serverAuthenticated,
        elapsedMs: Date.now() - startedAt.current,
        shownThisSession: wasGuestAuthPromptShown(),
        blockedByOtherModal: otherModalVisible(),
        authModalOpen: getAuthModalState().open,
      });
      if (!open) return;
      markGuestAuthPromptShown();
      openAuthModal("signup");
      forceTick((value) => value + 1);
    };
    const remaining = Math.max(0, GUEST_AUTH_PROMPT_DELAY_MS - (Date.now() - startedAt.current));
    const timer = setTimeout(check, remaining + 50);
    // Si une autre fenêtre bloquait à 60 s, revérifier régulièrement ensuite.
    const interval = setInterval(check, 3_000);
    return () => { clearTimeout(timer); clearInterval(interval); };
  }, [pathname, serverAuthLoading, serverAuthenticated]);

  if (!modal.open || serverAuthenticated) return null;
  const wide = width >= 768;

  return (
    <Modal visible transparent animationType={wide ? "fade" : "slide"} onRequestClose={closeAuthModal} statusBarTranslucent>
      <View style={[styles.backdrop, { direction: isRTL ? "rtl" : "ltr" }]}>
        <View accessibilityViewIsModal style={styles.card} testID="auth-modal">
          <View style={styles.topRow}>
            <Pressable accessibilityRole="button" accessibilityLabel="Fermer" onPress={closeAuthModal} style={styles.closeBtn} hitSlop={8}>
              <Ionicons name="close" size={22} color={KAM.text} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={styles.content}>
            <Suspense fallback={<View style={{ paddingVertical: 40, alignItems: "center" }}><ActivityIndicator color={KAM.violet} /></View>}>
              <LazyAuthPanel key={modal.nonce} embedded initialMode={modal.mode} onSuccess={closeAuthModal} />
            </Suspense>
            <Pressable accessibilityRole="button" onPress={closeAuthModal} style={styles.later}>
              <Text style={styles.laterText}>Plus tard</Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function makeStyles() {
  return StyleSheet.create({
    backdrop: { flex: 1, alignItems: "center", justifyContent: "center", padding: 14, backgroundColor: "rgba(10, 20, 40, 0.6)" },
    card: { width: "100%", maxWidth: 440, maxHeight: "92%", borderRadius: 20, backgroundColor: KAM.background, borderWidth: 1, borderColor: KAM.border, overflow: "hidden" },
    topRow: { flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: 10, paddingTop: 8 },
    closeBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: KAM.surfaceStrong },
    content: { paddingHorizontal: 16, paddingBottom: 16, gap: 8 },
    later: { alignSelf: "center", paddingVertical: 10, paddingHorizontal: 18 },
    laterText: { color: KAM.muted, fontSize: 14, fontWeight: "700" },
  });
}
