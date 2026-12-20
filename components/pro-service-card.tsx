import { Linking, Platform } from "react-native";
import { GlassCard, PrimaryButton, ui } from "@/components/kam-focus-ui";
import { LocalizedText as Text } from "@/lib/localization/runtime";

export function openCommanderPro(): void {
  if (Platform.OS === "web" && typeof window !== "undefined") window.location.assign("/commander-pro");
  else void Linking.openURL("https://kamfocus.com/commander-pro").catch(() => undefined);
}

/** Appel discret vers le service clé en main « Commander une pub / un clip pro ». */
export function ProServiceCard() {
  return <GlassCard>
    <Text style={ui.cardTitle}>Commander une pub / un clip pro</Text>
    <Text style={ui.body}>Vous êtes un commerce, un artiste ou un créateur TikTok ? Kam Focus réalise pour vous une pub vidéo, un clip musical, un pack de visuels ou une musique sur mesure.</Text>
    <PrimaryButton title="Commander une création pro" icon="briefcase-outline" secondary onPress={openCommanderPro} />
  </GlassCard>;
}
