import { useThemeContext } from "@/lib/theme-provider";
import { Tabs, useRouter, useSegments } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ActivityIndicator, Platform, StyleSheet, View } from "react-native";
import { useEffect } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HapticTab } from "@/components/haptic-tab";
import { KAM } from "@/components/kam-focus-ui";
import { useAuth } from "@/hooks/use-auth";
import { useLocalization } from "@/lib/localization/runtime";

const iconNames = {
  index: ["home-outline", "home"],
  photos: ["aperture-outline", "aperture"],
  videos: ["videocam-outline", "videocam"],
  projects: ["albums-outline", "albums"],
  profile: ["person-circle-outline", "person-circle"],
} as const;

export default function TabLayout() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { t } = useLocalization();
  useThemeContext();
  const styles = makeStyles();
  const { serverAuthenticated, serverAuthLoading } = useAuth({ guardAppState: true });
  const bottomPadding = Platform.OS === "web" ? 9 : Math.max(insets.bottom, 8);

  // (tabs) est l’ancre de la pile : il est monté sous /privacy et /terms. On ne redirige vers la
  // connexion que si un onglet est réellement affiché, sinon les pages publiques basculaient sur /login.
  const segments = useSegments();
  const tabsFocused = segments[0] === "(tabs)";
  useEffect(() => {
    if (tabsFocused && !serverAuthLoading && !serverAuthenticated) router.replace("/login" as never);
  }, [router, tabsFocused, serverAuthLoading, serverAuthenticated]);

  if (serverAuthLoading || !serverAuthenticated) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={KAM.violet} />
      </View>
    );
  }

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
      <Tabs.Screen name="projects" options={{ title: t("Projets") }} />
      <Tabs.Screen name="profile" options={{ title: t("Profil") }} />
    </Tabs>
  );
}

function makeStyles() {
  return StyleSheet.create({
  loading: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: KAM.background },
  bar: { backgroundColor: KAM.surface, borderTopColor: KAM.border, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 6 },
  label: { fontSize: 9, fontWeight: "700", marginTop: 1 },
});
}
