import { Colors, type ThemeColorPalette } from "@/constants/theme";
import { getAppThemePalette } from "@/lib/app-theme";
import { useThemeContext } from "@/lib/theme-provider";

/** Retourne la palette Kam Focus courante, réactive aux choix classic/sky. */
export function useColors(): ThemeColorPalette {
  const { theme } = useThemeContext();
  const palette = getAppThemePalette(theme);
  return {
    ...Colors.light,
    background: palette.background,
    foreground: palette.text,
    text: palette.text,
    primary: palette.violet,
    tint: palette.violet,
    muted: palette.muted,
    icon: palette.muted,
    tabIconDefault: palette.muted,
    tabIconSelected: palette.violet,
    surface: palette.surface,
    border: palette.border,
    success: palette.success,
    warning: palette.warning,
    error: palette.danger,
  };
}
