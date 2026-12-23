import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Clapperboard, Loader2, Play } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { useTmdbLocale } from "@/lib/tmdb/use-tmdb-locale";
import { tmdbSeason, tmdbCredits, type SeasonSummary, type CastMember } from "@/lib/tmdb/tmdb.functions";
import { recapApi, storyQuery, type RecapScene, type RecapEpisodeInput } from "@/lib/php/recap-client";
import { commentsApi } from "@/lib/php/comments-client";
import { RecapReel } from "./RecapReel";
import { seasonMusic, TrailerReel } from "./TrailerReel";
import { moodFromGenres } from "./recapMusic";

export function RecapSection({
  type,
  tmdbId,
  title,
  year,
  genres,
  overview,
  seasons,
  watchedSeasons,
  movieWatched,
}: {
  type: "movie" | "tv";
  tmdbId: number;
  title: string;
  year?: number;
  genres?: string[];
  overview?: string;
  seasons?: SeasonSummary[];
  watchedSeasons?: number[];
  movieWatched?: boolean;
}) {
  const { t, locale } = useI18n();
  const tmdbLocale = useTmdbLocale();

  const isTv = type === "tv";
  const today = new Date().toISOString().slice(0, 10);
  const watched = new Set(watchedSeasons ?? []);
  const realSeasons = (seasons ?? [])
    // Solo stagioni viste per intero dall'utente (esclude quelle in corso o non viste).
    .filter((s) => s.seasonNumber >= 1 && watched.has(s.seasonNumber))
    .sort((a, b) => a.seasonNumber - b.seasonNumber);
  const lastSeason = realSeasons.length ? realSeasons[realSeasons.length - 1]!.seasonNumber : null;

  const [selected, setSelected] = useState<number | null>(null);
  const effective = selected ?? lastSeason;

  // Racconto e trailer ci sono solo per alcune stagioni: se mancano resta il video generato.
  const story = useQuery({
    ...storyQuery(tmdbId, effective ?? 0, locale),
    enabled: isTv && effective != null && tmdbId > 0,
  });
  const trailer = story.data?.trailer;
  const [trailerOpen, setTrailerOpen] = useState(false);

  const [byKey, setByKey] = useState<Record<string, RecapScene[]>>({});
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [castMembers, setCastMembers] = useState<CastMember[] | null>(null);

  // Cast (aggregate_credits, tutte le stagioni): serve sia per ancorare i nomi
  // nel prompt sia per mostrare le foto attore nel reel. Recuperato una volta.
  const ensureCast = async (): Promise<CastMember[]> => {
    if (castMembers) return castMembers;
    try {
      const cr = await tmdbCredits({ data: { type, tmdbId, locale: tmdbLocale } });
      setCastMembers(cr.cast);
      return cr.cast;
    } catch {
      setCastMembers([]);
      return [];
    }
  };

  const plot = (overview ?? "").trim();
  const canGenerate = isTv ? realSeasons.length > 0 : !!movieWatched && plot.length >= 20;

  const activeKey = isTv && effective != null ? String(effective) : "full";
  const scenes = byKey[activeKey] ?? null;
  const reelTitle = isTv && effective != null ? `${title}, ${t("recap.season", { n: effective })}` : title;

  // Genera (o recupera dalla cache server) lo storyboard. silent = senza toast.
  const generate = async (silent: boolean): Promise<boolean> => {
    const members = await ensureCast();
    let episodes: RecapEpisodeInput[] | undefined;
    let seasonStr = "full";
    if (isTv && effective != null) {
      seasonStr = String(effective);
      const data = await tmdbSeason({ data: { tmdbId, seasonNumber: effective, locale: tmdbLocale } });
      // Niente recap di una stagione ancora in corso: se un episodio non è
      // ancora uscito (data futura o assente), blocca.
      const unaired = data.episodes.filter((e) => !e.airDate || e.airDate > today);
      if (data.episodes.length === 0 || unaired.length > 0) {
        if (!silent) toast.warning(t("recap.incompleteSeason"));
        return false;
      }
      episodes = data.episodes
        .map((e) => ({ n: e.episodeNumber, t: e.name, o: (e.overview || "").slice(0, 600) }))
        .filter((e) => e.o || e.t);
    }
    // Cast per ancorare i nomi dei personaggi nel prompt (primi 15 per ordine).
    const cast = members
      .filter((c) => c.character)
      .sort((a, b) => a.order - b.order)
      .slice(0, 15)
      .map((c) => ({ c: c.character, a: c.name || undefined }));

    const res = await recapApi.generate({
      type,
      tmdbId,
      season: seasonStr,
      lang: locale,
      title,
      year,
      genres,
      plot,
      episodes,
      cast: cast.length ? cast : undefined,
    });

    // Scene personali: le TUE reazioni dell'epoca (commenti episodio) entrano
    // nel reel come citazioni. Solo lato client: lo storyboard in cache è
    // condiviso, il ricordo personale no.
    let scenes = res.scenes;
    if (isTv && effective != null) {
      try {
        const { comments } = await commentsApi.mine("tv", tmdbId, effective);
        const picks = comments
          .filter((c) => c.body.trim().length >= 3 && c.body.length <= 160)
          .slice(0, 2);
        if (picks.length) {
          scenes = [...scenes];
          // Inserite prima della scena "threads" (o dell'ending come ripiego).
          let anchor = scenes.findIndex((s) => s.layout === "threads");
          if (anchor < 0) anchor = Math.max(scenes.length - 1, 0);
          const personal = picks.map((c) => ({
            layout: "quote",
            title: t("recap.yourReaction", { e: c.episode, date: new Date(c.created_at).toLocaleDateString() }),
            subtitle: "",
            quote: { text: c.body.trim(), speaker: t("recap.you") },
            ep: c.episode,
            emotion: "joy",
            dur: 4600,
          }));
          scenes.splice(anchor, 0, ...personal);
        }
      } catch {
        // Le scene personali sono un extra: senza, il reel resta valido.
      }
    }

    setByKey((prev) => ({ ...prev, [activeKey]: scenes }));
    return true;
  };

  // Pre-generazione in background: quando la pagina mostra una stagione vista
  // per intero, scalda la cache server così all'apertura il reel è istantaneo.
  // Costo limitato: una generazione per serie+stagione+lingua, poi è cache.
  const prewarmed = useRef<Set<string>>(new Set());
  useEffect(() => {
    // Con il trailer il video generato non serve: niente chiamata AI, nemmeno mentre si cerca.
    if (!isTv || effective == null || scenes || loading || story.isPending || trailer) return;
    if (prewarmed.current.has(activeKey)) return;
    prewarmed.current.add(activeKey);
    void generate(true).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTv, effective, activeKey, story.isPending, trailer]);

  // Guard DOPO tutti gli hook: mai un return anticipato prima di useRef/useEffect,
  // altrimenti quando "canGenerate" cambia (es. stagione appena completata) il
  // numero di hook varia e React crasha ("Rendered more hooks than…").
  if (!canGenerate || !Number.isFinite(tmdbId) || tmdbId <= 0) return null;

  const run = async () => {
    setLoading(true);
    try {
      if (!scenes) {
        const ok = await generate(false);
        if (!ok) return;
      }
      setOpen(true);
    } catch (e) {
      toast.error((e as Error).message || t("recap.error"));
    } finally {
      setLoading(false);
    }
  };

  const tileTitle = isTv
    ? effective != null
      ? t("recap.tileSeason", { n: effective })
      : t("recap.tileSeries")
    : t("recap.tileMovie");

  // Caso d'uso principe: "sta per iniziare la S(n+1) e non ricordo la S(n)".
  const nextSeason = isTv && lastSeason != null
    ? (seasons ?? []).find((s) => s.seasonNumber === lastSeason + 1)?.seasonNumber ?? null
    : null;

  return (
    <section className="mt-9">
      <h2 className="mb-3 text-[1.9rem]">{t("recap.title")}</h2>
      {isTv && realSeasons.length > 1 && (
        <div className="pills mb-2">
          {realSeasons.map((s) => (
            <button
              key={s.seasonNumber}
              type="button"
              className="pill"
              aria-pressed={s.seasonNumber === effective}
              onClick={() => setSelected(s.seasonNumber)}
            >
              {t("recap.season", { n: s.seasonNumber })}
            </button>
          ))}
        </div>
      )}
      {nextSeason != null && effective === lastSeason && (
        <p className="mb-3">{t("recap.refreshHint", { next: nextSeason })}</p>
      )}
      {story.data && effective != null && (
        <>
          <p className="mb-3 line-clamp-3 text-muted-foreground">{t("recap.storyHint")}</p>
          {trailer && (
            <button type="button" onClick={() => setTrailerOpen(true)} className="btn-main mb-2.5">
              <Clapperboard aria-hidden /> {t("recap.trailerOpen")}
            </button>
          )}
          <Link
            to="/racconto/$id/$season"
            params={{ id: String(tmdbId), season: String(effective) }}
            className={trailer ? "btn-line" : "btn-main mb-2.5"}
          >
            <BookOpen aria-hidden /> {t("recap.storyOpen")}
          </Link>
        </>
      )}
      {!trailer && !(effective != null && story.isPending) && (
        <button type="button" onClick={() => void run()} disabled={loading} className="btn-line">
          {loading ? (
            <Loader2 className="animate-spin" aria-hidden />
          ) : (
            <Play className="fill-current" aria-hidden />
          )}
          {loading ? t("recap.generating") : tileTitle}
        </button>
      )}

      {trailer && trailerOpen && effective != null && (
        <TrailerReel
          script={trailer}
          music={seasonMusic(tmdbId, effective)}
          heading={[title, t("recap.season", { n: effective })]}
          intro={t("recap.trailerIntro")}
          openLabel={t("recap.trailerOpen")}
          story={{ tmdbId, season: effective }}
          onClose={() => setTrailerOpen(false)}
        />
      )}
      {scenes && !trailer && (
        <RecapReel
          scenes={scenes}
          title={reelTitle}
          mood={moodFromGenres(genres)}
          open={open}
          onClose={() => setOpen(false)}
          cast={(castMembers ?? [])
            .filter((c) => c.character && c.profileUrl)
            .map((c) => ({ character: c.character, photo: c.profileUrl }))}
        />
      )}
    </section>
  );
}
