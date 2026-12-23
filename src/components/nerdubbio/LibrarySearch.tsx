import { Search, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import "./tonight.css";

/** Filtro testuale per la libreria. */
export function LibrarySearch({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="field mt-3">
      <Search className="size-5 shrink-0 text-accent" aria-hidden />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t("library.searchPlaceholder")}
        aria-label={t("library.searchPlaceholder")}
        className="[&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label={t("common.clear")}
          className="-mr-2.5 grid size-11 shrink-0 place-items-center text-muted-foreground"
        >
          <X className="size-5" aria-hidden />
        </button>
      )}
    </div>
  );
}
