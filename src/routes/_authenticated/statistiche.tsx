import { createFileRoute, Link } from "@tanstack/react-router";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { useUserStore, computeStats } from "@/lib/user-store";
import { libraryApi, type WatchStats } from "@/lib/php/library-client";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Play } from "lucide-react";
import { RecapReel } from "@/components/nerdubbio/recap/RecapReel";
import type { RecapScene } from "@/lib/php/recap-client";
import { useI18n, localeToBcp47, pageTitle } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/statistiche")({
  head: () => ({ meta: [{ title: pageTitle("stats") }] }),
  component: StatistichePage,
});

function StatistichePage() {
  const { t, locale } = useI18n();
  const { state } = useUserStore();
  const stats = computeStats(state);

  const watchStats = useQuery({
    queryKey: ["library", "watch-stats"],
    queryFn: () => libraryApi.getWatchStats(),
    staleTime: 1000 * 60 * 5,
  });

  const ws = watchStats.data;
  const maxMonth = Math.max(1, ...(ws?.byMonth.map((m) => m.episodes) ?? [1]));

  // Wrapped: mini film dell'anno costruito in codice (nessuna AI).
  const [wrappedOpen, setWrappedOpen] = useState(false);
  const y = ws?.year;
  const wrappedScenes = useMemo<RecapScene[] | null>(() => {
    if (!y || y.episodes === 0) return null;
    const monthLabel = y.busiestMonth ? formatMonth(y.busiestMonth.month, locale) : null;
    const scenes: RecapScene[] = [
      {
        layout: "hero",
        title: t("stats.wrappedHero", { year: y.year }),
        subtitle: t("stats.wrappedHeroSub"),
        motif: "time",
        dur: 4200,
      },
      {
        layout: "stat",
        title: t("stats.wrappedNumbers"),
        subtitle: "",
        stats: [
          { label: t("stats.wrappedEpisodes"), value: String(y.episodes) },
          { label: t("stats.wrappedHours"), value: String(y.hoursEstimate) },
          { label: t("stats.wrappedSeriesDone"), value: String(y.completedSeries) },
        ],
        dur: 5200,
      },
    ];
    if (y.topShows[0]) {
      scenes.push({
        layout: "big-reveal",
        title: y.topShows[0].title,
        subtitle: t("stats.wrappedTopShowSub", { n: y.topShows[0].episodes }),
        motif: "crown",
        dur: 5000,
      });
    }
    if (y.topShows.length > 1) {
      scenes.push({
        layout: "timeline",
        title: t("stats.wrappedRanking"),
        subtitle: "",
        items: y.topShows.map(
          (s, i) => `${i + 1}. ${s.title}, ${t("stats.episodesCount", { n: s.episodes })}`,
        ),
        dur: 5600,
      });
    }
    if (monthLabel && y.busiestMonth) {
      scenes.push({
        layout: "motif",
        title: t("stats.wrappedBusiest"),
        subtitle: t("stats.wrappedBusiestSub", { month: monthLabel, n: y.busiestMonth.episodes }),
        motif: "explosion",
        dur: 4600,
      });
    }
    scenes.push({
      layout: "ending",
      title: t("stats.wrappedEnd"),
      subtitle: t("stats.wrappedEndSub", { year: y.year }),
      dur: 4600,
    });
    return scenes;
  }, [y, locale, t]);

  const figures = [
    [ws?.totalEpisodes ?? stats.episodes, "stats.episodesWatched"],
    [stats.hours, "stats.hoursEstimate"],
    [state.streak, "stats.streakLabel"],
    [stats.series, "stats.series"],
    [stats.movies, "stats.movies"],
    [stats.favorites, "stats.favorites"],
  ] as const;

  return (
    <AppShell title={t("stats.title")} back="/profile">
      <dl className="numbers mt-1 gap-y-5">
        {figures.map(([value, label]) => (
          <div key={label} className="flex flex-col-reverse justify-end">
            <dt className="leading-tight text-muted-foreground">{t(label)}</dt>
            <dd>
              <b>{value.toLocaleString(localeToBcp47(locale))}</b>
            </dd>
          </div>
        ))}
      </dl>

      {wrappedScenes && y && (
        <>
          <button type="button" onClick={() => setWrappedOpen(true)} className="btn-main mt-6">
            <Play className="fill-current" aria-hidden />
            {t("stats.wrappedCard", { year: y.year })}
          </button>
          <RecapReel
            scenes={wrappedScenes}
            title={t("stats.wrappedHero", { year: y.year })}
            mood="epic"
            open={wrappedOpen}
            onClose={() => setWrappedOpen(false)}
          />
        </>
      )}

      {watchStats.isLoading && <p className="panel mt-9 animate-pulse">{t("common.loading")}</p>}
      {watchStats.isError && (
        <div role="alert" className="panel mt-9">
          <p>{t("stats.loadError")}</p>
          <button
            type="button"
            onClick={() => void watchStats.refetch()}
            className="min-h-11 font-semibold text-accent"
          >
            {t("common.tryAgain")}
          </button>
        </div>
      )}

      {ws && (
        <>
          <section className="mt-9">
            <h2 className="mb-3 text-[1.9rem]">{t("stats.episodesPerMonth")}</h2>
            {ws.byMonth.length === 0 ? (
              <p className="text-muted-foreground">{t("stats.noChartData")}</p>
            ) : (
              <ul className="grid gap-3">
                {ws.byMonth.slice(-12).map((m) => (
                  <li
                    key={m.month}
                    className="grid grid-cols-[4rem_1fr_auto] items-center gap-3 tabular-nums"
                  >
                    <span className="text-muted-foreground">{formatMonth(m.month, locale)}</span>
                    <span className="h-3.5" aria-hidden>
                      <span
                        className="block h-full min-w-1 rounded-r-md bg-primary"
                        style={{ width: `${(m.episodes / maxMonth) * 100}%` }}
                      />
                    </span>
                    <b>{m.episodes}</b>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="mt-9">
            <h2 className="mb-2 text-[1.9rem]">{t("stats.topShows")}</h2>
            {ws.topShows.length === 0 ? (
              <p className="text-muted-foreground">{t("stats.noRank")}</p>
            ) : (
              <ol>
                {ws.topShows.map((s, i) => {
                  const key = /^(tv|movie)-(\d+)$/.exec(s.mediaKey);
                  const row = (
                    <>
                      <b className="font-display text-[2.2rem] leading-none font-extrabold text-accent">
                        {i + 1}
                      </b>
                      <span className="min-w-0">
                        <span className="block text-lg leading-tight font-semibold break-words">
                          {s.title}
                        </span>
                        <span className="text-muted-foreground">
                          {t("stats.episodesCount", { n: s.episodes })}
                        </span>
                      </span>
                    </>
                  );
                  const layout =
                    "grid min-h-[4.25rem] grid-cols-[2.4rem_1fr] items-center gap-3 py-1.5";
                  return (
                    <li key={s.mediaKey}>
                      {key ? (
                        <Link
                          to="/media/$type/$id"
                          params={{ type: key[1] as "tv" | "movie", id: key[2] }}
                          className={layout}
                        >
                          {row}
                        </Link>
                      ) : (
                        <span className={layout}>{row}</span>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </>
      )}
    </AppShell>
  );
}

function formatMonth(ym: string, locale: ReturnType<typeof useI18n>["locale"]): string {
  const [y, mo] = ym.split("-");
  const d = new Date(Number(y), Number(mo) - 1, 1);
  return d.toLocaleDateString(localeToBcp47(locale), { month: "short", year: "2-digit" });
}
