import { useRef, useState, type ReactNode } from "react";
import { ChevronRight, Shuffle } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { CardFan, Poster } from "./Cards";
import "./tonight.css";

export function Tonight({
  solo,
  duo,
  tv,
  demo,
  active,
}: {
  solo: () => void;
  duo: () => void;
  tv?: () => void;
  demo?: boolean;
  active?: "waiting" | "ready";
}) {
  const { t } = useI18n();
  return (
    <>
      <section className="tonight">
        <h1>
          {t("duo.question")} {t("duo.tonight")}
        </h1>
        <button
          type="button"
          onClick={solo}
          aria-label={t("duo.draw")}
          className="block w-full rounded-2xl"
        >
          <CardFan />
        </button>
        <div className="relative z-[1] grid gap-2.5">
          <button type="button" className="btn-main" onClick={solo}>
            {t("duo.solo")}
          </button>
          <div className={tv && "grid grid-cols-2 gap-2.5"}>
            <button type="button" className="btn-line" onClick={duo}>
              {t("duo.two")}
            </button>
            {tv && (
              <button type="button" className="btn-line" onClick={tv}>
                {t("night.title")}
              </button>
            )}
          </div>
        </div>
        {demo && <p className="mt-3 text-center text-muted-foreground">{t("duo.demoHint")}</p>}
      </section>
      {active && (
        <button
          type="button"
          onClick={duo}
          className="mt-4 flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-2 text-left font-bold"
        >
          {t("duo." + active)}
          <ChevronRight className="size-5 shrink-0 text-accent" aria-hidden />
        </button>
      )}
    </>
  );
}

export type SpotlightItem = {
  title: string;
  type: "movie" | "tv";
  year?: number;
  overview: string;
  backdropUrl?: string | null;
  posterUrl?: string | null;
};

export function Spotlight<T extends SpotlightItem>({
  items,
  label,
  open,
  reason,
}: {
  items: T[];
  label: string;
  open: (item: T) => void;
  reason?: (item: T) => ReactNode;
}) {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  const x = useRef(0);
  const item = items[index % items.length];
  if (!item) return null;
  const change = (step: number) => setIndex((i) => (i + items.length + step) % items.length);
  return (
    <section className="mt-9">
      <div className="mb-2 flex min-h-11 items-center justify-between gap-3">
        <h2 className="text-[1.9rem]">{label}</h2>
        {items.length > 1 && (
          <button
            type="button"
            className="flex min-h-11 shrink-0 items-center gap-1.5 font-semibold text-accent"
            onClick={() => change(1)}
          >
            <Shuffle className="size-4" aria-hidden />
            {t("duo.next")}
          </button>
        )}
      </div>
      <button
        key={item.title}
        onClick={() => open(item)}
        type="button"
        onTouchStart={(e) => {
          x.current = e.touches[0].clientX;
        }}
        onTouchEnd={(e) => {
          const dx = x.current - e.changedTouches[0].clientX;
          if (Math.abs(dx) > 48) change(Math.sign(dx));
        }}
        className="grid w-full touch-pan-y grid-cols-[92px_1fr] items-center gap-4 rounded-2xl bg-surface p-3.5 text-left"
      >
        <Poster src={item.posterUrl} title={item.title} />
        <span aria-live="polite" className="block min-w-0">
          <span className="block font-display text-[1.7rem] font-extrabold leading-none break-words">
            {item.title}
          </span>
          <span className="mt-1.5 block text-sm text-muted-foreground">
            {t(item.type === "tv" ? "home.seriesShort" : "home.movieShort")}
            {item.year ? " " + item.year : ""}
          </span>
          {reason?.(item)}
          <span className="mt-1.5 line-clamp-2 text-sm">{item.overview}</span>
        </span>
      </button>
    </section>
  );
}
