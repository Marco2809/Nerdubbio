import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Check, ChevronLeft, Loader2, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Poster } from "@/components/nerdubbio/Cards";
import { LocaleSelect } from "@/components/nerdubbio/LocaleSelect";
import { Wordmark } from "@/components/nerdubbio/Wordmark";
import { genreLabel } from "@/lib/genre-label";
import {
  I18nProvider,
  normalizeLocale,
  pageTitle,
  useDocumentTitle,
  useI18n,
  type Locale,
} from "@/lib/i18n";
import { useGuestLocale } from "@/lib/i18n/use-guest-locale";
import { LIBRARY_QUERY_KEY, libraryApi } from "@/lib/php/library-client";
import { PLATFORMS } from "@/lib/platforms";
import { tmdbSearch, tmdbTrending, type TmdbItem } from "@/lib/tmdb/tmdb.functions";
import { useUserStore, type UserMediaEntry } from "@/lib/user-store";

export const Route = createFileRoute("/_authenticated/onboarding")({
  head: () => ({ meta: [{ title: pageTitle("onboarding") }] }),
  component: OnboardingPage,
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
  "Musical",
];
const MIN_GENRES = 3;
const STEPS = ["platforms", "genres", "seen"] as const;

function OnboardingPage() {
  const [locale, setLocale] = useGuestLocale();
  return (
    <I18nProvider locale={locale}>
      <Onboarding locale={locale} onLocale={setLocale} />
    </I18nProvider>
  );
}

const toggled = (list: string[], value: string) =>
  list.includes(value) ? list.filter((x) => x !== value) : [...list, value];

function Onboarding({ locale, onLocale }: { locale: Locale; onLocale: (l: Locale) => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { state, loading } = useUserStore();
  const [index, setIndex] = useState(0);
  const [platforms, setPlatforms] = useState<string[]>([]);
  const [genres, setGenres] = useState<string[]>([]);
  const [seen, setSeen] = useState<TmdbItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const step = STEPS[index];
  const title = t(`onboarding.${step}Title`);
  useDocumentTitle(title);

  useEffect(() => {
    if (!loading && state.onboardingDone && !saving) void navigate({ to: "/app", replace: true });
  }, [loading, state.onboardingDone, saving, navigate]);

  const go = (next: number) => {
    setIndex(next);
    window.scrollTo(0, 0);
    // Chi usa un lettore di schermo riparte dal titolo del passo nuovo.
    requestAnimationFrame(() => heading.current?.focus());
  };

  const finish = async () => {
    setSaving(true);
    setFailed(false);
    try {
      const addedAt = new Date().toISOString();
      const entries: UserMediaEntry[] = seen.map((item) => ({
        id: item.id,
        status: "completed",
        addedAt,
        title: item.title,
        posterUrl: item.posterUrl ?? undefined,
        backdropUrl: item.backdropUrl ?? undefined,
        type: item.type,
        year: item.year,
      }));
      if (entries.length) await libraryApi.bulkImport(entries);
      const next = await libraryApi.patchSettings({
        language: normalizeLocale(locale),
        favoriteGenres: genres,
        platforms,
        onboardingDone: true,
      });
      queryClient.setQueryData(LIBRARY_QUERY_KEY, next);
      await navigate({ to: "/app", replace: true });
    } catch {
      setFailed(true);
      setSaving(false);
    }
  };

  const last = index === STEPS.length - 1;
  const blocked = step === "genres" && genres.length < MIN_GENRES;

  return (
    <div className="px-safe pt-safe mx-auto flex min-h-dvh max-w-md flex-col">
      <header className="flex min-h-11 items-center justify-between gap-3">
        {index > 0 ? (
          <button
            type="button"
            onClick={() => go(index - 1)}
            className="-ml-1 inline-flex min-h-11 items-center gap-1 pr-3 font-semibold"
          >
            <ChevronLeft className="size-6" aria-hidden />
            {t("common.back")}
          </button>
        ) : (
          <Wordmark withIcon />
        )}
        {index === 0 ? (
          <LocaleSelect value={locale} onChange={onLocale} />
        ) : (
          <span className="text-muted-foreground tabular-nums">
            {t("onboarding.progress", { current: index + 1, total: STEPS.length })}
          </span>
        )}
      </header>

      <main className="flex-1 pt-5">
        <h1 ref={heading} tabIndex={-1} className="text-[3.1rem] leading-[0.95] outline-none">
          {title}
        </h1>
        <p className="mt-2 mb-5 text-accent">{t(`onboarding.${step}Hint`)}</p>

        {step === "platforms" && (
          <div className="grid grid-cols-2 gap-2.5">
            {PLATFORMS.map((p) => {
              const on = platforms.includes(p);
              return (
                <button
                  key={p}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setPlatforms((v) => toggled(v, p))}
                  className="pick"
                >
                  {p}
                  {on && <Check className="size-5 shrink-0 text-primary" aria-hidden />}
                </button>
              );
            })}
          </div>
        )}
        {step === "genres" && (
          <div className="flex flex-wrap gap-2.5">
            {GENRES.map((g) => (
              <button
                key={g}
                type="button"
                aria-pressed={genres.includes(g)}
                onClick={() => setGenres((v) => toggled(v, g))}
                className="pill"
              >
                {genreLabel(t, g)}
              </button>
            ))}
          </div>
        )}
        {step === "seen" && (
          <SeenStep
            seen={seen}
            onToggle={(item) =>
              setSeen((v) =>
                v.some((x) => x.id === item.id) ? v.filter((x) => x.id !== item.id) : [...v, item],
              )
            }
          />
        )}
      </main>

      <footer className="sticky bottom-0 z-10 -mx-4 mt-6 bg-background px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {failed && (
          <p
            role="alert"
            className="mb-3 rounded-2xl bg-foreground p-4 font-semibold text-background"
          >
            {t("onboarding.saveError")}
          </p>
        )}
        <button
          type="button"
          className="btn-main"
          disabled={blocked || saving || loading}
          onClick={() => (last ? void finish() : go(index + 1))}
        >
          {saving && <Loader2 className="animate-spin" aria-hidden />}
          {last
            ? t("onboarding.enterApp")
            : t(
                step === "platforms" && platforms.length === 0
                  ? "onboarding.platformsSkip"
                  : "onboarding.next",
              )}
        </button>
      </footer>
    </div>
  );
}

