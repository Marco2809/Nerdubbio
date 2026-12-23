import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { useUserStore } from "@/lib/user-store";
import { useI18n, localeToBcp47, pageTitle } from "@/lib/i18n";
import { findById } from "@/lib/mock-catalog";
import {
  tmdbUpcomingMovies,
  tmdbNextEpisodes,
  tmdbUpcomingTv,
  type ProviderInfo,
  type UpcomingMovie,
  type NextEpisodeInfo,
} from "@/lib/tmdb/tmdb.functions";
import { ReleaseCalendar, type CalendarMode } from "@/components/nerdubbio/ReleaseCalendar";
import { ReleasePreviewDialog, type ReleasePreviewItem } from "@/components/nerdubbio/ReleasePreviewDialog";
import { MyCinemasSection, useMyCinemaFilms } from "@/components/nerdubbio/MyCinemasSection";
import {
  eventsFromMovies,
  eventsFromNextEpisodes,
  filterCalendarByProvider,
  groupCalendarEvents,
  type CalendarEvent,
} from "@/lib/release-calendar";
import { listTvShowsForNextEpisode, tmdbIdFromMediaKey } from "@/lib/next-episode";
import { ChevronRight } from "lucide-react";
import { serviceKey } from "@/lib/platforms";
import { Poster } from "@/components/nerdubbio/Cards";

const searchSchema = z.object({
  provider: fallback(z.number().int().positive().optional(), undefined),
});

export const Route = createFileRoute("/_authenticated/prossimi")({
  validateSearch: zodValidator(searchSchema),
  head: () => ({
    meta: [
      { title: pageTitle("upcoming") },
      { name: "description", content: "Calendario giorno per giorno dei prossimi episodi, premiere su streaming e film al cinema in Italia." },
    ],
  }),
  component: ProssimiPage,
});


/** Estrae {type, tmdb_id} da un id user-store: "tv-123" | "movie-45" | catalog id. */
function resolveMedia(id: string): { type: "tv" | "movie"; tmdbId: number; title?: string; poster?: string } | null {
  const m = /^(tv|movie)-(\d+)$/.exec(id);
  if (m) return { type: m[1] as "tv" | "movie", tmdbId: Number(m[2]) };
  const c = findById(id);
  if (c) return { type: c.type, tmdbId: c.tmdb_id, title: c.title, poster: c.poster };
  return null;
}

