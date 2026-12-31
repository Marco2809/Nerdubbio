import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Check, ChevronRight, Loader2 } from "lucide-react";
import { Cover } from "@/components/nerdubbio/Cover";
import { EpisodeCommentsSection } from "@/components/nerdubbio/EpisodeCommentsSection";
import { isAired } from "@/components/nerdubbio/media/Episodes";
import { EpisodeKindLabel, useFiller } from "@/components/nerdubbio/media/filler";
import { useEpisodeActions } from "@/components/nerdubbio/media/use-episode-actions";
import { localeToBcp47, pageTitle, useDocumentTitle, useI18n } from "@/lib/i18n";
import { useSmartBack } from "@/lib/media-nav";
import { tmdbDetail, tmdbSeason } from "@/lib/tmdb/tmdb.functions";
import { useTmdbLocale } from "@/lib/tmdb/use-tmdb-locale";
import { getEpisodeWatchCount } from "@/lib/user-store";

export const Route = createFileRoute("/_authenticated/episode/$id/$season/$episode")({
  head: () => ({ meta: [{ title: pageTitle("media") }] }),
  component: EpisodeRoute,
});

const HOUR = 1000 * 60 * 60;

// Da un episodio al successivo la pagina riparte da zero: niente trama già scoperta.
function EpisodeRoute() {
  const { id, season, episode } = Route.useParams();
  return <EpisodePage key={`${id}-${season}-${episode}`} />;
}

