import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { Check } from "lucide-react";
import { z } from "zod";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { Poster } from "@/components/nerdubbio/Cards";
import { MyCinemasSection, useMyCinemaFilms } from "@/components/nerdubbio/MyCinemasSection";
import { ReleaseCalendar, ReleaseCalendarSkeleton } from "@/components/nerdubbio/ReleaseCalendar";
import {
  ReleasePreviewDialog,
  type ReleasePreviewItem,
} from "@/components/nerdubbio/ReleasePreviewDialog";
import { ShowMore } from "@/components/nerdubbio/ShowMore";
import { useI18n, localeToBcp47, pageTitle } from "@/lib/i18n";
import { itaApi } from "@/lib/php/ita-client";
import { serviceKey } from "@/lib/platforms";
import {
  dayLabel,
  isoDay,
  myReleases,
  NEAR_DAYS,
  parseDay,
  recentlyAddedIds,
} from "@/lib/release-calendar";
import {
  tmdbMovieArrivals,
  tmdbNextEpisodes,
  tmdbUpcomingMovies,
  tmdbUpcomingTv,
  type ProviderInfo,
  type UpcomingMovie,
} from "@/lib/tmdb/tmdb.functions";
import { useUserStore } from "@/lib/user-store";

const TABS = ["mine", "cinema", "series"] as const;
type Tab = (typeof TABS)[number];

const searchSchema = z.object({
  tab: fallback(z.enum(TABS).optional(), undefined),
  provider: fallback(z.number().int().positive().optional(), undefined),
});

export const Route = createFileRoute("/_authenticated/prossimi")({
  validateSearch: zodValidator(searchSchema),
  head: () => ({
    meta: [
      { title: pageTitle("upcoming") },
      {
        name: "description",
        content: "Le uscite dei tuoi titoli giorno per giorno, i film al cinema e le serie nuove.",
      },
    ],
  }),
  component: ProssimiPage,
});

const HOUR = 1000 * 60 * 60;

const moviesQuery = (locale: string) =>
  queryOptions({
    queryKey: ["tmdb", "upcoming-it", locale],
    queryFn: () => tmdbUpcomingMovies({ data: { region: "IT", locale } }),
    staleTime: HOUR,
  });

const newSeriesQuery = (locale: string) =>
  queryOptions({
    queryKey: ["tmdb", "upcoming-tv-it", locale],
    queryFn: () => tmdbUpcomingTv({ data: { region: "IT", days: 45, locale } }),
    staleTime: HOUR,
  });

type OpenPreview = (item: ReleasePreviewItem) => void;

function ProssimiPage() {
  const { state } = useUserStore();
  const { t } = useI18n();
  const navigate = useNavigate({ from: "/prossimi" });
  const [preview, setPreview] = useState<ReleasePreviewItem | null>(null);
  const showNewSeries = state.upcomingFilters?.newSeries ?? true;

  const tabs: { id: Tab; label: string }[] = [
    { id: "mine", label: t("prossimi.tabMine") },
    { id: "cinema", label: t("calendar.cinemaIt") },
    ...(showNewSeries ? [{ id: "series" as const, label: t("settings.newSeries") }] : []),
  ];
  // La scheda sta nell'indirizzo: tornando da un titolo si ritrova quella di prima.
  const wanted = Route.useSearch().tab;
  const tab = tabs.find((x) => x.id === wanted)?.id ?? "mine";

  return (
    <AppShell title={t("prossimi.title")}>
      <div className="segments mb-4">
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={tab === id}
            onClick={() =>
              void navigate({ search: { tab: id === "mine" ? undefined : id }, replace: true })
            }
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "mine" && <MineTab />}
      {tab === "cinema" && <CinemaTab onOpen={setPreview} />}
      {tab === "series" && <NewSeriesTab onOpen={setPreview} />}

      <ReleasePreviewDialog item={preview} onClose={() => setPreview(null)} />
    </AppShell>
  );
}

