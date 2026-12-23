import { useState } from "react";
import { Play } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import "./tonight.css";

type Trailer = { key: string; name: string };

/** Il lettore YouTube. Alcuni trailer sono bloccati per paese o non si possono incorporare e
 *  il riquadro non ce lo dice: per questo ci sono «Altro trailer» e il link a YouTube. */
export function TrailerPlayer({ trailers }: { trailers: Trailer[] }) {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  const current = trailers[index % trailers.length]!;
  return (
    <div className="overflow-hidden rounded-2xl bg-surface">
      <iframe
        key={current.key}
        src={`https://www.youtube-nocookie.com/embed/${current.key}?autoplay=1&rel=0`}
        title={current.name || t("media.trailer")}
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        allowFullScreen
        className="aspect-video w-full"
      />
      <div className="flex flex-wrap justify-between gap-x-4 px-4">
        {trailers.length > 1 && (
          <button
            type="button"
            onClick={() => setIndex((i) => (i + 1) % trailers.length)}
            className="min-h-11 font-semibold text-accent"
          >
            {t("media.otherTrailer")} ({index + 1}/{trailers.length})
          </button>
        )}
        <a
          href={`https://www.youtube.com/watch?v=${current.key}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-11 items-center font-semibold text-accent"
        >
          {t("media.openYoutube")}
        </a>
      </div>
    </div>
  );
}

/** Bottone che apre il lettore sul posto. */
export function TrailerSection({ trailers }: { trailers: Trailer[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <section className="mt-4">
      {open ? (
        <TrailerPlayer trailers={trailers} />
      ) : (
        <button type="button" onClick={() => setOpen(true)} className="btn-line">
          <Play className="fill-current" aria-hidden /> {t("media.watchTrailer")}
        </button>
      )}
    </section>
  );
}
