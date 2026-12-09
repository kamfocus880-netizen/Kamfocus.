import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { CLASSIC_THEME } from "@/lib/app-theme";

export const ERROR_FALLBACK_TITLE = "Oups, un souci est survenu";
export const ERROR_FALLBACK_BODY = "L’écran n’a pas pu s’afficher. Vos crédits et vos créations ne sont pas touchés. Réessayez ; si le problème continue, fermez puis rouvrez l’application.";

/** Écran de secours affiché par expo-router quand un écran plante (export ErrorBoundary du layout racine). */
export function AppErrorFallback({ error, retry }: { error: Error; retry: () => Promise<void> | void }) {
  const colors = CLASSIC_THEME;
  const goHome = () => {
    if (Platform.OS === "web" && typeof window !== "undefined") window.location.assign("/");
    else void retry();
  };
  if (typeof console !== "undefined") console.error("[app] écran en erreur :", error?.message ?? error);
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 24, backgroundColor: colors.background }}>
      <View accessibilityRole="alert" style={{ backgroundColor: colors.surface, borderRadius: 20, padding: 24, borderWidth: 1, borderColor: colors.border, gap: 14, maxWidth: 480, alignSelf: "center", width: "100%" }}>
        <Text style={{ fontSize: 22, fontWeight: "700", color: colors.text }}>{ERROR_FALLBACK_TITLE}</Text>
        <Text style={{ fontSize: 15, lineHeight: 22, color: colors.muted }}>{ERROR_FALLBACK_BODY}</Text>
        <Pressable accessibilityRole="button" onPress={() => void retry()} style={{ backgroundColor: colors.violet, borderRadius: 14, paddingVertical: 14, alignItems: "center" }}>
          <Text style={{ color: "#FFFFFF", fontSize: 16, fontWeight: "700" }}>Réessayer</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={goHome} style={{ borderRadius: 14, paddingVertical: 12, alignItems: "center", borderWidth: 1, borderColor: colors.border }}>
          <Text style={{ color: colors.violetDark, fontSize: 15, fontWeight: "600" }}>Retour à l’accueil</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}
