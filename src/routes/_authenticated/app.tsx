import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { findById } from "@/lib/mock-catalog";
import { useUserStore, type UserMediaEntry } from "@/lib/user-store";
import { Check, ChevronRight, Download } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { tmdbAvailability, tmdbTrending, type TmdbItem } from "@/lib/tmdb/tmdb.functions";
import { useTmdbLocale, useTmdbRegion } from "@/lib/tmdb/use-tmdb-locale";
import { providerMatchesUser } from "@/lib/platforms";
import { HomeNextEpisodesSection } from "@/components/nerdubbio/HomeNextEpisodesSection";
import { FriendRecommendationsSection } from "@/components/nerdubbio/FriendRecommendationsSection";
import { SentRecommendationsNotice } from "@/components/nerdubbio/SentRecommendationsNotice";
import { Tonight, Spotlight } from "@/components/nerdubbio/Tonight";
import { duoApi } from "@/lib/php/duo-client";
import { useReturnPath } from "@/lib/media-nav";
import { useAuthUser } from "@/hooks/use-auth-user";
import { useEffect, useMemo, useState } from "react";
import { Poster } from "@/components/nerdubbio/Cards";
import { TmdbAttribution } from "@/components/nerdubbio/TmdbAttribution";
import { loadTonightPick, saveTonightPick, type TonightPick } from "@/lib/tonight-pick";
import { toast } from "@/lib/toast";
import { genreLabel } from "@/lib/genre-label";
import { useDocumentTitle, useI18n, pageTitle } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/app")({
  head: () => ({ meta: [{ title: pageTitle("home") }] }),
  component: HomeDashboard,
});

type LibCard = {
  id: string;
  type: "movie" | "tv";
  title: string;
  year?: number;
  posterUrl?: string | null;
  backdropUrl?: string | null;
};

function entryToCard(e: UserMediaEntry): LibCard | null {
  if (e.title) {
    return {
      id: e.id,
      type: e.type ?? (e.id.startsWith("movie-") ? "movie" : "tv"),
      title: e.title,
      year: e.year,
      posterUrl: e.posterUrl ?? null,
      backdropUrl: e.backdropUrl ?? null,
    };
  }
  const mock = findById(e.id);
  if (!mock) return null;
  return {
    id: mock.id,
    type: mock.type,
    title: mock.title,
    year: mock.year,
    posterUrl: null,
    backdropUrl: null,
  };
}

function paramsFor(card: LibCard) {
  // TMDB entries have id "movie-123" or "tv-456"
  const m = /^(movie|tv)-(\d+)$/.exec(card.id);
  if (m) return { type: m[1] as "movie" | "tv", id: m[2] };
  return { type: card.type, id: card.id };
}