/** Cosa esce fra i titoli in libreria: tutto dal nostro server, che lo legge di notte. */
function MineTab() {
  const { t, locale } = useI18n();
  const tmdbLocale = localeToBcp47(locale);
  const queryClient = useQueryClient();
  const { state, loading } = useUserStore();
  const hasLibrary = Object.keys(state.media).length > 0;

  const map = useQuery({
    queryKey: ["ita", "map"],
    queryFn: () => itaApi.map(),
    staleTime: HOUR / 2,
  });
  const [recentIds, recentMovieIds] = useMemo(
    () =>
      (["tv", "movie"] as const).map((type) =>
        map.data ? recentlyAddedIds(type, state.media, map.data.items) : [],
      ) as [number[], number[]],
    [state.media, map.data],
  );
  const recent = useQuery({
    queryKey: ["tmdb", "next-eps", recentIds, tmdbLocale],
    queryFn: () =>
      tmdbNextEpisodes({ data: { tvIds: recentIds, region: "IT", locale: tmdbLocale } }),
    enabled: recentIds.length > 0,
    staleTime: HOUR / 2,
  });
  const recentMovies = useQuery({
    queryKey: ["tmdb", "movie-arrivals", recentMovieIds, tmdbLocale],
    queryFn: () =>
      tmdbMovieArrivals({ data: { movieIds: recentMovieIds, region: "IT", locale: tmdbLocale } }),
    enabled: recentMovieIds.length > 0,
    staleTime: HOUR / 2,
  });

  // Le altre due schede si preparano dopo questa, così al tocco sono già pronte.
  useEffect(() => {
    if (!map.isFetched) return;
    void queryClient.prefetchQuery(moviesQuery(tmdbLocale));
    void queryClient.prefetchQuery(newSeriesQuery(tmdbLocale));
  }, [map.isFetched, queryClient, tmdbLocale]);

  const seasonPremieres = state.upcomingFilters?.seasonPremieres ?? true;
  const days = useMemo(
    () =>
      myReleases(
        state.media,
        map.data?.items ?? {},
        { episodes: recent.data?.items ?? [], movies: recentMovies.data?.items ?? {} },
        { seasonPremieres, locale },
      ),
    [state.media, map.data, recent.data, recentMovies.data, seasonPremieres, locale],
  );

  if (map.isLoading || (loading && !hasLibrary)) return <ReleaseCalendarSkeleton />;
  if (map.isError) {
    return <LoadError text={t("prossimi.loadMineError")} onRetry={() => void map.refetch()} />;
  }
  if (!hasLibrary) {
    return (
      <div className="mt-8 text-center">
        <p className="mb-5 text-muted-foreground">{t("calendar.emptyShows")}</p>
        <Link to="/search" className="btn-line">
          {t("home.emptyCta")}
        </Link>
      </div>
    );
  }

  const limit = isoDay(NEAR_DAYS);
  const near = days.filter((d) => d.date <= limit);
  const later = days.filter((d) => d.date > limit);
  return (
    <>
      {near.length > 0 ? (
        <ReleaseCalendar days={near} />
      ) : (
        <p className="my-6 text-muted-foreground">{t("calendar.emptyPeriod")}</p>
      )}
      {later.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-1 text-[1.9rem]">{t("prossimi.later")}</h2>
          <ReleaseCalendar days={later} />
        </section>
      )}
    </>
  );
}

