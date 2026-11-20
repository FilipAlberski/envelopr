import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { en } from "./en";
import { pl } from "./pl";

export const LANGUAGES = [
  { code: "pl", label: "Polski", locale: "pl-PL" },
  { code: "en", label: "English", locale: "en-US" },
] as const;
export type Language = (typeof LANGUAGES)[number]["code"];

const STORAGE_KEY = "envelopr.lang";

function detectLanguage(): Language {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === "pl" || stored === "en") return stored;
  return navigator.language.toLowerCase().startsWith("pl") ? "pl" : "en";
}

export function setLanguage(lang: Language) {
  localStorage.setItem(STORAGE_KEY, lang);
  document.documentElement.lang = lang;
  void i18n.changeLanguage(lang);
}

/** BCP 47 locale for number/date formatting in the current language. */
export function currentLocale(): string {
  return LANGUAGES.find((l) => l.code === i18n.language)?.locale ?? "pl-PL";
}

const lng = detectLanguage();
document.documentElement.lang = lng;

void i18n.use(initReactI18next).init({
  resources: { pl: { translation: pl }, en: { translation: en } },
  lng,
  fallbackLng: "pl",
  interpolation: { escapeValue: false },
});

export default i18n;
