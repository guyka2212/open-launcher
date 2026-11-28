import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./en.json";

// Hebrew (with RTL) is added in the settings phase; strings already go through t().
void i18n.use(initReactI18next).init({
  resources: { en: { translation: en } },
  lng: "en",
  fallbackLng: "en",
  interpolation: { escapeValue: false },
});

export default i18n;
