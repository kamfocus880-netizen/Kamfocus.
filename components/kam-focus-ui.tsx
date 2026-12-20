import Ionicons from "@expo/vector-icons/Ionicons";
import { useState, type ReactNode } from "react";
import { Image, ScrollView, StyleSheet, View, type PressableProps, type StyleProp, type TextInputProps, type TextStyle, type ViewStyle } from "react-native";
import { LocalizedPressable as Pressable, LocalizedText as Text, LocalizedTextInput as TextInput } from "@/lib/localization/runtime";
import { KAM } from "@/lib/app-theme";
import { useThemeContext } from "@/lib/theme-provider";
import { NotificationBell } from "@/components/notification-bell";

export { KAM };

export function Screen({ children }: { children: ReactNode }) {
  useThemeContext();
  const styles = makeStyles();
  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.screenContent}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      {children}
    </ScrollView>
  );
}

export function ScreenHeader({
  eyebrow,
  title,
  subtitle,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
}) {
  useThemeContext();
  const styles = makeStyles();
  return (
    <View style={styles.header}>
      <View style={styles.brandRow}>
        <View style={styles.brandChip}>
          <Ionicons name="diamond-outline" size={14} color={KAM.violet} accessibilityElementsHidden importantForAccessibility="no" />
          <Text translate={false} style={styles.brandName}>KAM FOCUS</Text>
        </View>
        <View style={[ui.row, { gap: 10 }]}>
          <NotificationBell />
          <View style={styles.brandAccent} />
        </View>
      </View>
      {eyebrow ? <Text style={styles.eyebrow}>{eyebrow.toUpperCase()}</Text> : null}
      <Text style={styles.title}>{title}</Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </View>
  );
}

export function GlassCard({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  useThemeContext();
  const styles = makeStyles();
  return <View style={[styles.card, style]}>{children}</View>;
}

export function SettingsSection({
  title,
  summary,
  icon,
  children,
  defaultExpanded = false,
}: {
  title: string;
  summary?: string;
  icon: keyof typeof Ionicons.glyphMap;
  children: ReactNode;
  defaultExpanded?: boolean;
}) {
  useThemeContext();
  const styles = makeStyles();
  const [expanded, setExpanded] = useState(defaultExpanded);
  return (
    <View style={styles.settingsGroup}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        style={({ pressed }) => [styles.settingsTrigger, pressed && styles.buttonPressed]}
      >
        <View style={styles.settingsIconWrap}><Ionicons name={icon} size={19} color={KAM.violet} /></View>
        <View style={styles.settingsTitleWrap}>
          <Text style={styles.settingsTitle}>{title}</Text>
          {summary ? <Text style={styles.settingsSummary}>{summary}</Text> : null}
        </View>
        <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={18} color={KAM.muted} />
      </Pressable>
      {expanded ? <View style={styles.settingsBody}>{children}</View> : null}
    </View>
  );
}

export function PrimaryButton({
  title,
  onPress,
  disabled,
  icon,
  secondary,
  style,
}: {
  title: string;
  onPress?: PressableProps["onPress"];
  disabled?: boolean;
  icon?: keyof typeof Ionicons.glyphMap;
  secondary?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  useThemeContext();
  const styles = makeStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        secondary && styles.buttonSecondary,
        disabled && styles.buttonDisabled,
        pressed && !disabled && styles.buttonPressed,
        style,
      ]}
    >
      {icon ? <Ionicons name={icon} size={18} color={disabled || secondary ? KAM.muted : KAM.onPrimary} /> : null}
      <Text style={[styles.buttonText, secondary && styles.buttonTextSecondary, disabled && styles.buttonTextDisabled]}>{title}</Text>
    </Pressable>
  );
}

export function Pill({
  children,
  tone = "violet",
}: {
  children: ReactNode;
  tone?: "violet" | "cyan" | "warning" | "success";
}) {
  useThemeContext();
  const styles = makeStyles();
  const color = tone === "cyan" ? KAM.cyan : tone === "warning" ? KAM.warning : tone === "success" ? KAM.success : KAM.violet;
  return (
    <View style={[styles.pill, { borderColor: `${color}55`, backgroundColor: `${color}16` }]}>
      <Text style={[styles.pillText, { color }]}>{children}</Text>
    </View>
  );
}

export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  multiline,
  keyboardType,
  autoCapitalize,
  maxLength,
  secureTextEntry,
  editable,
  autoComplete,
  textContentType,
  inputMode,
  autoCorrect,
  enterKeyHint,
  onSubmitEditing,
  large,
  testID,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  /** Grande saisie centrée (code de vérification) : cible tactile confortable sur téléphone. */
  large?: boolean;
  testID?: string;
} & Pick<TextInputProps, "multiline" | "keyboardType" | "autoCapitalize" | "maxLength" | "secureTextEntry" | "editable" | "autoComplete" | "textContentType" | "inputMode" | "autoCorrect" | "enterKeyHint" | "onSubmitEditing">) {
  useThemeContext();
  const styles = makeStyles();
  return (
    <View style={styles.fieldWrap}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={KAM.muted}
        multiline={multiline}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        maxLength={maxLength}
        secureTextEntry={secureTextEntry}
        editable={editable}
        autoComplete={autoComplete}
        textContentType={textContentType}
        inputMode={inputMode}
        autoCorrect={autoCorrect}
        enterKeyHint={enterKeyHint}
        onSubmitEditing={onSubmitEditing}
        testID={testID}
        selectionColor={KAM.violet}
        style={[styles.input, multiline && styles.inputMultiline, large && styles.inputLarge]}
      />
    </View>
  );
}

