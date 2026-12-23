import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Heart } from "lucide-react";
import type { LibraryDisplayItem } from "@/lib/library-display";
import { mediaRouteParams } from "@/lib/library-display";
import { useReturnPath } from "@/lib/media-nav";
import { useI18n } from "@/lib/i18n";
import {
  AvailabilityBadge,
  availabilityKey,
  useAvailability,
  type AvailabilityItem,
} from "@/components/nerdubbio/AvailabilityBadge";
import { Poster } from "./Cards";

const PAGE = 48;

export function LibraryGrid({
  items,
  emptyText,
  badge,
}: {
  items: LibraryDisplayItem[];
  emptyText: string;
  /** Segno aggiuntivo in alto a destra sulla locandina. */
  badge?: (item: LibraryDisplayItem) => ReactNode;
}) {
  const { t } = useI18n();
  const from = useReturnPath();

  // Rendering progressivo: su librerie da migliaia di titoli renderizzare
  // tutto insieme bloccava lo scroll. Mostriamo un blocco alla volta e
  // aggiungiamo il successivo quando la sentinella in fondo entra in vista.
  const [visible, setVisible] = useState(PAGE);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const resetKey = `${items.length}:${items[0]?.id ?? ""}`;
  useEffect(() => setVisible(PAGE), [resetKey]);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || visible >= items.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting))
          setVisible((v) => Math.min(v + PAGE, items.length));
      },
      { rootMargin: "800px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible, items.length]);

  // Dove si vede ogni titolo: una sola chiamata batch per tutta la griglia.
  const availItems: AvailabilityItem[] = useMemo(
    () =>
      items
        .map((i) => {
          const p = mediaRouteParams(i);
          const tmdbId = Number(p.id);
          return Number.isFinite(tmdbId) && tmdbId > 0
            ? { type: p.type as "movie" | "tv", tmdbId }
            : null;
        })
        .filter((x): x is AvailabilityItem => !!x),
    [items],
  );
  const availability = useAvailability(availItems);

  if (items.length === 0) {
    return (
      <div className="mt-10 text-center">
        <p className="mb-5 text-muted-foreground">{emptyText}</p>
        <Link to="/search" className="btn-line">
          {t("home.emptyCta")}
        </Link>
      </div>
    );
  }

  return (
    <>
      <div className="mt-4 grid grid-cols-3 gap-x-3 gap-y-5">
        {items.slice(0, visible).map((item) => {
          const params = mediaRouteParams(item);
          const episodes = item.entry.watchedEpisodes?.length ?? 0;
          return (
            <Link
              key={item.id}
              to="/media/$type/$id"
              params={params}
              state={{ from }}
              className="block min-w-0"
            >
              <span className="relative block">
                <Poster src={item.posterUrl} title={item.title} />
                {item.entry.rating != null && (
                  <span className="absolute left-1.5 top-1.5 rounded-lg bg-background px-1.5 py-0.5 text-sm font-bold tabular-nums text-primary">
                    {item.entry.rating}
                  </span>
                )}
                {badge?.(item)}
                <span className="absolute bottom-1.5 left-1.5">
                  <AvailabilityBadge
                    info={
                      availability[
                        availabilityKey(params.type as "movie" | "tv", Number(params.id))
                      ]
                    }
                  />
                </span>
                {item.entry.favorite && (
                  <span
                    role="img"
                    aria-label={t("status.favorite")}
                    className="absolute bottom-1.5 right-1.5 grid size-6 place-items-center rounded-full bg-background text-destructive"
                  >
                    <Heart className="size-3.5 fill-current" aria-hidden />
                  </span>
                )}
              </span>
              <span className="mt-1.5 line-clamp-2 text-sm font-semibold leading-tight break-words">
                {item.title}
              </span>
              {item.type === "tv" && episodes > 0 && (
                <span className="text-xs text-muted-foreground">
                  {t("library.episodesSeen", { count: episodes })}
                </span>
              )}
            </Link>
          );
        })}
      </div>
      {visible < items.length && <div ref={sentinelRef} className="h-10" aria-hidden />}
    </>
  );
}
