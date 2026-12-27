import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider, LocalizedText, LocalizedTextInput } from "../lib/localization/runtime";
import { uiCatalog } from "../lib/localization/catalog";

const fixtures = vi.hoisted(() => ({ language: "fr", inputs: [] as Record<string, unknown>[] }));
vi.mock("expo-localization", () => ({ getLocales: () => [{ languageCode: fixtures.language }] }));
vi.mock("react-native", async () => {
  const { createElement: h, forwardRef } = await import("react");
  return {
    Platform: { OS: "web" },
    AppState: { addEventListener: () => ({ remove: vi.fn() }) },
    I18nManager: { isRTL: false, allowRTL: vi.fn(), forceRTL: vi.fn() },
    Alert: { alert: vi.fn() },
    Text: forwardRef((_props: Record<string, unknown>, _ref) => {
      const styles = (Array.isArray(_props.style) ? _props.style : [_props.style]) as ({ writingDirection?: string } | undefined)[];
      return h("span", { "data-direction": styles.find((style) => style?.writingDirection)?.writingDirection }, _props.children as ReactNode);
    }),
    View: (_props: Record<string, unknown>) => h("div", { dir: (_props.style as { direction?: string })?.direction }, _props.children as ReactNode),
    TextInput: forwardRef((_props: Record<string, unknown>, _ref) => {
      fixtures.inputs.push(_props);
      return h("input", { placeholder: _props.placeholder as string, defaultValue: _props.value as string, "aria-label": _props.accessibilityLabel as string });
    }),
    Pressable: forwardRef((_props: Record<string, unknown>, _ref) => h("button", { "aria-label": _props.accessibilityLabel as string }, _props.children as ReactNode)),
  };
});

function renderLocale(language: string, children: ReactNode): string {
  fixtures.language = language;
  return renderToStaticMarkup(createElement(LocaleProvider, null, children));
}

describe("rendu automatique des langues", () => {
  beforeEach(() => { fixtures.inputs = []; });

  it.each(["en", "ar", "bn"] as const)("traduit tout le texte système visible en %s", (language) => {
    const html = renderLocale(language, createElement("section", null,
      createElement(LocalizedText, null, "Acheter des crédits"),
      createElement(LocalizedText, null, "Photos"),
      createElement(LocalizedTextInput, { value: "", placeholder: "Écrivez avec respect…", accessibilityLabel: "Fermer" }),
    ));
    expect(html).toContain(uiCatalog[language]["Acheter des crédits"]);
    expect(html).not.toContain("Acheter des crédits");
    expect(html).not.toContain("Écrivez avec respect…");
    expect(html).not.toContain("Translation unavailable");
  });

  it("reste entièrement français si le téléphone utilise une langue non prise en charge", () => {
    expect(renderLocale("es", createElement(LocalizedText, null, "Acheter des crédits"))).toContain("Acheter des crédits");
  });

  it("préserve un texte utilisateur même s’il est identique à une clé de l’interface", () => {
    for (const locale of ["en", "ar", "bn"]) {
      const html = renderLocale(locale, createElement(LocalizedText, { translate: false }, "Acheter des crédits — kef inti afe khabar chunu"));
      expect(html).toContain("Acheter des crédits — kef inti afe khabar chunu");
    }
  });

  it("préserve une valeur de prompt et de mot de passe sans traduction ni conversion de chiffres", () => {
    const onChangeText = vi.fn();
    renderLocale("ar", createElement(LocalizedTextInput, { value: "كلام — ٣٢٣٠٣٢٦٠", onChangeText, secureTextEntry: true, keyboardType: "numeric", placeholder: "12345678" }));
    expect(fixtures.inputs[0].value).toBe("كلام — ٣٢٣٠٣٢٦٠");
    (fixtures.inputs[0].onChangeText as (value: string) => void)("٣٢٣٠٣٢٦٠");
    expect(onChangeText).toHaveBeenCalledWith("٣٢٣٠٣٢٦٠");
  });

  it("normalise seulement les chiffres saisis dans les champs numériques", () => {
    const onChangeText = vi.fn();
    renderLocale("bn", createElement(LocalizedTextInput, { value: "", onChangeText, keyboardType: "number-pad", placeholder: "12345678" }));
    (fixtures.inputs[0].onChangeText as (value: string) => void)("৩২৩০৩২৬০");
    expect(onChangeText).toHaveBeenCalledWith("32303260");
  });

  it("les compteurs et les symboles ne deviennent pas une erreur de traduction", () => {
    const html = renderLocale("ar", createElement(LocalizedText, null, 2, "/", 6));
    expect(html).not.toContain("الترجمة غير متاحة");
    expect(html).toContain("٢/٦");
  });

  it("le sens de lecture arabe est RTL et les autres langues restent LTR", () => {
    expect(renderLocale("ar", createElement(LocalizedText, null, "Accueil"))).toContain('dir="rtl"');
    expect(renderLocale("en", createElement(LocalizedText, null, "Accueil"))).toContain('dir="ltr"');
  });

  it("les libellés d’onglets ne restent pas sur le message de repli une fois le catalogue disponible", () => {
    for (const locale of ["en", "ar", "bn"] as const) {
      const html = renderLocale(locale, createElement("nav", null,
        createElement(LocalizedText, null, "Accueil"),
        createElement(LocalizedText, null, "Photos"),
        createElement(LocalizedText, null, "Vidéos"),
        createElement(LocalizedText, null, "Musique"),
        createElement(LocalizedText, null, "Profil"),
      ));
      expect(html).not.toContain("Translation unavailable");
      expect(html).not.toContain("الترجمة غير متاحة");
      expect(html).not.toContain("অনুবাদ উপলভ্য নয়");
      expect(html).toContain(uiCatalog[locale].Accueil);
      expect(html).toContain(uiCatalog[locale].Musique);
    }
  });

  it("traduit une case de consentement sans supprimer son symbole", () => {
    const html = renderLocale("en", createElement(LocalizedText, null, "☑ J’autorise l’envoi de ces photos pour traitement et confirme avoir le droit de les utiliser."));
    expect(html).toContain("☑");
    expect(html).not.toContain("J’autorise");
    expect(html).not.toContain("Translation unavailable");
  });
});
