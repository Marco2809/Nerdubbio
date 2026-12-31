import { Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { useUserStore, type MediaMeta, type UserMediaEntry } from "@/lib/user-store";
import {
  HOME_NEXT_EPISODES_DISPLAY,
  HOME_NEXT_EPISODES_LIMIT,
  hasMoreToWatch,
  listTvShowsForNextEpisode,
  maxWatchedFrontier,
  tmdbIdFromMediaKey,
} from "@/lib/next-episode";
import { nextEpisodeQuery } from "@/lib/next-episode-query";
import type { NextUnwatchedInfo } from "@/lib/tmdb/tmdb.functions";
import { PremiereReminderButton } from "@/components/nerdubbio/PremiereReminderButton";
import { applyShowProgressAfterWatch } from "@/lib/check-show-after-watch";
import { toast } from "@/lib/toast";
import { Check } from "lucide-react";
import { CatchUp } from "@/components/nerdubbio/recap/CatchUp";
import { Poster } from "@/components/nerdubbio/Cards";
import { localeToBcp47, useI18n } from "@/lib/i18n";
import { useTmdbLocale } from "@/lib/tmdb/use-tmdb-locale";

type Row = {
  entry: UserMediaEntry;
  tmdbId: number;
  next: NextUnwatchedInfo;
  fromLocal: boolean;
};

type Props = {
  media: Record<string, UserMediaEntry>;
  from: string;
};

export function HomeNextEpisodesSection({ media, from }: Props) {
  const { t, locale: language } = useI18n();
  const { toggleEpisode, unwatchEpisode, setStatus } = useUserStore();
  const locale = useTmdbLocale();
  const [expanded, setExpanded] = useState(false);
  // Righe appena segnate: restano al loro posto, con la spunta, finché non arriva
  // l'episodio dopo. La spunta è bloccata per titolo: un doppio tocco non segna due volte.
  const [marked, setMarked] = useState<Record<string, Row>>({});
  // Ordinate per ultima visione: in cima le serie toccate di recente,
  // mai ripescaggi casuali di anni fa.
  const inProgress = useMemo(
    () => listTvShowsForNextEpisode(media).slice(0, HOME_NEXT_EPISODES_LIMIT),
    [media],
  );

  const markWatched = async (row: Row) => {
    const { entry, next } = row;
    setMarked((m) => ({ ...m, [entry.id]: row }));
    const meta: MediaMeta = {
      title: entry.title,
      type: "tv",
      year: entry.year,
      posterUrl: entry.posterUrl ?? null,
      backdropUrl: entry.backdropUrl ?? null,
    };
    // episodesPerSeason 0: da qui non conosciamo il totale stagione — nessun
    // falso bonus "+50 stagione completa" (si prende dalla scheda serie).
    let updated: UserMediaEntry | undefined;
    try {
      updated = (await toggleEpisode(entry.id, next.season, next.episode, 0, 1, meta)).media[
        entry.id
      ];
    } catch (err: unknown) {
      toast.error(t("media.saveEpisodeError"), {
        description: err instanceof Error ? err.message : undefined,
      });
      setMarked(({ [entry.id]: _failed, ...others }) => others);
      return;
    }
    const action = {
      label: t("common.undo"),
      onClick: () => {
        setMarked(({ [entry.id]: _undone, ...others }) => others);
        void unwatchEpisode(entry.id, next.season, next.episode, 0, 1, meta).catch(() =>
          toast.error(t("media.saveEpisodeError")),
        );
      },
    };
    if (updated) {
      void applyShowProgressAfterWatch({
        entry: updated,
        setStatus,
        title: entry.title,
        meta,
        t,
        locale: language,
        action,
      });
    }
    toast.reward(t("media.episodeWatched", { s: next.season, e: next.episode }), 15, {
      description: entry.title ?? undefined,
      action,
      duration: 6000,
    });
  };

  const nextQueries = useQueries({
    queries: inProgress.map((entry) => nextEpisodeQuery(entry, locale)),
  });

  const isLoading = nextQueries.some((q) => q.isLoading);

  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const [i, q] of nextQueries.entries()) {
      const pending = marked[inProgress[i]!.id];
      const row = q.data ?? (q.isLoading ? pending : undefined);
      if (!row || !hasMoreToWatch(row.next, maxWatchedFrontier(row.entry)?.season)) continue;
      const tmdbId = tmdbIdFromMediaKey(row.entry.id);
      if (!tmdbId) continue;
      out.push({ ...row, tmdbId });
    }
    // Ordine finale a fasce:
    //   0) sto guardando ORA + preferito      (episodio uscito, attività recente)
    //   1) sto guardando ORA + non preferito
    //   2) episodi usciti da vedere + preferito   (arretrato, non in binge attivo)
    //   3) episodi usciti da vedere + non preferito
    //   4) il prossimo della stagione che sta uscendo
    // Dentro ogni fascia "uscita" → più recente in cima; nei futuri → data più vicina.
    const now = Date.now();
    const RECENT_MS = 14 * 86_400_000;
    const recency = (r: (typeof out)[number]) =>
      r.entry.lastWatchedAt ? Date.parse(r.entry.lastWatchedAt) : 0;
    const airTime = (r: (typeof out)[number]) =>
      r.next.airDate ? Date.parse(r.next.airDate) : Number.POSITIVE_INFINITY;
    const rank = (r: (typeof out)[number]) => {
      if (!r.next.aired) return 4;
      const active = recency(r) > 0 && now - recency(r) < RECENT_MS;
      const fav = !!r.entry.favorite;
      if (active) return fav ? 0 : 1;
      return fav ? 2 : 3;
    };
    out.sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      return a.next.aired ? recency(b) - recency(a) : airTime(a) - airTime(b);
    });
    return out;
  }, [nextQueries, marked, inProgress]);

  const hasErrors = nextQueries.some((q) => q.isError);

  if (inProgress.length === 0) return null;

  const visibleRows = expanded ? rows : rows.slice(0, HOME_NEXT_EPISODES_DISPLAY);
  const hiddenCount = rows.length - HOME_NEXT_EPISODES_DISPLAY;

  return (
    <section className="mt-9">
      <div className="mb-1 flex min-h-11 items-center justify-between gap-2">
        <h2 className="text-[1.9rem]">{t("nextEpisodes.title")}</h2>
        <Link
          to="/watchlist"
          search={{ tab: "watching" }}
          className="flex min-h-11 items-center font-semibold text-accent"
        >
          {t("nextEpisodes.all")}
        </Link>
      </div>

      {isLoading && rows.length === 0 && (
        <p role="status" className="text-muted-foreground">
          {t("nextEpisodes.computing")}
        </p>
      )}

      {!isLoading && rows.length === 0 && (
        <p className="text-muted-foreground">
          {hasErrors
            ? t("nextEpisodes.tmdbError")
            : inProgress.length === 1
              ? t("nextEpisodes.noneForShow", {
                  title: inProgress[0]!.title ?? t("nextEpisodes.series"),
                })
              : t("nextEpisodes.none")}
        </p>
      )}

      <div>
        {visibleRows.map((row) => (
          <NextEpisodeRow
            key={row.entry.id}
            row={row}
            done={
              marked[row.entry.id]?.next.season === row.next.season &&
              marked[row.entry.id]?.next.episode === row.next.episode
            }
            from={from}
            onMark={() => void markWatched(row)}
          />
        ))}
      </div>

      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-1 min-h-11 w-full font-semibold text-accent"
        >
          {expanded ? t("common.showLess") : t("common.showMore", { count: hiddenCount })}
        </button>
      )}
    </section>
  );
}

