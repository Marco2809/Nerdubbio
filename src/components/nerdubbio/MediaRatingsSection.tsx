import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useI18n } from "@/lib/i18n";
import { tmdbSeason, type SeasonSummary } from "@/lib/tmdb/tmdb.functions";
import { useTmdbLocale } from "@/lib/tmdb/use-tmdb-locale";
import "./tonight.css";

type Props = {
  mediaType: "tv" | "movie";
  tmdbId: number;
  tmdbRating: number;
  voteCount?: number;
  seasonsInfo?: SeasonSummary[];
};

/** Il voto medio su TMDB e, per le serie, come cambia da un episodio all'altro. */
export function MediaRatingsSection({
  mediaType,
  tmdbId,
  tmdbRating,
  voteCount = 0,
  seasonsInfo,
}: Props) {
  const { t, locale } = useI18n();
  if (tmdbRating <= 0) return null;
  const today = new Date().toISOString().slice(0, 10);
  const seasons = (seasonsInfo ?? []).filter(
    (s) => s.seasonNumber > 0 && !!s.airDate && s.airDate <= today,
  );
  return (
    <section className="mt-9">
      <h2 className="text-[1.9rem]">{t("media.communityTitle")}</h2>
      <div className="mt-2 flex items-center gap-4">
        <b className="font-display text-[3.4rem] leading-none font-extrabold">
          {tmdbRating.toLocaleString(locale, { maximumFractionDigits: 1 })}
        </b>
        {voteCount > 0 && (
          <p className="text-muted-foreground">
            {t("media.communityVotes", { n: voteCount.toLocaleString(locale) })}
          </p>
        )}
      </div>
      {mediaType === "tv" && seasons.length > 0 && (
        <SeasonScores tmdbId={tmdbId} seasons={seasons.map((s) => s.seasonNumber)} />
      )}
    </section>
  );
}

function SeasonScores({ tmdbId, seasons }: { tmdbId: number; seasons: number[] }) {
  const { t, locale: language } = useI18n();
  const locale = useTmdbLocale();
  const [season, setSeason] = useState(seasons[0]!);
  const q = useQuery({
    queryKey: ["tmdb", "season", tmdbId, season, locale],
    queryFn: () => tmdbSeason({ data: { tmdbId, seasonNumber: season, locale } }),
    staleTime: 1000 * 60 * 60,
  });
  const scored = (q.data?.episodes ?? []).filter((e) => e.voteCount > 0 && e.voteAverage > 0);
  const format = (n: number) => n.toLocaleString(language, { maximumFractionDigits: 1 });
  const best = scored.reduce((a, b) => (b.voteAverage > a.voteAverage ? b : a), scored[0]!);
  const worst = scored.reduce((a, b) => (b.voteAverage < a.voteAverage ? b : a), scored[0]!);

  return (
    <div className="mt-4">
      {seasons.length > 1 && (
        <select
          value={season}
          onChange={(e) => setSeason(Number(e.target.value))}
          aria-label={t("media.seasonsAria")}
          className="pill mb-3"
        >
          {seasons.map((n) => (
            <option key={n} value={n}>
              {t("media.seasonN", { n })}
            </option>
          ))}
        </select>
      )}
      {q.isLoading && <div className="h-[150px] animate-pulse rounded-2xl bg-surface" />}
      {scored.length > 1 && (
        <>
          <div className="score-chart" role="img" aria-label={t("media.chartHint")}>
            {scored.map((e) => (
              <i
                key={e.episodeNumber}
                data-best={e === best}
                style={{ height: `${e.voteAverage * 10}%` }}
              />
            ))}
          </div>
          <p className="mt-2 text-muted-foreground">
            <span className="block">
              {t("media.best", { e: best.episodeNumber, n: format(best.voteAverage) })}
            </span>
            {worst.voteAverage < best.voteAverage && (
              <span className="block">
                {t("media.worst", { e: worst.episodeNumber, n: format(worst.voteAverage) })}
              </span>
            )}
          </p>
        </>
      )}
    </div>
  );
}
