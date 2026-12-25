import { createFileRoute, Link, Outlet, useMatchRoute, useNavigate } from "@tanstack/react-router";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { useAuth } from "@/lib/auth";
import { NerdacoloTrigger } from "@/components/nerdubbio/NerdacoloTrigger";
import {
  NerdacoloModePicker,
  NerdacoloQuizView,
} from "@/components/nerdubbio/NerdacoloQuiz";
import { NerdacoloLoader } from "@/components/nerdubbio/NerdacoloLoader";
import { fetchDubbioPool, verifyFirstSeasons } from "@/lib/recommendation/dubbio-pool";
import { questionById } from "@/lib/recommendation/nerdacolo-questions";
import {
  answerQuestion,
  buildNerdacoloUserContext,
  clearNerdacoloSession,
  generateFinalRecommendation,
  reconcileFeedbackBias,
  saveNerdacoloResult,
  saveNerdacoloSession,
  startNerdacoloSession,
} from "@/lib/recommendation/nerdacoloEngine";
import type { NerdacoloMode, NerdacoloQuestion, NerdacoloSessionState } from "@/lib/recommendation/nerdacolo-types";
import { useUserStore } from "@/lib/user-store";
import { useSmartBack } from "@/lib/media-nav";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { socialApi, SOCIAL_GROUPS_KEY } from "@/lib/php/social-client";
import "@/components/nerdubbio/tonight.css";
import { toast } from "@/lib/toast";
import { useI18n, localeToBcp47, pageTitle } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/dubbio")({
  head: () => ({ meta: [{ title: pageTitle("dubbio") }] }),
  validateSearch: (search: Record<string, unknown>): { group?: string; seed?: string; seedTitle?: string } => ({
    group: typeof search.group === "string" && search.group ? search.group : undefined,
    seed: typeof search.seed === "string" && /^(tv|movie)-\d+$/.test(search.seed) ? search.seed : undefined,
    seedTitle: typeof search.seedTitle === "string" && search.seedTitle ? search.seedTitle.slice(0, 80) : undefined,
  }),
  component: DubbioPage,
});

function DubbioPage() {
  const matchRoute = useMatchRoute();
  return matchRoute({ to: "/dubbio/risultato" }) ? <Outlet /> : <DubbioQuiz />;
}

