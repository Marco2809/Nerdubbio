import { Link } from "@tanstack/react-router";
import "./tonight.css";

export type StatusTab = { id: string; label: string; count?: number };

export function StatusTabs({
  tabs,
  active,
  buildTo,
}: {
  tabs: StatusTab[];
  active: string;
  buildTo: (tabId: string) => { to: string; search?: Record<string, string> };
}) {
  return (
    <nav className="segments">
      {tabs.map((t) => {
        const dest = buildTo(t.id);
        return (
          <Link
            key={t.id}
            to={dest.to as never}
            search={dest.search as never}
            replace
            aria-current={t.id === active ? "page" : undefined}
          >
            <span>
              {t.label}
              {t.count != null && <small className="tabular-nums">{t.count}</small>}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
