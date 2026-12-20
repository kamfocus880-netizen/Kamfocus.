import { describe, expect, it } from "vitest";

import { CLASSIC_THEME, DEFAULT_APP_THEME, } from "@/lib/app-theme";
import { LEGACY_THEME_STORAGE_KEY, THEME_CHOICE_KEY, resolveStoredTheme } from "@/lib/theme-preference";

function reader(values: Record<string, string>) {
  return async (key: string) => values[key] ?? null;
}

describe("thème par défaut", () => {
  it("le thème luxe noir & or est le thème par défaut", () => {
    expect(DEFAULT_APP_THEME).toBe("classic");
    expect(CLASSIC_THEME.violet).toBe("#D4AF37");
    expect(CLASSIC_THEME.background).toBe("#08090D");
  });

  it("sans choix enregistré, aucun thème n’est imposé (le défaut s’applique)", async () => {
    await expect(resolveStoredTheme(reader({}))).resolves.toBeNull();
  });

  it("ignore l’ancienne clé, écrite automatiquement même sans choix", async () => {
    await expect(resolveStoredTheme(reader({ [LEGACY_THEME_STORAGE_KEY]: "sky" }))).resolves.toBeNull();
  });

  it("respecte un choix explicite de l’utilisateur", async () => {
    await expect(resolveStoredTheme(reader({ [THEME_CHOICE_KEY]: "sky" }))).resolves.toBe("sky");
    await expect(resolveStoredTheme(reader({ [THEME_CHOICE_KEY]: "classic" }))).resolves.toBe("classic");
    await expect(resolveStoredTheme(reader({ [THEME_CHOICE_KEY]: "dark" }))).resolves.toBeNull();
  });
});
