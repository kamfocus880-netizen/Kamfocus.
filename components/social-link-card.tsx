import { Linking, Platform, View } from "react-native";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { KAM, ui } from "@/components/kam-focus-ui";
import { linkPlatformLabel, PLATFORM_LABELS, type SocialPlatform } from "@/shared/social-links";

/** Ouvre l’adresse d’origine : application de la plateforme sur mobile, nouvel onglet sur le Web. */
export function openExternal(url: string) {
  if (Platform.OS === "web") {
    if (typeof window !== "undefined") window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  void Linking.openURL(url).catch(() => undefined);
}

const BRAND: Record<SocialPlatform, { background: string; color: string }> = {
  youtube: { background: "#FF0000", color: "#FFFFFF" },
  tiktok: { background: "#111111", color: "#FFFFFF" },
  instagram: { background: "#C13584", color: "#FFFFFF" },
  facebook: { background: "#1877F2", color: "#FFFFFF" },
  snapchat: { background: "#FFFC00", color: "#111111" },
};

export function PlatformBadge({ platform }: { platform: SocialPlatform }) {
  const brand = BRAND[platform];
  return (
    <View style={{ alignSelf: "flex-start", borderRadius: 999, backgroundColor: brand.background, paddingHorizontal: 10, paddingVertical: 4 }}>
      <Text translate={false} style={{ color: brand.color, fontSize: 12, fontWeight: "800" }}>{PLATFORM_LABELS[platform]}</Text>
    </View>
  );
}

export type SocialLinkCardProps = {
  url: string;
  platform: string | null;
  title: string | null;
  author: string | null;
  imageUrl: string | null;
  /** Rapport largeur/hauteur de l’image de la carte. */
  aspect?: number;
};

/**
 * Carte d’aperçu : miniature, titre, auteur et plateforme. Un toucher ouvre la plateforme.
 * Sert quand l’intégration est impossible (ou sur l’application mobile).
 */
export function SocialLinkCard({ url, platform, title, author, imageUrl, aspect = 16 / 9 }: SocialLinkCardProps) {
  const { t } = useLocalization();
  const label = linkPlatformLabel(platform);
  const isSocial = Boolean(label);
  const vertical = aspect < 1;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label ? t("Ouvrir sur {0}", label) : t("Ouvrir le lien")}
      onPress={() => openExternal(url)}
      style={{ borderRadius: 16, overflow: "hidden", backgroundColor: KAM.selection, borderWidth: 1, borderColor: KAM.border }}
    >
      {imageUrl ? (
        <View style={{ width: "100%", aspectRatio: vertical ? 4 / 3 : aspect, backgroundColor: "#08050C" }}>
          <Image source={{ uri: imageUrl }} style={{ width: "100%", height: "100%" }} contentFit="cover" accessibilityIgnoresInvertColors />
          {isSocial ? (
            <View style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}>
              <View style={{ width: 54, height: 54, borderRadius: 27, backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="play" size={26} color="#FFFFFF" />
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
      <View style={{ padding: 13, gap: 6 }}>
        {isSocial ? <PlatformBadge platform={platform as SocialPlatform} /> : null}
        {title ? <Text translate={false} numberOfLines={3} style={{ color: KAM.text, fontSize: 15, fontWeight: "700", lineHeight: 21 }}>{title}</Text> : null}
        {author ? <Text translate={false} numberOfLines={1} style={ui.body}>{author}</Text> : null}
        {!title && !author ? <Text translate={false} numberOfLines={2} style={ui.body}>{url}</Text> : null}
        <Text translate={false} style={{ color: KAM.cyan, fontWeight: "800", fontSize: 14 }}>{label ? t("Ouvrir sur {0}", label) : t("Ouvrir le lien")}</Text>
      </View>
    </Pressable>
  );
}
