import { createFileRoute, Link, Outlet, useLocation, useMatchRoute, useNavigate, useRouter } from "@tanstack/react-router";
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
  loadNerdacoloQuiz,
  reconcileFeedbackBias,
  saveNerdacoloQuiz,
  saveNerdacoloResult,
  saveNerdacoloSession,
  startNerdacoloSession,
  type NerdacoloQuiz,
} from "@/lib/recommendation/nerdacoloEngine";
import type { NerdacoloMode } from "@/lib/recommendation/nerdacolo-types";
import { useUserStore } from "@/lib/user-store";
import { useNavState, useSmartBack } from "@/lib/media-nav";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { socialApi, SOCIAL_GROUPS_KEY } from "@/lib/php/social-client";
import "@/components/nerdubbio/tonight.css";
import { toast } from "@/lib/toast";
import { useDocumentTitle, useI18n, localeToBcp47, pageTitle } from "@/lib/i18n";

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
  useDocumentTitle(t("meta.dubbio"));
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

  // Ogni domanda è un passo della cronologia: 0 film o serie, 1 il tono, poi steps[passo - 2].
  // Così l'indietro del telefono torna alla domanda prima e ricaricare tiene il posto.
  const router = useRouter();
  const { from, quizStep = 0 } = useNavState();
  const owner = [user?.id, groupId, seedKey, locale].join("|");
  const [quiz, setQuiz] = useState<NerdacoloQuiz | null>(() => loadNerdacoloQuiz(owner));
  const lost = quizStep > 0 && (quiz?.owner !== owner || quiz.steps.length < quizStep - 1);
  const mode = quizStep > 0 && !lost ? quiz!.mode : null;
  const [loadingPool, setLoadingPool] = useState(false);
  const [error, setError] = useState("");
  const step = mode && quizStep > 1 ? quiz!.steps[quizStep - 2] : undefined;
  const currentQuestion = step?.question ?? questionById(locale, "mood-night")!;

  // Andando alla carta il passo cambia un attimo prima della pagina: lì non manca niente.
  const here = useLocation().pathname === "/dubbio";
  useEffect(() => {
    if (lost && here) router.history.go(-quizStep);
  }, [lost, here, quizStep, router]);

  // Chi torna indietro mentre si cercano i titoli non va riportato avanti.
  const run = useRef(0);
  useEffect(() => () => {
    run.current++;
    setLoadingPool(false);
    setError("");
  }, [quizStep]);

  const advance = (next: NerdacoloQuiz) => {
    saveNerdacoloQuiz(next);
    setQuiz(next);
    void navigate({ to: "/dubbio", search: true, state: { from, quizStep: quizStep + 1 } as object });
    window.scrollTo(0, 0);
  };

  const selectMode = (m: NerdacoloMode) => {
    if (groupId && !groupCtxQ.data) {
      toast(t("dubbio.groupLoading"));
      return;
    }
    clearNerdacoloSession();
    setError("");
    advance({ owner, mode: m, steps: [] });
  };

  const handleAnswer = async (answerId: string) => {
    if (!quiz || !mode || loadingPool) return;
    setError("");
    const current = run.current;
    let moved = false; // il caricamento finisce quando arriva la domanda nuova
    try {
      let session = step?.session;
      if (!session) {
        setLoadingPool(true);
        // Il primo tap sul mood orienta Discover prima di tagliare il catalogo.
        const pool = await fetchDubbioPool(mode, userContext, answerId, tmdbLocale, seedKey);
        if (run.current !== current) return;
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
        if (run.current !== current) return;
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
        await navigate({ to: "/dubbio/risultato", state: { quizStep: quizStep + 1 } as object });
      } else if (result.nextQuestion) {
        moved = true;
        advance({
          ...quiz,
          steps: [
            ...quiz.steps.slice(0, quizStep - 1),
            { session: result.updatedSessionState, question: result.nextQuestion },
          ],
        });
      } else {
        setError(t("dubbio.noMatch"));
      }
    } catch {
      if (run.current === current) setError(t("dubbio.tmdbFallback"));
    } finally {
      if (!moved && run.current === current) {
        setLoadingPool(false);
        window.scrollTo(0, 0);
      }
    }
  };

  const leave = useSmartBack("/app");
  // Dopo una ricarica il gruppo e la libreria vanno riletti prima di cercare i titoli.
  const waiting = groupId && quizStep > 0 ? groupCtxQ.isPending : loading && quizStep < 2;

  if (loadingPool || lost || waiting) {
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
        onBack={() => router.history.back()}
      />
    </main>
  );
}
