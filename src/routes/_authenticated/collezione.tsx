import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { Poster } from "@/components/nerdubbio/Cards";
import { CollectionCardDialog } from "@/components/nerdubbio/collection/CollectionCardDialog";
import { collectionCards, type CardFinish, type CollectionCard } from "@/lib/collection";
import { useReturnPath } from "@/lib/media-nav";
import { useUserStore } from "@/lib/user-store";
import { pageTitle, useI18n } from "@/lib/i18n";
import "@/components/nerdubbio/collection/collection.css";

export const Route = createFileRoute("/_authenticated/collezione")({
  head: () => ({ meta: [{ title: pageTitle("cards") }] }),
  component: CollezionePage,
});

const PAGE = 48;
const FILTERS = ["tutte", "oro", "lampo"] as const;
type Filter = (typeof FILTERS)[number];

function CollezionePage() {
  const { t } = useI18n();
  const { state, loading } = useUserStore();
  const from = useReturnPath();
  const [filter, setFilter] = useState<Filter>("tutte");
  const [open, setOpen] = useState<CollectionCard | null>(null);
  const [visible, setVisible] = useState(PAGE);
  const end = useRef<HTMLDivElement>(null);

  const cards = useMemo(() => collectionCards(state.media), [state.media]);
  const of = (f: CardFinish) => cards.filter((c) => c.finish === f);
  const shown = filter === "tutte" ? cards : of(filter);
  const total = shown.length;

  // Una collezione può avere mille carte: se ne aggiunge un blocco alla volta.
  useEffect(() => {
    const el = end.current;
    if (!el || visible >= total) return;
    const io = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && setVisible((v) => v + PAGE),
      { rootMargin: "800px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible, total]);

  const label = (f: Filter) => t(`cards.${f}`, { n: f === "tutte" ? cards.length : of(f).length });

  return (
    <AppShell title={t("cards.title")} back="/profile">
      {loading && cards.length === 0 ? (
        <p role="status" className="panel animate-pulse">
          {t("common.loading")}
        </p>
      ) : cards.length === 0 ? (
        <div className="panel">
          <p>{t("cards.empty")}</p>
          <Link
            to="/watchlist"
            search={{ tab: "watching" }}
            className="inline-flex min-h-11 items-center font-semibold text-accent"
          >
            {t("cards.emptyCta")}
          </Link>
        </div>
      ) : (
        <>
          <p className="text-muted-foreground">{t("cards.intro")}</p>
          <div className="segments mt-4">
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => {
                  setFilter(f);
                  setVisible(PAGE);
                }}
              >
                {label(f)}
              </button>
            ))}
          </div>
          {total === 0 && (
            <p className="panel mt-5">{t(filter === "oro" ? "cards.noGold" : "cards.noFlash")}</p>
          )}
          <ul className="mt-5 grid grid-cols-3 gap-3">
            {shown.slice(0, visible).map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setOpen(c)}
                  aria-label={
                    c.finish === "base" ? c.title : `${c.title}, ${t(`cards.${c.finish}Label`)}`
                  }
                  className="block w-full cursor-pointer transition-transform hover:-translate-y-1 active:scale-97 motion-reduce:transform-none"
                >
                  <span className="foil" data-finish={c.finish}>
                    <Poster src={c.posterUrl} title={c.title} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div ref={end} />
        </>
      )}
      {open && <CollectionCardDialog card={open} from={from} onClose={() => setOpen(null)} />}
    </AppShell>
  );
}
