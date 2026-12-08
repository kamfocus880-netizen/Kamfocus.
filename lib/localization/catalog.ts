import english from "../../locales/en.json";
import arabic from "../../locales/ar.json";
import bengali from "../../locales/bn.json";
import type { TranslatedLocale } from "./core";

export type LocaleCatalog = Record<string, string>;
export const uiCatalog: Record<TranslatedLocale, LocaleCatalog> = {
  en: english,
  ar: arabic,
  bn: bengali,
};
