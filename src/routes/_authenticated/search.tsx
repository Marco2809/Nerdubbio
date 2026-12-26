import { createFileRoute } from "@tanstack/react-router";
import { AppShell } from "@/components/nerdubbio/AppShell";
import {
  ChevronRight,
  Loader2,
  Plus,
  Search as SearchIcon,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Poster } from "@/components/nerdubbio/Cards";
import { genreLabel } from "@/lib/genre-label";
import { useEffect, useMemo, useState } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import {
  tmdbSearch,
  tmdbSearchPeople,
  tmdbTrending,
  tmdbDiscover,
  type TmdbItem,
  type AvailabilityInfo,
  type PersonResult,
} from "@/lib/tmdb/tmdb.functions";
import {
  AvailabilityBadge,
  availabilityKey,
  useAvailability,
  type AvailabilityItem,
} from "@/components/nerdubbio/AvailabilityBadge";
import { Link } from "@tanstack/react-router";
import { useUserStore } from "@/lib/user-store";
import { isMediaAlreadyWatched } from "@/lib/library-display";
import { useReturnPath } from "@/lib/media-nav";
import { useI18n, pageTitle } from "@/lib/i18n";
import { useTmdbLocale } from "@/lib/tmdb/use-tmdb-locale";
import { toast } from "@/lib/toast";

type SearchType = "all" | "movie" | "tv" | "person";
type PersistedSearch = {
  q: string;
  type: SearchType;
  genres: string[];
  minRating: number;
  sort: SortMode;
  yearPreset: YearPreset;
  hideWatched: boolean;
  hideInLibrary: boolean;
  showFilters: boolean;
};
const SEARCH_STATE_KEY = "nerdubbio:search-state:v1";

function loadSearchState(): Partial<PersistedSearch> {
  if (typeof sessionStorage === "undefined") return {};
  try {
    return JSON.parse(sessionStorage.getItem(SEARCH_STATE_KEY) ?? "{}") as Partial<PersistedSearch>;
  } catch {
    return {};
  }
}

export const Route = createFileRoute("/_authenticated/search")({
  head: () => ({ meta: [{ title: pageTitle("search") }] }),
  component: SearchPage,
});

const GENRES = [
  "Sci-Fi",
  "Drama",
  "Comedy",
  "Fantasy",
  "Thriller",
  "Action",
  "Animation",
  "Romance",
  "Mystery",
  "Crime",
  "Horror",
];
type SortMode = "popularity" | "rating" | "recent";
type YearPreset = "any" | "2020" | "2010" | "2000" | "classic";

const YEAR_RANGES: Record<YearPreset, { from?: number; to?: number }> = {
  any: {},
  "2020": { from: 2020 },
  "2010": { from: 2010, to: 2019 },
  "2000": { from: 2000, to: 2009 },
  classic: { to: 1999 },
};

function useDebounced<T>(value: T, delay = 350) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return v;
}

