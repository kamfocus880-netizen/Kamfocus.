import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CLASSIC_THEME, getActiveAppTheme, getAppThemePalette, KAM, setActiveAppTheme } from "@/lib/app-theme";
import { SKY_THEME } from "@/lib/sky-theme";

beforeEach(() => setActiveAppTheme("sky"));
afterEach(() => setActiveAppTheme("sky"));

describe("thèmes Kam Focus", () => {
  it("expose l’ancien thème violet et le thème ciel comme palettes distinctes", () => {
    expect(getAppThemePalette("classic")).toBe(CLASSIC_THEME);
    expect(getAppThemePalette("sky")).toBe(SKY_THEME);
    expect(CLASSIC_THEME.violet).not.toBe(SKY_THEME.violet);
  });

  it("met à jour les couleurs actives pour les composants réactifs", () => {
    setActiveAppTheme("classic");
    expect(getActiveAppTheme()).toBe("classic");
    expect(KAM.violet).toBe(CLASSIC_THEME.violet);

    setActiveAppTheme("sky");
    expect(getActiveAppTheme()).toBe("sky");
    expect(KAM.violet).toBe(SKY_THEME.violet);
  });
});
