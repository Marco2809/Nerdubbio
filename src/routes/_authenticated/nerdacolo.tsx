import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { Poster } from "@/components/nerdubbio/Cards";
import { D20Roll } from "@/components/nerdubbio/D20Roll";
import { pageTitle, useI18n } from "@/lib/i18n";
import type { CatalogItem } from "@/lib/mock-catalog";
import { catalogMediaId } from "@/lib/recommendation/engine";
import {
  fetchNerdacoloRollPool,
  pickByRoll,
  ROLL_DISCARD_LIMIT,
  rollD20,
  splitRollPool,
} from "@/lib/recommendation/nerdacolo-roll";
import { toast } from "@/lib/toast";
import { useUserStore } from "@/lib/user-store";

export const Route = createFileRoute("/_authenticated/nerdacolo")({
  head: () => ({ meta: [{ title: pageTitle("nerdacoloRoll") }] }),
  component: RollPage,
});

type Phase = "loading" | "error" | "ready" | "rolling" | "result";

function RollPage() {
  const { t } = useI18n();
  const { state, loading, addToList } = useUserStore();
  const [phase, setPhase] = useState<Phase>("loading");
  const [pool, setPool] = useState<CatalogItem[]>([]);
  const [bench, setBench] = useState<CatalogItem[]>([]);
  const [roll, setRoll] = useState(20);
  const [saving, setSaving] = useState(false);

  // La libreria cambia quando si salva il titolo uscito: il tiro in corso non deve ripartire.
  const library = useRef(state);
  useEffect(() => {
    library.current = state;
  });

  const deal = useCallback(async () => {
    setPhase("loading");
    try {
      const { active, bench: spare } = splitRollPool(await fetchNerdacoloRollPool(library.current));
      setPool(active);
      setBench(spare);
      setPhase(active.length > 0 ? "ready" : "error");
    } catch {
      setPhase("error");
    }
  }, []);

  useEffect(() => {
    if (!loading) void deal();
  }, [loading, deal]);

  const swap = (index: number) => {
    const [next, ...rest] = bench;
    if (!next) return;
    setPool((p) => p.map((item, i) => (i === index ? next : item)));
    setBench(rest);
  };

  const outcome = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (phase === "result") outcome.current?.focus({ preventScroll: true });
  }, [phase]);

  const pick = phase === "result" ? pickByRoll(pool, roll) : null;
  const alreadySaved = pick ? !!state.media[catalogMediaId(pick)] : false;

  const save = async (item: CatalogItem) => {
    setSaving(true);
    try {
      await addToList(catalogMediaId(item), "plan_to_watch", {
        title: item.title,
        type: item.type,
        year: item.year,
        posterUrl: item.posterUrl ?? null,
        backdropUrl: item.backdropUrl ?? null,
      });
      toast.success(t("nerdacoloRoll.saved", { title: item.title }));
    } catch {
      toast.error(t("nerdacoloRoll.saveError"));
    } finally {
      setSaving(false);
    }
  };

  const swapsLeft = Math.min(bench.length, ROLL_DISCARD_LIMIT);

  return (
    <AppShell title={t("nerdacoloRoll.title")} back="/dubbio">
      {phase === "loading" && (
        <p role="status" className="panel animate-pulse">
          {t("nerdacoloRoll.loading")}
        </p>
      )}
      {phase === "error" && (
        <div role="alert" className="panel">
          <p>{t("nerdacoloRoll.error")}</p>
          <button
            type="button"
            onClick={() => void deal()}
            className="min-h-11 font-semibold text-accent"
          >
            {t("common.tryAgain")}
          </button>
        </div>
      )}

      {(phase === "ready" || phase === "rolling") && (
        <>
          <D20Roll
            rolling={phase === "rolling"}
            value={roll}
            onSettled={() => setPhase("result")}
            className="mx-auto mb-4"
          />
          <button
            type="button"
            aria-disabled={phase === "rolling"}
            onClick={() => {
              if (phase === "rolling") return;
              setRoll(rollD20());
              setPhase("rolling");
            }}
            className="btn-main"
          >
            {t(phase === "rolling" ? "nerdacoloRoll.rolling" : "nerdacoloRoll.roll")}
          </button>
          <p className="mt-5 mb-4 text-accent">
            {swapsLeft > 0
              ? t("nerdacoloRoll.hint", { n: swapsLeft })
              : t("nerdacoloRoll.hintDone")}
          </p>
          <ol className="grid grid-cols-4 gap-2.5">
            {pool.map((item, i) => (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={phase === "rolling" || swapsLeft === 0}
                  aria-label={`${i + 1}. ${t("nerdacoloRoll.swap", { title: item.title })}`}
                  onClick={() => swap(i)}
                  className="relative block w-full"
                >
                  <Poster src={item.posterUrl} title={item.title} />
                  <span className="absolute bottom-0 left-0 grid h-8 min-w-8 place-items-center rounded-tr-xl rounded-bl-xl bg-background px-1.5 font-display text-xl font-extrabold text-primary">
                    {i + 1}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </>
      )}

      {pick && (
        <div className="text-center">
          <p role="status" className="mb-4 text-lg text-accent">
            {roll === 20
              ? t("nerdacoloRoll.result20")
              : roll === 1
                ? t("nerdacoloRoll.result1")
                : t("nerdacoloRoll.result", { n: roll })}
          </p>
          <Poster
            src={pick.posterUrl}
            title={pick.title}
            className="mx-auto w-[min(236px,31dvh)] rounded-2xl"
          />
          <h2 ref={outcome} tabIndex={-1} className="mt-4 text-[2.6rem] outline-none">
            {pick.title}
          </h2>
          <p className="mt-2 mb-5 text-muted-foreground">
            {t(pick.type === "tv" ? "home.seriesShort" : "home.movieShort")}
            {pick.year ? ` ${pick.year}` : ""}
          </p>
          <div className="grid gap-2.5">
            <Link
              to="/media/$type/$id"
              params={{ type: pick.type, id: String(pick.tmdb_id) }}
              className="btn-main"
            >
              {t("nerdacoloRoll.open")}
            </Link>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={saving || alreadySaved}
                onClick={() => void save(pick)}
                className="btn-line"
              >
                {t("nerdacoloRoll.save")}
              </button>
              <button type="button" onClick={() => void deal()} className="btn-line">
                {t("nerdacoloRoll.again")}
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
