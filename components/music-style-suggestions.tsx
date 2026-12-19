import { StyleSheet, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { LocalizedPressable as Pressable, LocalizedText as Text, useLocalization } from "@/lib/localization/runtime";
import { useThemeContext } from "@/lib/theme-provider";
import { KAM } from "@/components/kam-focus-ui";
import { MUSIC_STYLE_SUGGESTIONS, activeMusicStyle, type MusicStyleId } from "@/shared/music-suggestions";

/** Style chips shown in music mode, just above the "Ambiance musicale" field. */
export function MusicStyleSuggestions({ prompt, disabled = false, onSelect }: {
  prompt: string;
  disabled?: boolean;
  onSelect: (id: MusicStyleId) => void;
}) {
  const { t } = useLocalization();
  useThemeContext();
  const styles = makeStyles();
  const active = activeMusicStyle(prompt);
  return (
    <View style={styles.wrap}>
      <Text style={styles.title}>Suggestions de musique</Text>
      <View style={styles.chips}>
        {MUSIC_STYLE_SUGGESTIONS.map((style) => {
          const selected = active === style.id;
          return (
            <Pressable
              key={style.id}
              accessibilityRole="button"
              accessibilityLabel={t("Suggestion de musique : {0}", style.label)}
              accessibilityState={{ disabled, selected }}
              disabled={disabled}
              onPress={() => onSelect(style.id)}
              style={({ pressed }) => [styles.chip, selected && styles.chipActive, pressed && styles.pressed, disabled && styles.disabled]}
            >
              <Ionicons name={selected ? "checkmark-circle" : "musical-note"} size={15} color={selected ? KAM.violetDark : KAM.violet} />
              <Text translate={false} style={[styles.chipLabel, selected && styles.chipLabelActive]}>{style.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={styles.hint}>Touchez un style pour remplir l’ambiance musicale. Vous pouvez ajouter vos propres détails.</Text>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  wrap: { gap: 8 },
  title: { color: KAM.text, fontWeight: "700" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: KAM.border,
    backgroundColor: KAM.surface,
  },
  chipActive: { borderWidth: 2, borderColor: KAM.violet, backgroundColor: KAM.selection },
  chipLabel: { color: KAM.text, fontWeight: "600", fontSize: 14 },
  chipLabelActive: { color: KAM.violetDark, fontWeight: "800" },
  hint: { color: KAM.muted, fontSize: 12 },
  pressed: { opacity: 0.78 },
  disabled: { opacity: 0.55 },
});
