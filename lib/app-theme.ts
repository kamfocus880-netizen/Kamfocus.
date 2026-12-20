import { SKY_THEME } from "@/lib/sky-theme";

export type AppTheme = "classic" | "sky";
export type AppThemePalette = { [Key in keyof typeof SKY_THEME]: string };

/** « Luxe noir & or » : thème par défaut depuis décembre 2026 — fond obsidienne, accents or champagne.
 *  La clé historique « classic » est conservée pour que les choix déjà enregistrés restent valides.
 *  « Ivoire & or » (clé « sky ») reste sélectionnable comme variante claire. */
export const CLASSIC_THEME: AppThemePalette = {
  background: "#08090D",
  surface: "#0F1118",
  surfaceStrong: "#161924",
  border: "rgba(212,175,55,0.22)",
  text: "#F8F6F1",
  muted: "#A7AEBC",
  violet: "#D4AF37",
  violetDark: "#F3D37A",
  cyan: "#E6C878",
  success: "#34D399",
  warning: "#F0B94A",
  danger: "#F28B96",
  selection: "rgba(212,175,55,0.14)",
  onPrimary: "#0B0B0F",
};

export const DEFAULT_APP_THEME: AppTheme = "classic";

let activeTheme: AppTheme = DEFAULT_APP_THEME;

export function setActiveAppTheme(theme: AppTheme): void {
  activeTheme = theme;
}

export function getActiveAppTheme(): AppTheme {
  return activeTheme;
}

export function getAppThemePalette(theme: AppTheme = activeTheme): AppThemePalette {
  return theme === "classic" ? CLASSIC_THEME : SKY_THEME;
}

const paletteKeys = Object.keys(SKY_THEME) as (keyof AppThemePalette)[];
export const KAM = Object.defineProperties({}, Object.fromEntries(
  paletteKeys.map((key) => [key, { enumerable: true, get: () => getAppThemePalette()[key] }]),
)) as AppThemePalette;
