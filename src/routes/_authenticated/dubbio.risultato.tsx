import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { AppShell, BackButton } from "@/components/nerdubbio/AppShell";
import { TmdbAttribution } from "@/components/nerdubbio/TmdbAttribution";
import { CardBack, CardPair, Poster } from "@/components/nerdubbio/Cards";
import { NerdacoloLoader } from "@/components/nerdubbio/NerdacoloLoader";
import {
  clearNerdacoloSession,
  generateFinalRecommendation,
  loadNerdacoloResult,
  loadNerdacoloSession,
  recordNerdacoloFeedback,
  rememberPick,
  saveNerdacoloResult,
  saveNerdacoloSession,
} from "@/lib/recommendation/nerdacoloEngine";
import type {
  NerdacoloCandidate,
  NerdacoloFinalResult,
  NerdacoloSessionState,
} from "@/lib/recommendation/nerdacolo-types";
import { useUserStore, type MediaMeta } from "@/lib/user-store";
import { useNavState } from "@/lib/media-nav";
import { saveTonightPick } from "@/lib/tonight-pick";
import { ChevronRight, Loader2, RotateCcw, Share2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import { toast } from "@/lib/toast";
import { nerdacoloApi } from "@/lib/php/nerdacolo-client";
import { localeToBcp47, useDocumentTitle, useI18n, pageTitle } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/dubbio/risultato")({
  head: () => ({ meta: [{ title: pageTitle("dubbioResult") }] }),
  component: ResultPage,
});

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous"; // image.tmdb.org manda CORS *
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** Cartolina 1080x1350 (4:5): la carta pescata sul tavolo, con il marchio. */
async function buildShareCard(
  pick: NerdacoloCandidate,
  brand: string,
  line: string,
): Promise<Blob | null> {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const display = (px: number) => `800 ${px}px "Sofia Sans Extra Condensed", sans-serif`;
  await document.fonts?.load(display(120)).catch(() => undefined);

  ctx.fillStyle = "#1b1230";
  ctx.fillRect(0, 0, W, H);

  const cardW = 500;
  const cardH = 750;
  const drawCard = (angle: number, paint: () => void) => {
    ctx.save();
    ctx.translate(W / 2, 500);
    ctx.rotate((angle * Math.PI) / 180);
    roundRect(ctx, -cardW / 2, -cardH / 2, cardW, cardH, 40);
    ctx.save();
    ctx.clip();
    paint();
    ctx.restore();
    ctx.restore();
  };
  const back = () => {
    ctx.fillStyle = "#6b3fe0";
    ctx.fillRect(-cardW / 2, -cardH / 2, cardW, cardH);
    ctx.strokeStyle = "#ffd84d";
    ctx.lineWidth = 6;
    roundRect(ctx, -cardW / 2 + 28, -cardH / 2 + 28, cardW - 56, cardH - 56, 24);
    ctx.stroke();
  };
  drawCard(-14, back);
  drawCard(14, back);
  let poster: HTMLImageElement | null = null;
  if (pick.posterPath) poster = await loadImage(pick.posterPath).catch(() => null);
  drawCard(0, () => {
    if (poster) ctx.drawImage(poster, -cardW / 2, -cardH / 2, cardW, cardH);
    else back();
  });

  ctx.textAlign = "center";
  ctx.fillStyle = "#f6f1ff";
  ctx.font = display(112);
  const lines: string[] = [];
  let current = "";
  for (const word of pick.title.split(" ")) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > W - 160 && current) {
      lines.push(current);
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  lines.slice(0, 2).forEach((l, i) => {
    ctx.fillText(lines.length > 2 && i === 1 ? `${l}…` : l, W / 2, 1040 + i * 104, W - 100);
  });

  ctx.fillStyle = "#ffd84d";
  ctx.font = display(58);
  ctx.fillText(`${line} · ${brand}`, W / 2, H - 60, W - 100);

  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/png"));
}

function toMeta(c: NerdacoloCandidate): MediaMeta {
  return {
    title: c.title,
    type: c.mediaType,
    year: c.releaseYear,
    posterUrl: c.posterPath ?? null,
    backdropUrl: c.backdropPath ?? null,
  };
}

