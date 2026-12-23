import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";

/** Il voto da 0,5 a 10: si trascina, si tocca o si usa la tastiera. */
export function RatingSlider({
  value,
  onChange,
}: {
  value: number | undefined;
  onChange: (rating: number | undefined) => void;
}) {
  const { t, locale } = useI18n();
  const track = useRef<HTMLDivElement>(null);
  // `local` è il valore mostrato durante il trascinamento e in attesa del server.
  // `dragging` distingue «dito giù» dall'attesa: non va mai azzerato a metà gesto.
  const [local, setLocal] = useState<number | null>(null);
  const dragging = useRef(false);
  const shown = local ?? value;
  const label = shown?.toLocaleString(locale);

  const fromPointer = (clientX: number): number => {
    const box = track.current?.getBoundingClientRect();
    if (!box) return 0.5;
    const ratio = Math.min(1, Math.max(0, (clientX - box.left) / box.width));
    return Math.max(0.5, Math.round(ratio * 20) / 2);
  };

  const commit = () => {
    dragging.current = false;
    if (local == null) return;
    if (local === value) setLocal(null);
    else onChange(local);
  };

  useEffect(() => {
    if (!dragging.current && local != null && value === local) setLocal(null);
  }, [value, local]);

  const percent = ((shown ?? 0) / 10) * 100;

  return (
    <section className="mt-9">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[1.9rem]">{t("media.yourRating")}</h2>
        {value != null && (
          <button
            type="button"
            onClick={() => onChange(undefined)}
            className="min-h-11 font-semibold text-accent"
          >
            {t("media.removeRating")}
          </button>
        )}
      </div>
      <div className="mt-2 flex items-center gap-4">
        <b className="min-w-[4.2rem] font-display text-[3.4rem] leading-none font-extrabold">
          {label ?? "–"}
        </b>
        <div
          ref={track}
          role="slider"
          tabIndex={0}
          aria-label={t("media.yourRating")}
          aria-valuemin={0.5}
          aria-valuemax={10}
          aria-valuenow={shown ?? 0.5}
          aria-valuetext={label ?? t("media.ratingHint")}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            dragging.current = true;
            setLocal(fromPointer(e.clientX));
          }}
          onPointerMove={(e) => {
            if (dragging.current) setLocal(fromPointer(e.clientX));
          }}
          onPointerUp={commit}
          onPointerCancel={() => {
            dragging.current = false;
            setLocal(null);
          }}
          onKeyDown={(e) => {
            const step =
              e.key === "ArrowLeft" || e.key === "ArrowDown"
                ? -0.5
                : e.key === "ArrowRight" || e.key === "ArrowUp"
                  ? 0.5
                  : 0;
            if (!step) return;
            e.preventDefault();
            onChange(Math.min(10, Math.max(0.5, (value ?? 0) + step)));
          }}
          className="relative h-12 flex-1 cursor-pointer touch-none select-none"
        >
          <span className="absolute inset-x-0 top-1/2 h-3 -translate-y-1/2 rounded-full bg-surface-2" />
          <span
            className="absolute top-1/2 left-0 h-3 -translate-y-1/2 rounded-full bg-primary"
            style={{ width: `${percent}%` }}
          />
          {shown != null && (
            <span
              className="absolute top-1/2 size-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-background bg-primary"
              style={{ left: `${percent}%` }}
            />
          )}
        </div>
      </div>
      {shown == null && <p className="mt-1 text-muted-foreground">{t("media.ratingHint")}</p>}
    </section>
  );
}
