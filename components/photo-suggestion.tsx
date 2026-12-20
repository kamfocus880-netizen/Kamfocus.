import { useEffect, useState, useSyncExternalStore } from "react";
import { Image, Modal, StyleSheet, View, useWindowDimensions } from "react-native";
import { router, usePathname } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { KAM } from "@/lib/app-theme";
import { useThemeContext } from "@/lib/theme-provider";
import { useAuth } from "@/hooks/use-auth";
import { getHomeRulesAccepted, readHomeRulesAccepted, setHomeRulesAccepted, subscribeHomeRulesAccepted } from "@/lib/home-rules-acceptance";
import { consumePhotoGeneratorAfterLogin, markPhotoSuggestionShown, rememberPhotoGeneratorAfterLogin, wasPhotoSuggestionShown } from "@/lib/photo-suggestion-session";
import {
  PHOTO_GENERATOR_PATH,
  photoSuggestionTryTarget,
  isPhotoSuggestionExcludedPath,
  shouldShowPhotoSuggestion,
} from "@/shared/photo-suggestion";

const EXAMPLE_PHOTO = require("../assets/suggestions/photo-example.jpg");

/**
 * Suggestion « Créez des photos gratuitement — Essayer », une fois par ouverture de l’application.
 * Montée dans la racine (app/_layout.tsx) pour suivre l’ouverture et non les changements d’écran.
 */
