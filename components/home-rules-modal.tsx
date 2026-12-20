import { useThemeContext } from "@/lib/theme-provider";
import { useEffect, useState } from "react";
import { ActivityIndicator, Modal, Platform, ScrollView, StyleSheet, View } from "react-native";
import { Link, usePathname } from "expo-router";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { KAM } from "@/components/kam-focus-ui";
import { HOME_RULES_ACCEPTANCE_KEY, setHomeRulesAccepted } from "@/lib/home-rules-acceptance";

const ACCEPTANCE_KEY = HOME_RULES_ACCEPTANCE_KEY;

/** Short rules shown once. Each line keeps one point of the former long notice. */
export const HOME_RULES_LINES = [
  "Compte privé : votre adresse courriel suffit ; le téléphone est facultatif.",
  "Le fil est visible des membres connectés : n’y écrivez aucune information personnelle (numéro, adresse, codes).",
  "Publiez avec respect : l’Administration peut masquer un contenu inadapté.",
  "Les créations prennent du temps ; vidéos et musiques utilisent des crédits.",
] as const;

async function readAcceptance() {
  return Platform.OS === "web" ? AsyncStorage.getItem(ACCEPTANCE_KEY) : SecureStore.getItemAsync(ACCEPTANCE_KEY);
}

async function saveAcceptance() {
  const value = new Date().toISOString();
  if (Platform.OS === "web") await AsyncStorage.setItem(ACCEPTANCE_KEY, value);
  else await SecureStore.setItemAsync(ACCEPTANCE_KEY, value);
}

/**
 * Compact first-visit notice: a small centred card (not a full page) with small type,
 * links to the legal pages and one large-enough accept button.
 */
export function HomeRulesModal() {
  const { isRTL, t } = useLocalization();
  useThemeContext();
  const pathname = usePathname();
  const styles = makeStyles();
  const [ready, setReady] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void readAcceptance().then((value) => {
      if (active) setAccepted(Boolean(value));
      setHomeRulesAccepted(Boolean(value));
    }).catch(() => {
      if (active) setAccepted(false);
      setHomeRulesAccepted(false);
    }).finally(() => {
      if (active) setReady(true);
    });
    return () => { active = false; };
  }, []);

  const accept = async () => {
    setSaving(true);
    setError(null);
    try {
      await saveAcceptance();
      setAccepted(true);
      setHomeRulesAccepted(true);
    } catch {
      setError("L’accord n’a pas pu être enregistré. Vérifiez le stockage de l’appareil et réessayez.");
    } finally {
      setSaving(false);
    }
  };

  // The legal pages open above this screen: hide the notice there and show it again on return.
  const onHome = pathname === "/" || pathname === "" || pathname === undefined;
  const linkStyle = [styles.link];

  return (
    <Modal visible={onHome && (!ready || !accepted)} transparent animationType="fade" onRequestClose={() => undefined} statusBarTranslucent>
      <View style={[styles.backdrop, { direction: isRTL ? "rtl" : "ltr" }]}>
        {!ready ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : (
          <View accessibilityViewIsModal style={styles.card}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.cardContent}>
              <Text accessibilityRole="header" style={styles.title}>Quelques règles simples</Text>
              {HOME_RULES_LINES.map((line) => (
                <View key={line} style={styles.lineRow}>
                  <Text translate={false} style={styles.bullet}>•</Text>
                  <Text style={styles.line}>{line}</Text>
                </View>
              ))}
              <View style={styles.links}>
                <Link href="/terms" accessibilityRole="link" style={linkStyle}>{t("Conditions d’utilisation")}</Link>
                <Link href="/privacy" accessibilityRole="link" style={linkStyle}>{t("Politique de confidentialité")}</Link>
              </View>
              {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: saving }}
                disabled={saving}
                onPress={() => void accept()}
                style={({ pressed }) => [styles.button, saving && styles.buttonDisabled, pressed && !saving && styles.buttonPressed]}
              >
                <Text style={styles.buttonText}>{saving ? "Enregistrement…" : "J’ai compris et j’accepte"}</Text>
              </Pressable>
              <Text style={styles.note}>Votre choix est gardé sur cet appareil et ne sera plus demandé après acceptation.</Text>
            </ScrollView>
          </View>
        )}
      </View>
    </Modal>
  );
}

function makeStyles() {
  return StyleSheet.create({
    backdrop: { flex: 1, alignItems: "center", justifyContent: "center", padding: 20, backgroundColor: "rgba(10, 20, 40, 0.55)" },
    card: { width: "100%", maxWidth: 360, maxHeight: "86%", borderRadius: 16, backgroundColor: KAM.surface, borderWidth: 1, borderColor: KAM.border },
    cardContent: { gap: 8, padding: 14 },
    title: { color: KAM.text, fontSize: 15, fontWeight: "800" },
    lineRow: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
    bullet: { color: KAM.violet, fontSize: 12, lineHeight: 17, fontWeight: "800" },
    line: { flex: 1, color: KAM.muted, fontSize: 12, lineHeight: 17 },
    links: { flexDirection: "row", flexWrap: "wrap", gap: 14, paddingVertical: 2 },
    link: { color: KAM.cyan, fontSize: 12, fontWeight: "700", textDecorationLine: "underline" },
    error: { color: KAM.danger, fontSize: 12, lineHeight: 16 },
    button: { minHeight: 44, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 14, backgroundColor: KAM.violet },
    buttonDisabled: { opacity: 0.6 },
    buttonPressed: { opacity: 0.85 },
    buttonText: { color: KAM.onPrimary, fontSize: 13, fontWeight: "800" },
    note: { color: KAM.muted, fontSize: 11, lineHeight: 15, textAlign: "center" },
  });
}
