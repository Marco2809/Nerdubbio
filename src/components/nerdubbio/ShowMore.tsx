import { useState, type ReactNode } from "react";
import { useI18n } from "@/lib/i18n";

/** I primi titoli e un pulsante per vedere gli altri. */
export function ShowMore<T>({
  items,
  initial,
  className,
  render,
}: {
  items: T[];
  initial: number;
  className?: string;
  render: (item: T) => ReactNode;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      <div className={className}>{(expanded ? items : items.slice(0, initial)).map(render)}</div>
      {items.length > initial && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="mt-2 min-h-11 w-full font-semibold text-accent"
        >
          {expanded
            ? t("common.showLess")
            : t("common.showMore", { count: items.length - initial })}
        </button>
      )}
    </>
  );
}