function TmdbCard({ item, availability }: { item: TmdbItem; availability?: AvailabilityInfo }) {
  const { t } = useI18n();
  const { state, addToList } = useUserStore();
  const from = useReturnPath();
  const entry = state.media[item.id];

  const addToWatchlist = () => {
    void addToList(item.id, "plan_to_watch", {
      title: item.title,
      type: item.type,
      year: item.year,
      posterUrl: item.posterUrl ?? null,
      backdropUrl: item.backdropUrl ?? null,
    })
      .then(() => toast.success(t("search.addedToWatchlist", { title: item.title })))
      .catch((err: unknown) =>
        toast.error(t("media.saveStatusError"), {
          description: err instanceof Error ? err.message : undefined,
        }),
      );
  };

  return (
    <div className="relative min-w-0">
      <Link
        to="/media/$type/$id"
        params={{ type: item.type, id: String(item.tmdb_id) }}
        state={{ from }}
        className="block"
      >
        <span className="relative block">
          <Poster src={item.posterUrl} title={item.title} />
          <span className="absolute bottom-1.5 left-1.5">
            <AvailabilityBadge info={availability} />
          </span>
        </span>
        <span className="mt-1.5 line-clamp-2 text-sm font-semibold leading-tight break-words">
          {item.title}
        </span>
        <span className="block text-xs text-muted-foreground">
          {[t(item.type === "tv" ? "home.seriesShort" : "home.movieShort"), item.year || null]
            .filter(Boolean)
            .join(", ")}
        </span>
        {entry && (
          <span className="block text-xs font-semibold text-neon">
            {t(`status.${entry.status}`)}
          </span>
        )}
      </Link>
      {!entry && (
        <button
          type="button"
          onClick={addToWatchlist}
          aria-label={t("search.addAria", { title: item.title })}
          className="absolute right-0 top-0 grid size-12 place-items-center"
        >
          <span className="grid size-9 place-items-center rounded-full bg-background text-foreground">
            <Plus className="size-5" aria-hidden />
          </span>
        </button>
      )}
    </div>
  );
}

function personRole(t: ReturnType<typeof useI18n>["t"], { department }: PersonResult) {
  if (department === "Directing" || department === "Writing") return t("search.roleDirector");
  return department === "Acting" ? t("search.roleActor") : department;
}

function PersonCard({ person, from }: { person: PersonResult; from: string }) {
  const { t } = useI18n();
  const role = personRole(t, person);
  return (
    <Link
      to="/person/$id"
      params={{ id: String(person.id) }}
      state={{ from }}
      className="block min-w-0"
    >
      <Poster src={person.profileUrl} title={person.name} />
      <span className="mt-1.5 line-clamp-2 text-sm font-semibold leading-tight">{person.name}</span>
      <span className="block text-xs text-muted-foreground">{role}</span>
      {person.knownForTitles && (
        <span className="line-clamp-2 text-xs text-muted-foreground">{person.knownForTitles}</span>
      )}
    </Link>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={active} className="pill">
      {children}
    </button>
  );
}

/** Popolarità TMDB sotto cui un nome uguale al titolo cercato è quasi sempre un caso.
    Con nome e cognome non serve. */
const KNOWN_PERSON = 1.5;

