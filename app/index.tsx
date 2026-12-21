import { useThemeContext } from "@/lib/theme-provider";
import { ActivityIndicator, View } from "react-native";
import { useEffect } from "react";
import { useRouter } from "expo-router";
import { KAM } from "@/components/kam-focus-ui";
import { PublicPageHead } from "@/components/public-page-head";

/**
 * Arrivée sur kamfocus.com : tout le monde (visiteur ou membre) arrive sur l’accueil.
 * Les visiteurs naviguent librement ; la connexion n’est demandée que pour créer, réagir ou commenter.
 */
export default function EntryScreen() {
  useThemeContext();
  const router = useRouter();

  useEffect(() => {
    router.replace("/(tabs)");
  }, [router]);

  return (
    <>
    <PublicPageHead page="home" />
    <View className="flex-1 items-center justify-center" style={{ backgroundColor: KAM.background }}>
      <ActivityIndicator color={KAM.violet} size="large" />
    </View>
    </>
  );
}