const SWIPE = 90;

/** La carta che si gira. Trascinandola di lato se ne pesca un'altra. */
function FlipCard({ pick, onSwipe }: { pick: NerdacoloCandidate; onSwipe: () => void }) {
  const { t } = useI18n();
  const [dx, setDx] = useState(0);
  const start = useRef<number | null>(null);
  return (
    <div
      className="flip"
      onPointerDown={(e) => {
        start.current = e.clientX;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (start.current != null) setDx(e.clientX - start.current);
      }}
      onPointerUp={() => {
        start.current = null;
        if (Math.abs(dx) > SWIPE) onSwipe();
        setDx(0);
      }}
      onPointerCancel={() => {
        start.current = null;
        setDx(0);
      }}
      style={{
        transform: dx ? `translateX(${dx}px) rotate(${dx / 14}deg)` : undefined,
        transition: dx ? undefined : "transform .25s",
      }}
    >
      <div>
        <Poster
          src={pick.posterPath}
          title={pick.title}
          alt={t("dubbio.posterOf", { title: pick.title })}
        />
        <CardBack />
      </div>
    </div>
  );
}

type FeedbackAction =
  | "perfect"
  | "seen"
  | "nope"
  | "heavy"
  | "light"
  | "long"
  | "action"
  | "niche";

