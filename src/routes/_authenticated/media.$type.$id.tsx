import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState, type ReactNode } from "react";
import { Check, ChevronDown, Loader2, Play } from "lucide-react";
import { AiringScheduleSection } from "@/components/nerdubbio/AiringScheduleSection";
import { Cover } from "@/components/nerdubbio/Cover";
import { ItaSection } from "@/components/nerdubbio/ItaSection";
import { MediaCommentsSection } from "@/components/nerdubbio/MediaCommentsSection";
import { MediaRatingsSection } from "@/components/nerdubbio/MediaRatingsSection";
import { PremiereReminderButton } from "@/components/nerdubbio/PremiereReminderButton";
import { RecommendDialog } from "@/components/nerdubbio/RecommendDialog";
import { TrailerPlayer } from "@/components/nerdubbio/TrailerSection";
import { Cast } from "@/components/nerdubbio/media/Cast";
import { Episodes } from "@/components/nerdubbio/media/Episodes";
import { Notes } from "@/components/nerdubbio/media/Notes";
import { RatingSlider } from "@/components/nerdubbio/media/RatingSlider";
import { StatusDrawer } from "@/components/nerdubbio/media/StatusDrawer";
import { useEpisodeActions } from "@/components/nerdubbio/media/use-episode-actions";
import { CatchUp } from "@/components/nerdubbio/recap/CatchUp";
import { RecapSection } from "@/components/nerdubbio/recap/RecapSection";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth";
import { genreLabel } from "@/lib/genre-label";
import { localeToBcp47, pageTitle, useDocumentTitle, useI18n } from "@/lib/i18n";
import { findById, type CatalogItem } from "@/lib/mock-catalog";
import { useReturnPath, useSmartBack } from "@/lib/media-nav";
import { nextEpisodeQuery } from "@/lib/next-episode-query";
import { commentCountsKey, commentsApi } from "@/lib/php/comments-client";
import {
  tmdbAiredEpisodes,
  tmdbCredits,
  tmdbDetail,
  tmdbVideos,
  tmdbWatchProviders,
  type NextUnwatchedInfo,
  type TmdbItem,
} from "@/lib/tmdb/tmdb.functions";
import { useTmdbLocale } from "@/lib/tmdb/use-tmdb-locale";
import { uniqueServices } from "@/lib/platforms";
import { toast } from "@/lib/toast";
import { loadTonightPick, saveTonightPick } from "@/lib/tonight-pick";
import { useUserStore, type UserMediaEntry, type UserStatus } from "@/lib/user-store";

/** Senza il numero vero di episodi si usa questo, solo per il calcolo dei punti. */
const EPISODES_PER_SEASON = 10;
const HOUR = 1000 * 60 * 60;

export const Route = createFileRoute("/_authenticated/media/$type/$id")({
  head: () => ({ meta: [{ title: pageTitle("media") }] }),
  component: MediaPage,
  notFoundComponent: MediaNotFound,
});

type Tab = "episodes" | "info" | "comments";
type MediaType = "movie" | "tv";

/** Quello che la scheda mostra, da TMDB o dal piccolo catalogo interno. */
type MediaItem = Pick<
  CatalogItem,
  "id" | "type" | "title" | "year" | "rating" | "runtimeMin" | "seasons" | "genres" | "overview"
> &
  Partial<Pick<CatalogItem, "where" | "similar">> &
  Partial<
    Pick<
      TmdbItem,
      | "posterUrl"
      | "backdropUrl"
      | "seasonsInfo"
      | "seriesStatus"
      | "airingSeason"
      | "originCountry"
      | "voteCount"
    >
  >;

function MediaNotFound() {
  const { t } = useI18n();
  return <Message>{t("media.contentNotFound")}</Message>;
}

function Message({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  const { t } = useI18n();
  const goBack = useSmartBack("/app");
  useDocumentTitle(t("meta.media"));
  return (
    <main className="px-safe mx-auto grid min-h-dvh max-w-md content-center gap-4">
      <h1 className="text-[2.6rem]">{children}</h1>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn-main">
          {t("media.retry")}
        </button>
      )}
      <button type="button" onClick={goBack} className="btn-line">
        {t("common.back")}
      </button>
    </main>
  );
}