function NextEpisodeRow({
  row: { entry, tmdbId, next, fromLocal },
  done,
  from,
  onMark,
}: {
  row: Row;
  done: boolean;
  from: string;
  onMark: () => void;
}) {
  const { t, locale } = useI18n();
  const title = entry.title ?? t("nextEpisodes.series");
  const label = t("nextEpisodes.episode", { s: next.season, e: next.episode });
  // Chi la segue ogni sera se la ricorda: il ripasso serve a chi riprende dopo un po'.
  const away = next.aired && Date.now() - Date.parse(entry.lastWatchedAt ?? "") > 14 * 86_400_000;
  const isFuture = !next.aired && !!next.airDate;
  const detail =
    next.kind === "premiere"
      ? t("nextEpisodes.premiere")
      : isFuture
        ? t("nextEpisodes.releases", { date: shortDate(next.airDate!, localeToBcp47(locale)) })
        : !next.aired
          ? t("nextEpisodes.upcoming")
          : next.name && next.name !== "Prossimo episodio"
            ? next.name
            : null;

  return (
    <div className="grid grid-cols-[58px_1fr_auto] items-center gap-3.5 py-2.5">
      <Link
        to="/media/$type/$id"
        params={{ type: "tv", id: String(tmdbId) }}
        state={{ from }}
        aria-hidden="true"
        tabIndex={-1}
      >
        <Poster src={entry.posterUrl} title={title} className="rounded-lg" />
      </Link>
      <div className="min-w-0">
        <Link
          to="/media/$type/$id"
          params={{ type: "tv", id: String(tmdbId) }}
          state={{ from }}
          className="flex min-h-11 flex-col justify-center"
        >
          <span className="line-clamp-2 text-[1.0625rem] font-bold leading-tight">{title}</span>
          <span className="mt-0.5 text-sm text-muted-foreground">{label}</span>
          {detail && (
            <span className="line-clamp-1 text-sm text-muted-foreground">
              {detail}
              {fromLocal ? ` (${t("nextEpisodes.localEstimate")})` : ""}
            </span>
          )}
        </Link>
        {away && !fromLocal && <CatchUp entry={entry} tmdbId={tmdbId} title={title} next={next} />}
      </div>
      {next.aired ? (
        <button
          type="button"
          onClick={done ? undefined : onMark}
          aria-disabled={done}
          data-on={done}
          className="tick"
          aria-label={t("nextEpisodes.markAria", { title, s: next.season, e: next.episode })}
        >
          <Check className="size-6" aria-hidden />
        </button>
      ) : (
        isFuture && (
          <PremiereReminderButton
            compact
            id={`${tmdbId}:S${next.season}E${next.episode}`}
            tmdbId={tmdbId}
            title={title}
            label={`S${next.season} E${next.episode}${next.kind === "premiere" ? `, ${t("nextEpisodes.premiere")}` : ""}`}
            airDate={next.airDate!}
            href={`/media/tv/${tmdbId}#ep-S${next.season}E${next.episode}`}
          />
        )
      )}
    </div>
  );
}

function shortDate(iso: string, locale: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString(locale, { day: "numeric", month: "long" });
}