function ProssimiPage() {
  const { state } = useUserStore();
  const { t, locale } = useI18n();
  const { provider: providerId } = Route.useSearch();
  const navigate = useNavigate({ from: "/prossimi" });
  const [calendarMode, setCalendarMode] = useState<CalendarMode>("all");
  const [preview, setPreview] = useState<ReleasePreviewItem | null>(null);
  const showSeries = calendarMode !== "cinema";
  const showCinema = calendarMode !== "series";

  const calendarTvEntries = useMemo(
    () => listTvShowsForNextEpisode(state.media).slice(0, 30),
    [state.media],
  );
  const calendarTvIds = useMemo(
    () => calendarTvEntries.map(e => tmdbIdFromMediaKey(e.id)).filter((id): id is number => id != null),
    [calendarTvEntries],
  );

  const followedTv = Object.values(state.media)
    .filter(m => m.status === "watching" || m.status === "plan_to_watch")
    .map(m => ({
      media: resolveMedia(m.id),
      recency: Date.parse(m.lastWatchedAt ?? m.addedAt ?? "") || 0,
    }))
    .filter((x): x is { media: { type: "tv"; tmdbId: number }; recency: number } =>
      !!x.media && x.media.type === "tv");

  const allFollowedIds = Array.from(new Set(followedTv.map(x => x.media.tmdbId)));
  // L'API next-episodes accetta max 30 id: interroga le serie toccate più di recente.
  const uniqueTvIds = Array.from(new Set(
    [...followedTv].sort((a, b) => b.recency - a.recency).map(x => x.media.tmdbId),
  )).slice(0, 30);

  const tmdbLocale = localeToBcp47(locale);

  const upcomingQuery = useQuery({
    queryKey: ["tmdb", "upcoming-it", tmdbLocale],
    queryFn: () => tmdbUpcomingMovies({ data: { region: "IT", locale: tmdbLocale } }),
    staleTime: 1000 * 60 * 60,
  });

  const nextEpQuery = useQuery({
    queryKey: ["tmdb", "next-eps", uniqueTvIds, tmdbLocale],
    queryFn: () => tmdbNextEpisodes({ data: { tvIds: uniqueTvIds, region: "IT", locale: tmdbLocale } }),
    enabled: uniqueTvIds.length > 0,
    staleTime: 1000 * 60 * 30,
  });

  const calendarEpQuery = useQuery({
    queryKey: ["tmdb", "calendar-eps", calendarTvIds, tmdbLocale],
    queryFn: () => tmdbNextEpisodes({ data: { tvIds: calendarTvIds, region: "IT", locale: tmdbLocale } }),
    enabled: calendarTvIds.length > 0,
    staleTime: 1000 * 60 * 30,
  });

  const upcomingTvQuery = useQuery({
    queryKey: ["tmdb", "upcoming-tv-it", tmdbLocale],
    queryFn: () => tmdbUpcomingTv({ data: { region: "IT", days: 45, locale: tmdbLocale } }),
    staleTime: 1000 * 60 * 60,
  });

  // Filtri "In arrivo su streaming" configurabili dalle Impostazioni.
  const filters = state.upcomingFilters ?? { newSeries: true, seasonPremieres: true, includeMovies: true };
  const followedSet = new Set(allFollowedIds);

  // Solo "prime": serie nuove (stagione 1) per tutti; nuove stagioni SOLO di
  // serie che segui, e solo con l'episodio 1. Gli episodi correnti delle serie
  // seguite vivono in home, non qui.
  const isPremiereEvent = (i: NextEpisodeInfo) => {
    const ev = i.nextEpisode;
    return !!ev && (ev.kind === "premiere" || ev.episode === 1);
  };
  const passesSeasonRule = (i: NextEpisodeInfo, followed: boolean) => {
    const season = i.nextEpisode!.season;
    if (season <= 1) return filters.newSeries;
    return followed && filters.seasonPremieres;
  };

  const followedPremieres = (nextEpQuery.data?.items ?? [])
    .filter(i => isPremiereEvent(i) && passesSeasonRule(i, true));
  const discoverPremieres = (upcomingTvQuery.data?.items ?? [])
    .filter(i => !followedSet.has(i.tmdb_id) && isPremiereEvent(i) && passesSeasonRule(i, false));

  const rawUpcomingTv = [...followedPremieres, ...discoverPremieres]
    .sort((a, b) => (a.nextEpisode?.airDate ?? "").localeCompare(b.nextEpisode?.airDate ?? ""));
  const rawMovies = filters.includeMovies ? (upcomingQuery.data?.items ?? []) : [];

  // Provider disponibili: unione da tutte le sezioni, ordinati per frequenza (più comuni prima).
  const availableProviders = useMemo(() => {
    const freq = new Map<string, { info: ProviderInfo; count: number }>();
    const bump = (p: ProviderInfo) => {
      const cur = freq.get(serviceKey(p.name));
      if (cur) cur.count += 1;
      else freq.set(serviceKey(p.name), { info: p, count: 1 });
    };
    rawUpcomingTv.forEach(i => i.providers.forEach(bump));
    return Array.from(freq.values())
      .sort((a, b) => b.count - a.count || a.info.name.localeCompare(b.info.name))
      .map(x => x.info);
  }, [rawUpcomingTv]);

  const activeProvider = availableProviders.find(p => p.id === providerId);
  const activeKey = activeProvider && serviceKey(activeProvider.name);
  const matchesProvider = <T extends { providers: ProviderInfo[] }>(x: T) =>
    !activeKey || x.providers.some(p => serviceKey(p.name) === activeKey);

  const upcomingTvItems = rawUpcomingTv.filter(matchesProvider);
  // il filtro provider non si applica ai film al cinema. Prima quelli già in
  // programmazione ai miei cinema (Marco, 12/11), poi in ordine di uscita.
  const { matchOf: cinemaMatchOf } = useMyCinemaFilms();
  const atMyCinema = useMemo(() => new Set(Array.from(cinemaMatchOf.values(), m => m.tmdb_id)), [cinemaMatchOf]);
  const movies = useMemo(
    () => [...rawMovies].sort((a, b) => Number(atMyCinema.has(b.tmdb_id)) - Number(atMyCinema.has(a.tmdb_id))),
    [rawMovies, atMyCinema],
  );

  const setProvider = (id: number | undefined) =>
    navigate({ search: { provider: id }, replace: true });


  const calendarEvents = useMemo(() => {
    let events: CalendarEvent[] = [];
    if (showSeries) {
      const tvItems = calendarEpQuery.data?.items ?? [];
      events = eventsFromNextEpisodes(tvItems, followedSet, undefined, locale);
    }
    if (showCinema && filters.includeMovies) {
      events = [...events, ...eventsFromMovies(upcomingQuery.data?.items ?? [], undefined, locale)];
    }
    events = filterCalendarByProvider(events, activeKey);
    return groupCalendarEvents(events, undefined, locale);
  }, [
    calendarEpQuery.data,
    showSeries,
    showCinema,
    filters.includeMovies,
    followedSet,
    activeKey,
    upcomingQuery.data,
    locale,
  ]);

  const calendarLoading =
    (showSeries && calendarTvIds.length > 0 && calendarEpQuery.isLoading)
    || (showCinema && filters.includeMovies && upcomingQuery.isLoading);

  const modes: { key: CalendarMode; label: string }[] = [
    { key: "all", label: t("common.all") },
    { key: "series", label: t("calendar.series") },
    { key: "cinema", label: t("calendar.cinema") },
  ];

  return (
    <AppShell title={t("prossimi.title")}>
      <div className="segments">
        {modes.map((m) => (
          <button
            key={m.key}
            type="button"
            aria-pressed={calendarMode === m.key}
            onClick={() => setCalendarMode(m.key)}
          >
            {m.label}
          </button>
        ))}
      </div>

      {showSeries && availableProviders.length > 0 && (
        <div className="pills mt-2" role="group" aria-label={t("prossimi.filterProvider")}>
          {availableProviders.map((p) => (
            <button
              key={p.id}
              type="button"
              className="pill"
              aria-pressed={p.id === providerId}
              onClick={() => setProvider(p.id === providerId ? undefined : p.id)}
            >
              {p.logoUrl && <img src={p.logoUrl} alt="" className="size-6 rounded-md" />}
              {p.name}
            </button>
          ))}
        </div>
      )}

      <ReleaseCalendar
        days={calendarEvents}
        loading={calendarLoading}
        mode={calendarMode}
        hasLibraryShows={calendarTvIds.length > 0}
      />

      {showSeries && (
        <section className="mb-9">
          <h2 className="mb-1 text-[1.9rem]">{t("prossimi.streamingSection")}</h2>
          {(upcomingTvQuery.isLoading || nextEpQuery.isLoading) && (
            <p role="status" className="text-muted-foreground">
              {t("common.loading")}
            </p>
          )}
          {upcomingTvQuery.error && (
            <p role="alert" className="text-destructive">
              {t("prossimi.loadStreamingError")}
            </p>
          )}
          {upcomingTvQuery.data && !nextEpQuery.isLoading && upcomingTvItems.length === 0 && (
            <p className="text-muted-foreground">
              {activeProvider
                ? t("prossimi.noStreamingProvider", { provider: activeProvider.name })
                : t("prossimi.noStreaming")}
            </p>
          )}
          <ShowMoreList
            items={upcomingTvItems}
            render={(it) => (
              <NextEpisodeRow
                key={it.tmdb_id}
                it={it}
                followed={followedSet.has(it.tmdb_id)}
                onOpen={() => setPreview(previewFromEpisode(it, t, tmdbLocale))}
              />
            )}
          />
        </section>
      )}

      {showCinema && <MyCinemasSection onOpen={setPreview} />}

      {/* In «Tutti» gli stessi film sono già nel calendario qui sopra. */}
      {calendarMode === "cinema" && filters.includeMovies && (
        <section className="mb-9">
          <h2 className="mb-1 text-[1.9rem]">{t("prossimi.cinemaSection")}</h2>
          {upcomingQuery.isLoading && (
            <p role="status" className="text-muted-foreground">
              {t("common.loading")}
            </p>
          )}
          {upcomingQuery.error && (
            <p role="alert" className="text-destructive">
              {t("prossimi.loadCinemaError")}
            </p>
          )}
          {upcomingQuery.data && movies.length === 0 && (
            <p className="text-muted-foreground">{t("prossimi.noCinema")}</p>
          )}
          <ShowMoreList
            items={movies}
            render={(m) => (
              <MovieRow
                key={m.tmdb_id}
                m={m}
                inLibrary={!!state.media[`movie-${m.tmdb_id}`]}
                atMyCinema={atMyCinema.has(m.tmdb_id)}
                onOpen={() => setPreview(previewFromMovie(m, t, tmdbLocale))}
              />
            )}
          />
        </section>
      )}

      <ReleasePreviewDialog item={preview} onClose={() => setPreview(null)} />
    </AppShell>
  );
}

