import { Link, useLocation } from "@tanstack/react-router";
import { CalendarDays, GalleryHorizontalEnd, Search } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { BrandIcon } from "./BrandIcon";

const ITEMS = [
  { to: "/app", key: "nav.tonight", icon: BrandIcon },
  { to: "/watchlist", key: "nav.library", icon: GalleryHorizontalEnd },
  { to: "/prossimi", key: "nav.upcoming", icon: CalendarDays },
  { to: "/search", key: "nav.search", icon: Search },
] as const;

export function BottomNav() {
  const { pathname } = useLocation();
  const { t } = useI18n();

  return (
    <nav
      aria-label={t("nav.main")}
      className="fixed inset-x-0 bottom-0 z-50 border-t border-white/10 bg-[var(--bar)]"
    >
      <div className="pb-safe mx-auto grid max-w-md grid-cols-4 px-2 pt-2">
        {ITEMS.map(({ to, key, icon: Icon }) => {
          const active = pathname === to;
          return (
            <Link
              key={to}
              to={to}
              aria-current={active ? "page" : undefined}
              className={`grid min-h-[52px] content-center justify-items-center gap-1 text-center text-sm font-semibold leading-tight ${
                active ? "text-primary" : "text-muted-foreground"
              }`}
            >
              <Icon className="size-6 text-current" />
              {t(key)}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