function EpisodePage() {
  const { t, locale: language } = useI18n();
  const params = Route.useParams();
  const tmdbId = Number(params.id);
  const season = Number(params.season);
  const number = Number(params.episode);
  const valid = [tmdbId, season, number].every((n) => Number.isInteger(n) && n > 0);
  const locale = useTmdbLocale();
  const goBack = useSmartBack(`/media/tv/${params.id}`);
  const [revealed, setRevealed] = useState(false);

  // Stesse letture della scheda della serie: arrivando da lì sono già pronte.
  const show = useQuery({
    queryKey: ["tmdb", "detail", "tv", tmdbId, locale],
    queryFn: () => tmdbDetail({ data: { type: "tv", tmdbId, locale } }),
    enabled: valid,
    staleTime: HOUR,
  });
  const q = useQuery({
    queryKey: ["tmdb", "season", tmdbId, season, locale],
    queryFn: () => tmdbSeason({ data: { tmdbId, seasonNumber: season, locale } }),
    enabled: valid,
    staleTime: HOUR,
  });
  const item = show.data?.item;
  const kind = useFiller(tmdbId, valid)?.episodes[`S${season}E${number}`];
  const { entry, saving, watch, unwatch } = useEpisodeActions(
    `tv-${tmdbId}`,
    {
      title: item?.title,
      type: "tv",
      year: item?.year,
      posterUrl: item?.posterUrl ?? null,
      backdropUrl: item?.backdropUrl ?? null,
    },
    item?.seasons ?? 1,
  );

  const episodes = q.data?.episodes ?? [];
  const ep = episodes.find((e) => e.episodeNumber === number);
  const after = episodes.find((e) => e.episodeNumber > number);
  const next = after
    ? { season, episode: after.episodeNumber, name: after.name }
    : ep && item?.seasons && season < item.seasons
      ? { season: season + 1, episode: 1, name: "" }
      : null;
  useDocumentTitle(ep?.name || t("meta.media"));
  // La serie, la stagione o la puntata non esiste: riprovare non serve.
  const missing =
    !valid ||
    show.data?.item === null ||
    (!!q.data && !ep) ||
    (q.isError && !!item?.seasons && season > item.seasons);
  const times = getEpisodeWatchCount(entry, season, number);
  const busy = saving.has(`S${season}E${number}`) || !item;
  const date = ep?.airDate
    ? new Date(ep.airDate).toLocaleDateString(localeToBcp47(language), {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : null;

  return (
    <main className="mx-auto min-h-dvh max-w-md pb-16">
      <Cover src={ep?.stillUrl ?? item?.backdropUrl} onBack={goBack} />
      <div className="px-safe">
        <h1 className="relative -mt-9 text-[2.9rem] leading-[0.95] break-words">
          {ep?.name || t("nextEpisodes.episode", { s: season, e: number })}
        </h1>
        <p className="facts mt-2">
          <span>{t("nextEpisodes.episode", { s: season, e: number })}</span>
          {kind && <EpisodeKindLabel kind={kind} />}
          {ep && date && <span>{isAired(ep) ? date : t("media.airsOn", { date })}</span>}
          {ep?.runtime ? <span>{t("media.runtime", { n: ep.runtime })}</span> : null}
        </p>
        {item && (
          <Link
            to="/media/$type/$id"
            params={{ type: "tv", id: params.id }}
            className="inline-flex min-h-11 items-center font-semibold text-accent"
          >
            {item.title}
          </Link>
        )}

        {missing && (
          <div className="panel" role="alert">
            <p className="font-semibold">{t("media.episodeNotFound")}</p>
          </div>
        )}
        {q.isError && !missing && (
          <div className="panel" role="alert">
            <p className="font-semibold">{t("media.loadEpisodesError")}</p>
            <button
              type="button"
              onClick={() => void q.refetch()}
              className="min-h-11 font-semibold text-accent"
            >
              {t("media.retry")}
            </button>
          </div>
        )}
        {q.isLoading && (
          <p className="mt-4 flex items-center gap-2 text-muted-foreground" role="status">
            <Loader2 className="size-5 animate-spin" aria-hidden /> {t("common.loading")}
          </p>
        )}

        {ep && (
          <>
            {times > 0 ? (
              <div className="mt-3 grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  className="btn-line"
                  disabled={busy}
                  onClick={() => void watch(season, number, episodes.length)}
                >
                  {t("episode.rewatch")}
                </button>
                <button
                  type="button"
                  className="btn-line"
                  disabled={busy}
                  onClick={() => void unwatch(season, number, episodes.length)}
                >
                  {t(times > 1 ? "episode.removeView" : "episode.unwatch")}
                </button>
              </div>
            ) : (
              isAired(ep) && (
                <button
                  type="button"
                  className="btn-main mt-3"
                  disabled={busy}
                  onClick={() => void watch(season, number, episodes.length)}
                >
                  <Check aria-hidden /> {t("episode.watched")}
                </button>
              )
            )}
            {times > 0 && (
              <p className="mt-2 text-muted-foreground">
                {t(times > 1 ? "media.viewCount" : "media.viewOnce", { n: times })}
              </p>
            )}

            {next && (
              <Link
                to="/episode/$id/$season/$episode"
                params={{
                  id: params.id,
                  season: String(next.season),
                  episode: String(next.episode),
                }}
                replace
                className="mt-4 flex min-h-14 items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-2"
              >
                <span className="min-w-0">
                  <span className="block text-sm text-muted-foreground">{t("episode.next")}</span>
                  <span className="line-clamp-2 font-semibold">
                    {next.name || t("nextEpisodes.episode", { s: next.season, e: next.episode })}
                  </span>
                </span>
                <ChevronRight className="size-5 shrink-0 text-accent" aria-hidden />
              </Link>
            )}

            {!ep.overview ? (
              <p className="mt-6 text-muted-foreground">{t("episode.noOverview")}</p>
            ) : times > 0 || revealed ? (
              <p className="mt-6 leading-relaxed">{ep.overview}</p>
            ) : (
              <div className="mt-6">
                <p className="text-muted-foreground">{t("episode.hiddenPlot")}</p>
                <button type="button" onClick={() => setRevealed(true)} className="pill mt-2">
                  {t("episode.showSpoiler")}
                </button>
              </div>
            )}

            <EpisodeCommentsSection type="tv" tmdbId={tmdbId} season={season} episode={number} />
          </>
        )}
      </div>
    </main>
  );
}