function SeenStep({ seen, onToggle }: { seen: TmdbItem[]; onToggle: (item: TmdbItem) => void }) {
  const { t, locale } = useI18n();
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setTerm(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const searching = term.length >= 2;
  const trending = useQuery({
    queryKey: ["tmdb", "trending", "week", locale],
    queryFn: () => tmdbTrending({ data: { window: "week" } }),
    staleTime: 30 * 60_000,
  });
  const search = useQuery({
    queryKey: ["tmdb", "search", "onboarding", term, locale],
    queryFn: () => tmdbSearch({ data: { query: term } }),
    enabled: searching,
    staleTime: 5 * 60_000,
  });
  const active = searching ? search : trending;
  const found: TmdbItem[] = searching
    ? [...(search.data?.similar ?? []), ...(search.data?.items ?? [])]
    : (trending.data?.items ?? []);
  // Quelli già scelti restano in vista anche cambiando ricerca.
  const items = searching
    ? found
    : [...seen, ...found.filter((i) => !seen.some((s) => s.id === i.id))];

  return (
    <>
      <label className="field mb-5">
        <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("onboarding.seenSearch")}
          aria-label={t("onboarding.seenSearch")}
        />
      </label>
      {active.isError && <p role="alert">{t("onboarding.seenError")}</p>}
      {searching && search.isSuccess && found.length === 0 && (
        <p role="status" className="text-muted-foreground">
          {t("onboarding.seenNoResults")}
        </p>
      )}
      <div className="grid grid-cols-3 gap-x-3 gap-y-5" aria-busy={active.isLoading}>
        {active.isLoading &&
          Array.from({ length: 9 }, (_, i) => <span key={i} className="poster animate-pulse" />)}
        {items.map((item) => {
          const on = seen.some((x) => x.id === item.id);
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(item)}
              className="seen-pick"
            >
              <span className="relative block">
                <Poster src={item.posterUrl} title={item.title} />
                {on && (
                  <span className="seen-mark">
                    <Check className="size-9" aria-hidden />
                  </span>
                )}
              </span>
              <span className="mt-1.5 line-clamp-2 text-[0.9375rem] leading-tight font-semibold">
                {item.title}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}
