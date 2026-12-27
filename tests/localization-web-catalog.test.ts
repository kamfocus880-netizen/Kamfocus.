import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ensureLocaleCatalog, uiCatalog } from "../lib/localization/catalog.web";

describe("chargement paresseux des catalogues web", () => {
  it("commence vide puis charge l’anglais, l’arabe et le bengali avec les libellés d’onglets", async () => {
    expect(Object.keys(uiCatalog.en)).toHaveLength(0);
    expect(await ensureLocaleCatalog("fr")).toBe(false);
    expect(await ensureLocaleCatalog("en")).toBe(true);
    expect(uiCatalog.en.Accueil).toBe("Home");
    expect(uiCatalog.en.Musique).toBe("Music");
    expect(uiCatalog.en.Vidéos).toBe("Videos");
    expect(uiCatalog.en.Profil).toBe("Profile");
    expect(await ensureLocaleCatalog("en")).toBe(false);

    expect(await ensureLocaleCatalog("ar")).toBe(true);
    expect(await ensureLocaleCatalog("bn")).toBe(true);
    for (const locale of ["en", "ar", "bn"] as const) {
      for (const key of ["Accueil", "Photos", "Vidéos", "Musique", "Profil"]) {
        expect(uiCatalog[locale][key], `${locale}: ${key}`).toBeTruthy();
        expect(uiCatalog[locale][key]).not.toMatch(/Translation unavailable|الترجمة غير متاحة|অনুবাদ উপলভ্য নয়/);
      }
    }
  });

  it("le runtime relit catalogVersion pour recalculer les libellés après le chargement", () => {
    const runtime = readFileSync(new URL("../lib/localization/runtime.tsx", import.meta.url), "utf8");
    expect(runtime).toContain("catalogVersion");
    expect(runtime).toContain('"use no memo"');
    expect(runtime).toContain("translateUiText(source, locale, catalogVersion)");
    expect(runtime).toContain("localizeChildren(children, locale, catalogVersion)");
  });
});