export function FocusMark({ size = 54 }: { size?: number }) {
  return (
    <Image
      source={require("../assets/images/icon.png")}
      style={{ width: size, height: size, borderRadius: size * 0.23 }}
      resizeMode="cover"
    />
  );
}

export function InlineNotice({
  children,
  tone = "muted",
}: {
  children: ReactNode;
  tone?: "muted" | "warning" | "error" | "success";
}) {
  useThemeContext();
  const styles = makeStyles();
  const color = tone === "warning" ? KAM.warning : tone === "error" ? KAM.danger : tone === "success" ? KAM.success : KAM.muted;
  return <Text style={[styles.notice, { color }]}>{children}</Text>;
}

export function SmallLabel({ children }: { children: ReactNode }) {
  useThemeContext();
  const styles = makeStyles();
  return <Text style={styles.smallLabel}>{children}</Text>;
}

type UiStyles = {
  row: ViewStyle;
  spread: ViewStyle;
  stack: ViewStyle;
  section: ViewStyle;
  cardTitle: TextStyle;
  body: TextStyle;
  number: TextStyle;
};

export const ui = Object.defineProperties({
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
  spread: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  stack: { gap: 12 },
  section: { gap: 14, marginTop: 22 },
}, {
  cardTitle: { enumerable: true, get: (): TextStyle => ({ color: KAM.text, fontSize: 16, fontWeight: "700" }) },
  body: { enumerable: true, get: (): TextStyle => ({ color: KAM.muted, fontSize: 14, lineHeight: 21 }) },
  number: { enumerable: true, get: (): TextStyle => ({ color: KAM.text, fontSize: 28, fontWeight: "800", letterSpacing: -0.7 }) },
}) as UiStyles;

function makeStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: KAM.background },
    screenContent: { width: "100%", maxWidth: 820, alignSelf: "center", paddingHorizontal: 20, paddingTop: 18, paddingBottom: 34, gap: 16 },
    header: { gap: 7, marginBottom: 4, padding: 17, borderRadius: 22, backgroundColor: KAM.selection, borderWidth: 1, borderColor: KAM.border, overflow: "hidden" },
    brandRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 5 },
    brandChip: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: KAM.surface, borderRadius: 99, paddingHorizontal: 10, paddingVertical: 5, borderWidth: 1, borderColor: KAM.border },
    brandName: { color: KAM.violetDark, fontSize: 9, fontWeight: "900", letterSpacing: 1.2 },
    brandAccent: { width: 8, height: 8, borderRadius: 4, backgroundColor: KAM.success, borderWidth: 1, borderColor: "#FFFFFF" },
    eyebrow: { color: KAM.violetDark, fontSize: 10, fontWeight: "800", letterSpacing: 1.5 },
    title: { color: KAM.text, fontSize: 29, fontWeight: "800", letterSpacing: -0.7 },
    subtitle: { color: KAM.muted, fontSize: 14, lineHeight: 21, maxWidth: 420 },
    card: { borderRadius: 20, padding: 18, backgroundColor: KAM.surface, borderWidth: 1, borderColor: KAM.border, gap: 13, shadowColor: "#000000", shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.18, shadowRadius: 14, elevation: 2 },
    button: { minHeight: 50, paddingHorizontal: 18, paddingVertical: 13, borderRadius: 15, backgroundColor: KAM.violet, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 9 },
    buttonSecondary: { backgroundColor: KAM.surfaceStrong, borderWidth: 1, borderColor: KAM.border },
    buttonDisabled: { backgroundColor: KAM.surfaceStrong, borderWidth: 1, borderColor: KAM.border },
    buttonTextDisabled: { color: KAM.muted },
    buttonPressed: { transform: [{ scale: 0.985 }], opacity: 0.9 },
    buttonText: { color: KAM.onPrimary, fontWeight: "800", fontSize: 14 },
    buttonTextSecondary: { color: KAM.text },
    pill: { alignSelf: "flex-start", borderWidth: 1, borderRadius: 100, paddingHorizontal: 10, paddingVertical: 5 },
    pillText: { fontSize: 11, fontWeight: "700" },
    fieldWrap: { gap: 8 },
    fieldLabel: { color: KAM.muted, fontSize: 12, fontWeight: "700" },
    input: { backgroundColor: KAM.surface, borderWidth: 1, borderColor: KAM.border, borderRadius: 14, minHeight: 52, paddingHorizontal: 14, color: KAM.text, fontSize: 16 },
    inputLarge: { minHeight: 64, fontSize: 28, fontWeight: "800", letterSpacing: 6, textAlign: "center" },
    inputMultiline: { minHeight: 124, paddingTop: 13, textAlignVertical: "top" },
    markWrap: { backgroundColor: KAM.selection, borderWidth: 1, borderColor: KAM.border, alignItems: "center", justifyContent: "center" },
    notice: { fontSize: 12, lineHeight: 18 },
    smallLabel: { color: KAM.muted, fontSize: 11, letterSpacing: 0.4 },
    settingsGroup: { gap: 9 },
    settingsTrigger: { minHeight: 66, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 13, paddingVertical: 11, backgroundColor: KAM.surface, borderRadius: 17, borderWidth: 1, borderColor: KAM.border },
    settingsIconWrap: { width: 38, height: 38, borderRadius: 13, backgroundColor: KAM.selection, alignItems: "center", justifyContent: "center" },
    settingsTitleWrap: { flex: 1, gap: 3 },
    settingsTitle: { color: KAM.text, fontSize: 14, fontWeight: "800" },
    settingsSummary: { color: KAM.muted, fontSize: 12, lineHeight: 17 },
    settingsBody: { gap: 9 },
  });
}
