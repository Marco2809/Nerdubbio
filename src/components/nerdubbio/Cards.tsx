import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { BrandIcon } from "./BrandIcon";
import "./tonight.css";

/** Il dorso della carta: compare solo dove si pesca davvero. */
export function CardBack({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <span aria-hidden="true" className={cn("card-back", className)} style={style}>
      <BrandIcon />
    </span>
  );
}

/** Locandina 2:3; senza immagine mostra il titolo, mai un riquadro vuoto. */
export function Poster({
  src,
  title,
  alt = "",
  className,
}: {
  src?: string | null;
  title: string;
  alt?: string;
  className?: string;
}) {
  return (
    <span className={cn("poster @container", className)}>
      {src ? (
        <img src={src} alt={alt} loading="lazy" draggable={false} />
      ) : (
        <span className="line-clamp-4 p-[8cqw] text-center text-[clamp(0.625rem,15cqw,1.25rem)] leading-tight font-bold break-words hyphens-auto">
          {title}
        </span>
      )}
    </span>
  );
}

export function CardFan({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cn("card-fan", className)}>
      {[0, 1, 2, 3, 4].map((n) => (
        <CardBack key={n} style={{ "--n": n } as CSSProperties} />
      ))}
    </span>
  );
}

const MAX_DECK = 26;

/** Il mazzo: si assottiglia con i titoli rimasti davvero. Senza numero è intero. */
export function CardDeck({ count }: { count?: number }) {
  const n = count ?? 40;
  const shown = Math.min(MAX_DECK, n > 12 ? Math.round(12 + (n - 12) / 2) : n);
  return (
    <span
      aria-hidden="true"
      className="card-deck"
      style={
        {
          "--tot": Math.max(0, shown - 1),
          "--gap": `${Math.min(11, 210 / Math.max(1, shown))}px`,
        } as CSSProperties
      }
    >
      {Array.from({ length: MAX_DECK }, (_, k) => (
        <CardBack
          key={k}
          className={k >= shown ? "gone" : undefined}
          style={{ "--k": Math.min(k, shown) } as CSSProperties}
        />
      ))}
    </span>
  );
}

export function CardPair({ small }: { small?: boolean }) {
  return (
    <span aria-hidden="true" className={small ? "card-pair card-pair-small" : "card-pair"}>
      <CardBack />
      <CardBack />
    </span>
  );
}
