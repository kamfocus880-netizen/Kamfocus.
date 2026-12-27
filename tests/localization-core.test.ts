import { describe, expect, it } from "vitest";
import { uiCatalog } from "../lib/localization/catalog";
import { formatDate, formatNumber, isUiCatalogReady, localizeError, lookupUiTranslation, normalizeNumericInput, resolveAppLocale, translateUiTemplate, translateUiText } from "../lib/localization/core";

describe("localisation automatique", () => {
  it.each([
    ["en", "en"], ["en-US", "en"], ["fr-FR", "fr"], ["ar-TD", "ar"],
    ["ar-SD", "ar"], ["ar", "ar"], ["bn-BD", "bn"], ["BN_IN", "bn"],
    ["bn", "bn"], ["es-ES", "fr"], ["fa-IR", "fr"], [undefined, "fr"],
  ] as const)("résout %s vers %s", (input, expected) => {
    expect(resolveAppLocale(input)).toBe(expected);
  });

  it("traduit les libellés de navigation dans les trois catalogues réels", () => {
    expect(translateUiText("Accueil", "en")).toBe("Home");
    expect(translateUiText("Accueil", "ar")).toBe(uiCatalog.ar.Accueil);
    expect(translateUiText("Accueil", "bn")).toBe(uiCatalog.bn.Accueil);
    expect(translateUiText("Accueil", "fr")).toBe("Accueil");
  });

  it("ne laisse pas une chaîne française sans traduction fuiter dans les autres langues", () => {
    expect(translateUiText("Une phrase française inconnue", "en")).toBe("Translation unavailable");
    expect(translateUiText("Une phrase française inconnue", "ar")).toBe("الترجمة غير متاحة");
    expect(translateUiText("Une phrase française inconnue", "bn")).toBe("অনুবাদ উপলভ্য নয়");
  });

  it("affiche le français source tant que le dictionnaire n’est pas encore chargé", () => {
    const originals = { en: uiCatalog.en, ar: uiCatalog.ar, bn: uiCatalog.bn };
    uiCatalog.en = {};
    uiCatalog.ar = {};
    uiCatalog.bn = {};
    try {
      for (const locale of ["en", "ar", "bn"] as const) {
        expect(isUiCatalogReady(locale)).toBe(false);
        expect(translateUiText("Accueil", locale)).toBe("Accueil");
        expect(translateUiText("Musique", locale)).toBe("Musique");
        expect(translateUiText("Photos", locale)).toBe("Photos");
        expect(lookupUiTranslation("Profil", locale)).toBe("Profil");
        expect(translateUiText("Accueil", locale)).not.toMatch(/Translation unavailable|الترجمة غير متاحة|অনুবাদ উপলভ্য নয়/);
      }
    } finally {
      uiCatalog.en = originals.en;
      uiCatalog.ar = originals.ar;
      uiCatalog.bn = originals.bn;
    }
    expect(isUiCatalogReady("en")).toBe(true);
    expect(translateUiText("Accueil", "en")).toBe("Home");
    expect(translateUiText("Musique", "en")).toBe("Music");
  });

  it("interpole les valeurs verbatim sans traduire ni reformuler le contenu utilisateur", () => {
    const source = "Retirer {0}";
    const value = "kef inti afe khabar chunu — Photos";
    for (const locale of ["en", "ar", "bn", "fr"] as const) {
      expect(translateUiTemplate(source, locale, value)).toContain(value);
    }
  });

  it("le passage d’un label déjà traduit dans un wrapper ne le retraduit pas", () => {
    for (const locale of ["en", "ar", "bn"] as const) {
      const once = translateUiText("Acheter des crédits", locale);
      expect(translateUiText(once, locale)).toBe(once);
      const dynamic = translateUiTemplate("Retirer {0}", locale, "Un nom saisi");
      expect(translateUiText(dynamic, locale)).toBe(dynamic);
    }
  });

  it("normalise les chiffres des champs numériques sans changer les autres caractères", () => {
    expect(normalizeNumericInput("٣٢٣٠٣٢٦٠")).toBe("32303260");
    expect(normalizeNumericInput("৩২৩০৩২৬০")).toBe("32303260");
    expect(normalizeNumericInput("+۲۳۵ ١٢٣٤٥٦٧٨")).toBe("+235 12345678");
    expect(normalizeNumericInput("kef inti — كلام — বাংলা")).toBe("kef inti — كلام — বাংলা");
  });

  it("formate les nombres avec les conventions choisies pour chaque langue", () => {
    expect(formatNumber(12345, "en")).toBe("12,345");
    expect(formatNumber(12345, "fr")).toContain("345");
    expect(formatNumber(12345, "ar")).toMatch(/[٠-٩]/);
    expect(formatNumber(12345, "bn")).toMatch(/[০-৯]/);
  });

  it("formate les dates et heures dans la langue sélectionnée sans données invalides", () => {
    const value = new Date("2026-11-17T12:30:00Z");
    expect(formatDate(value, "en", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" })).toContain("12:30");
    expect(formatDate("not-a-date", "bn")).toBe("");
    expect(formatDate(value, "ar")).toMatch(/[٠-٩]/);
  });

  it("n’affiche aucune erreur externe brute dans une langue non sélectionnée", () => {
    for (const locale of ["en", "ar", "bn", "fr"] as const) {
      const raw = "A provider failure with private debug details";
      expect(localizeError(new Error(raw), locale)).not.toContain(raw);
      expect(localizeError(new Error("Le mot de passe ne peut pas être composé uniquement d’espaces."), locale))
        .toBe(translateUiText("Le mot de passe ne peut pas être composé uniquement d’espaces.", locale));
    }
  });
});
