import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { uiCatalog } from "../lib/localization/catalog";
import { VIDEO_SUGGESTIONS } from "../shared/video-inspiration";
import { accountAuthErrorMessage, AccountAuthError, validateNewPassword } from "../shared/account-auth";

function tokens(text: string): string[] {
  return [...text.matchAll(/\{\d+\}/g)].map((match) => match[0]).sort();
}

describe("catalogues complets de l’interface", () => {
  it("possède les mêmes clés pour anglais, arabe et bengali, sans chaîne vide", () => {
    const keys = Object.keys(uiCatalog.en).sort();
    expect(keys.length).toBeGreaterThan(650);
    expect(Object.keys(uiCatalog.ar).sort()).toEqual(keys);
    expect(Object.keys(uiCatalog.bn).sort()).toEqual(keys);
    for (const catalog of Object.values(uiCatalog)) {
      for (const [source, translated] of Object.entries(catalog)) {
        expect(translated.trim(), source).not.toBe("");
        expect(tokens(translated), source).toEqual(tokens(source));
      }
    }
  });

  it("couvre les messages d’authentification et les validations de mot de passe", () => {
    const sources = [
      accountAuthErrorMessage(new AccountAuthError("invalid_credentials")),
      accountAuthErrorMessage(new AccountAuthError("email_unverified")),
      accountAuthErrorMessage(new AccountAuthError("invalid_code")),
      accountAuthErrorMessage(new AccountAuthError("weak_password")),
      accountAuthErrorMessage(new AccountAuthError("setup_expired")),
      accountAuthErrorMessage(new AccountAuthError("network")),
      accountAuthErrorMessage(new AccountAuthError("rate_limited")),
      accountAuthErrorMessage(new AccountAuthError("unavailable")),
      accountAuthErrorMessage(new AccountAuthError("identity_conflict")),
      accountAuthErrorMessage(new AccountAuthError("session_exchange")),
      accountAuthErrorMessage(new AccountAuthError("configuration")),
      validateNewPassword("          ", "          "),
      validateNewPassword("0123456789", "différent"),
    ].filter((source): source is string => source !== null);
    for (const locale of ["en", "ar", "bn"] as const) {
      for (const source of sources) expect(uiCatalog[locale][source], `${locale}: ${source}`).toBeTruthy();
    }
  });

  it("traduit les titres et prompts de toutes les suggestions vidéo système", () => {
    for (const locale of ["en", "ar", "bn"] as const) {
      for (const suggestion of VIDEO_SUGGESTIONS) {
        expect(uiCatalog[locale][suggestion.title], `${locale}: ${suggestion.title}`).toBeTruthy();
        expect(uiCatalog[locale][suggestion.prompt], `${locale}: ${suggestion.prompt}`).toBeTruthy();
      }
    }
  });

  it("traduit le sélecteur de durée vidéo et toutes ses options", () => {
    const sources = [
      "Durée de la vidéo",
      "Durée de la vidéo : {0} secondes",
      "8 secondes",
      "10 secondes",
      "12 secondes",
      "15 secondes",
    ];
    for (const locale of ["en", "ar", "bn"] as const) {
      for (const source of sources) expect(uiCatalog[locale][source], `${locale}: ${source}`).toBeTruthy();
    }
  });

  it("décrit les mêmes permissions iOS dans chacune des quatre langues", () => {
    let keys: string[] | undefined;
    for (const locale of ["en", "fr", "ar", "bn"] as const) {
      const file = JSON.parse(readFileSync(new URL("../locales/native/" + locale + ".json", import.meta.url), "utf8")) as {
        ios: Record<string, string>;
        android: Record<string, string>;
      };
      // Les clés NS* sont propres à iOS : elles ne doivent jamais aller dans les ressources Android
      // (le lint ExtraTranslation ferait échouer lintVitalRelease).
      expect(Object.keys(file.android)).toEqual([]);
      const catalog = file.ios;
      keys ??= Object.keys(catalog).sort();
      expect(Object.keys(catalog).sort()).toEqual(keys);
      expect(keys).toContain("NSPhotoLibraryUsageDescription");
      for (const text of Object.values(catalog)) expect(text.trim()).not.toBe("");
    }
  });
});