type T = ReturnType<typeof useI18n>["t"];

function whatIsOut(ev: NonNullable<NextEpisodeInfo["nextEpisode"]>, t: T) {
  return ev.kind === "episode"
    ? t("nextEpisodes.episode", { s: ev.season, e: ev.episode ?? 1 })
    : t("prossimi.newSeason", { n: ev.season });
}

function previewFromEpisode(it: NextEpisodeInfo, t: T, locale: string): ReleasePreviewItem {
  const ev = it.nextEpisode;
  return {
    type: "tv",
    tmdbId: it.tmdb_id,
    title: it.title,
    posterUrl: it.posterUrl,
    when: ev ? `${formatDate(ev.airDate, locale)}, ${whatIsOut(ev, t)}` : "",
    overview: ev?.overview || undefined,
  };
}

function previewFromMovie(m: UpcomingMovie, t: T, locale: string): ReleasePreviewItem {
  return {
    type: "movie",
    tmdbId: m.tmdb_id,
    title: m.title,
    posterUrl: m.posterUrl,
    year: m.year,
    when: `${formatDate(m.releaseDate, locale)}, ${t("prossimi.cinemaBadge")}`,
    overview: m.overview || undefined,
  };
}

const SHOWN = 4;

function ShowMoreList<T>({ items, render }: { items: T[]; render: (item: T) => ReactNode }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  return (
    <>
      {(expanded ? items : items.slice(0, SHOWN)).map(render)}
      {items.length > SHOWN && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="min-h-11 w-full font-semibold text-accent"
        >
          {expanded ? t("common.showLess") : t("common.showMore", { count: items.length - SHOWN })}
        </button>
      )}
    </>
  );
}

