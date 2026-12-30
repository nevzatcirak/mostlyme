import { createContext, useContext } from "react";
import type { LOCALES } from "../shared/schema.js";
import en from "./locales/en.json" with { type: "json" };
import tr from "./locales/tr.json" with { type: "json" };

export type Locale = (typeof LOCALES)[number];
export type Key = keyof typeof en;
export const messages: Record<Locale, Record<Key, string>> = { en, tr };

export const translate = (locale: Locale, key: string, values: Record<string, unknown> = {}) =>
  (messages[locale][key as Key] ?? messages.en[key as Key] ?? key).replace(/\{(\w+)\}/g, (_, k) => String(values[k] ?? ""));

export const LocaleContext = createContext<{ locale: Locale; setLocale(l: Locale): void }>({ locale: "en", setLocale() {} });
export const useLocale = () => useContext(LocaleContext);
export function useT() {
  const { locale } = useLocale();
  return (key: Key | `error.${string}` | `audit.${string}`, values?: Record<string, unknown>) => translate(locale, key, values);
}