function MediaPage() {
  const { t } = useI18n();
  const { id, type } = Route.useParams();
  const locale = useTmdbLocale();
  const mock = findById(id);
  // Accetta sia "tv-123" / "movie-45" sia solo "123".
  const tmdbId = Number(id.replace(/^(tv|movie)-/, ""));
  const fromTmdb = !mock && Number.isInteger(tmdbId) && tmdbId > 0;
  const validType = type === "movie" || type === "tv";

  const detail = useQuery({
    queryKey: ["tmdb", "detail", type, tmdbId, locale],
    queryFn: () => tmdbDetail({ data: { type: type as MediaType, tmdbId, locale } }),
    enabled: fromTmdb && validType,
    staleTime: HOUR,
  });

  if (!validType || (!mock && !fromTmdb)) throw notFound();
  if (detail.isLoading) {
    return (
      <div className="grid min-h-dvh place-items-center" role="status">
        <Loader2 className="size-8 animate-spin text-accent" aria-hidden />
        <span className="sr-only">{t("common.loading")}</span>
      </div>
    );
  }
  const item: MediaItem | null | undefined = mock ?? detail.data?.item;
  if (item === null) return <MediaNotFound />;
  if (!item) {
    return <Message onRetry={() => void detail.refetch()}>{t("media.loadFailed")}</Message>;
  }
  return <MediaDetail key={item.id} item={item} tmdbId={fromTmdb ? tmdbId : null} />;
}

