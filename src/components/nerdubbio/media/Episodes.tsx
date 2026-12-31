import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { localeToBcp47, useI18n } from "@/lib/i18n";
import { tmdbSeason, type EpisodeInfo } from "@/lib/tmdb/tmdb.functions";
import { useTmdbLocale } from "@/lib/tmdb/use-tmdb-locale";
import { getEpisodeWatchCount } from "@/lib/user-store";
import type { EpisodeKind } from "@/lib/php/ita-client";
import { EpisodeKindLabel, useFiller } from "./filler";
import type { EpisodeActions } from "./use-episode-actions";

/** "#ep-S2E5" nell'indirizzo: apre quella stagione e porta a quell'episodio. */
function targetFromHash(): { season: number; episode: number } | null {
  if (typeof window === "undefined") return null;
  const m = /^#ep-S(\d+)E(\d+)$/.exec(window.location.hash);
  return m ? { season: Number(m[1]), episode: Number(m[2]) } : null;
}

export function isAired(ep: EpisodeInfo): boolean {
  return !!ep.airDate && new Date(ep.airDate).getTime() <= Date.now();
}

export function Episodes({
  tmdbId,
  totalSeasons,
  startSeason,
  seriesStatus,
  commentCounts,
  from,
  actions,
}: {
  tmdbId: number;
  totalSeasons: number;
  startSeason: number;
  seriesStatus?: string;
  commentCounts: Record<string, number>;
  from: string;
  actions: EpisodeActions;
}) {
  const { t } = useI18n();
  const locale = useTmdbLocale();
  const [target] = useState(targetFromHash);
  // Finché non si sceglie a mano, la stagione segue l'episodio che tocca vedere.
  const [picked, setPicked] = useState<number | null>(target?.season ?? null);
  const season = Math.min(Math.max(1, picked ?? startSeason), totalSeasons);
  const current = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const pill = current.current;
    const row = pill?.parentElement;
    if (pill && row) row.scrollLeft = pill.offsetLeft - row.clientWidth / 2 + pill.clientWidth / 2;
  }, [season]);

  const q = useQuery({
    queryKey: ["tmdb", "season", tmdbId, season, locale],
    queryFn: () => tmdbSeason({ data: { tmdbId, seasonNumber: season, locale } }),
    enabled: tmdbId > 0,
    staleTime: 1000 * 60 * 60,
  });

  const filler = useFiller(tmdbId);
  const { entry, saving, watch, unwatch, watchSeason, unwatchSeason } = actions;
  const episodes = q.data?.episodes ?? [];
  const seen = new Set(entry?.watchedEpisodes ?? []);
  const isSeen = (ep: EpisodeInfo) => seen.has(`S${season}E${ep.episodeNumber}`);
  const seenHere = episodes.filter(isSeen);
  // «Segna la stagione» vale solo per ciò che è già uscito.
  const aired = episodes.filter((ep) => isAired(ep) || isSeen(ep));
  const missing = aired.filter((ep) => !isSeen(ep));
  const kindOf = (ep: EpisodeInfo) => filler?.episodes[`S${season}E${ep.episodeNumber}`];
  const known = episodes.filter(kindOf);
  const status = seriesStatusKey(seriesStatus);

  return (
    <section className="mt-5">
      {totalSeasons > 1 && (
        <div className="pills relative" role="group" aria-label={t("media.seasonsAria")}>
          {Array.from({ length: totalSeasons }, (_, i) => i + 1).map((n) => (
            <button
              key={n}
              ref={n === season ? current : undefined}
              type="button"
              className="pill"
              aria-pressed={n === season}
              onClick={() => setPicked(n)}
            >
              {t("media.seasonN", { n })}
            </button>
          ))}
        </div>
      )}

      {q.isLoading && (
        <div className="mt-4 space-y-3" role="status" aria-label={t("common.loading")}>
          {[0, 1, 2, 3, 4].map((n) => (
            <div key={n} className="h-13 animate-pulse rounded-xl bg-surface" />
          ))}
        </div>
      )}
      {q.error && (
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
      {q.data && episodes.length === 0 && (
        <p className="mt-4 text-muted-foreground">{t("media.noEpisodes")}</p>
      )}

      {episodes.length > 0 && (
        <>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4">
            <p className="text-muted-foreground">
              {t("media.epsProgress", { watched: seenHere.length, total: episodes.length })}
            </p>
            {missing.length > 0 ? (
              <button
                type="button"
                disabled={saving.size > 0}
                onClick={() =>
                  void watchSeason(
                    season,
                    missing.map((ep) => ep.episodeNumber),
                    Math.max(...aired.map((ep) => ep.episodeNumber)),
                  )
                }
                className="min-h-11 font-semibold text-accent disabled:opacity-50"
              >
                {t(aired.length < episodes.length ? "media.markAired" : "media.markSeason")}
              </button>
            ) : (
              seenHere.length > 0 && (
                <button
                  type="button"
                  disabled={saving.size > 0}
                  onClick={() =>
                    void unwatchSeason(
                      season,
                      seenHere.map((ep) => ep.episodeNumber),
                      episodes.length,
                    )
                  }
                  className="min-h-11 font-semibold text-accent disabled:opacity-50"
                >
                  {t("media.unmarkSeason")}
                </button>
              )
            )}
          </div>
          {known.length > 0 && (
            <p className="text-muted-foreground">
              {t("media.fillerCount", {
                n: known.filter((ep) => kindOf(ep) === "filler").length,
                total: known.length,
              })}
            </p>
          )}
          <div className="mt-1">
            {episodes.map((ep) => {
              const key = `S${season}E${ep.episodeNumber}`;
              const pending = saving.has(key);
              const watched = isSeen(ep);
              return (
                <EpisodeRow
                  key={key}
                  tmdbId={tmdbId}
                  season={season}
                  ep={ep}
                  kind={kindOf(ep)}
                  from={from}
                  comments={commentCounts[key] ?? 0}
                  on={pending ? !watched : watched}
                  times={getEpisodeWatchCount(entry, season, ep.episodeNumber)}
                  disabled={pending || (!isAired(ep) && !watched)}
                  target={target?.season === season && target.episode === ep.episodeNumber}
                  onTick={() =>
                    void (watched ? unwatch : watch)(season, ep.episodeNumber, episodes.length)
                  }
                />
              );
            })}
          </div>
        </>
      )}

      {filler && known.length > 0 && (
        <p className="mt-5 text-[0.9375rem] text-muted-foreground">
          {t("media.fillerSource")}{" "}
          <a href={filler.source} target="_blank" rel="noreferrer" className="underline">
            AnimeFillerList
          </a>
        </p>
      )}
      {status && <p className="mt-5 text-muted-foreground">{t(status)}</p>}
    </section>
  );
}

function EpisodeRow({
  tmdbId,
  season,
  ep,
  kind,
  from,
  comments,
  on,
  times,
  disabled,
  target,
  onTick,
}: {
  tmdbId: number;
  season: number;
  ep: EpisodeInfo;
  kind?: EpisodeKind;
  from: string;
  comments: number;
  on: boolean;
  times: number;
  disabled: boolean;
  target: boolean;
  onTick: () => void;
}) {
  const { t, locale } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (target) ref.current?.scrollIntoView({ block: "center" });
  }, [target]);

  const date = ep.airDate ? new Date(ep.airDate) : null;
  const day =
    date && !Number.isNaN(date.getTime())
      ? date.toLocaleDateString(localeToBcp47(locale), {
          day: "numeric",
          month: "short",
          ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
        })
      : null;
  const facts = [
    day && (isAired(ep) ? day : t("media.airsOn", { date: day })),
    ep.runtime ? t("media.runtime", { n: ep.runtime }) : null,
    comments > 0 ? t("media.commentsN", { n: comments }) : null,
  ].filter(Boolean);

  return (
    <div ref={ref} className="episode-row" data-target={target}>
      <Link
        to="/episode/$id/$season/$episode"
        params={{
          id: String(tmdbId),
          season: String(season),
          episode: String(ep.episodeNumber),
        }}
        state={{ from }}
      >
        <b>{ep.episodeNumber}</b>
        <span className="min-w-0">
          <span className="block font-semibold leading-snug">{ep.name}</span>
          {(kind || facts.length > 0) && (
            <span className="mt-0.5 flex flex-wrap gap-x-3 text-[0.9375rem] leading-snug text-muted-foreground">
              {kind && <EpisodeKindLabel kind={kind} />}
              {facts.map((f) => (
                <span key={f}>{f}</span>
              ))}
            </span>
          )}
        </span>
      </Link>
      <button
        type="button"
        className="tick"
        data-on={on}
        aria-pressed={on}
        disabled={disabled}
        onClick={onTick}
        aria-label={t("media.tickAria", { s: season, e: ep.episodeNumber })}
      >
        {on && times > 1 ? (
          <span className="font-bold">{times}×</span>
        ) : on ? (
          <Check className="size-6" strokeWidth={3} aria-hidden />
        ) : null}
      </button>
    </div>
  );
}

/** Come sta la serie: conclusa, in corso, in arrivo. Uno stato sconosciuto non si mostra. */
export function seriesStatusKey(status?: string): string | null {
  switch (status?.toLowerCase()) {
    case "ended":
      return "media.statusEnded";
    case "canceled":
    case "cancelled":
      return "media.statusCanceled";
    case "returning series":
      return "media.statusReturning";
    case "in production":
      return "media.statusProduction";
    case "planned":
      return "media.statusPlanned";
    default:
      return null;
  }
}