/** In cima i film che devono ancora uscire, in una riga da scorrere; sotto gli orari dei miei cinema. */
function CinemaTab({ onOpen }: { onOpen: OpenPreview }) {
  const { t, locale } = useI18n();
  const { state } = useUserStore();
  const { matchOf } = useMyCinemaFilms();
  const wanted = state.upcomingFilters?.includeMovies ?? true;
  const query = useQuery({ ...moviesQuery(localeToBcp47(locale)), enabled: wanted });
  const atMyCinema = useMemo(
    () => new Set(Array.from(matchOf.values(), (m) => m.tmdb_id)),
    [matchOf],
  );
  const today = isoDay();
  const movies = (query.data?.items ?? []).filter((m) => m.releaseDate >= today);
  const [all, setAll] = useState(false);

  const card = (m: UpcomingMovie) => (
    <ReleaseCard
      key={m.tmdb_id}
      title={m.title}
      posterUrl={m.posterUrl}
      date={m.releaseDate}
      note={atMyCinema.has(m.tmdb_id) ? t("prossimi.atMyCinema") : undefined}
      inLibrary={!!state.media[`movie-${m.tmdb_id}`]}
      onOpen={() =>
        onOpen({
          type: "movie",
          tmdbId: m.tmdb_id,
          title: m.title,
          posterUrl: m.posterUrl,
          year: m.year,
          when: `${dayLabel(m.releaseDate, locale)}, ${t("calendar.cinemaIt")}`,
          overview: m.overview || undefined,
          reminder: {
            id: `movie-${m.tmdb_id}`,
            label: t("calendar.cinemaIt"),
            airDate: m.releaseDate,
            href: `/media/movie/${m.tmdb_id}`,
          },
        })
      }
    />
  );

  return (
    <>
      {wanted && (
        <section className="mb-9">
          <div className="mb-2 flex min-h-11 items-center justify-between gap-2">
            <h2 className="text-[1.9rem]">{t("prossimi.nextFilms")}</h2>
            {movies.length > 3 && (
              <button
                type="button"
                aria-expanded={all}
                onClick={() => setAll((v) => !v)}
                className="min-h-11 shrink-0 font-semibold text-accent"
              >
                {t(all ? "common.showLess" : "home.seeAll")}
              </button>
            )}
          </div>
          {query.isLoading && <GridSkeleton rows={1} />}
          {query.isError && (
            <LoadError text={t("prossimi.loadCinemaError")} onRetry={() => void query.refetch()} />
          )}
          {query.isSuccess && movies.length === 0 && (
            <p className="text-muted-foreground">{t("prossimi.noCinema")}</p>
          )}
          {all ? (
            <div className={GRID}>{movies.map(card)}</div>
          ) : (
            movies.length > 0 && (
              <div className="-mx-4 overflow-x-auto">
                <div className="flex gap-3 px-4 pb-1">
                  {movies.slice(0, 12).map((m) => (
                    <div key={m.tmdb_id} className="w-28 shrink-0">
                      {card(m)}
                    </div>
                  ))}
                </div>
              </div>
            )
          )}
        </section>
      )}
      <MyCinemasSection onOpen={onOpen} />
    </>
  );
}

