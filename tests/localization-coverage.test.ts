import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { lookupUiTranslation } from "../lib/localization/core";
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
      .filter((path) => !relative(root, path).startsWith("components/admin-dashboard/") && relative(root, path) !== "components/admin-monetization.tsx");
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
});