export function PhotoSuggestion() {
  const styles = makeStyles();
  useThemeContext();
  const { isRTL } = useLocalization();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { serverAuthenticated, serverAuthLoading } = useAuth();
  const rulesAccepted = useSyncExternalStore(subscribeHomeRulesAccepted, getHomeRulesAccepted, () => null);
  const [visible, setVisible] = useState(false);
  const wide = width >= 768;

  // Lire l’acceptation des règles même si l’accueil (qui porte la fenêtre des règles) n’est pas monté.
  useEffect(() => {
    if (getHomeRulesAccepted() !== null) return;
    let active = true;
    void readHomeRulesAccepted().then((value) => {
      if (active && getHomeRulesAccepted() === null) setHomeRulesAccepted(value);
    });
    return () => { active = false; };
  }, []);

  // Visiteur ayant touché « Essayer » : après connexion / inscription, ouvrir le générateur de photos.
  useEffect(() => {
    if (serverAuthLoading || !serverAuthenticated) return;
    if (consumePhotoGeneratorAfterLogin()) router.replace(PHOTO_GENERATOR_PATH as never);
  }, [serverAuthLoading, serverAuthenticated]);

  useEffect(() => {
    if (visible) return;
    const show = shouldShowPhotoSuggestion({
      pathname,
      authReady: !serverAuthLoading,
      signedIn: serverAuthenticated,
      rulesAccepted,
      shownThisSession: wasPhotoSuggestionShown(),
    });
    if (!show) return;
    // Petit délai : laisser l’écran d’accueil s’afficher avant la suggestion.
    const timer = setTimeout(() => {
      if (wasPhotoSuggestionShown()) return;
      markPhotoSuggestionShown();
      setVisible(true);
    }, 700);
    return () => clearTimeout(timer);
  }, [pathname, rulesAccepted, serverAuthLoading, serverAuthenticated, visible]);

  useEffect(() => {
    if (visible && isPhotoSuggestionExcludedPath(pathname)) setVisible(false);
  }, [pathname, visible]);

  const close = () => setVisible(false);

  const tryPhotos = () => {
    setVisible(false);
    const target = photoSuggestionTryTarget(serverAuthenticated);
    if (target.rememberNext) rememberPhotoGeneratorAfterLogin();
    router.push(target.path as never);
  };

  if (!visible) return null;

  return (
    <Modal visible transparent animationType={wide ? "fade" : "slide"} onRequestClose={close} statusBarTranslucent>
      <View style={[styles.backdrop, wide ? styles.backdropWide : styles.backdropNarrow, { direction: isRTL ? "rtl" : "ltr" }]}>
        <Pressable accessibilityLabel="Fermer" onPress={close} style={StyleSheet.absoluteFill} />
        <View
          accessibilityViewIsModal
          style={[
            styles.sheet,
            wide ? styles.sheetWide : styles.sheetNarrow,
            !wide && { paddingBottom: Math.max(insets.bottom, 16) + 8 },
          ]}
        >
          {!wide ? <View style={styles.handle} /> : null}
          <View style={[styles.content, wide && styles.contentWide]}>
            <View style={[styles.imageWrap, wide && styles.imageWrapWide]}>
              <Image
                source={EXAMPLE_PHOTO}
                accessibilityLabel="Exemple de photo créée avec Kam Focus"
                resizeMode="cover"
                style={styles.image}
              />
              <View style={[styles.badge, isRTL ? { right: 10 } : { left: 10 }]}>
                <Ionicons name="sparkles" size={13} color="#FFFFFF" />
                <Text style={styles.badgeText}>Gratuit</Text>
              </View>
            </View>
            <View style={[styles.textWrap, wide && styles.textWrapWide]}>
              <View style={styles.iconCircle}>
                <Ionicons name="aperture-outline" size={22} color={KAM.violet} />
              </View>
              <Text accessibilityRole="header" style={[styles.title, wide && { textAlign: isRTL ? "right" : "left" }]}>{"Créez des photos gratuitement"}</Text>
              <Text style={[styles.body, wide && { textAlign: isRTL ? "right" : "left" }]}>{"Transformez vos idées en images ou retouchez vos photos, sans utiliser de crédits."}</Text>
              <Text style={[styles.note, wide && { textAlign: isRTL ? "right" : "left" }]}>{"Les vidéos et la musique utilisent des crédits, qui servent à faire fonctionner nos serveurs."}</Text>
              <View style={[styles.actions, wide && styles.actionsWide]}>
                <Pressable
                  accessibilityRole="button"
                  onPress={tryPhotos}
                  style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
                >
                  <Text style={styles.primaryText}>{"Essayer"}</Text>
                  <Ionicons name={isRTL ? "arrow-back" : "arrow-forward"} size={17} color={KAM.onPrimary} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={close}
                  style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
                >
                  <Text style={styles.secondaryText}>{"Plus tard"}</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

function makeStyles() {
  return StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(10, 20, 40, 0.55)" },
  backdropNarrow: { justifyContent: "flex-end" },
  backdropWide: { alignItems: "center", justifyContent: "center", padding: 24 },
  sheet: { backgroundColor: KAM.surface, borderWidth: 1, borderColor: KAM.border, overflow: "hidden" },
  sheetNarrow: { borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingTop: 10 },
  sheetWide: { width: "100%", maxWidth: 720, borderRadius: 24 },
  handle: { alignSelf: "center", width: 42, height: 5, borderRadius: 3, backgroundColor: KAM.border, marginBottom: 10 },
  content: { gap: 14, paddingHorizontal: 18 },
  contentWide: { flexDirection: "row", padding: 0, gap: 0 },
  imageWrap: { width: "100%", aspectRatio: 16 / 10, borderRadius: 18, overflow: "hidden", backgroundColor: KAM.surfaceStrong },
  imageWrapWide: { width: 320, aspectRatio: undefined, borderRadius: 0 },
  image: { width: "100%", height: "100%" },
  badge: { position: "absolute", top: 10, flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: "rgba(39, 115, 74, 0.92)" },
  badgeText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  textWrap: { gap: 8, paddingBottom: 4 },
  textWrapWide: { flex: 1, justifyContent: "center", padding: 28 },
  iconCircle: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: KAM.selection },
  title: { color: KAM.text, fontSize: 22, lineHeight: 28, fontWeight: "800", textAlign: "center" },
  body: { color: KAM.muted, fontSize: 14, lineHeight: 20, textAlign: "center" },
  note: { color: KAM.muted, fontSize: 12, lineHeight: 17, textAlign: "center", paddingHorizontal: 6 },
  actions: { gap: 8, marginTop: 8 },
  actionsWide: { marginTop: 14 },
  primary: { minHeight: 50, borderRadius: 14, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: KAM.violet, paddingHorizontal: 18 },
  primaryText: { color: KAM.onPrimary, fontSize: 16, fontWeight: "800" },
  secondary: { minHeight: 46, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 18 },
  secondaryText: { color: KAM.muted, fontSize: 15, fontWeight: "700" },
  pressed: { opacity: 0.85 },
});
}
