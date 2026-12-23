import { useEffect, useState } from "react";
import type { LibrarySortKey } from "@/lib/library-display";
import { useI18n } from "@/lib/i18n";
import "./tonight.css";

const KEYS: LibrarySortKey[] = ["default", "rating", "title", "year"];
const VALID = new Set<LibrarySortKey>(KEYS);

/** Sort ricordato tra i cambi di sezione (per pagina). */
export function usePersistentSort(storageKey: string): [LibrarySortKey, (v: LibrarySortKey) => void] {
  const [sort, setSort] = useState<LibrarySortKey>(() => {
    if (typeof sessionStorage === "undefined") return "default";
    const saved = sessionStorage.getItem(storageKey) as LibrarySortKey | null;
    return saved && VALID.has(saved) ? saved : "default";
  });
  useEffect(() => {
    if (typeof sessionStorage !== "undefined") sessionStorage.setItem(storageKey, sort);
  }, [storageKey, sort]);
  return [sort, setSort];
}

/** Selettore di ordinamento per Profilo Film/Serie. */
export function LibrarySortSelect({
  value,
  onChange,
}: {
  value: LibrarySortKey;
  onChange: (v: LibrarySortKey) => void;
}) {
  const { t } = useI18n();
  const label: Record<LibrarySortKey, string> = {
    default: t("library.sortDefault"),
    rating: t("library.sortRating"),
    title: t("library.sortTitle"),
    year: t("library.sortYear"),
  };
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as LibrarySortKey)}
      className="pill"
      aria-label={t("library.sortBy")}
    >
      {KEYS.map((k) => (
        <option key={k} value={k}>
          {label[k]}
        </option>
      ))}
    </select>
  );
}