/** Le serie che debuttano nelle prossime settimane, filtrabili per servizio. */
function NewSeriesTab({ onOpen }: { onOpen: OpenPreview }) {
  const { t, locale } = useI18n();
  const { state } = useUserStore();
  const { provider: providerId } = Route.useSearch();
  const navigate = useNavigate({ from: "/prossimi" });
  const query = useQuery(newSeriesQuery(localeToBcp47(locale)));

  const series = useMemo(() => {
    const today = isoDay();
    return (query.data?.items ?? []).flatMap((i) =>
      i.nextEpisode && i.nextEpisode.season <= 1 && i.nextEpisode.airDate >= today
        ? [{ ...i, date: i.nextEpisode.airDate, plot: i.nextEpisode.overview }]
        : [],
    );
  }, [query.data]);

  // I servizi con più uscite per primi; con e senza pubblicità sono lo stesso.
  const services = useMemo(() => {
    const seen = new Map<string, { info: ProviderInfo; count: number }>();
    for (const p of series.flatMap((i) => i.providers)) {
      const hit = seen.get(serviceKey(p.name));
      if (hit) hit.count += 1;
      else seen.set(serviceKey(p.name), { info: p, count: 1 });
    }
    return [...seen.values()]
      .sort((a, b) => b.count - a.count || a.info.name.localeCompare(b.info.name))
      .map((x) => x.info);
  }, [series]);

  const active = services.find((p) => p.id === providerId);
  const shown = active
    ? series.filter((i) => i.providers.some((p) => serviceKey(p.name) === serviceKey(active.name)))
    : series;

  if (query.isLoading) return <GridSkeleton />;
  if (query.isError) {
    return (
      <LoadError text={t("prossimi.loadStreamingError")} onRetry={() => void query.refetch()} />
    );
  }
  if (series.length === 0) {
    return <p className="my-6 text-muted-foreground">{t("prossimi.noStreaming")}</p>;
  }
  return (
    <>
      {services.length > 1 && (
        <div className="pills mb-4" role="group" aria-label={t("prossimi.filterProvider")}>
          {services.map((p) => (
            <button
              key={p.id}
              type="button"
              className="pill"
              aria-pressed={p.id === active?.id}
              onClick={() =>
                void navigate({
                  search: { tab: "series", provider: p.id === active?.id ? undefined : p.id },
                  replace: true,
                })
              }
            >
              {p.logoUrl && <img src={p.logoUrl} alt="" className="size-6 rounded-md" />}
              {p.name}
            </button>
          ))}
        </div>
      )}
      <ShowMore
        key={active?.id ?? 0}
        items={shown}
        initial={12}
        className={GRID}
        render={(i) => (
          <ReleaseCard
            key={i.tmdb_id}
            title={i.title}
            posterUrl={i.posterUrl}
            date={i.date}
            note={i.providers[0]?.name}
            inLibrary={!!state.media[`tv-${i.tmdb_id}`]}
            onOpen={() =>
              onOpen({
                type: "tv",
                tmdbId: i.tmdb_id,
                title: i.title,
                posterUrl: i.posterUrl,
                when: [
                  dayLabel(i.date, locale),
                  i.providers
                    .slice(0, 3)
                    .map((p) => p.name)
                    .join(", ") || t("prossimi.noProvider"),
                ].join(", "),
                overview: i.plot || undefined,
                reminder: {
                  id: `${i.tmdb_id}:S1E1`,
                  label: t("ita.arriving.series"),
                  airDate: i.date,
                  href: `/media/tv/${i.tmdb_id}`,
                },
              })
            }
          />
        )}
      />
    </>
  );
}

const GRID = "grid grid-cols-3 gap-x-3 gap-y-5";

function ReleaseCard({
  title,
  posterUrl,
  date,
  note,
  inLibrary,
  onOpen,
}: {
  title: string;
  posterUrl: string | null;
  date: string;
  note?: string;
  inLibrary: boolean;
  onOpen: () => void;
}) {
  const { t, locale } = useI18n();
  const near = date <= isoDay(1);
  return (
    <button type="button" onClick={onOpen} className="block w-full min-w-0 self-start text-left">
      <span className="relative block">
        <Poster src={posterUrl} title={title} />
        {inLibrary && (
          <span
            role="img"
            aria-label={t("prossimi.inLibrary")}
            className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-neon text-background"
          >
            <Check className="size-3.5" strokeWidth={3} aria-hidden />
          </span>
        )}
      </span>
      <span className="mt-1.5 block text-sm font-bold tabular-nums first-letter:uppercase">
        {near
          ? dayLabel(date, locale)
          : parseDay(date).toLocaleDateString(localeToBcp47(locale), {
              weekday: "short",
              day: "numeric",
              month: "short",
            })}
      </span>
      <span className="line-clamp-2 text-sm leading-tight break-words">{title}</span>
      {note && <span className="mt-0.5 block text-xs text-muted-foreground">{note}</span>}
    </button>
  );
}

function GridSkeleton({ rows = 2 }: { rows?: number }) {
  const { t } = useI18n();
  return (
    <div role="status" className={`${GRID} animate-pulse`}>
      <span className="sr-only">{t("common.loading")}</span>
      {Array.from({ length: rows * 3 }, (_, n) => (
        <span key={n} className="block" aria-hidden>
          <span className="poster" />
          <span className="mt-2 block h-3.5 w-3/4 rounded bg-surface" />
        </span>
      ))}
    </div>
  );
}

function LoadError({ text, onRetry }: { text: string; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div role="alert" className="my-6">
      <p className="mb-4">{text}</p>
      <button type="button" className="btn-line" onClick={onRetry}>
        {t("common.tryAgain")}
      </button>
    </div>
  );
}
