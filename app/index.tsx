import { useThemeContext } from "@/lib/theme-provider";
import { ActivityIndicator, View } from "react-native";
import { useEffect } from "react";
import { useRouter } from "expo-router";
import { refreshServerAuth } from "@/lib/server-auth";
import { KAM } from "@/components/kam-focus-ui";
import { PublicPageHead } from "@/components/public-page-head";

export default function EntryScreen() {
  useThemeContext();
  const router = useRouter();

  useEffect(() => {
    let active = true;
    void refreshServerAuth()
      .then((user) => {
        if (active) router.replace(user?.isVerified ? "/(tabs)" : "/login");
      })
      .catch(() => {
        if (active) router.replace("/login");
      });
    return () => {
      active = false;
    };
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
