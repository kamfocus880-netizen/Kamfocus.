import { AppState, Alert as NativeAlert, I18nManager, Platform, Pressable as NativePressable, Text as NativeText, TextInput as NativeTextInput, View, type AlertButton, type AlertOptions, type PressableProps, type TextInputProps, type TextProps, type TextStyle, type View as NativeView } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { getLocales } from "expo-localization";
import { createContext, forwardRef, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ensureLocaleCatalog } from "./catalog";
import {
  formatDate,
  formatNumber,
  isRtlLocale,
  localizeError,
  lookupUiTranslation,
  normalizeNumericInput,
  resolveAppLocale,
  translateUiText,
  type AppLocale,
  type InterpolationValue,
} from "./core";

const LOCALE_STORAGE_KEY = "kam-focus-language";
const supportedLocales: AppLocale[] = ["fr", "en", "ar", "bn"];

type LocaleContextValue = {
  locale: AppLocale;
  preference: AppLocale | null;
  setPreference: (preference: AppLocale | "auto") => Promise<void>;
  catalogVersion: number;
};

const LocaleContext = createContext<LocaleContextValue>({
  locale: "fr",
  preference: null,
  setPreference: async () => undefined,
  catalogVersion: 0,
});

function readPhoneLocale(): AppLocale {
  try {
    const primary = getLocales()[0];
    return resolveAppLocale(primary?.languageCode ?? primary?.languageTag ?? Intl.DateTimeFormat().resolvedOptions().locale);
  } catch {
    return resolveAppLocale(Intl.DateTimeFormat().resolvedOptions().locale);
  }
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [phoneLocale, setPhoneLocale] = useState<AppLocale>(readPhoneLocale);
  const [preference, setPreferenceState] = useState<AppLocale | null>(null);
  const [preferenceReady, setPreferenceReady] = useState(false);
  const [catalogVersion, setCatalogVersion] = useState(0);
  const locale = preference ?? phoneLocale;
  const restartNeeded = Platform.OS !== "web" && I18nManager.isRTL !== isRtlLocale(locale);

  const setPreference = useCallback(async (nextPreference: AppLocale | "auto") => {
    if (nextPreference === "auto") {
      setPreferenceState(null);
      await AsyncStorage.removeItem(LOCALE_STORAGE_KEY);
      return;
    }
    setPreferenceState(nextPreference);
    await AsyncStorage.setItem(LOCALE_STORAGE_KEY, nextPreference);
  }, []);

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(LOCALE_STORAGE_KEY)
      .then((saved) => {
        if (active && saved && supportedLocales.includes(saved as AppLocale)) {
          setPreferenceState(saved as AppLocale);
        }
      })
      .catch(() => undefined)
      .finally(() => { if (active) setPreferenceReady(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    I18nManager.allowRTL(true);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setPhoneLocale(readPhoneLocale());
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (Platform.OS === "web") return;
    const isRTL = isRtlLocale(locale);
    // React Navigation reads native direction at startup. Update its next-start
    // setting, while the root View and text direction take effect immediately.
    I18nManager.forceRTL(isRTL);
  }, [locale]);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
      document.documentElement.dir = isRtlLocale(locale) ? "rtl" : "ltr";
    }
  }, [locale]);

  useEffect(() => {
    if (locale === "fr") return;
    let active = true;
    void ensureLocaleCatalog(locale).then((updated) => {
      if (active && updated) setCatalogVersion((v) => v + 1);
    });
    return () => { active = false; };
  }, [locale]);

  return (
    <LocaleContext.Provider value={{ locale, preference, setPreference, catalogVersion }}>
      <View style={{ flex: 1, direction: isRtlLocale(locale) ? "rtl" : "ltr" }}>
        {preferenceReady && restartNeeded ? <NativeText style={{ padding: 10, color: "#13446B", backgroundColor: "#DCEEFF", writingDirection: isRtlLocale(locale) ? "rtl" : "ltr", textAlign: isRtlLocale(locale) ? "right" : "left", fontSize: 12 }}>
          {{ en: "Close the app completely, then reopen it to finish updating the reading direction.", fr: "Fermez complètement l’application puis rouvrez-la pour finaliser le sens de lecture.", ar: "أغلق التطبيق تمامًا ثم افتحه مجددًا لإكمال تحديث اتجاه القراءة.", bn: "লেখার দিক পরিবর্তন সম্পন্ন করতে অ্যাপটি পুরোপুরি বন্ধ করে আবার খুলুন।" }[locale]}
        </NativeText> : null}
        {children}
      </View>
    </LocaleContext.Provider>
  );
}

export function useAppLocale(): AppLocale {
  return useContext(LocaleContext).locale;
}

function useLocaleRenderState() {
  const { locale, catalogVersion } = useContext(LocaleContext);
  return { locale, catalogVersion };
}

export function useLocalization() {
  // React Compiler must not drop catalogVersion: translateUiText reads a module-level
  // dictionary that is filled asynchronously on the web.
  "use no memo";
  const { locale, preference, setPreference, catalogVersion } = useContext(LocaleContext);
  return useMemo(() => ({
    locale,
    isRTL: isRtlLocale(locale),
    languagePreference: preference ?? "auto",
    setLanguagePreference: setPreference,
    t: (source: string, ...values: InterpolationValue[]) => {
      const translated = translateUiText(source, locale, catalogVersion);
      return translated.replace(/\{(\d+)\}/g, (token, index: string) => values[Number(index)]?.toString() ?? token);
    },
    number: (value: number, options?: Intl.NumberFormatOptions) => formatNumber(value, locale, options),
    date: (value: Date | string | number, options?: Intl.DateTimeFormatOptions) => formatDate(value, locale, options),
    error: (value: unknown) => localizeError(value, locale),
  }), [locale, preference, setPreference, catalogVersion]);
}

