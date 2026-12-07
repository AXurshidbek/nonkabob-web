import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./locales/en";
import ru from "./locales/ru";
import uz from "./locales/uz";

export const LANGUAGES = [
  { code: "en", label: "EN", name: "English" },
  { code: "ru", label: "RU", name: "Русский" },
  { code: "uz", label: "UZ", name: "O'zbekcha" },
] as const;
export type Lang = (typeof LANGUAGES)[number]["code"];

/** Staff and guest interfaces remember their language independently. */
export const LANG_KEYS = { staff: "rms-staff-lang", guest: "rms-guest-lang" } as const;
export type LangScope = keyof typeof LANG_KEYS;

export function storedLanguage(scope: LangScope): Lang {
  const v = localStorage.getItem(LANG_KEYS[scope]);
  return v === "ru" || v === "uz" || v === "en" ? v : scope === "guest" ? "uz" : "en";
}

export function setLanguage(scope: LangScope, lang: Lang) {
  localStorage.setItem(LANG_KEYS[scope], lang);
  void i18n.changeLanguage(lang);
  document.documentElement.lang = lang;
}

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ru: { translation: ru }, uz: { translation: uz } },
  lng: "en",
  fallbackLng: "en",
  interpolation: { escapeValue: false },
  returnObjects: true,
});

export default i18n;
