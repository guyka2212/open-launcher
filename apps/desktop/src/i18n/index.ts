import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./en.json";
import he from "./he.json";

export const LANGUAGES = [
  { code: "en", name: "English", dir: "ltr" },
  { code: "he", name: "עברית", dir: "rtl" },
] as const;
export type LanguageCode = (typeof LANGUAGES)[number]["code"];

const KEY = "ol.language";

/** Saved choice, else the system language when we have it, else English. */
export function initialLanguage(): LanguageCode {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && LANGUAGES.some((l) => l.code === saved)) return saved as LanguageCode;
  } catch {
    /* storage blocked */
  }
  const sys = navigator.language.slice(0, 2).toLowerCase();
  return sys === "he" || sys === "iw" ? "he" : "en";
}

function applyDirection(code: string) {
  const lang = LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];
  document.documentElement.lang = lang.code;
  document.documentElement.dir = lang.dir;
}

/** Switches the UI language (null = follow the system) and remembers it. */
export async function setLanguage(code: LanguageCode | null) {
  try {
    if (code) localStorage.setItem(KEY, code);
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked */
  }
  await i18n.changeLanguage(code ?? initialLanguage());
}

export function savedLanguage(): LanguageCode | null {
  try {
    const saved = localStorage.getItem(KEY);
    return saved && LANGUAGES.some((l) => l.code === saved) ? (saved as LanguageCode) : null;
  } catch {
    return null;
  }
}

i18n.on("languageChanged", applyDirection);

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, he: { translation: he } },
  lng: initialLanguage(),
  fallbackLng: "en",
  interpolation: { escapeValue: false },
});
applyDirection(i18n.language);

export default i18n;
