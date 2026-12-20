import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Image, Linking, Modal, Platform, ScrollView, StyleSheet, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { KAM } from "@/components/kam-focus-ui";
import { useThemeContext } from "@/lib/theme-provider";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { getApiBaseUrl } from "@/constants/app";
import {
  DEFAULT_APK_URL,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_SNOOZE_STORAGE_KEY,
  isAppUpdateAvailable,
  isUpdateSnoozed,
  parseAppUpdateInfo,
  type AppUpdateInfo,
} from "@/shared/app-update";

const PRODUCTION_ORIGIN = "https://kamfocus.com";

/** Version installée (APK) : version « 1.0.24 » et numéro de build Android (versionCode) embarqués à la compilation. */
export function installedAppVersion(): { version: string | null; versionCode: number | null } {
  const config = Constants.expoConfig;
  const version = typeof config?.version === "string" ? config.version : null;
  const code = config?.android?.versionCode;
  return { version, versionCode: typeof code === "number" && Number.isSafeInteger(code) ? code : null };
}

function appVersionUrl(): string {
  const base = getApiBaseUrl() || PRODUCTION_ORIGIN;
  return base.replace(/\/$/, "") + "/api/app-version";
}

function absoluteApkUrl(apkUrl: string): string {
  if (apkUrl.startsWith("/")) return (getApiBaseUrl() || PRODUCTION_ORIGIN).replace(/\/$/, "") + apkUrl;
  return apkUrl || DEFAULT_APK_URL;
}

async function readSnooze(): Promise<{ versionCode: number; at: number } | null> {
  try {
    const raw = await AsyncStorage.getItem(UPDATE_SNOOZE_STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as { versionCode?: unknown; at?: unknown };
    return typeof value.versionCode === "number" && typeof value.at === "number" ? { versionCode: value.versionCode, at: value.at } : null;
  } catch {
    return null;
  }
}

/**
 * Écran « Mise à jour disponible » de l’APK Android : vérifie /api/app-version au démarrage et à chaque retour
 * dans l’application (au plus toutes les 5 min). « Mettre à jour maintenant » télécharge le nouvel APK ;
 * « Plus tard » (mise à jour facultative seulement) masque l’écran 6 h.
 */
export function ApkUpdateModal() {
  useThemeContext();
  const styles = makeStyles();
  const { isRTL, t } = useLocalization();
  const [update, setUpdate] = useState<AppUpdateInfo | null>(null);
  const [opening, setOpening] = useState(false);
  const lastCheck = useRef(0);
  const installed = installedAppVersion();

  const check = useCallback(async (force = false) => {
    if (Platform.OS !== "android") return;
    const now = Date.now();
    if (!force && now - lastCheck.current < UPDATE_CHECK_INTERVAL_MS) return;
    lastCheck.current = now;
    try {
      const response = await fetch(appVersionUrl(), { headers: { accept: "application/json" }, cache: "no-store" });
      if (!response.ok) return;
      const latest = parseAppUpdateInfo(await response.json());
      const current = installedAppVersion();
      if (!latest || !isAppUpdateAvailable({ currentVersion: current.version, currentVersionCode: current.versionCode, latest })) {
        setUpdate(null);
        return;
      }
      const snooze = await readSnooze();
      if (isUpdateSnoozed({ mandatory: latest.mandatory, snoozedVersionCode: snooze?.versionCode, snoozedAt: snooze?.at, latestVersionCode: latest.latestVersionCode, now: Date.now() })) return;
      setUpdate(latest);
    } catch {
      // Hors connexion : on réessaiera au prochain retour dans l’application.
    }
  }, []);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    void check(true);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void check(false);
    });
    return () => subscription.remove();
  }, [check]);

  if (Platform.OS !== "android" || !update) return null;

  const updateNow = async () => {
    setOpening(true);
    try {
      await Linking.openURL(absoluteApkUrl(update.apkUrl));
    } catch {
      // Le navigateur n’a pas pu s’ouvrir : l’écran reste affiché pour réessayer.
    } finally {
      setOpening(false);
    }
  };

  const later = () => {
    if (update.mandatory) return;
    void AsyncStorage.setItem(UPDATE_SNOOZE_STORAGE_KEY, JSON.stringify({ versionCode: update.latestVersionCode, at: Date.now() })).catch(() => undefined);
    setUpdate(null);
  };

  const fromVersion = installed.version ? "v" + installed.version : "—";

  return (
    <Modal visible transparent animationType="fade" onRequestClose={later} statusBarTranslucent>
      <View style={[styles.backdrop, { direction: isRTL ? "rtl" : "ltr" }]}>
        <View accessibilityViewIsModal style={styles.card} testID="apk-update-modal">
          <View style={styles.iconRing}>
            <Image source={require("@/assets/images/icon.png")} style={styles.icon} resizeMode="contain" accessibilityIgnoresInvertColors />
          </View>
          <Text accessibilityRole="header" style={styles.title}>{t("Mise à jour disponible")}</Text>
          <Text style={styles.message}>{t("Une nouvelle version de Kam Focus est prête. Installez-la pour profiter des dernières améliorations.")}</Text>
          <View style={styles.versions}>
            <View style={styles.badgeOld}><Text style={styles.badgeOldText}>{fromVersion}</Text></View>
            <Text style={styles.arrow}>{isRTL ? "←" : "→"}</Text>
            <View style={styles.badgeNew}><Text style={styles.badgeNewText}>{"v" + update.latestVersion}</Text></View>
          </View>
          {update.mandatory ? <Text style={styles.mandatory}>{t("Cette mise à jour est obligatoire pour continuer à utiliser Kam Focus.")}</Text> : null}
          {update.releaseNotes ? (
            <View style={styles.notes}>
              <Text style={styles.notesTitle}>{t("Nouveautés")}</Text>
              <ScrollView style={{ maxHeight: 150 }}>
                <Text style={styles.notesText}>{update.releaseNotes}</Text>
              </ScrollView>
            </View>
          ) : null}
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              disabled={opening}
              onPress={() => void updateNow()}
              style={({ pressed }) => [styles.primary, (pressed || opening) && styles.pressed]}
              testID="apk-update-now"
            >
              <Text style={styles.primaryText}>{t("Mettre à jour maintenant")}</Text>
            </Pressable>
            {!update.mandatory ? (
              <Pressable accessibilityRole="button" onPress={later} style={({ pressed }) => [styles.secondary, pressed && styles.pressed]} testID="apk-update-later">
                <Text style={styles.secondaryText}>{t("Plus tard")}</Text>
              </Pressable>
            ) : null}
          </View>
          <Text style={styles.hint}>{t("Après le téléchargement, ouvrez le fichier kamfocus.apk pour installer la mise à jour. Vos créations et votre compte sont conservés.")}</Text>
        </View>
      </View>
    </Modal>
  );
}

