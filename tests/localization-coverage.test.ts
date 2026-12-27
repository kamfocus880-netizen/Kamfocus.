import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { lookupUiTranslation, translateUiText } from "../lib/localization/core";
import { visibleUiPhrases } from "./helpers/localization-coverage";

const root = new URL("..", import.meta.url).pathname;
function sourceFiles(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : entry.name.endsWith(".tsx") ? [path] : [];
  });
}

describe("couverture homogène des textes d’interface", () => {
  it("tous les textes UI statiques des routes et composants ont une traduction en anglais, arabe et bengali", () => {
    // components/admin-dashboard/ : tableau de bord réservé à l’Admin, volontairement en français (comme les écrans Admin de paiement).
    const files = [...sourceFiles(join(root, "app")), ...sourceFiles(join(root, "components"))]
      .filter((path) => {
        const rel = relative(root, path);
        return !rel.startsWith("components/admin-dashboard/") && rel !== "components/admin-monetization.tsx" && rel !== "app/admin.tsx";
      });
    const missing: string[] = [];
    let phrases = 0;
    for (const path of files) {
      const source = readFileSync(path, "utf8");
      const texts = visibleUiPhrases(source, path);
      phrases += texts.length;
      for (const text of texts) {
        for (const locale of ["en", "ar", "bn"] as const) {
          if (lookupUiTranslation(text, locale) === undefined) missing.push(`${relative(root, path)} (${locale}): ${text}`);
        }
      }
    }
    expect(files.length).toBeGreaterThanOrEqual(30);
    expect(phrases).toBeGreaterThan(500);
    expect(missing).toEqual([]);
  });

  it("les libellés de la barre d’onglets se résolvent dans toutes les langues, sans message de repli", () => {
    const tabs = ["Accueil", "Photos", "Vidéos", "Musique", "Profil", "Projets"];
    const fallback = /^(Translation unavailable|الترجمة غير متاحة|অনুবাদ উপলভ্য নয়)$/;
    for (const source of tabs) {
      expect(translateUiText(source, "fr")).toBe(source);
      for (const locale of ["en", "ar", "bn"] as const) {
        const translated = translateUiText(source, locale);
        expect(lookupUiTranslation(source, locale), `${locale}: ${source}`).toBeTruthy();
        expect(translated, `${locale}: ${source}`).not.toMatch(fallback);
        expect(translated.trim(), `${locale}: ${source}`).not.toBe("");
      }
    }
    expect(translateUiText("Accueil", "en")).toBe("Home");
    expect(translateUiText("Musique", "en")).toBe("Music");
    expect(translateUiText("Vidéos", "en")).toBe("Videos");
    expect(translateUiText("Profil", "en")).toBe("Profile");
  });

  it("les options de voix du studio musique sont traduites dans toutes les langues", () => {
    const labels = ["Auto", "Timbre auto", "Homme", "Femme", "Voix arabe", "Voix française", "Voix anglaise", "Voix bengalie"];
    const fallback = /^(Translation unavailable|الترجمة غير متاحة|অনুবাদ উপলভ্য নয়)$/;
    for (const source of labels) {
      for (const locale of ["en", "ar", "bn"] as const) {
        const translated = translateUiText(source, locale);
        expect(lookupUiTranslation(source, locale), `${locale}: ${source}`).toBeTruthy();
        expect(translated, `${locale}: ${source}`).not.toMatch(fallback);
      }
    }
    expect(translateUiText("Homme", "en")).toBe("Male");
    expect(translateUiText("Femme", "en")).toBe("Female");
    expect(translateUiText("Timbre auto", "en")).toBe("Automatic timbre");
  });
});
