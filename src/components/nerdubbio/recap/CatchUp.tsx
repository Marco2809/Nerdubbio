import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Clapperboard } from "lucide-react";
import { localeToBcp47, useI18n } from "@/lib/i18n";
import type { NextUnwatchedInfo } from "@/lib/tmdb/tmdb.functions";
import { useTmdbLocale } from "@/lib/tmdb/use-tmdb-locale";
import type { UserMediaEntry } from "@/lib/user-store";
import { CATCH_UP_MUSIC, catchUpQuery, catchUpScript, lastSeen } from "./catchUpScript";
import { TrailerReel } from "./TrailerReel";

/** «Dove eravamo rimasti»: compare solo quando gli episodi visti bastano per raccontarlo. */
export function CatchUp({
  entry,
  tmdbId,
  title,
  next,
  className = "",
}: {
  entry: UserMediaEntry;
  tmdbId: number;
  title: string;
  next: NextUnwatchedInfo;
  className?: string;
}) {
  const { t, locale: language } = useI18n();
  const locale = useTmdbLocale();
  const client = useQueryClient();
  // Il copione resta quello di quando si apre: un aggiornamento della libreria non lo fa ripartire.
  const [open, setOpen] = useState<ReturnType<typeof catchUpScript>>(null);
  const seen = useMemo(
    () => lastSeen(entry.watchedEpisodes ?? [], next),
    [entry.watchedEpisodes, next],
  );
  const episodes = useQuery({
    ...catchUpQuery(client, tmdbId, seen, locale, language),
    enabled: seen.length > 1,
  });
  const script = useMemo(
    () =>
      episodes.data
        ? catchUpScript(episodes.data.episodes, entry, next, t, localeToBcp47(language))
        : null,
    [episodes.data, entry, next, t, language],
  );
  if (!script && !open) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(script)}
        aria-label={`${t("catchUp.title")}: ${title}`}
        className={`inline-flex min-h-11 items-center gap-2 text-left font-semibold text-accent ${className}`}
      >
        <Clapperboard className="size-5 shrink-0" aria-hidden /> {t("catchUp.title")}
      </button>
      {open && (
        <TrailerReel
          script={open}
          music={CATCH_UP_MUSIC}
          heading={[title, t("catchUp.title")]}
          intro={t("catchUp.intro")}
          openLabel={t("recap.trailerOpen")}
          doneLabel={t("catchUp.done")}
          source={episodes.data?.source}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}
