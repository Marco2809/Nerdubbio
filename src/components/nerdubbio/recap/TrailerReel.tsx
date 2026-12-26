import { useCallback, useEffect, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  Clapperboard,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { RecapStory, TrailerScene, TrailerScript } from "@/lib/php/recap-client";
import { createTrailer, sceneAt, type Trailer } from "./trailerEngine";
import { recordCanvas, shareVideoFile, type ExportHandle } from "./videoExport";

type Phase = "loading" | "error" | "ready" | "playing" | "paused" | "ended";
type Video = { blob: Blob; ext: string };

const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** Le parole della scena per chi usa un lettore di schermo: sul canvas sono solo disegnate. */
const spoken = (s: TrailerScene) =>
  [
    s.quando && `${s.quando}.`,
    s.volto && `${s.volto}${s.ruolo ? `, ${s.ruolo}` : ""}.`,
    s.t,
    ...(s.titolo ?? []),
    s.sotto,
    s.puntata && `${s.puntata.titolo}. ${s.puntata.testo}`,
    s.numero && `${s.numero.valore} ${s.numero.testo}.`,
    ...(s.r ?? []).map((l) => l[1]),
    // Nel mazzo chi si gira di spalle è morto: si leggono solo gli altri.
    s.mazzo &&
      `${s.testata ?? "Chi è rimasto"}: ${s.mazzo
        .filter((c) => !c[1])
        .map((c) => c[0])
        .join(", ")}.`,
    ...(s.coda ?? []),
  ]
    .filter(Boolean)
    .join(" ");

const END_PANEL =
  "absolute inset-x-0 bottom-0 flex flex-col gap-3 bg-linear-to-t from-[#0d0818] from-60% to-transparent p-5 pt-14 pb-[calc(28px+env(safe-area-inset-bottom))]";

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type TrailerProps = {
  script: TrailerScript;
  music: string;
  /** Le due righe della schermata iniziale: «House of the Dragon», «Stagione 2». */
  heading: [string, string];
  intro: string;
  /** Il pulsante che fa partire. */
  openLabel: string;
  /** Quanto dura fare il video, se non sono tre minuti. */
  videoHint?: string;
  /** Il racconto da proporre alla fine: non serve se si arriva già da lì. */
  story?: { tmdbId: number; season: number };
  /** Alla fine solo questo pulsante, che chiude: niente video da condividere. */
  doneLabel?: string;
  /** Da dove vengono i testi, se li abbiamo scritti noi. */
  source?: RecapStory["fonte"] | null;
};

/** La colonna sonora del recap di una stagione. */
export const seasonMusic = (tmdbId: number, season: number) =>
  `/recap-music/trailer-${tmdbId}-${season}.mp3`;

/** Trailer della stagione a schermo intero. */
export function TrailerReel({ onClose, ...props }: TrailerProps & { onClose: () => void }) {
  // Senza un Trigger il Dialog non sa dove rimettere il fuoco alla chiusura.
  const [opener] = useState(() => document.activeElement);
  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && onClose()}>
      <DialogPrimitive.Portal>
        {/* L'Overlay blocca anche lo scorrimento della pagina dietro. */}
        <DialogPrimitive.Overlay className="fixed inset-0 z-[70] bg-[#0d0818]" />
        <TrailerStage {...props} opener={opener} />
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/**
 * L'orologio è la colonna sonora: se l'audio si ferma si ferma anche l'immagine. Un <audio> suona
 * anche con l'iPhone in silenzioso, il Web Audio no. Sta dentro il Portal perché gli effetti
 * trovino il canvas già montato.
 */
function TrailerStage({
  script,
  music,
  heading,
  intro,
  openLabel,
  videoHint,
  story,
  doneLabel,
  source,
  opener,
}: TrailerProps & { opener: Element | null }) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>("loading");
  const [attempt, setAttempt] = useState(0);
  const [muted, setMuted] = useState(false);
  const [acts, setActs] = useState(1);
  const [scene, setScene] = useState(0);

  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const bars = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const trailer = useRef<Trailer | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const time = useRef(0);
  /** Istante disegnato: da fermi può essere più avanti di `time`, per vedere la scena completa. */
  const shown = useRef(0);

  const draw = useCallback((seconds: number) => {
    const tr = trailer.current;
    if (!tr) return;
    shown.current = seconds;
    tr.draw(seconds);
    setScene(sceneAt(tr.starts, seconds));
    bars.current?.querySelectorAll<HTMLElement>("b").forEach((b, i) => {
      const [from, to] = [tr.acts[i] ?? 0, tr.acts[i + 1] ?? tr.duration];
      b.style.width = `${Math.min(1, Math.max(0, (seconds - from) / (to - from))) * 100}%`;
    });
  }, []);

  // Immagini, caratteri e colonna sonora: si parte solo quando c'è tutto.
  useEffect(() => {
    let alive = true;
    let url = "";
    setPhase("loading");
    const prepare = async () => {
      const el = canvas.current;
      if (!el) throw new Error("canvas del trailer assente");
      const [tr, blob] = await Promise.all([
        createTrailer(el, script, { calm: reducedMotion() }),
        fetch(music).then((r) => {
          if (!r.ok) throw new Error(`colonna sonora: ${r.status}`);
          return r.blob();
        }),
      ]);
      if (!alive) return;
      url = URL.createObjectURL(blob);
      audio.current = new Audio(url);
      trailer.current = tr;
      time.current = 0;
      shown.current = tr.cover;
      setActs(tr.acts.length - 1);
      setPhase("ready");
    };
    prepare().catch((e: unknown) => {
      if (!alive) return;
      console.error(e);
      setPhase("error");
    });
    return () => {
      alive = false;
      audio.current?.pause();
      audio.current = null;
      trailer.current = null;
      if (url) URL.revokeObjectURL(url);
    };
  }, [script, music, attempt]);

  // Il canvas segue la misura del palco; a video fermo va ridisegnato.
  const ready = phase !== "loading" && phase !== "error";
  useEffect(() => {
    const el = stage.current;
    if (!ready || !el) return;
    const fit = () => {
      const tr = trailer.current;
      if (!tr || !el.clientWidth) return;
      const width = Math.min(
        1080,
        Math.round(el.clientWidth * Math.min(devicePixelRatio || 1, 2.5)),
      );
      tr.resize(width, Math.round((width * el.clientHeight) / el.clientWidth));
      draw(shown.current);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ready, draw]);

  useEffect(() => {
    if (phase !== "playing") return;
    let frame = 0;
    let last = 0;
    const tick = (now: number) => {
      const a = audio.current;
      const tr = trailer.current;
      if (!a || !tr) return;
      // currentTime avanza a scatti: tra uno e l'altro conta il tempo del fotogramma.
      if (last && !a.paused) time.current += (now - last) / 1000;
      last = now;
      if (Math.abs(time.current - a.currentTime) > 0.09) time.current = a.currentTime;
      if (a.ended || time.current >= tr.duration - 0.05) {
        time.current = tr.duration - 0.01;
        a.pause();
        draw(time.current);
        setPhase("ended");
        return;
      }
      draw(time.current);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [phase, draw]);

  const pause = useCallback(() => {
    audio.current?.pause();
    setPhase((p) => (p === "playing" ? "paused" : p));
  }, []);
  const play = useCallback(async () => {
    try {
      await audio.current?.play();
      setPhase("playing");
    } catch (e) {
      // play() interrotto da una pausa immediata: non è un guasto.
      if ((e as DOMException).name !== "AbortError") setPhase("error");
    }
  }, []);

  useEffect(() => {
    const onHide = () => document.hidden && pause();
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [pause]);

  // L'Overlay blocca il body, ma qui scorre <html>: senza questo PagGiù muove la pagina dietro.
  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = before;
    };
  }, []);

  // Il pulsante premuto sparisce a ogni cambio di fase: il fuoco passa a quello che serve ora.
  useEffect(() => {
    if (phase === "ready" || phase === "ended") main.current?.focus({ preventScroll: true });
    else if (phase === "playing" && !(document.activeElement instanceof HTMLButtonElement))
      toggle.current?.focus({ preventScroll: true });
  }, [phase]);

  const seek = (seconds: number) => {
    const tr = trailer.current;
    const a = audio.current;
    if (!tr || !a) return;
    time.current = Math.min(tr.duration - 0.1, Math.max(0, seconds));
    a.currentTime = time.current;
    draw(time.current);
  };
  const skip = (dir: 1 | -1) => {
    const tr = trailer.current;
    if (!tr) return;
    const i = sceneAt(tr.starts, time.current + 0.01);
    if (dir > 0) seek(tr.starts[i + 1] ?? tr.duration);
    // Come nelle storie: il primo tocco torna all'inizio della scena, il secondo alla precedente.
    else {
      const inside = phase === "playing" && time.current - tr.starts[i]! > 1.2;
      seek(tr.starts[inside ? i : Math.max(0, i - 1)]!);
    }
    if (phase === "paused") {
      // Il primo istante di una scena è vuoto: da fermi si mostra quando testo e carta ci sono.
      const n = sceneAt(tr.starts, time.current + 0.01);
      draw(mix(tr.starts[n]!, tr.starts[n + 1] ?? tr.duration, 0.85));
    }
  };
  const restart = () => {
    seek(0);
    void play();
  };

  const hold = useRef({ timer: 0, held: false });
  const release = () => {
    clearTimeout(hold.current.timer);
    if (!hold.current.held) return false;
    hold.current.held = false;
    void play();
    return true;
  };
  useEffect(() => () => clearTimeout(hold.current.timer), []);

  const running = phase === "playing" || phase === "paused";
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!running) return;
    if (e.key === "ArrowRight") skip(1);
    else if (e.key === "ArrowLeft") skip(-1);
    else if (e.key === " " && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      togglePlay();
    }
  };
  const togglePlay = () => {
    if (phase === "playing") pause();
    else void play();
  };
  const toggleMute = () => {
    if (audio.current) audio.current.muted = !muted;
    setMuted(!muted);
  };

  const name = heading.join(", ");
  return (
    <DialogPrimitive.Content
      aria-describedby={undefined}
      onCloseAutoFocus={(e) => {
        e.preventDefault();
        if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
      }}
      onKeyDown={onKeyDown}
      className="fixed inset-0 z-[70] grid place-items-center bg-[#0d0818] outline-none"
    >
      <DialogPrimitive.Title className="sr-only">
        {t("recap.trailerOf", { title: name })}
      </DialogPrimitive.Title>
      <div
        ref={stage}
        className="relative h-dvh w-[min(100%,56.25dvh)] overflow-hidden select-none"
      >
        <canvas ref={canvas} className="block size-full" aria-hidden />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-linear-to-b from-[#0d0818]/70 to-transparent"
        />
        <p aria-live="polite" className="sr-only">
          {running && script.scene[scene] && spoken(script.scene[scene])}
        </p>
        {ready && (
          <div
            ref={bars}
            aria-hidden
            className="absolute inset-x-3.5 top-[calc(12px+env(safe-area-inset-top))] flex gap-1.5"
          >
            {Array.from({ length: acts }, (_, i) => (
              <i key={i} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/25">
                <b className="block h-full w-0 bg-white" />
              </i>
            ))}
          </div>
        )}

        {/* Gesti per dito e mouse; tastiera e lettori di schermo hanno i pulsanti in alto. */}
        {running && (
          <div
            aria-hidden
            className="absolute inset-0 cursor-pointer touch-manipulation"
            onContextMenu={(e) => e.preventDefault()}
            // Il fuoco resta sul pulsante della pausa: così lo spazio funziona anche dopo un clic.
            onMouseDown={(e) => e.preventDefault()}
            onPointerDown={() => {
              hold.current.held = false;
              if (phase !== "playing") return;
              hold.current.timer = window.setTimeout(() => {
                hold.current.held = true;
                pause();
              }, 260);
            }}
            onPointerUp={(e) => {
              if (release()) return;
              const r = e.currentTarget.getBoundingClientRect();
              const at = (e.clientX - r.left) / r.width;
              // Da fermi il centro, dove c'è il triangolo, fa ripartire.
              if (phase === "paused" && at > 1 / 3 && at < 2 / 3) void play();
              else skip(at < 1 / 3 ? -1 : 1);
            }}
            onPointerCancel={release}
            onPointerLeave={release}
          />
        )}
        {phase === "paused" && (
          <Play
            aria-hidden
            className={`pointer-events-none absolute left-1/2 size-16 -translate-1/2 fill-current drop-shadow-lg ${script.scene[scene]?.nero ? "top-3/4" : script.scene[scene]?.t ? "top-1/4" : "top-1/2"}`}
          />
        )}

        {(phase === "loading" || phase === "error" || phase === "ready") && (
          <div className="absolute inset-0 flex flex-col justify-end gap-3 bg-linear-to-b from-transparent from-30% to-[#0d0818]/90 to-70% p-5 pb-[calc(28px+env(safe-area-inset-bottom))]">
            <p className="font-display text-[4.2rem] leading-[0.86] font-extrabold text-balance">
              {heading[0]}
              <br />
              {heading[1]}
            </p>
            <p className="text-[1.0625rem]" role="status">
              {phase === "error" ? t("recap.trailerError") : intro}
              {phase !== "error" && ` ${t("recap.trailerHint")}`}
            </p>
            {phase === "error" ? (
              <button type="button" className="btn-main" onClick={() => setAttempt((n) => n + 1)}>
                <RotateCcw aria-hidden /> {t("media.retry")}
              </button>
            ) : (
              <button
                ref={main}
                type="button"
                className="btn-main"
                disabled={phase === "loading"}
                onClick={restart}
              >
                {phase === "loading" ? (
                  <Loader2 className="animate-spin" aria-hidden />
                ) : (
                  <Play className="fill-current" aria-hidden />
                )}
                {phase === "loading" ? t("recap.trailerLoading") : openLabel}
              </button>
            )}
          </div>
        )}

        {phase === "ended" && doneLabel && (
          <div className={END_PANEL}>
            <DialogPrimitive.Close asChild>
              <button ref={main} type="button" className="btn-main">
                {doneLabel}
              </button>
            </DialogPrimitive.Close>
            <button type="button" className="btn-line" onClick={restart}>
              <RotateCcw aria-hidden /> {t("recap.trailerAgain")}
            </button>
            {source && (
              <p className="text-center text-sm text-muted-foreground">
                {t("recap.storySource")}{" "}
                <a
                  href={source.url}
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold text-accent underline underline-offset-4"
                >
                  Wikipedia
                </a>
                , CC BY-SA 4.0.
              </p>
            )}
          </div>
        )}
        {phase === "ended" && !doneLabel && (
          <TrailerEnd script={script} music={music} name={name} videoHint={videoHint}>
            {(videoReady) => (
              <>
                {story && (
                  <Link
                    to="/racconto/$id/$season"
                    params={{ id: String(story.tmdbId), season: String(story.season) }}
                    className={videoReady ? "btn-line" : "btn-main"}
                  >
                    <BookOpen aria-hidden /> {t("recap.storyOpen")}
                  </Link>
                )}
                <button ref={main} type="button" className="btn-line" onClick={restart}>
                  <RotateCcw aria-hidden /> {t("recap.trailerAgain")}
                </button>
              </>
            )}
          </TrailerEnd>
        )}

        <div className="absolute top-[calc(22px+env(safe-area-inset-top))] right-2 flex">
          {running && (
            <button
              ref={toggle}
              type="button"
              className="grid size-11 cursor-pointer place-items-center rounded-full drop-shadow-lg"
              aria-label={t(phase === "playing" ? "recap.trailerPause" : "recap.trailerResume")}
              onClick={togglePlay}
            >
              {phase === "playing" ? <Pause aria-hidden /> : <Play aria-hidden />}
            </button>
          )}
          {running && (
            <button
              type="button"
              className="grid size-11 cursor-pointer place-items-center rounded-full drop-shadow-lg"
              aria-label={t(muted ? "recap.soundOn" : "recap.soundOff")}
              onClick={toggleMute}
            >
              {muted ? <VolumeX aria-hidden /> : <Volume2 aria-hidden />}
            </button>
          )}
          <DialogPrimitive.Close
            className="grid size-11 cursor-pointer place-items-center rounded-full drop-shadow-lg"
            aria-label={t("common.close")}
          >
            <X aria-hidden />
          </DialogPrimitive.Close>
        </div>
      </div>
    </DialogPrimitive.Content>
  );
}

