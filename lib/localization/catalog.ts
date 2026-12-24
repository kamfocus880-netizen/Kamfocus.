import english from "../../locales/en.json";
import arabic from "../../locales/ar.json";
import bengali from "../../locales/bn.json";
import type { AppLocale, TranslatedLocale } from "./core";

export type LocaleCatalog = Record<string, string>;
export const uiCatalog: Record<TranslatedLocale, LocaleCatalog> = {
  en: english,
  ar: arabic,
  bn: bengali,
};

/** Sur natif et dans les tests Node, tous les dictionnaires sont déjà chargés de façon synchrone. */
export async function ensureLocaleCatalog(_locale: AppLocale): Promise<boolean> {
  return false;
}