function formatDate(iso: string, locale: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return y && m && d
    ? new Date(y, m - 1, d).toLocaleDateString(locale, { day: "numeric", month: "long" })
    : iso;
}

function ReleaseRow({
  title,
  posterUrl,
  lines,
  note,
  onOpen,
}: {
  title: string;
  posterUrl: string | null;
  lines: (string | undefined)[];
  note?: string;
  onOpen: () => void;
}) {
  return (
    <button type="button" onClick={onOpen} className="media-row">
      <Poster src={posterUrl} title={title} />
      <span className="min-w-0">
        <span className="line-clamp-2 text-[1.0625rem] font-bold leading-tight break-words">
          {title}
        </span>
        {lines.filter(Boolean).map((line) => (
          <span key={line} className="mt-0.5 block text-sm text-muted-foreground">
            {line}
          </span>
        ))}
        {note && <span className="mt-0.5 block text-sm font-semibold text-neon">{note}</span>}
      </span>
      <ChevronRight className="size-5 text-accent" aria-hidden />
    </button>
  );
}

function NextEpisodeRow({
  it,
  followed,
  onOpen,
}: {
  it: NextEpisodeInfo;
  followed: boolean;
  onOpen: () => void;
}) {
  const { t, locale } = useI18n();
  const ev = it.nextEpisode;
  return (
    <ReleaseRow
      title={it.title}
      posterUrl={it.posterUrl}
      onOpen={onOpen}
      lines={[
        ev ? `${formatDate(ev.airDate, localeToBcp47(locale))}, ${whatIsOut(ev, t)}` : undefined,
        it.providers
          .slice(0, 3)
          .map((p) => p.name)
          .join(", ") || t("prossimi.noProvider"),
      ]}
      note={followed ? t("prossimi.follows") : undefined}
    />
  );
}

function MovieRow({
  m,
  inLibrary,
  atMyCinema,
  onOpen,
}: {
  m: UpcomingMovie;
  inLibrary: boolean;
  atMyCinema: boolean;
  onOpen: () => void;
}) {
  const { t, locale } = useI18n();
  return (
    <ReleaseRow
      title={m.title}
      posterUrl={m.posterUrl}
      onOpen={onOpen}
      lines={[
        formatDate(m.releaseDate, localeToBcp47(locale)),
        atMyCinema ? t("prossimi.atMyCinema") : undefined,
      ]}
      note={inLibrary ? t("prossimi.inLibrary") : undefined}
    />
  );
}