function makeStyles() {
  return StyleSheet.create({
  backdrop: { flex: 1, alignItems: "center", justifyContent: "center", padding: 20, backgroundColor: "rgba(10, 20, 40, 0.72)" },
  card: { width: "100%", maxWidth: 380, alignItems: "center", gap: 12, padding: 22, borderRadius: 24, borderWidth: 1, borderColor: KAM.border, backgroundColor: KAM.surface },
  iconRing: { width: 92, height: 92, borderRadius: 26, padding: 4, backgroundColor: "#FFFFFF", borderWidth: 2, borderColor: KAM.violet, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  icon: { width: 80, height: 80, borderRadius: 20 },
  title: { color: KAM.text, fontSize: 20, fontWeight: "800", lineHeight: 26, textAlign: "center" },
  message: { color: KAM.muted, fontSize: 13, lineHeight: 19, textAlign: "center" },
  versions: { flexDirection: "row", alignItems: "center", gap: 10 },
  badgeOld: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: KAM.border },
  badgeOldText: { color: KAM.muted, fontSize: 13, fontWeight: "700" },
  arrow: { color: KAM.violet, fontSize: 18, fontWeight: "800" },
  badgeNew: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, backgroundColor: KAM.violet },
  badgeNewText: { color: KAM.onPrimary, fontSize: 13, fontWeight: "800" },
  mandatory: { color: "#B45309", fontSize: 12, fontWeight: "700", textAlign: "center" },
  notes: { alignSelf: "stretch", gap: 6, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: KAM.border, backgroundColor: "rgba(109, 93, 246, 0.06)" },
  notesTitle: { color: KAM.text, fontSize: 13, fontWeight: "800" },
  notesText: { color: KAM.text, fontSize: 13, lineHeight: 19 },
  actions: { alignSelf: "stretch", gap: 8, marginTop: 2 },
  primary: { minHeight: 50, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 14, backgroundColor: KAM.violet },
  primaryText: { color: KAM.onPrimary, fontSize: 15, fontWeight: "800" },
  secondary: { minHeight: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 14, borderWidth: 1, borderColor: KAM.border },
  secondaryText: { color: KAM.muted, fontSize: 13, fontWeight: "700" },
  hint: { color: KAM.muted, fontSize: 11, lineHeight: 16, textAlign: "center" },
  pressed: { opacity: 0.85 },
});
}