function DubbioQuiz() {
  const { t, locale } = useI18n();
  const tmdbLocale = localeToBcp47(locale);
  const navigate = useNavigate();
  const { user } = useAuth();
  const { state, update, loading, libraryError } = useUserStore();
  const { group: groupId, seed: seedKey, seedTitle } = Route.useSearch();

  // Dubbio di gruppo: gusti fusi dei membri dal server.
  const groupCtxQ = useQuery({
    queryKey: ["social", "group-context", groupId],
    queryFn: () => socialApi.groupContext(groupId!),
    enabled: !!groupId,
    staleTime: 1000 * 60,
  });
  const groupsQ = useQuery({
    queryKey: SOCIAL_GROUPS_KEY,
    queryFn: () => socialApi.groups(),
    enabled: !!groupId,
    staleTime: 1000 * 60,
  });
  const groupName = groupsQ.data?.groups.find((g) => g.id === groupId)?.name;

  const userContext = useMemo(() => {
    const base = buildNerdacoloUserContext(state, groupId ? user?.id + ":" + groupId : user?.id);
    const g = groupCtxQ.data;
    if (!groupId || !g) return base;
    // Fusione: escludi ciò che QUALUNQUE membro ha visto/scartato; generi in
    // unione; niente boost personali (watchlist/voti miei) per essere equi.
    return {
      ...base,
      seenIds: [...new Set([...base.seenIds, ...g.seenIds])],
      dismissedIds: [...new Set([...base.dismissedIds, ...g.dismissedIds])],
      favoriteGenres: g.favoriteGenres.length ? g.favoriteGenres : base.favoriteGenres,
      watchlistIds: [],
      highlyRatedIds: [],
      highlyRatedTitles: [],
      tasteSeeds: [],
      eraFrom: undefined,
    };
  }, [state, groupId, groupCtxQ.data, user?.id]);

  const [mode, setMode] = useState<NerdacoloMode | null>(null);
  const [steps, setSteps] = useState<{ session: NerdacoloSessionState; question: NerdacoloQuestion }[]>([]);
  const [loadingPool, setLoadingPool] = useState(false);
  const [error, setError] = useState("");
  const step = steps.at(-1);
  const currentQuestion = step?.question ?? questionById(locale, "mood-night")!;

  const selectMode = (m: NerdacoloMode) => {
    if (groupId && !groupCtxQ.data) {
      toast(t("dubbio.groupLoading"));
      return;
    }
    clearNerdacoloSession();
    setError("");
    setMode(m);
  };

  const handleAnswer = async (answerId: string) => {
    if (!mode || loadingPool) return;
    setError("");
    try {
      let session = step?.session;
      if (!session) {
        setLoadingPool(true);
        // Il primo tap sul mood orienta Discover prima di tagliare il catalogo.
        const pool = await fetchDubbioPool(mode, userContext, answerId, tmdbLocale, seedKey);
        if (!pool.length) {
          setError(t("dubbio.noMatch"));
          return;
        }
        const localBias = reconcileFeedbackBias(state.nerdacoloBias);
        if (localBias) update({ nerdacoloBias: localBias });
        session = startNerdacoloSession({ mode, userProfile: userContext, catalogPool: pool }).sessionState;
      }

      const result = answerQuestion(session, currentQuestion.id, answerId);
      if (result.finalRecommendation) {
        const final = result.updatedSessionState;
        if (final.candidates.some(c => c.mediaType === "tv")) setLoadingPool(true);
        const verified = await verifyFirstSeasons(final);
        if (!verified.candidates.length) {
          setError(t("dubbio.noMatch"));
          return;
        }
        if (groupId && groupCtxQ.data) {
          sessionStorage.setItem("nb_group_dubbio", JSON.stringify({
            id: groupId, name: groupName ?? "", count: groupCtxQ.data.memberCount,
          }));
        } else {
          sessionStorage.removeItem("nb_group_dubbio");
        }
        saveNerdacoloSession(verified);
        saveNerdacoloResult(generateFinalRecommendation(verified));
        await navigate({ to: "/dubbio/risultato" });
      } else if (result.nextQuestion) {
        setSteps([...steps, { session: result.updatedSessionState, question: result.nextQuestion }]);
      } else {
        setError(t("dubbio.noMatch"));
      }
    } catch {
      setError(t("dubbio.tmdbFallback"));
    } finally {
      setLoadingPool(false);
      window.scrollTo(0, 0);
    }
  };

  const leave = useSmartBack("/app");
  const goBack = () => {
    setError("");
    if (steps.length) setSteps(steps.slice(0, -1));
    else setMode(null);
    window.scrollTo(0, 0);
  };

  if (loadingPool || (loading && !mode)) {
    return (
      <AppShell hideNav>
        <NerdacoloLoader title={t("dubbio.collectingPool")} />
      </AppShell>
    );
  }

  if (libraryError || (groupId && groupCtxQ.isError)) {
    return (
      <AppShell back="/app" title={t("dubbio.startError")}>
        <p className="mb-5 text-muted-foreground">{t("dubbio.startErrorHint")}</p>
        <button type="button" className="btn-main" onClick={() => window.location.reload()}>
          {t("dubbio.restart")}
        </button>
      </AppShell>
    );
  }

  if (!mode) {
    return (
      <main className="px-safe pt-safe mx-auto min-h-dvh max-w-md pb-10">
        <NerdacoloModePicker
          title={groupId ? t("dubbio.groupTitle") : undefined}
          onSelect={selectMode}
          onBack={leave}
          seedType={seedKey?.startsWith("tv-") ? "tv" : seedKey ? "movie" : undefined}
        >
          <div className="mt-5 grid gap-2">
            {seedKey && (
              <p className="text-muted-foreground">
                {t("dubbio.seedBanner", { title: seedTitle ?? seedKey })}
              </p>
            )}
            {groupId && (
              <p className="text-muted-foreground">
                {groupCtxQ.data
                  ? t("dubbio.groupBanner", {
                      name: groupName ?? "…",
                      count: groupCtxQ.data.memberCount,
                      names: groupCtxQ.data.memberNames.slice(0, 4).join(", "),
                    })
                  : t("dubbio.groupLoading")}
              </p>
            )}
            {!state.platforms?.length && (
              <Link
                to="/settings"
                className="flex min-h-14 items-center rounded-2xl bg-surface px-4 py-3 font-semibold text-accent"
              >
                {t("dubbio.noPlatformsHint")}
              </Link>
            )}
            {!groupId && !seedKey && <NerdacoloTrigger />}
          </div>
        </NerdacoloModePicker>
      </main>
    );
  }

  return (
    <main className="px-safe pt-safe mx-auto min-h-dvh max-w-md pb-10">
      {error && (
        <div role="alert" className="mb-3 rounded-2xl bg-foreground p-4 font-semibold text-background">
          {error}
          <Link to="/settings" className="mt-1 flex min-h-11 items-center underline">
            {t("settings.platformsSection")}
          </Link>
        </div>
      )}
      <NerdacoloQuizView
        question={currentQuestion}
        session={step?.session}
        onAnswer={(id) => void handleAnswer(id)}
        onBack={goBack}
      />
    </main>
  );
}