function ResultPage() {
  const { t, locale } = useI18n();
  useDocumentTitle(t("meta.dubbioResult"));
  const navigate = useNavigate();
  const router = useRouter();
  const { quizStep } = useNavState();
  const { state, addToList, removeFromList, dismiss, update } = useUserStore();
  const [result, setResult] = useState<NerdacoloFinalResult | null>(null);
  const [ready, setReady] = useState(false);
  const [creatingVote, setCreatingVote] = useState(false);
  const [deckEmpty, setDeckEmpty] = useState(false);
  const [previous, setPrevious] = useState<
    { result: NerdacoloFinalResult; session: NerdacoloSessionState }[]
  >([]);

  const { user } = useAuth();
  useEffect(() => {
    setResult(loadNerdacoloResult());
    setReady(true);
  }, []);

  // Si arriva qui da una risposta che non c'è più: il fuoco va sulla carta uscita.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (ready) heading.current?.focus({ preventScroll: true });
  }, [ready]);

  useEffect(() => {
    if (!result || !user) return;
    let scope = user.id;
    try {
      const group = JSON.parse(sessionStorage.getItem("nb_group_dubbio") ?? "null");
      if (group?.id) scope += ":" + group.id;
    } catch { /* Nessun gruppo valido. */ }
    rememberPick(scope, result.mainRecommendation.mediaKey);
  }, [result, user]);

  function takeBack() {
    const last = previous.at(-1);
    if (!last) return;
    saveNerdacoloSession(last.session);
    saveNerdacoloResult(last.result);
    setResult(last.result);
    setPrevious(previous.slice(0, -1));
    setDeckEmpty(false);
    window.scrollTo(0, 0);
  }

  // Alla prima domanda si torna, non si riparte da lì: altrimenti «indietro» ripasserebbe le vecchie.
  function restart() {
    clearNerdacoloSession();
    if (quizStep) router.history.go(-quizStep);
    else void navigate({ to: "/dubbio" });
  }

  if (!ready) {
    return (
      <AppShell hideNav>
        <NerdacoloLoader />
      </AppShell>
    );
  }

  if (!result || deckEmpty) {
    return (
      <AppShell back="/app">
        <CardPair />
        <h1 className="text-center text-[2.9rem]">
          {t(deckEmpty ? "dubbio.deckEmpty" : "dubbio.noResult")}
        </h1>
        <p className="mx-auto mb-6 mt-3 max-w-[30ch] text-center text-muted-foreground">
          {t(deckEmpty ? "dubbio.deckEmptyHint" : "dubbio.noResultHint")}
        </p>
        <button type="button" onClick={restart} className="btn-main">
          {t(deckEmpty ? "dubbio.reshuffle" : "duo.draw")}
        </button>
        {previous.length > 0 && (
          <button type="button" className="mt-2 min-h-11 w-full font-semibold text-accent" onClick={takeBack}>
            {t("dubbio.prevCard")}
          </button>
        )}
      </AppShell>
    );
  }

  const pick = result.mainRecommendation;
  const mediaId = pick.mediaKey;
  const meta = toMeta(pick);
  const session = loadNerdacoloSession();

  const unlockAchievement = () => {
    if (!state.achievements.includes("primo-dubbio")) {
      update({ achievements: [...state.achievements, "primo-dubbio"] });
    }
  };

  const share = async () => {
    const text = t("dubbio.recommendShare", { title: pick.title });
    // Card immagine: su WhatsApp/IG un testo nudo non porta nessuno.
    try {
      const blob = await buildShareCard(pick, t("brand.name"), t("dubbio.shareLine"));
      if (blob && navigator.canShare) {
        const file = new File([blob], "nerdubbio.png", { type: "image/png" });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ title: pick.title, text, files: [file] });
          return;
        }
      }
    } catch {
      /* card fallita o annullata: fallback testo */
    }
    try {
      if (navigator.share) {
        await navigator.share({ title: pick.title, text });
      } else {
        await navigator.clipboard.writeText(text);
        toast.success(t("dubbio.copied"));
      }
    } catch {
      /* cancelled */
    }
  };

  // "Pesca un'altra": toglie il titolo dai candidati e ricalcola con il motore,
  // subito e con la spiegazione giusta per il nuovo titolo.
  const nextPick = () => {
    const s = loadNerdacoloSession();
    const remaining = s?.candidates.filter((c) => c.mediaKey !== pick.mediaKey) ?? [];
    if (s) setPrevious([...previous, { result, session: s }]);
    window.scrollTo(0, 0);
    if (!s || remaining.length === 0) {
      setDeckEmpty(true);
      return;
    }
    const nextSession = { ...s, candidates: remaining };
    const next = generateFinalRecommendation(nextSession);
    saveNerdacoloSession(nextSession);
    saveNerdacoloResult(next);
    setResult(next);
  };

  // Una serie scelta per stasera è iniziata; un film resta da vedere finché non lo segni.
  const watchTonight = async () => {
    const inLibrary = state.media[mediaId];
    try {
      if (pick.mediaType === "tv") await addToList(mediaId, "watching", meta);
      else if (!inLibrary) await addToList(mediaId, "plan_to_watch", meta);
    } catch {
      toast.error(t("media.saveStatusError"));
      return;
    }
    if (user) {
      saveTonightPick(user.id, {
        key: mediaId,
        type: pick.mediaType,
        tmdbId: pick.tmdbId,
        title: pick.title,
        posterUrl: pick.posterPath ?? null,
      });
    }
    unlockAchievement();
    toast.success(t("dubbio.watchTonightToast"), { description: pick.title });
    void navigate({ to: "/app" });
  };

  // Ogni feedback aggiorna i gusti imparati e li salva anche sull'account.
  const learn = (kind: Parameters<typeof recordNerdacoloFeedback>[0]) =>
    update({ nerdacoloBias: recordNerdacoloFeedback(kind) });

  const markSeen = async () => {
    const before = state.media[mediaId];
    try {
      await addToList(mediaId, "completed", meta);
    } catch {
      toast.error(t("media.saveStatusError"));
      return;
    }
    nextPick();
    toast.success(t("dubbio.markedSeen"), {
      description: pick.title,
      action: {
        label: t("common.undo"),
        onClick: () => {
          const undone = before
            ? addToList(mediaId, before.status, meta)
            : removeFromList(mediaId);
          undone.catch(() => toast.error(t("media.saveStatusError")));
        },
      },
    });
  };

  const handleFeedback = (action: FeedbackAction) => {
    switch (action) {
      case "perfect":
        learn("perfect");
        toast.success(t("dubbio.perfectToast"));
        unlockAchievement();
        break;
      case "seen":
        void markSeen();
        break;
      case "nope":
        dismiss(mediaId);
        toast(t("dubbio.dismissed"));
        nextPick();
        break;
      case "heavy":
        learn("lighter");
        dismiss(mediaId);
        toast(t("dubbio.lighterNext"));
        restart();
        break;
      case "light":
        learn("heavier");
        restart();
        toast(t("dubbio.heavierRetry"));
        break;
      case "long":
        learn("shorter");
        dismiss(mediaId);
        restart();
        toast(t("dubbio.shorterSearch"));
        break;
      case "action":
        learn("action");
        restart();
        toast(t("dubbio.actionRetry"));
        break;
      case "niche":
        learn("niche");
        restart();
        toast(t("dubbio.nicheRetry"));
        break;
    }
  };

  const feedbackButtons = [
    { id: "perfect", label: t("dubbio.perfect") },
    { id: "heavy", label: t("dubbio.tooHeavy") },
    { id: "light", label: t("dubbio.tooLight") },
    { id: "long", label: t("dubbio.tooLong") },
    { id: "action", label: t("dubbio.moreAction") },
    { id: "niche", label: t("dubbio.lessMainstream") },
  ] as const;

  let groupBadge: { id?: string; name: string; count: number } | null = null;
  try {
    const raw = sessionStorage.getItem("nb_group_dubbio");
    if (raw) groupBadge = JSON.parse(raw) as { id?: string; name: string; count: number };
  } catch {
    /* ignore */
  }

  // Gruppo: i migliori 6 candidati diventano una votazione per tutti.
  const startGroupVote = async () => {
    if (!groupBadge?.id || creatingVote) return;
    setCreatingVote(true);
    try {
      const ordered = [
        result.mainRecommendation,
        ...result.alternativeRecommendations,
        ...[...(session?.candidates ?? [])].sort((a, b) => b.score - a.score),
      ];
      const seen = new Set<string>();
      const candidates = ordered
        .filter(c => (seen.has(c.mediaKey) ? false : (seen.add(c.mediaKey), true)))
        .slice(0, 6)
        .map(c => ({
          mediaKey: c.mediaKey,
          tmdbId: c.tmdbId,
          mediaType: c.mediaType,
          title: c.title,
          releaseYear: c.releaseYear ?? null,
          posterPath: c.posterPath ?? null,
        }));
      const { id } = await nerdacoloApi.createVote(groupBadge.id, candidates);
      navigate({ to: "/voto/$id", params: { id } });
    } catch {
      toast.error(t("vote.createError"));
      setCreatingVote(false);
    }
  };

  const facts = [
    t(pick.mediaType === "tv" ? "dubbio.seriesOf" : "dubbio.movieOf", {
      year: pick.releaseYear ?? "",
    }),
    result.commitmentLabel,
    pick.tmdbRating > 0 &&
      t("dubbio.outOf", {
        n: pick.tmdbRating.toLocaleString(localeToBcp47(locale), { maximumFractionDigits: 1 }),
      }),
  ].filter(Boolean);

  return (
    <main className="px-safe pt-safe mx-auto min-h-dvh max-w-md pb-10">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <BackButton fallback="/app" />
        {previous.length > 0 && (
          <button
            type="button"
            className="min-h-11 text-right font-semibold leading-tight text-accent"
            onClick={takeBack}
          >
            {t("dubbio.prevCard")}
          </button>
        )}
      </div>

      <div className="bleed">
        <FlipCard key={pick.mediaKey} pick={pick} onSwipe={nextPick} />
      </div>

      <div className="text-center" aria-live="polite">
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-[2.75rem] leading-[0.95] break-words outline-none"
        >
          {pick.title}
        </h1>
        <p className="mt-2 flex flex-wrap justify-center gap-x-4 text-muted-foreground">
          {facts.map((f) => (
            <span key={String(f)}>{f}</span>
          ))}
        </p>
        {!!pick.where?.length && (
          <p className="mt-1">
            {t("dubbio.whereToWatch")}: <b>{pick.where.join(", ")}</b>
          </p>
        )}
        {groupBadge && (
          <p className="mt-1 text-muted-foreground">
            {t("dubbio.groupResultBadge", { name: groupBadge.name, count: groupBadge.count })}
          </p>
        )}
      </div>

      <div className="mt-5 grid grid-cols-2 gap-2.5">
        {groupBadge?.id && result.alternativeRecommendations.length > 0 ? (
          <button
            type="button"
            onClick={() => void startGroupVote()}
            disabled={creatingVote}
            className="btn-main col-span-2"
          >
            {creatingVote && <Loader2 className="animate-spin" />} {t("vote.cta")}
          </button>
        ) : (
          <button
            type="button"
            className="btn-main col-span-2"
            onClick={() => void watchTonight()}
          >
            {t("dubbio.watchTonight")}
          </button>
        )}
        <button type="button" className="btn-line" onClick={nextPick}>
          {t("dubbio.anotherPick")}
        </button>
        <Link
          to="/media/$type/$id"
          params={{ type: pick.mediaType, id: String(pick.tmdbId) }}
          state={{ from: "/dubbio/risultato" }}
          className="btn-line"
        >
          {t("dubbio.openDetail")}
        </Link>
        <button
          type="button"
          className="min-h-11 font-semibold text-accent"
          onClick={() => handleFeedback("seen")}
        >
          {t("dubbio.alreadySeen")}
        </button>
        <button
          type="button"
          className="min-h-11 font-semibold text-accent"
          onClick={() => handleFeedback("nope")}
        >
          {t("dubbio.notForMe")}
        </button>
      </div>

      <section className="mt-6 rounded-2xl bg-surface p-4">
        <h2 className="text-[1.6rem]">{t("dubbio.whyRecommend")}</h2>
        <p className="mt-2">{result.explanation}</p>
        {result.rejectedButRecoveredTraits.length > 0 && (
          <p className="mt-2 text-muted-foreground">
            {t("dubbio.sphereWarning", { traits: result.rejectedButRecoveredTraits.join(", ") })}
          </p>
        )}
      </section>

      <section className="mt-8">
        <h2 className="mb-3 text-[1.9rem]">{t("dubbio.feedbackTitle")}</h2>
        <div className="flex flex-wrap gap-2">
          {feedbackButtons.map((f) => (
            <button key={f.id} type="button" onClick={() => handleFeedback(f.id)} className="pill">
              {f.label}
            </button>
          ))}
        </div>
      </section>

      {result.alternativeRecommendations.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-1 text-[1.9rem]">{t("dubbio.alternatives")}</h2>
          {result.alternativeRecommendations.map((alt) => (
            <Link
              key={alt.mediaKey}
              to="/media/$type/$id"
              params={{ type: alt.mediaType, id: String(alt.tmdbId) }}
              state={{ from: "/dubbio/risultato" }}
              className="grid grid-cols-[58px_1fr_auto] items-center gap-3.5 py-2.5"
            >
              <Poster src={alt.posterPath} title={alt.title} className="rounded-lg" />
              <span className="min-w-0">
                <span className="line-clamp-2 text-[1.0625rem] font-bold leading-tight">
                  {alt.title}
                </span>
                <span className="mt-0.5 block text-sm text-muted-foreground">
                  {[alt.releaseYear, alt.runtimeMinutes && `${alt.runtimeMinutes} min`]
                    .filter(Boolean)
                    .join(", ")}
                </span>
                {!!alt.where?.length && (
                  <span className="block text-sm text-muted-foreground">
                    {alt.where.join(", ")}
                  </span>
                )}
              </span>
              <ChevronRight className="size-5 text-accent" aria-hidden />
            </Link>
          ))}
        </section>
      )}

      <div className="mt-8 grid gap-2.5">
        <button type="button" onClick={() => void share()} className="btn-line">
          <Share2 aria-hidden /> {t("dubbio.share")}
        </button>
        <button
          type="button"
          onClick={restart}
          className="flex min-h-11 items-center justify-center gap-2 font-semibold text-accent"
        >
          <RotateCcw className="size-4" aria-hidden /> {t("dubbio.retryDubbio")}
        </button>
      </div>
      <TmdbAttribution compact className="mt-9" />
    </main>
  );
}