function MediaDetail({ item, tmdbId }: { item: MediaItem; tmdbId: number | null }) {
  const { t, locale: language } = useI18n();
  const { user } = useAuth();
  const locale = useTmdbLocale();
  const goBack = useSmartBack("/app");
  const from = useReturnPath();
  const store = useUserStore();
  const entry = store.state.media[item.id];
  const isTv = item.type === "tv";
  const type: MediaType = isTv ? "tv" : "movie";
  const totalSeasons = isTv ? (item.seasons ?? 0) : 0;
  const poster = item.posterUrl ?? null;
  const meta = {
    title: item.title,
    type,
    year: item.year,
    posterUrl: poster,
    backdropUrl: item.backdropUrl ?? null,
  };
  useDocumentTitle(item.title);

  // I titoli del catalogo interno non hanno un elenco di episodi da mostrare.
  const hasEpisodes = totalSeasons > 0 && tmdbId !== null;
  const [tab, setTab] = useState<Tab>(hasEpisodes ? "episodes" : "info");
  // Stato di prima di «Visto»: serve ad annullare la spunta di tutti gli episodi.
  const [syncFrom, setSyncFrom] = useState<UserMediaEntry | "new" | null>(null);
  const [tonight, setTonight] = useState(() => !!user && loadTonightPick(user.id)?.key === item.id);
  const actions = useEpisodeActions(item.id, meta, totalSeasons || 1);

  const credits = useQuery({
    queryKey: ["tmdb", "credits", type, tmdbId, locale],
    queryFn: () => tmdbCredits({ data: { type, tmdbId: tmdbId!, locale } }),
    enabled: tmdbId !== null,
    staleTime: HOUR,
  });
  const providers = useQuery({
    queryKey: ["tmdb", "providers", type, tmdbId],
    queryFn: () => tmdbWatchProviders({ data: { type, tmdbId: tmdbId! } }),
    enabled: tmdbId !== null,
    staleTime: 24 * HOUR,
  });
  const videos = useQuery({
    queryKey: ["tmdb", "videos", type, tmdbId, locale],
    queryFn: () => tmdbVideos({ data: { type, tmdbId: tmdbId!, locale } }),
    enabled: tmdbId !== null,
    staleTime: 24 * HOUR,
  });
  const comments = useQuery({
    queryKey: commentCountsKey("tv", tmdbId ?? 0),
    queryFn: () => commentsApi.counts("tv", tmdbId!),
    enabled: isTv && tmdbId !== null,
    staleTime: 1000 * 60,
  });
  const nextQuery = useQuery({
    ...nextEpisodeQuery(entry ?? { id: item.id, status: "plan_to_watch" }, locale),
    enabled: isTv && tmdbId !== null && !!entry,
  });
  const next = nextQuery.data?.next ?? null;

  const where = useMemo(() => {
    if (item.where?.length) return { names: uniqueServices(item.where), paid: false };
    const p = providers.data?.providers;
    if (!p) return null;
    const included = p.flatrate.length ? p.flatrate : p.free;
    const list = included.length ? included : p.rent.length ? p.rent : p.buy;
    return list.length
      ? { names: uniqueServices(list.map((x) => x.name)), paid: included.length === 0 }
      : null;
  }, [item.where, providers.data]);

  const saveFailed = (e: unknown) =>
    toast.error(t("media.saveStatusError"), {
      description: e instanceof Error ? e.message : undefined,
    });

  const changeStatus = async (status: UserStatus) => {
    const before = entry;
    try {
      await (before
        ? store.setStatus(item.id, status, meta)
        : store.addToList(item.id, status, meta));
    } catch (e) {
      saveFailed(e);
      return;
    }
    toast.success(
      t(before ? "media.movedTo" : "media.addedTo", {
        title: item.title,
        status: t(`status.${status}`),
      }),
      {
        action: before
          ? {
              label: t("common.undo"),
              onClick: () => void store.setStatus(item.id, before.status, meta).catch(saveFailed),
            }
          : undefined,
      },
    );
    const episodes = item.seasonsInfo?.reduce((n, s) => n + s.episodeCount, 0) ?? 0;
    if (status === "completed" && isTv && (before?.watchedEpisodes?.length ?? 0) < episodes) {
      setSyncFrom(before ?? "new");
    }
  };

  const toggleFavorite = async () => {
    const on = !entry?.favorite;
    try {
      await store.setFavorite(item.id, on, meta);
      toast.success(t(on ? "media.favoriteAdded" : "media.favoriteRemoved", { title: item.title }));
    } catch (e) {
      saveFailed(e);
    }
  };

  const remove = async () => {
    const seen = entry?.watchedEpisodes?.length ?? 0;
    try {
      await store.removeFromList(item.id);
    } catch (e) {
      saveFailed(e);
      return;
    }
    if (tonight && user) {
      saveTonightPick(user.id, null);
      setTonight(false);
    }
    toast.success(t("media.removed", { title: item.title }), {
      description: seen > 0 ? t("media.episodesDeleted", { count: seen }) : undefined,
    });
  };

  const syncEpisodes = async (before: UserMediaEntry | "new") => {
    const had = new Set(before === "new" ? [] : (before.watchedEpisodes ?? []));
    const restore: UserStatus = before === "new" ? "plan_to_watch" : before.status;
    try {
      if (tmdbId === null) return;
      const aired = await tmdbAiredEpisodes({
        data: { tmdbId, seasons: (item.seasonsInfo ?? []).map((s) => s.seasonNumber) },
      });
      const next = await store.markAllSeriesWatched(item.id, aired, { meta });
      const added = (next.media[item.id]?.watchedEpisodes ?? []).filter((k) => !had.has(k));
      // Si annulla solo ciò che si è aggiunto: gli episodi già visti prima restano.
      const undo = async () => {
        if (had.size === 0) {
          store.clearWatchedEpisodes(item.id, restore);
          return;
        }
        try {
          for (const { seasonNumber, episodes } of aired) {
            const mine = episodes.filter((e) => added.includes(`S${seasonNumber}E${e}`));
            if (mine.length) await store.unwatchEpisodes(item.id, seasonNumber, mine, 0);
          }
          await store.setStatus(item.id, restore, meta);
        } catch (e) {
          saveFailed(e);
        }
      };
      toast.success(t("media.episodesSynced"), {
        action: { label: t("common.undo"), onClick: () => void undo() },
        duration: 8000,
      });
    } catch (e) {
      saveFailed(e);
    }
  };

  const chooseTonight = async () => {
    if (!user || tmdbId === null) return;
    if (!entry) {
      try {
        await store.addToList(item.id, "plan_to_watch", meta);
      } catch (e) {
        saveFailed(e);
        return;
      }
    }
    saveTonightPick(user.id, { key: item.id, type, tmdbId, title: item.title, posterUrl: poster });
    setTonight(true);
    toast.success(t("dubbio.watchTonightToast"), {
      description: item.title,
      action: {
        label: t("common.undo"),
        onClick: () => {
          saveTonightPick(user.id, null);
          setTonight(false);
        },
      },
    });
  };

  const facts = [
    item.year || null,
    totalSeasons > 0
      ? t(totalSeasons === 1 ? "media.oneSeason" : "media.seasons", { n: totalSeasons })
      : null,
    item.runtimeMin ? t("media.runtime", { n: item.runtimeMin }) : null,
    item.rating > 0
      ? t("media.score", { n: item.rating.toLocaleString(language, { maximumFractionDigits: 1 }) })
      : null,
  ].filter(Boolean);
  const trailers = videos.data?.trailers ?? [];
  const seasonDone = (item.seasonsInfo ?? [])
    .filter(
      (s) =>
        s.episodeCount > 0 &&
        (entry?.watchedEpisodes ?? []).filter((k) => k.startsWith(`S${s.seasonNumber}E`)).length >=
          s.episodeCount,
    )
    .map((s) => s.seasonNumber);

  const tabs: { id: Tab; label: string }[] = [
    ...(hasEpisodes ? [{ id: "episodes" as const, label: t("media.tabEpisodes") }] : []),
    { id: "info", label: t("media.tabInfo") },
    ...(tmdbId !== null ? [{ id: "comments" as const, label: t("comments.title") }] : []),
  ];

  return (
    <main className="mx-auto min-h-dvh max-w-md pb-16">
      <Cover
        src={item.backdropUrl ?? poster}
        onBack={goBack}
        action={
          tmdbId !== null && (
            <RecommendDialog
              mediaKey={item.id}
              mediaType={type}
              title={item.title}
              posterUrl={poster}
              year={item.year}
            />
          )
        }
      />
      <div className="px-safe">
        <h1 className="relative -mt-9 text-[3.1rem] leading-[0.95] break-words">{item.title}</h1>
        <p className="facts mt-2 mb-4">
          {facts.map((f) => (
            <span key={f}>{f}</span>
          ))}
        </p>

        <MainAction
          item={item}
          tmdbId={tmdbId}
          entry={entry}
          next={next}
          loadingNext={nextQuery.isLoading}
          tonight={tonight}
          saving={next?.episode ? actions.saving.has(`S${next.season}E${next.episode}`) : false}
          onStatus={(s) => void changeStatus(s)}
          onTonight={() => void chooseTonight()}
          onWatch={(s, e) =>
            void actions.watch(
              s,
              e,
              item.seasonsInfo?.find((x) => x.seasonNumber === s)?.episodeCount ??
                EPISODES_PER_SEASON,
            )
          }
        />

        {entry && next && tmdbId !== null && (
          <CatchUp
            entry={entry}
            tmdbId={tmdbId}
            title={item.title}
            next={next}
            className="mt-1 w-full justify-center"
          />
        )}
        <div className={`mt-2.5 grid gap-2.5 ${trailers.length ? "grid-cols-2" : ""}`}>
          <StatusDrawer
            title={item.title}
            entry={entry}
            onStatus={(s) => void changeStatus(s)}
            onFavorite={() => void toggleFavorite()}
            onRemove={remove}
          >
            <button type="button" className="btn-line">
              {t(entry ? `status.${entry.status}` : "status.notInLibrary")}
              <ChevronDown aria-hidden />
            </button>
          </StatusDrawer>
          {trailers.length > 0 && (
            <Dialog>
              <DialogTrigger asChild>
                <button type="button" className="btn-line">
                  <Play className="fill-current" aria-hidden /> {t("media.trailer")}
                </button>
              </DialogTrigger>
              <DialogContent className="max-w-2xl">
                <DialogTitle className="pr-10 text-[1.9rem]">{item.title}</DialogTitle>
                <DialogDescription className="sr-only">{t("media.trailer")}</DialogDescription>
                <TrailerPlayer trailers={trailers} />
              </DialogContent>
            </Dialog>
          )}
        </div>

        {tabs.length > 1 && (
          <div className="segments mt-6" role="group" aria-label={item.title}>
            {tabs.map((x) => (
              <button
                key={x.id}
                type="button"
                aria-pressed={tab === x.id}
                onClick={() => setTab(x.id)}
              >
                {x.label}
              </button>
            ))}
          </div>
        )}

        {tab === "episodes" && tmdbId !== null && (
          <Episodes
            tmdbId={tmdbId}
            totalSeasons={totalSeasons}
            startSeason={next?.season ?? entry?.currentSeason ?? 1}
            seriesStatus={item.seriesStatus}
            commentCounts={comments.data?.counts ?? {}}
            from={from}
            actions={actions}
          />
        )}

        {tab === "info" && (
          <>
            <p className="mt-5 leading-relaxed">{item.overview || t("media.synopsisMissing")}</p>
            {item.genres.length > 0 && (
              <p className="mt-3 text-muted-foreground">
                {item.genres.map((g) => genreLabel(t, g)).join(", ")}
              </p>
            )}
            <section className="mt-9">
              <h2 className="text-[1.9rem]">{t("media.whereToWatch")}</h2>
              <p className="mt-2">
                {where
                  ? (where.paid ? `${t("media.rentOrBuy")} ` : "") + where.names.join(", ")
                  : providers.isLoading
                    ? t("common.loading")
                    : t("media.whereUnknown")}
              </p>
            </section>
            {tmdbId !== null && <ItaSection type={type} tmdbId={tmdbId} />}
            {tmdbId !== null && isTv && (
              <AiringScheduleSection
                tmdbId={tmdbId}
                season={item.airingSeason}
                seriesStatus={item.seriesStatus}
                originCountry={item.originCountry}
              />
            )}
            <RatingSlider value={entry?.rating} onChange={(r) => store.setRating(item.id, r)} />
            {entry && !isTv && entry.status === "completed" && (
              <MovieViews
                entry={entry}
                onAgain={() => {
                  store.logMovieWatch(item.id, meta);
                  toast.reward(t("media.rewatched", { title: item.title }), 15, {
                    description: t("media.viewCount", { n: (entry.watchCount ?? 1) + 1 }),
                  });
                }}
              />
            )}
            {entry && <Notes entryId={item.id} initial={entry.notes ?? ""} />}
            {tmdbId !== null && (
              <RecapSection
                type={type}
                tmdbId={tmdbId}
                title={item.title}
                year={item.year}
                genres={item.genres}
                overview={item.overview}
                seasons={item.seasonsInfo}
                watchedSeasons={seasonDone}
                movieWatched={entry?.status === "completed" || (entry?.watchCount ?? 0) > 0}
              />
            )}
            <Cast cast={credits.data?.cast ?? []} loading={credits.isLoading} from={from} />
            {tmdbId !== null && (
              <MediaRatingsSection
                mediaType={type}
                tmdbId={tmdbId}
                tmdbRating={item.rating}
                voteCount={item.voteCount}
                seasonsInfo={item.seasonsInfo}
              />
            )}
            <SimilarTitles ids={item.similar ?? []} from={from} />
            <Link
              to="/dubbio"
              search={{ seed: item.id, seedTitle: item.title }}
              className="btn-line mt-9"
            >
              {t("media.askNerdacolo")}
            </Link>
          </>
        )}

        {tab === "comments" && tmdbId !== null && (
          <MediaCommentsSection mediaType={type} tmdbId={tmdbId} />
        )}
      </div>

      <AlertDialog open={syncFrom !== null} onOpenChange={(open) => !open && setSyncFrom(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("media.syncEpisodesTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("media.syncEpisodesDesc", { title: item.title })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("media.syncOnlyStatus")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => syncFrom && void syncEpisodes(syncFrom)}>
              {t("media.syncYes")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}

/** Un solo bottone giallo: la cosa più utile da fare adesso con questo titolo. */
function MainAction({
  item,
  tmdbId,
  entry,
  next,
  loadingNext,
  tonight,
  saving,
  onStatus,
  onTonight,
  onWatch,
}: {
  item: MediaItem;
  tmdbId: number | null;
  entry: UserMediaEntry | undefined;
  next: NextUnwatchedInfo | null;
  loadingNext: boolean;
  tonight: boolean;
  saving: boolean;
  onStatus: (status: UserStatus) => void;
  onTonight: () => void;
  onWatch: (season: number, episode: number) => void;
}) {
  const { t, locale } = useI18n();

  if (!entry) {
    return (
      <button type="button" className="btn-main" onClick={() => onStatus("plan_to_watch")}>
        {t("media.addToPlan")}
      </button>
    );
  }
  if (loadingNext) {
    return (
      <button type="button" className="btn-main" disabled>
        <Loader2 className="animate-spin" aria-hidden />
        <span className="sr-only">{t("common.loading")}</span>
      </button>
    );
  }

  const started = (entry.watchedEpisodes?.length ?? 0) > 0 || entry.status !== "plan_to_watch";
  if (item.type === "tv" && next?.episode && next.aired && (started || tonight)) {
    return (
      <button
        type="button"
        className="btn-main"
        disabled={saving}
        onClick={() => onWatch(next.season, next.episode!)}
      >
        <Check aria-hidden /> {t("media.markNext", { s: next.season, e: next.episode })}
      </button>
    );
  }
  // In pari, con una data: quando esce e il promemoria.
  if (item.type === "tv" && next?.airDate && !next.aired && tmdbId !== null) {
    const date = new Date(next.airDate).toLocaleDateString(localeToBcp47(locale), {
      day: "numeric",
      month: "long",
    });
    const label = next.episode
      ? t("nextEpisodes.episode", { s: next.season, e: next.episode })
      : t("prossimi.newSeason", { n: next.season });
    return (
      <div className="mb-1">
        <p className="font-semibold">{t("media.nextOut", { what: label, date })}</p>
        <PremiereReminderButton
          id={`${tmdbId}:S${next.season}E${next.episode ?? 1}`}
          tmdbId={tmdbId}
          title={item.title}
          label={label}
          airDate={next.airDate}
          href={`/media/tv/${tmdbId}`}
        />
      </div>
    );
  }
  if (
    item.type === "movie" &&
    (entry.status === "watching" || tonight) &&
    entry.status !== "completed"
  ) {
    return (
      <button type="button" className="btn-main" onClick={() => onStatus("completed")}>
        <Check aria-hidden /> {t("media.markSeen")}
      </button>
    );
  }
  if (tmdbId !== null && (entry.status === "plan_to_watch" || entry.status === "paused")) {
    return (
      <button type="button" className="btn-main" onClick={onTonight}>
        {t("media.watchTonight")}
      </button>
    );
  }
  return (
    <Link to="/dubbio" search={{ seed: item.id, seedTitle: item.title }} className="btn-main">
      {t("media.askNerdacolo")}
    </Link>
  );
}

function MovieViews({ entry, onAgain }: { entry: UserMediaEntry; onAgain: () => void }) {
  const { t, locale } = useI18n();
  const date = entry.lastWatchedAt ?? entry.addedAt;
  return (
    <section className="mt-9 flex items-center justify-between gap-4">
      <div>
        <h2 className="text-[1.9rem]">
          {(entry.watchCount ?? 1) > 1
            ? t("media.viewCount", { n: entry.watchCount ?? 1 })
            : t("media.viewOnce")}
        </h2>
        {date && (
          <p className="mt-1 text-muted-foreground">
            {t("media.watchedOn", {
              date: new Date(date).toLocaleDateString(localeToBcp47(locale), {
                day: "numeric",
                month: "long",
                year: "numeric",
              }),
            })}
          </p>
        )}
      </div>
      <button type="button" onClick={onAgain} className="pill">
        {t("media.rewatchedBtn")}
      </button>
    </section>
  );
}

function SimilarTitles({ ids, from }: { ids: string[]; from: string }) {
  const { t } = useI18n();
  const items = ids.map(findById).filter((x) => x !== undefined);
  if (!items.length) return null;
  return (
    <section className="mt-9">
      <h2 className="mb-2 text-[1.9rem]">{t("media.similar")}</h2>
      <div className="pills">
        {items.map((s) => (
          <Link
            key={s.id}
            to="/media/$type/$id"
            params={{ type: s.type, id: s.id }}
            state={{ from }}
            className="pill"
          >
            {s.title}
          </Link>
        ))}
      </div>
    </section>
  );
}
