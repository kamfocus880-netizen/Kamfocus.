import { uiCatalog } from "./catalog";

export const SUPPORTED_APP_LOCALES = ["en", "fr", "ar", "bn"] as const;
export type AppLocale = (typeof SUPPORTED_APP_LOCALES)[number];
export type TranslatedLocale = Exclude<AppLocale, "fr">;
export type InterpolationValue = string | number;

const localeTag: Record<AppLocale, string> = {
  en: "en-US",
  fr: "fr-FR",
  ar: "ar-u-nu-arab",
  bn: "bn-BD-u-nu-beng",
};
const missingMessage: Record<TranslatedLocale, string> = {
  en: "Translation unavailable",
  ar: "الترجمة غير متاحة",
  bn: "অনুবাদ উপলভ্য নয়",
};
const unknownErrorMessage: Record<AppLocale, string> = {
  en: "Something went wrong. Please try again.",
  fr: "Une erreur est survenue. Veuillez réessayer.",
  ar: "حدث خطأ. يُرجى المحاولة مرة أخرى.",
  bn: "কিছু সমস্যা হয়েছে। আবার চেষ্টা করুন।",
};

type TemplateMatch = { expression: RegExp; indexes: number[]; translation: string };
type CatalogIndex = {
  catalog: Record<string, string>;
  templates: TemplateMatch[];
  translatedTexts: Set<string>;
  translatedTemplates: RegExp[];
};
const catalogCache = new Map<TranslatedLocale, CatalogIndex>();

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compileTemplate(source: string, translation: string): TemplateMatch {
  const indexes: number[] = [];
  let cursor = 0;
  let expression = "^";
  for (const match of source.matchAll(/\{(\d+)\}/g)) {
    expression += escapeRegExp(source.slice(cursor, match.index)) + "([\\s\\S]*?)";
    indexes.push(Number(match[1]));
    cursor = (match.index ?? 0) + match[0].length;
  }
  expression += escapeRegExp(source.slice(cursor)) + "$";
  return { expression: new RegExp(expression), indexes, translation };
}

function getCatalogIndex(locale: TranslatedLocale): CatalogIndex {
  const catalog = uiCatalog[locale];
  const cached = catalogCache.get(locale);
  if (cached?.catalog === catalog) return cached;
  const entries = Object.entries(catalog);
  const templates = entries
    .filter(([source]) => /\{\d+\}/.test(source))
    .sort(([left], [right]) => right.length - left.length)
    .map(([source, translation]) => compileTemplate(source, translation));
  const index: CatalogIndex = {
    catalog,
    templates,
    translatedTexts: new Set(Object.values(catalog)),
    translatedTemplates: entries
      .filter(([, translation]) => /\{\d+\}/.test(translation))
      .map(([, translation]) => compileTemplate(translation, translation).expression),
  };
  catalogCache.set(locale, index);
  return index;
}

export function resolveAppLocale(localeTagOrCode?: string | null): AppLocale {
  const code = localeTagOrCode?.trim().replaceAll("_", "-").split("-")[0]?.toLowerCase();
  return SUPPORTED_APP_LOCALES.includes(code as AppLocale) ? (code as AppLocale) : "fr";
}

export function lookupUiTranslation(source: string, locale: AppLocale): string | undefined {
  if (locale === "fr") return source;
  const index = getCatalogIndex(locale);
  if (Object.prototype.hasOwnProperty.call(index.catalog, source)) return index.catalog[source];
  for (const template of index.templates) {
    const match = template.expression.exec(source);
    if (!match) continue;
    const values = new Map<number, string>();
    template.indexes.forEach((slot, captureIndex) => values.set(slot, match[captureIndex + 1] ?? ""));
    return template.translation.replace(/\{(\d+)\}/g, (token, slot: string) => values.get(Number(slot)) ?? token);
  }
  // Wrappers may receive a label already translated explicitly by a screen.
  // Do not translate interpolation values, including names or dialogue, again.
  if (index.translatedTexts.has(source) || index.translatedTemplates.some((expression) => expression.test(source))) return source;
  if (source === missingMessage[locale] || source === unknownErrorMessage[locale]) return source;
  return undefined;
}

export function translateUiText(source: string, locale: AppLocale): string {
  if (locale === "fr") return source;
  return lookupUiTranslation(source, locale) ?? missingMessage[locale];
}

export function translateUiTemplate(source: string, locale: AppLocale, ...values: InterpolationValue[]): string {
  const translated = translateUiText(source, locale);
  return translated.replace(/\{(\d+)\}/g, (token, index: string) => values[Number(index)]?.toString() ?? token);
}

export function localizeError(error: unknown, locale: AppLocale): string {
  const source = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (source && (Object.prototype.hasOwnProperty.call(uiCatalog.en, source) || getCatalogIndex("en").templates.some(({ expression }) => expression.test(source)))) {
    return translateUiText(source, locale);
  }
  return unknownErrorMessage[locale];
}

export function formatNumber(value: number, locale: AppLocale, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(localeTag[locale], options).format(value);
}

export function normalizeNumericInput(value: string): string {
  return value.replace(/[٠-٩۰-۹০-৯]/g, (digit) => {
    const code = digit.charCodeAt(0);
    const zero = code >= 0x09e6 ? 0x09e6 : code >= 0x06f0 ? 0x06f0 : 0x0660;
    return String(code - zero);
  });
}

export function formatDate(value: Date | string | number, locale: AppLocale, options?: Intl.DateTimeFormatOptions): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat(localeTag[locale], options ?? {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(date);
}

export function getMissingMessage(locale: TranslatedLocale): string {
  return missingMessage[locale];
}
