import type { AppTheme } from "@/lib/app-theme";

/** Only a theme the user picked in the selector is stored here. */
export const THEME_CHOICE_KEY = "kam-focus-appearance-choice";
/** Legacy key: earlier versions also wrote the default automatically, so it cannot prove a choice. */
export const LEGACY_THEME_STORAGE_KEY = "kam-focus-appearance";

export function isAppTheme(value: unknown): value is AppTheme {
  return value === "classic" || value === "sky";
}

/** Returns the explicitly saved theme, or null so the default applies. The legacy value is ignored. */
export async function resolveStoredTheme(read: (key: string) => Promise<string | null>): Promise<AppTheme | null> {
  const choice = await read(THEME_CHOICE_KEY);
  return isAppTheme(choice) ? choice : null;
}
