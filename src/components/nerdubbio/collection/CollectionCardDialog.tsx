import { useEffect, useRef, useState, type PointerEvent } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Link } from "@tanstack/react-router";
import { RotateCw, X } from "lucide-react";
import { Poster } from "@/components/nerdubbio/Cards";
import type { CollectionCard } from "@/lib/collection";
import { localeToBcp47, useI18n } from "@/lib/i18n";

type Props = { card: CollectionCard; from: string; onClose: () => void };

const clamp = (n: number, max: number) => Math.max(-max, Math.min(max, n));

/** Una carta della collezione in primo piano: si inclina, riflette e si gira. */
export function CollectionCardDialog({ card, from, onClose }: Props) {
  const { t } = useI18n();
  // Senza un Trigger il Dialog non sa dove rimettere il fuoco alla chiusura.
  const [opener] = useState(() => document.activeElement);
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[70] bg-[#0d0818]" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (opener instanceof HTMLElement) opener.focus();
          }}
          className="fixed inset-0 z-[70] flex flex-col justify-center gap-5 overflow-y-auto p-5 pt-[calc(4rem+env(safe-area-inset-top))] pb-[calc(1.25rem+env(safe-area-inset-bottom))] outline-none"
        >
          <CardStage card={card} from={from} />
          <DialogPrimitive.Close
            aria-label={t("common.close")}
            className="fixed top-[calc(0.75rem+env(safe-area-inset-top))] right-3 grid size-11 place-items-center rounded-full"
          >
            <X aria-hidden />
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

function CardStage({ card, from }: Omit<Props, "onClose">) {
  const { t, locale } = useI18n();
  const stage = useRef<HTMLDivElement>(null);
  const [flipped, setFlipped] = useState(false);
  const [turning, setTurning] = useState(false);

  /** x e y da -1 a 1: di quanto è inclinata la carta. */
  const tilt = (x: number, y: number) => {
    const el = stage.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.style.setProperty("--ry", `${x * 16}deg`);
    el.style.setProperty("--rx", `${-y * 12}deg`);
    el.style.setProperty("--mx", `${50 + x * 50}%`);
    el.style.setProperty("--my", `${50 + y * 50}%`);
  };

  // Con il telefono inclinato la carta si muove da sola. L'iPhone chiede un permesso ogni volta:
  // lì resta il dito, meglio di una finestra di sistema per un riflesso.
  useEffect(() => {
    let zero: [number, number] | null = null;
    const onTilt = (e: DeviceOrientationEvent) => {
      if (e.gamma == null || e.beta == null) return;
      zero ??= [e.gamma, e.beta];
      tilt(clamp((e.gamma - zero[0]) / 25, 1), clamp((e.beta - zero[1]) / 25, 1));
    };
    window.addEventListener("deviceorientation", onTilt);
    return () => window.removeEventListener("deviceorientation", onTilt);
  }, []);

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    tilt(
      clamp(((e.clientX - r.left) / r.width) * 2 - 1, 1),
      clamp(((e.clientY - r.top) / r.height) * 2 - 1, 1),
    );
  };

  const date = (d: string) =>
    new Date(`${d}T12:00`).toLocaleDateString(localeToBcp47(locale), {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  const facts: [string, string][] = [];
  if (card.episodes) facts.push([t("cards.episodes"), String(card.episodes)]);
  if (card.rating != null)
    facts.push([t("cards.rating"), card.rating.toLocaleString(localeToBcp47(locale))]);
  if (card.binge) facts.push([t("cards.binge"), bingeText(card.binge, t)]);
  if (card.from) facts.push([t("cards.started"), date(card.from)]);
  if (card.to) facts.push([t("cards.finished"), date(card.to)]);

  return (
    <>
      <div className="card-stage" onPointerMove={onMove} onPointerLeave={() => tilt(0, 0)}>
        <div
          ref={stage}
          className="card-3d"
          data-flipped={flipped}
          data-turning={turning}
          onTransitionEnd={() => setTurning(false)}
        >
          <span className="foil" data-finish={card.finish} aria-hidden={flipped}>
            <Poster src={card.posterUrl?.replace("/w500/", "/w780/")} title={card.title} />
          </span>
          <div className="card-facts flex flex-col justify-center" aria-hidden={!flipped}>
            <p className="font-display text-[2rem] leading-[0.95] font-extrabold break-words">
              {card.title}
            </p>
            <dl className="mt-4 grid gap-2.5">
              {facts.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-sm text-[#e4dbff]">{label}</dt>
                  <dd className="leading-tight font-bold">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>

      <div className="mx-auto w-full max-w-sm text-center">
        <DialogPrimitive.Title className="font-display text-[2rem] leading-none font-extrabold">
          {card.title}
        </DialogPrimitive.Title>
        <p className="mt-1.5 text-muted-foreground">{finishReason(card, t)}</p>
        <button
          type="button"
          aria-pressed={flipped}
          onClick={() => {
            setTurning(true);
            setFlipped((f) => !f);
          }}
          className="btn-main mt-5"
        >
          <RotateCw aria-hidden /> {t("cards.flip")}
        </button>
        <Link
          to="/media/$type/$id"
          params={{ type: "tv", id: card.id.slice(3) }}
          state={{ from }}
          className="btn-line mt-2.5"
        >
          {t("cards.open")}
        </Link>
      </div>
    </>
  );
}

type T = ReturnType<typeof useI18n>["t"];

const bingeText = (b: NonNullable<CollectionCard["binge"]>, t: T) =>
  b.days === 1
    ? t("cards.bingeOneDay", { n: b.episodes })
    : t("cards.bingeDays", { n: b.episodes, d: b.days });

/** Perché la carta ha quella finitura, in parole. */
function finishReason(card: CollectionCard, t: T): string {
  if (card.finish === "oro") return t(card.favorite ? "cards.goldFavorite" : "cards.goldRating");
  if (card.finish === "lampo" && card.binge)
    return t("cards.flashReason", { binge: bingeText(card.binge, t) });
  return t("cards.baseReason");
}
