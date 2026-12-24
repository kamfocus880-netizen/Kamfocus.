import type { AppLocale, TranslatedLocale } from "./core";

export type LocaleCatalog = Record<string, string>;

export const uiCatalog: Record<TranslatedLocale, LocaleCatalog> = {
  en: {},
  ar: {},
  bn: {},
};

const loaded = new Set<TranslatedLocale>();
const pending = new Map<TranslatedLocale, Promise<boolean>>();

const loaders: Record<TranslatedLocale, () => Promise<{ default: LocaleCatalog }>> = {
  en: () => import("../../locales/en.json"),
  ar: () => import("../../locales/ar.json"),
  bn: () => import("../../locales/bn.json"),
};

/**
 * Sur le web, le français est la langue source (0 Ko supplémentaire).
 * Les dictionnaires EN / AR / BN (~944 Ko au total) sont chargés à la demande uniquement
 * si l’utilisateur utilise ou sélectionne une de ces langues.
 */
export async function ensureLocaleCatalog(locale: AppLocale): Promise<boolean> {
  if (locale === "fr" || loaded.has(locale)) return false;
  const inflight = pending.get(locale);
  if (inflight) return inflight;
  const task = loaders[locale]()
    .then((mod) => {
      uiCatalog[locale] = mod.default;
      loaded.add(locale);
      return true;
    })
    .catch(() => false)
    .finally(() => {
      pending.delete(locale);
    });
  pending.set(locale, task);
  return task;
}
