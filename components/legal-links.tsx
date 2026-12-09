import { KAM } from "@/components/kam-focus-ui";
import { Link } from "expo-router";
import { View } from "react-native";
import { useLocalization } from "@/lib/localization/runtime";

/** Discreet public links to the privacy policy and terms, reachable without signing in. */
export function LegalLinks() {
  const { t } = useLocalization();
  const linkStyle = { color: KAM.muted, fontSize: 12, textDecorationLine: "underline" as const };
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", alignItems: "center", gap: 8, paddingVertical: 4 }}>
      <Link href="/privacy" style={linkStyle}>{t("Politique de confidentialité")}</Link>
      <Link href="/terms" style={linkStyle}>{t("Conditions d’utilisation")}</Link>
    </View>
  );
}
