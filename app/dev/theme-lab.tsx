import { Redirect } from "expo-router";
import { ScrollView, View } from "react-native";

import { GlassCard, KAM, Screen, ScreenHeader } from "@/components/kam-focus-ui";
import { LocalizedPressable as Pressable, LocalizedText as Text } from "@/lib/localization/runtime";
import { getAppThemePalette, type AppTheme } from "@/lib/app-theme";
import { useThemeContext } from "@/lib/theme-provider";

const themeChoices: { value: AppTheme; label: string }[] = [
  { value: "classic", label: "Luxe noir & or" },
  { value: "sky", label: "Ivoire & or" },
];

export default function ThemeLabScreen() {
  return __DEV__ ? <ThemeLabContent /> : <Redirect href="/" />;
}

function ThemeLabContent() {
  const { theme, setTheme } = useThemeContext();
  const palette = getAppThemePalette(theme);
  const swatches = Object.entries(palette) as [keyof typeof palette, string][];

  return (
    <Screen>
      <ScreenHeader title="Bac à sable du thème" subtitle="Aperçu des deux palettes Kam Focus." />
      <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 20 }}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          {themeChoices.map((choice) => {
            const selected = theme === choice.value;
            return (
              <Pressable
                key={choice.value}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => setTheme(choice.value)}
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: 52,
                  justifyContent: "center",
                  borderWidth: 1,
                  borderRadius: 14,
                  borderColor: selected ? KAM.violet : KAM.border,
                  backgroundColor: selected ? KAM.selection : KAM.surface,
                  paddingHorizontal: 12,
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <Text style={{ color: KAM.text, fontWeight: "700", textAlign: "center" }}>{choice.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <GlassCard style={{ backgroundColor: KAM.surfaceStrong, gap: 8 }}>
          {swatches.map(([name, color]) => (
            <View key={name} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1, borderColor: KAM.border, backgroundColor: color }} />
                <Text translate={false} style={{ color: KAM.text, fontWeight: "600" }}>{name}</Text>
              </View>
              <Text translate={false} style={{ color: KAM.muted, fontSize: 12 }}>{color}</Text>
            </View>
          ))}
        </GlassCard>
      </ScrollView>
    </Screen>
  );
}
