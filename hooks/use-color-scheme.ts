import { useThemeContext } from "@/lib/theme-provider";

/** Les deux palettes Kam Focus sont claires; le choix utilisateur porte sur la palette, pas sur le mode système. */
export function useColorScheme() {
  useThemeContext();
  return "light" as const;
}