const plainName = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function SearchPage() {
  const { t } = useI18n();
  const locale = useTmdbLocale();
  const { state: userState } = useUserStore();
  const from = useReturnPath();

  // Stato ripristinato da sessionStorage: tornando dal dettaglio i filtri restano.
  const saved = useMemo(() => loadSearchState(), []);
  const [q, setQ] = useState(saved.q ?? "");
  const [type, setType] = useState<SearchType>(saved.type ?? "all");
  const [genres, setGenres] = useState<string[]>(saved.genres ?? []);
  const [minRating, setMinRating] = useState(saved.minRating ?? 0);
  const [sort, setSort] = useState<SortMode>(saved.sort ?? "popularity");
  const [yearPreset, setYearPreset] = useState<YearPreset>(saved.yearPreset ?? "any");
  const [hideWatched, setHideWatched] = useState(saved.hideWatched ?? false);
  const [hideInLibrary, setHideInLibrary] = useState(saved.hideInLibrary ?? false);
  const [showFilters, setShowFilters] = useState(saved.showFilters ?? false);
  const [page, setPage] = useState(1);

  // Salva lo stato dei filtri a ogni cambio.
  useEffect(() => {
    if (typeof sessionStorage === "undefined") return;
    const s: PersistedSearch = {
      q,
      type,
      genres,
      minRating,
      sort,
      yearPreset,
      hideWatched,
      hideInLibrary,
      showFilters,
    };
    sessionStorage.setItem(SEARCH_STATE_KEY, JSON.stringify(s));
  }, [q, type, genres, minRating, sort, yearPreset, hideWatched, hideInLibrary, showFilters]);

  const debouncedQ = useDebounced(q.trim(), 400);
  const personMode = type === "person";

  // Un filtro è "attivo" se restringe il catalogo → modalità discover.
  const filtersActive =
    genres.length > 0 ||
    minRating > 0 ||
    yearPreset !== "any" ||
    sort !== "popularity" ||
    type !== "all";

  const mode: "search" | "discover" | "trending" = personMode
    ? "search"
    : debouncedQ
      ? "search"
      : filtersActive
        ? "discover"
        : "trending";

  // Ricerca persone (attori/registi): serve una query digitata. In «Tutti» se ne mostrano tre.
  const peopleQuery = useQuery({
    queryKey: ["tmdb", "people", debouncedQ, locale],
    queryFn: () => tmdbSearchPeople({ data: { query: debouncedQ, role: "any", locale } }),
    enabled: (personMode || type === "all") && debouncedQ.length >= 2,
    staleTime: 1000 * 60 * 10,
  });
  const people = peopleQuery.data?.people ?? [];
  const peopleInAll =
    type === "all" && debouncedQ.length >= 2
      ? people
          .filter(
            (p) =>
              p.profileUrl &&
              (p.popularity >= KNOWN_PERSON || debouncedQ.includes(" ")) &&
              plainName(p.name).includes(plainName(debouncedQ)),
          )
          .slice(0, 3)
      : [];

  // Reset paginazione quando cambiano query o filtri.
  useEffect(() => {
    setPage(1);
  }, [debouncedQ, type, genres, minRating, sort, yearPreset, mode]);

  const trending = useQuery({
    queryKey: ["tmdb", "trending", locale],
    queryFn: () => tmdbTrending({ data: { window: "week", locale } }),
    staleTime: 1000 * 60 * 30,
    enabled: mode === "trending",
  });

  const search = useQuery({
    queryKey: ["tmdb", "search", debouncedQ, locale],
    queryFn: () => tmdbSearch({ data: { query: debouncedQ, locale } }),
    enabled: mode === "search" && !personMode,
    staleTime: 1000 * 60 * 10,
  });

  const yr = YEAR_RANGES[yearPreset];
  const discover = useQuery({
    queryKey: [
      "tmdb",
      "discover",
      type,
      [...genres].sort(),
      minRating,
      sort,
      yearPreset,
      page,
      locale,
    ],
    queryFn: () =>
      tmdbDiscover({
        data: { type, genres, minRating, sort, yearFrom: yr.from, yearTo: yr.to, page, locale },
      }),
    enabled: mode === "discover",
    placeholderData: keepPreviousData,
    staleTime: 1000 * 60 * 10,
  });

  // Pool grezzo secondo la modalità, con accumulo pagine in discover.
  const [discoverAcc, setDiscoverAcc] = useState<TmdbItem[]>([]);
  useEffect(() => {
    if (mode !== "discover" || !discover.data) return;
    setDiscoverAcc((prev) => {
      if (discover.data.page === 1) return discover.data.items;
      const seen = new Set(prev.map((i) => i.id));
      return [...prev, ...discover.data.items.filter((i) => !seen.has(i.id))];
    });
  }, [discover.data, mode]);

  const raw: TmdbItem[] =
    mode === "search"
      ? (search.data?.items ?? [])
      : mode === "discover"
        ? discoverAcc
        : (trending.data?.items ?? []);

  const { results, similar } = useMemo(() => {
    const keep = (items: TmdbItem[]) =>
      items
        .filter((it) => type === "all" || it.type === type)
        .filter((it) => minRating <= 0 || it.rating >= minRating)
        .filter((it) => {
          const entry = userState.media[it.id];
          if (hideWatched && isMediaAlreadyWatched(entry)) return false;
          if (hideInLibrary && !!entry) return false;
          // In trending, di default nascondi comunque i già visti (come prima).
          if (mode === "trending" && !hideWatched && isMediaAlreadyWatched(entry)) return false;
          return true;
        });
    return {
      results: keep(raw),
      similar: keep(mode === "search" ? (search.data?.similar ?? []) : []),
    };
  }, [raw, search.data, type, minRating, hideWatched, hideInLibrary, mode, userState.media]);

  // Dove si vede ogni risultato: una sola chiamata batch per la griglia.
  const availItems: AvailabilityItem[] = useMemo(
    () => [...similar, ...results].map((it) => ({ type: it.type, tmdbId: it.tmdb_id })),
    [similar, results],
  );
  const availability = useAvailability(availItems);

  const card = (it: TmdbItem) => (
    <TmdbCard
      key={it.id}
      item={it}
      availability={availability[availabilityKey(it.type, it.tmdb_id)]}
    />
  );

  const loading =
    search.isFetching || trending.isFetching || discover.isFetching || peopleQuery.isFetching;
  const activeError = search.error || trending.error || discover.error || peopleQuery.error;

  const resetFilters = () => {
    setGenres([]);
    setMinRating(0);
    setSort("popularity");
    setYearPreset("any");
    setType("all");
  };
  const toggleGenre = (g: string) =>
    setGenres((prev) => (prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g]));

  const ratingChips = [6, 7, 8, 9];
  const sortOptions: SortMode[] = ["popularity", "rating", "recent"];
  const yearOptions: YearPreset[] = ["any", "2020", "2010", "2000", "classic"];
  const yearLabel: Record<YearPreset, string> = {
    any: t("search.yearAny"),
    "2020": t("search.year2020"),
    "2010": t("search.year2010"),
    "2000": t("search.year2000"),
    classic: t("search.yearClassic"),
  };
  const sortLabel: Record<SortMode, string> = {
    popularity: t("search.sortPopularity"),
    rating: t("search.sortRating"),
    recent: t("search.sortRecent"),
  };

  return (
    <AppShell title={t("search.title")}>
      <div className="field">
        <SearchIcon className="size-5 shrink-0 text-accent" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("search.placeholder")}
          aria-label={t("search.placeholder")}
          className="[&::-webkit-search-cancel-button]:hidden"
        />
        {loading && <Loader2 className="size-5 shrink-0 animate-spin text-accent" aria-hidden />}
        {q && (
          <button
            type="button"
            onClick={() => setQ("")}
            aria-label={t("common.clear")}
            className="-mr-2.5 grid size-11 shrink-0 place-items-center text-muted-foreground"
          >
            <X className="size-5" aria-hidden />
          </button>
        )}
      </div>

      <div className="segments mt-3">
        {(["all", "movie", "tv", "person"] as const).map((tab) => (
          <button key={tab} type="button" aria-pressed={type === tab} onClick={() => setType(tab)}>
            {tab === "all"
              ? t("common.all")
              : tab === "movie"
                ? t("home.movieShort")
                : tab === "tv"
                  ? t("home.seriesShort")
                  : t("search.people")}
          </button>
        ))}
      </div>

      {!personMode && (
        <div className="pills mt-2">
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            aria-expanded={showFilters}
            className="pill"
          >
            <SlidersHorizontal className="size-5" aria-hidden /> {t("search.filters")}
          </button>
          {GENRES.map((g) => (
            <Chip key={g} active={genres.includes(g)} onClick={() => toggleGenre(g)}>
              {genreLabel(t, g)}
            </Chip>
          ))}
        </div>
      )}

      {showFilters && !personMode && (
        <div className="mt-3 space-y-4 rounded-2xl bg-surface p-4 [&_.pill:not([aria-pressed=true])]:bg-surface-2">
          <FilterGroup label={t("search.minRating")}>
            <Chip active={minRating === 0} onClick={() => setMinRating(0)}>
              {t("common.all")}
            </Chip>
            {ratingChips.map((r) => (
              <Chip
                key={r}
                active={minRating === r}
                onClick={() => setMinRating(minRating === r ? 0 : r)}
              >
                {r}+
              </Chip>
            ))}
          </FilterGroup>
          <FilterGroup label={t("search.sortBy")}>
            {sortOptions.map((s) => (
              <Chip key={s} active={sort === s} onClick={() => setSort(s)}>
                {sortLabel[s]}
              </Chip>
            ))}
          </FilterGroup>
          <FilterGroup label={t("search.years")}>
            {yearOptions.map((y) => (
              <Chip key={y} active={yearPreset === y} onClick={() => setYearPreset(y)}>
                {yearLabel[y]}
              </Chip>
            ))}
          </FilterGroup>
          <div className="flex flex-wrap gap-2">
            <Chip active={hideWatched} onClick={() => setHideWatched((v) => !v)}>
              {t("search.hideWatched")}
            </Chip>
            <Chip active={hideInLibrary} onClick={() => setHideInLibrary((v) => !v)}>
              {t("search.hideInLibrary")}
            </Chip>
          </div>
          {filtersActive && (
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-11 font-semibold text-accent"
            >
              {t("search.resetFilters")}
            </button>
          )}
        </div>
      )}

      <div aria-live="polite">
        {similar.length > 0 && !personMode && (
          <h2 className="mt-6 text-[1.75rem]">{t("search.didYouMean")}</h2>
        )}
      </div>
      {similar.length > 0 && !personMode && (
        <div className="mt-3 grid grid-cols-3 gap-x-3 gap-y-5">{similar.map(card)}</div>
      )}

      <p className="mt-5 text-muted-foreground empty:hidden" aria-live="polite">
        {similar.length > 0 && !personMode && results.length === 0
          ? null
          : personMode
            ? debouncedQ.length < 2
              ? t("search.personHint")
              : t("search.resultsFor", { count: people.length, query: debouncedQ })
            : mode === "search"
              ? t("search.resultsFor", { count: results.length, query: debouncedQ })
              : mode === "discover"
                ? t("search.browsing", { count: results.length })
                : t("search.trendingNow")}
      </p>

      {activeError && (
        <p role="alert" className="mt-2 text-destructive">
          {t("search.tmdbError")}
        </p>
      )}

      {peopleInAll.length > 0 && (
        <div className="mt-2 mb-4">
          {peopleInAll.map((p) => (
            <Link
              key={p.id}
              to="/person/$id"
              params={{ id: String(p.id) }}
              state={{ from }}
              className="flex min-h-16 items-center gap-3"
            >
              <img
                src={p.profileUrl ?? ""}
                alt=""
                className="size-12 shrink-0 rounded-full object-cover object-top"
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">{p.name}</span>
                <span className="line-clamp-1 text-sm text-muted-foreground">
                  {personRole(t, p)}
                </span>
              </span>
              <ChevronRight className="size-5 shrink-0 text-accent" aria-hidden />
            </Link>
          ))}
        </div>
      )}
      <div className="mt-3 grid grid-cols-3 gap-x-3 gap-y-5">
        {personMode
          ? people.map((p) => <PersonCard key={p.id} person={p} from={from} />)
          : results.map(card)}
      </div>

      {/* Carica altri (solo discover) */}
      {mode === "discover" && results.length > 0 && (discover.data?.items.length ?? 0) > 0 && (
        <button
          type="button"
          disabled={discover.isFetching}
          onClick={() => setPage((p) => p + 1)}
          className="btn-line mt-6"
        >
          {discover.isFetching && <Loader2 className="animate-spin" aria-hidden />}
          {t("search.loadMore")}
        </button>
      )}

      {!loading &&
        !activeError &&
        !personMode &&
        results.length === 0 &&
        similar.length === 0 &&
        peopleInAll.length === 0 && (
          <p className="mt-6">{t(mode === "search" ? "search.noResults" : "search.noDiscover")}</p>
        )}
    </AppShell>
  );
}

function FilterGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <p className="mb-2 font-semibold">{label}</p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}
