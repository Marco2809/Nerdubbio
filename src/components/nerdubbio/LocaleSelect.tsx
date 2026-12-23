import { LOCALES, LOCALE_NAMES, normalizeLocale, useI18n, type Locale } from "@/lib/i18n";
import "./tonight.css";

export function LocaleSelect({
  value,
  onChange,
}: {
  value: Locale;
  onChange: (locale: Locale) => void;
}) {
  const { t } = useI18n();
  return (
    <select
      value={value}
      aria-label={t("landing.switchLang")}
      onChange={(e) => onChange(normalizeLocale(e.target.value))}
      className="pill"
    >
      {LOCALES.map((l) => (
        <option key={l} value={l}>
          {LOCALE_NAMES[l]}
        </option>
      ))}
    </select>
  );
}
