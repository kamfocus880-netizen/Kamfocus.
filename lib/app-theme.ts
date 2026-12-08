import { SKY_THEME } from "@/lib/sky-theme";

export type AppTheme = "classic" | "sky";
export type AppThemePalette = { [Key in keyof typeof SKY_THEME]: string };

/** « Ancien thème »: the historical violet palette, matching the purple logo.
 *  It is the default again since December 2026; « Ciel bleu » stays selectable. */
export const CLASSIC_THEME: AppThemePalette = {
  background: "#F6F4FB",
  surface: "#FFFFFF",
  surfaceStrong: "#FAF8FD",
  border: "rgba(91,67,145,0.2)",
  text: "#30254B",
  muted: "#655A76",
  violet: "#7654C8",
  violetDark: "#4E318F",
  cyan: "#5B58A8",
  success: "#27734A",
  warning: "#805400",
  danger: "#B34553",
  selection: "rgba(118,84,200,0.13)",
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