function HomeDashboard() {
  const { t } = useI18n();
  useDocumentTitle(t("meta.home"));
  const { state, loading, libraryError, addToList, refresh } = useUserStore();
  const { user } = useAuthUser();
  const locale = useTmdbLocale();
  const region = useTmdbRegion();
  const navigate = useNavigate();
  useEffect(() => {
    if (loading || libraryError) return;
    if (!state.onboardingDone) navigate({ to: "/onboarding", replace: true });
  }, [navigate, loading, libraryError, state.onboardingDone]);
  // Memo: le liste derivate si ricalcolano solo quando cambia la libreria.
  const { empty, plan, hasTvTimeImport } = useMemo(() => {
    const all = Object.values(state.media);
    return {
      empty: all.length === 0,
      plan: all.filter(m => m.status === "plan_to_watch")
        .map(entryToCard).filter((c): c is LibCard => !!c),
      hasTvTimeImport: all.some(m => m.source === "tvtime"),
    };
  }, [state.media]);

  const trending = useQuery({
    queryKey: ["tmdb", "trending", locale, region],
    // Insieme alla disponibilità, così la carta non cambia sotto gli occhi.
    queryFn: async () => {
      const { items } = await tmdbTrending({ data: { window: "week", locale } });
      const ids = (items as TmdbItem[]).map((it) => ({ type: it.type, tmdbId: it.tmdb_id }));
      const { availability } = await tmdbAvailability({ data: { items: ids, region } }).catch(
        () => ({ availability: {} as Awaited<ReturnType<typeof tmdbAvailability>>["availability"] }),
      );
      return { items: items as TmdbItem[], availability };
    },
    staleTime: 1000 * 60 * 30,
  });

  const duo = useQuery({
    queryKey: ["duo", user?.id],
    queryFn: duoApi.current,
    enabled: !!user,
    refetchInterval: q => q.state.data?.session?.matches === null ? 15000 : false,
    retry: false,
  }).data?.session;
  // Un consiglio è un titolo nuovo: niente che sia già in libreria (visto, in corso o da vedere).
  const trendingItems = (trending.data?.items ?? []).filter(
    it => !state.media[it.id] && !state.dismissed.includes(it.id),
  );
  const genreFor = (item: TmdbItem) => item.genres?.find(g => state.favoriteGenres?.includes(g));
  // «Scelto per te» solo se si può vedere stasera: in streaming, sui servizi scelti se ce ne sono.
  const watchable = (item: TmdbItem) => {
    const info = trending.data?.availability[item.id];
    return (
      info?.status === "streaming" &&
      (!state.platforms?.length ||
        info.providers.some((p) => providerMatchesUser(p.name, state.platforms!)))
    );
  };
  const personalized = trendingItems.filter((item) => genreFor(item) && watchable(item));
  const from = useReturnPath();

  const [tonight, setTonight] = useState<TonightPick | null>(null);
  const userId = user?.id;
  useEffect(() => {
    if (userId) setTonight(loadTonightPick(userId));
  }, [userId]);

  async function finishTonight(pick: TonightPick) {
    if (!userId) return;
    try {
      await addToList(pick.key, "completed", {
        title: pick.title,
        type: pick.type,
        posterUrl: pick.posterUrl,
      });
      saveTonightPick(userId, null);
      setTonight(null);
      toast.success(t("dubbio.markedSeen"), { description: pick.title });
    } catch {
      toast.error(t("media.saveStatusError"));
    }
  }

  // Finché non si sa se i primi passi sono fatti, la Home non si mostra: lampeggerebbe a chi è appena iscritto.
  if (!state.onboardingDone) {
    return libraryError && !loading ? (
      <AppShell>
        <div className="panel" role="alert">
          <p className="font-semibold">{t("duo.error")}</p>
          <button
            type="button"
            onClick={() => void refresh()}
            className="min-h-11 font-semibold text-accent"
          >
            {t("media.retry")}
          </button>
        </div>
      </AppShell>
    ) : (
      <div className="grid min-h-dvh place-items-center" role="status">
        <p className="animate-pulse text-sm text-muted-foreground">{t("common.loading")}</p>
      </div>
    );
  }

  return (
    <AppShell>
      <Tonight
        solo={() => void navigate({ to: "/dubbio" })}
        duo={() => void navigate({ to: "/coppia" })}
        tv={() => void navigate({ to: "/serata" })}
        active={duo ? (duo.matches ? "ready" : "waiting") : undefined}
      />

      {tonight && (
        <section className="mt-9">
          <h2 className="mb-1 text-[1.9rem]">{t("home.tonightTitle")}</h2>
          <div className="grid grid-cols-[58px_1fr_auto] items-center gap-3.5 py-2.5">
            <Poster src={tonight.posterUrl} title={tonight.title} className="rounded-lg" />
            <Link
              to="/media/$type/$id"
              params={{ type: tonight.type, id: String(tonight.tmdbId) }}
              state={{ from }}
              className="flex min-h-11 min-w-0 flex-col justify-center"
            >
              <span className="text-[1.0625rem] font-bold leading-tight">{tonight.title}</span>
              {tonight.type === "movie" && (
                <span className="mt-0.5 text-sm text-muted-foreground">
                  {t("home.tonightDone")}
                </span>
              )}
            </Link>
            {tonight.type === "movie" && (
              <button
                type="button"
                className="tick"
                onClick={() => void finishTonight(tonight)}
                aria-label={t("home.markMovieSeen", { title: tonight.title })}
              >
                <Check className="size-6" aria-hidden />
              </button>
            )}
          </div>
        </section>
      )}

      <HomeNextEpisodesSection media={state.media} from={from} />

      {empty && !loading && (
        <section className="mt-9">
          <h2 className="mb-3 text-[1.9rem]">{t("home.emptyTitle")}</h2>
          <Link to="/search" className="btn-line">
            {t("home.emptyCta")}
          </Link>
        </section>
      )}

      <FriendRecommendationsSection from={from} />
      <SentRecommendationsNotice />

      <Spotlight
        label={t(personalized.length ? "home.suggestionForYou" : "home.suggestionTrending")}
        items={personalized.length ? personalized : trendingItems}
        open={(item) =>
          void navigate({
            to: "/media/$type/$id",
            params: { type: item.type, id: String(item.tmdb_id) },
            state: { from },
          })
        }
        reason={(item) =>
          genreFor(item) && (
            <span className="mt-1 block text-sm text-accent">
              {t("home.suggestionReason", { genre: genreLabel(t, genreFor(item)!) })}
            </span>
          )
        }
      />

      {plan.length > 0 && <PlanRow items={plan} from={from} />}

      {!hasTvTimeImport && (
        <Link
          to="/da-tvtime"
          className="mt-9 flex items-center gap-3.5 rounded-2xl bg-surface p-4"
        >
          <Download className="size-6 shrink-0 text-accent" aria-hidden />
          <span className="flex-1">
            <span className="block font-bold">{t("home.importTvTime")}</span>
            <span className="block text-sm text-muted-foreground">
              {t("home.importTvTimeHint")}
            </span>
          </span>
          <ChevronRight className="size-5 shrink-0 text-accent" aria-hidden />
        </Link>
      )}
      <TmdbAttribution compact className="mt-9" />
    </AppShell>
  );
}

function PlanRow({ items, from }: { items: LibCard[]; from: string }) {
  const { t } = useI18n();
  return (
    <section className="mt-9">
      <div className="mb-2 flex min-h-11 items-center justify-between">
        <h2 className="text-[1.9rem]">{t("home.toWatch")}</h2>
        <Link
          to="/watchlist"
          search={{ tab: "plan_to_watch" }}
          className="flex min-h-11 items-center font-semibold text-accent"
        >
          {t("home.seeAll")}
        </Link>
      </div>
      <div className="-mx-4 overflow-x-auto">
        <div className="flex gap-3 px-4 pb-1">
          {items.slice(0, 12).map((c) => (
            <Link
              key={c.id}
              to="/media/$type/$id"
              params={paramsFor(c)}
              state={{ from }}
              className="w-28 shrink-0"
            >
              <Poster src={c.posterUrl} title={c.title} />
              <span className="mt-1.5 line-clamp-2 text-sm font-semibold leading-tight">
                {c.title}
              </span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
