import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Appearance, View } from "react-native";
import { colorScheme as nativewindColorScheme, vars } from "nativewind";

import { getAppThemePalette, setActiveAppTheme, type AppTheme } from "@/lib/app-theme";

const THEME_STORAGE_KEY = "kam-focus-appearance";

type ThemeContextValue = {
  theme: AppTheme;
  setTheme: (theme: AppTheme) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<AppTheme>("sky");
  const [storageReady, setStorageReady] = useState(false);

  const applyTheme = useCallback((selectedTheme: AppTheme) => {
    const palette = getAppThemePalette(selectedTheme);
    nativewindColorScheme.set("light");
    Appearance.setColorScheme?.("light");
    if (typeof document !== "undefined") {
      const root = document.documentElement;
      root.dataset.theme = selectedTheme;
      root.classList.remove("dark");
      const variables: Record<string, string> = {
        primary: palette.violet,
        background: palette.background,
        surface: palette.surface,
        foreground: palette.text,
        muted: palette.muted,
        border: palette.border,
        success: palette.success,
        warning: palette.warning,
        error: palette.danger,
      };
      Object.entries(variables).forEach(([token, value]) => {
        root.style.setProperty(`--color-${token}`, value);
      });
    }
  }, []);

  const setTheme = useCallback((nextTheme: AppTheme) => {
    setThemeState(nextTheme);
    setActiveAppTheme(nextTheme);
    applyTheme(nextTheme);
  }, [applyTheme]);

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(THEME_STORAGE_KEY)
      .then((saved) => {
        if (!active || (saved !== "classic" && saved !== "sky")) return;
        setThemeState(saved);
        setActiveAppTheme(saved);
        applyTheme(saved);
      })
      .catch(() => undefined)
      .finally(() => { if (active) setStorageReady(true); });
    return () => { active = false; };
  }, [applyTheme]);

  useEffect(() => {
    setActiveAppTheme(theme);
    applyTheme(theme);
    if (storageReady) void AsyncStorage.setItem(THEME_STORAGE_KEY, theme).catch(() => undefined);
  }, [applyTheme, storageReady, theme]);

  const themeVariables = useMemo(() => {
    const palette = getAppThemePalette(theme);
    return vars({
      "color-primary": palette.violet,
      "color-background": palette.background,
      "color-surface": palette.surface,
      "color-foreground": palette.text,
      "color-muted": palette.muted,
      "color-border": palette.border,
      "color-success": palette.success,
      "color-warning": palette.warning,
      "color-error": palette.danger,
    });
  }, [theme]);

  const value = useMemo(() => ({ theme, setTheme }), [setTheme, theme]);

  return (
    <ThemeContext.Provider value={value}>
      <View style={[{ flex: 1 }, themeVariables]}>{children}</View>
    </ThemeContext.Provider>
  );
}

export function useThemeContext(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useThemeContext must be used within ThemeProvider");
  return ctx;
}
