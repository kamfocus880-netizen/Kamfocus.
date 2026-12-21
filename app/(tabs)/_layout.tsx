import { useThemeContext } from "@/lib/theme-provider";
import { Tabs } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Platform, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HapticTab } from "@/components/haptic-tab";
import { KAM } from "@/components/kam-focus-ui";
import { useLocalization } from "@/lib/localization/runtime";

const iconNames = {
  index: ["home-outline", "home"],
  photos: ["aperture-outline", "aperture"],
  videos: ["videocam-outline", "videocam"],
  music: ["musical-notes-outline", "musical-notes"],
  projects: ["albums-outline", "albums"],
  profile: ["person-circle-outline", "person-circle"],
} as const;

/**
 * Onglets accessibles aux visiteurs sans compte (navigation libre).
 * Les actions personnelles (créer, aimer, commenter, projets, crédits) restent réservées aux comptes :
 * elles ouvrent la fenêtre unifiée Connexion / Créer un compte. /credits, /notifications et /admin restent protégés.
 */
export default function TabLayout() {
  const insets = useSafeAreaInsets();
  const { t } = useLocalization();
  useThemeContext();
  const styles = makeStyles();
  const bottomPadding = Platform.OS === "web" ? 9 : Math.max(insets.bottom, 8);

  return (
    <Tabs
      screenOptions={({ route }) => {
        const names = iconNames[route.name as keyof typeof iconNames] ?? iconNames.index;
        return {
          headerShown: false,
          tabBarButton: HapticTab,
          tabBarActiveTintColor: KAM.violet,
          tabBarInactiveTintColor: KAM.muted,
          tabBarLabelStyle: styles.label,
          tabBarStyle: [styles.bar, { height: 58 + bottomPadding, paddingBottom: bottomPadding }],
          tabBarIcon: ({ color, focused }) => (
            <Ionicons name={focused ? names[1] : names[0]} size={21} color={color} />
          ),
        };
      }}
    >
      <Tabs.Screen name="index" options={{ title: t("Accueil") }} />
      <Tabs.Screen name="photos" options={{ title: t("Photos") }} />
      <Tabs.Screen name="videos" options={{ title: t("Vidéos") }} />
      <Tabs.Screen name="music" options={{ title: t("Musique") }} />
      {/* Projets : retiré de la barre (remplacé par Musique), toujours accessible depuis Profil › « Voir mes créations », l’onglet Musique et les notifications. */}
      <Tabs.Screen name="projects" options={{ title: t("Projets"), href: null, tabBarItemStyle: { display: "none" } }} />
      <Tabs.Screen name="profile" options={{ title: t("Profil") }} />
    </Tabs>
  );
}

function makeStyles() {
  return StyleSheet.create({
  bar: { backgroundColor: KAM.surface, borderTopColor: KAM.border, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 6 },
  label: { fontSize: 9, fontWeight: "700", marginTop: 1 },
});
}