/** Fine del trailer: i pulsanti e il video da condividere, che contiene solo carte e testi. */
function TrailerEnd({
  script,
  music,
  name,
  videoHint,
  children,
}: {
  script: TrailerScript;
  music: string;
  name: string;
  videoHint?: string;
  children: (videoReady: boolean) => React.ReactNode;
}) {
  const { t } = useI18n();
  const canvas = useRef<HTMLCanvasElement>(null);
  const handle = useRef<ExportHandle>({ cancelled: false });
  const [state, setState] = useState<"idle" | "recording" | "failed">("idle");
  const [pct, setPct] = useState(0);
  const [video, setVideo] = useState<Video | null>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const videoButton = useRef<HTMLButtonElement>(null);
  const recording = state === "recording";
  const wasRecording = useRef(false);

  // I pulsanti si danno il cambio: il fuoco va su «Annulla» e poi sul video pronto.
  useEffect(() => {
    if (recording) cancelButton.current?.focus({ preventScroll: true });
    else if (wasRecording.current) videoButton.current?.focus({ preventScroll: true });
    wasRecording.current = recording;
  }, [recording]);

  useEffect(
    () => () => {
      handle.current.cancelled = true;
    },
    [],
  );

  const record = async () => {
    const el = canvas.current;
    if (!el) return;
    const mine: ExportHandle = { cancelled: false };
    handle.current = mine;
    setPct(0);
    setState("recording");
    try {
      const tr = await createTrailer(el, script, { cardsOnly: true });
      tr.resize(720, 1280);
      const out = await recordCanvas({
        canvas: el,
        draw: (ms) => tr.draw(ms / 1000),
        totalMs: tr.duration * 1000,
        music,
        onProgress: setPct,
        handle: mine,
      });
      if (mine.cancelled) return;
      if (out) setVideo(out);
      setState(out ? "idle" : "failed");
    } catch (e) {
      if (mine.cancelled) return;
      console.error(e);
      setState("failed");
    }
  };
  const cancel = () => {
    handle.current.cancelled = true;
    setState("idle");
  };

  return (
    <>
      <canvas
        ref={canvas}
        aria-hidden
        className={recording ? "absolute inset-0 size-full bg-[#0d0818] object-contain" : "hidden"}
      />
      <div className={END_PANEL}>
        {recording ? (
          <>
            <p className="text-center font-semibold">
              {t("recap.exporting", { pct: Math.round(pct * 100) })}
            </p>
            <progress
              value={pct}
              aria-label={t("recap.trailerVideo")}
              className="h-1.5 w-full appearance-none overflow-hidden rounded-full [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-white/25 [&::-webkit-progress-value]:bg-primary"
            />
            <button ref={cancelButton} type="button" className="btn-line" onClick={cancel}>
              {t("common.cancel")}
            </button>
          </>
        ) : (
          <>
            {children(video !== null)}
            <button
              ref={videoButton}
              type="button"
              className={video ? "btn-main" : "btn-line"}
              onClick={() =>
                void (video ? shareVideoFile(video, "nerdubbio-trailer", name) : record())
              }
            >
              <Clapperboard aria-hidden />
              {t(video ? "recap.exportShare" : "recap.trailerVideo")}
            </button>
            <p className="text-center text-sm" role="status">
              {state === "failed"
                ? t("recap.exportError")
                : video
                  ? t("recap.exportReady")
                  : (videoHint ?? t("recap.trailerVideoHint"))}
            </p>
          </>
        )}
      </div>
    </>
  );
}