function isSymbolOnly(value: string): boolean {
  return value.trim().length === 0 || !/[\p{L}]/u.test(value);
}

function localizeChildren(children: ReactNode, locale: AppLocale, catalogVersion: number): ReactNode {
  if (catalogVersion < 0) return children;
  if (typeof children === "string") {
    if (isSymbolOnly(children)) return children;
    const exact = lookupUiTranslation(children, locale);
    if (exact !== undefined) return exact;
    const affix = /^([\s☑☐]*)([\s\S]*?)(\s*)$/.exec(children);
    if (affix && (affix[1] || affix[3])) {
      const phrase = lookupUiTranslation(affix[2], locale);
      if (phrase !== undefined) return `${affix[1]}${phrase}${affix[3]}`;
    }
    return translateUiText(children, locale, catalogVersion);
  }
  if (typeof children === "number") return formatNumber(children, locale);
  if (!Array.isArray(children)) return children;

  const slots: ReactNode[] = [];
  let source = "";
  for (const child of children) {
    if (typeof child === "string") {
      source += child;
    } else if (child == null || typeof child === "boolean") {
      continue;
    } else if (typeof child === "number") {
      const index = slots.push(formatNumber(child, locale)) - 1;
      source += `{${index}}`;
    } else {
      const index = slots.push(child) - 1;
      source += `{${index}}`;
    }
  }

  if (isSymbolOnly(source.replace(/\{\d+\}/g, ""))) {
    return children.map((child) => typeof child === "number" ? formatNumber(child, locale) : child);
  }

  if (!slots.length) {
    const whole = lookupUiTranslation(source, locale);
    if (whole !== undefined) return whole;
    return children.map((child) => typeof child === "string" ? localizeChildren(child, locale, catalogVersion) : child);
  }

  const translated = lookupUiTranslation(source, locale);
  if (translated === undefined) return translateUiText(source, locale, catalogVersion);
  const parts = translated.split(/(\{\d+\})/g);
  return parts.map((part) => {
    const slot = /^\{(\d+)\}$/.exec(part);
    return slot ? slots[Number(slot[1])] ?? "" : part;
  });
}

export type LocalizedTextProps = TextProps & { children?: ReactNode; translate?: boolean };
const rtlText: TextStyle = { writingDirection: "rtl", textAlign: "right" };
const ltrText: TextStyle = { writingDirection: "ltr", textAlign: "left" };

export const LocalizedText = forwardRef<NativeText, LocalizedTextProps>(function LocalizedText(
  { children, translate = true, style, ...props },
  ref,
) {
  "use no memo";
  const { locale, catalogVersion } = useLocaleRenderState();
  const localized = translate ? localizeChildren(children, locale, catalogVersion) : children;
  return <NativeText ref={ref} {...props} style={[isRtlLocale(locale) ? rtlText : ltrText, style]}>{localized}</NativeText>;
});

export const LocalizedTextInput = forwardRef<NativeTextInput, TextInputProps>(function LocalizedTextInput(props, ref) {
  "use no memo";
  const { locale, catalogVersion } = useLocaleRenderState();
  const { placeholder, accessibilityLabel, accessibilityHint, style, onChangeText, ...rest } = props;
  const numeric = !props.secureTextEntry && ["number-pad", "numeric", "decimal-pad", "phone-pad"].includes(props.keyboardType ?? "");
  return (
    <NativeTextInput
      ref={ref}
      {...rest}
      onChangeText={numeric && onChangeText ? (value) => onChangeText(normalizeNumericInput(value)) : onChangeText}
      placeholder={placeholder ? translateUiText(placeholder, locale, catalogVersion) : placeholder}
      accessibilityLabel={accessibilityLabel ? translateUiText(accessibilityLabel, locale, catalogVersion) : accessibilityLabel}
      accessibilityHint={accessibilityHint ? translateUiText(accessibilityHint, locale, catalogVersion) : accessibilityHint}
      style={[isRtlLocale(locale) && !numeric ? rtlText : ltrText, style]}
    />
  );
});

export const LocalizedPressable = forwardRef<NativeView, PressableProps>(function LocalizedPressable(props, ref) {
  "use no memo";
  const { locale, catalogVersion } = useLocaleRenderState();
  const { accessibilityLabel, accessibilityHint, ...rest } = props;
  return (
    <NativePressable
      ref={ref}
      {...rest}
      accessibilityLabel={accessibilityLabel ? translateUiText(accessibilityLabel, locale, catalogVersion) : accessibilityLabel}
      accessibilityHint={accessibilityHint ? translateUiText(accessibilityHint, locale, catalogVersion) : accessibilityHint}
    />
  );
});

export function LocalizedAlert(title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) {
  const locale = readPhoneLocale();
  NativeAlert.alert(
    translateUiText(title, locale),
    message ? translateUiText(message, locale) : undefined,
    buttons?.map((button) => ({ ...button, text: button.text ? translateUiText(button.text, locale) : button.text })),
    options,
  );
}

export const Alert = { alert: LocalizedAlert };

export function translateForLocale(source: string, locale: AppLocale): string {
  return translateUiText(source, locale);
}
