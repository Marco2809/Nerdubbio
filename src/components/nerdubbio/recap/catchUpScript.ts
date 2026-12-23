// «Dove eravamo rimasti»: mezzo minuto sugli ultimi episodi visti, fermo prima del prossimo.
// Gli spoiler sono esclusi per costruzione: entrano solo episodi segnati come visti. I testi sono
// quelli scritti per la serie, se ci sono, altrimenti le trame di TMDB.
import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { isEpisodeAfter } from "@/lib/next-episode";
import {
  episodeLines,
  type RecapStory,
  type TrailerScene,
  type TrailerScript,
} from "@/lib/php/recap-client";
import { tmdbSeason, type NextUnwatchedInfo } from "@/lib/tmdb/tmdb.functions";
import type { UserMediaEntry } from "@/lib/user-store";
import type { Locale, TranslateVars } from "@/lib/i18n";
import { tmdbFile } from "./yearTrailer";

export const CATCH_UP_MUSIC = "/recap-music/trailer-rimasti.mp3";

/** La colonna sonora è una sola: le carte sono sempre quattro. */
const CARDS = 4;
/** Quanto si legge in sei secondi: di solito, e al massimo per non spezzare una frase. */
const COMFORT = 112;
const MAX_TEXT = 140;

type Seen = { season: number; episode: number };
export type CatchUpEpisode = Seen & { still: string; lines: string[] };

const keyOf = (e: Seen) => `S${e.season}E${e.episode}`;

/** Gli ultimi episodi visti prima del prossimo, dal più vecchio. */
export function lastSeen(watched: string[], next: Seen): Seen[] {
  return watched
    .flatMap((key) => {
      const m = /^S(\d+)E(\d+)$/.exec(key);
      const e = { season: Number(m?.[1]), episode: Number(m?.[2]) };
      // La stagione 0 sono gli speciali: non fanno parte della storia.
      return m && e.season > 0 && isEpisodeAfter(next.season, next.episode, e.season, e.episode)
        ? [e]
        : [];
    })
    .sort((a, b) => a.season - b.season || a.episode - b.episode)
    .slice(-CARDS);
}

/** Una trama in frasi da leggere al volo: le corte si uniscono, le lunghe si fermano a una virgola. */
export function pieces(text: string): string[] {
  const out: string[] = [];
  for (const s of text.replace(/\s+/g, " ").match(/[^.!?…]+(?:[.!?…]+["”»’)]*|$)/g) ?? []) {
    const sentence = s.trim();
    if (!sentence) continue;
    const last = out.at(-1);
    if (last !== undefined && `${last} ${sentence}`.length <= COMFORT)
      out[out.length - 1] = `${last} ${sentence}`;
    else out.push(sentence);
  }
  return out.map((s) => {
    if (s.length <= MAX_TEXT) return s;
    const head = s.slice(0, MAX_TEXT);
    const comma = Math.max(...[",", ";", ":"].map((c) => head.lastIndexOf(c)));
    if (comma > MAX_TEXT / 2) return `${head.slice(0, comma)}…`;
    // Senza virgole si taglia tra due parole, ma non dopo «della» o «with a».
    return `${head.slice(0, head.lastIndexOf(" ")).replace(/(?: \S{1,5}){1,3}$/, "")}…`;
  });
}

export function catchUpQuery(
  client: QueryClient,
  tmdbId: number,
  seen: Seen[],
  locale: string,
  lang: Locale,
) {
  return queryOptions({
    queryKey: ["recap", "catch-up", tmdbId, seen.map(keyOf).join(), locale, lang] as const,
    queryFn: async (): Promise<{
      episodes: CatchUpEpisode[];
      source: RecapStory["fonte"] | null;
    }> => {
      const seasons = [...new Set(seen.map((e) => e.season))];
      const [written, ...lists] = await Promise.all([
        // I testi scritti sono un di più: se non arrivano restano le trame.
        episodeLines(tmdbId, seen.map(keyOf), lang).catch(() => null),
        ...seasons.map((seasonNumber) =>
          client.ensureQueryData({
            // Stessa lettura dell'elenco degli episodi.
            queryKey: ["tmdb", "season", tmdbId, seasonNumber, locale],
            queryFn: () => tmdbSeason({ data: { tmdbId, seasonNumber, locale } }),
          }),
        ),
      ]);
      const episodes = seen.map((e) => {
        const info = lists
          .find((s) => s.seasonNumber === e.season)
          ?.episodes.find((x) => x.episodeNumber === e.episode);
        return {
          ...e,
          still: tmdbFile(info?.stillUrl ?? null),
          lines: written?.episodes[keyOf(e)] ?? pieces(info?.overview ?? ""),
        };
      });
      return { episodes, source: written?.fonte ?? null };
    },
    staleTime: 1000 * 60 * 60,
  });
}

/** Il copione, o null se le trame non bastano per quattro carte. */
export function catchUpScript(
  episodes: CatchUpEpisode[],
  entry: Pick<UserMediaEntry, "backdropUrl" | "posterUrl" | "lastWatchedAt">,
  next: Pick<NextUnwatchedInfo, "season" | "episode">,
  t: (key: string, vars?: TranslateVars) => string,
  bcp47: string,
): TrailerScript | null {
  // L'ultimo episodio conta di più: prende due carte. Poi una a testa andando indietro.
  const recent = episodes.filter((e) => e.lines.length > 0).reverse();
  const cards = new Map(recent.map((e) => [e, 0]));
  let left = CARDS;
  for (const e of [...recent.slice(0, 1), ...recent, ...recent.slice(1)]) {
    const n = cards.get(e)!;
    if (left === 0 || n >= Math.min(2, e.lines.length)) continue;
    cards.set(e, n + 1);
    left--;
  }
  if (left > 0) return null;

  const oneSeason = new Set([...recent.map((e) => e.season), next.season]).size === 1;
  const scenes = recent.reverse().flatMap((e) =>
    e.lines.slice(0, cards.get(e)).map((testo, i): TrailerScene => ({
      ...(i === 0 && { atto: 1 }),
      b: 10,
      colpo: 1,
      puntata: {
        foto: keyOf(e),
        titolo: t(oneSeason ? "catchUp.episode" : "nextEpisodes.episode", {
          s: e.season,
          e: e.episode,
        }),
        testo,
        ...(i > 0 && { segue: 1 }),
      },
    })),
  );
  const ago = timeAgo(entry.lastWatchedAt, bcp47);
  return {
    battuta: 0.6,
    lingua: bcp47,
    foto: {
      locandina: tmdbFile(entry.backdropUrl ?? null) || tmdbFile(entry.posterUrl ?? null),
      ...Object.fromEntries(recent.map((e) => [keyOf(e), e.still])),
    },
    volti: {},
    scene: [
      {
        atto: 1,
        b: 6,
        foto: "locandina",
        f: [0.5, 0.4],
        z: [1.05, 1.2],
        sfuma: 1,
        r: [
          [1.5, t("catchUp.line1")],
          [2.2, t("catchUp.line2")],
          ...(ago ? [[3.5, ago, 1] as [number, string, 1]] : []),
        ],
      },
      ...scenes,
      {
        atto: 1,
        b: 7,
        coda: [
          t("catchUp.end1"),
          next.episode === 1
            ? t("catchUp.endSeason", { n: next.season })
            : t("catchUp.endEpisode", { n: next.episode }),
        ],
      },
    ],
  };
}

/** «3 settimane fa»; niente se è successo oggi o se la data manca. */
function timeAgo(iso: string | undefined, bcp47: string): string | null {
  const days = Math.floor((Date.now() - Date.parse(iso ?? "")) / 86_400_000);
  if (!(days >= 1)) return null;
  const [n, unit] =
    days < 14
      ? ([days, "day"] as const)
      : days < 60
        ? ([Math.round(days / 7), "week"] as const)
        : days < 700
          ? ([Math.round(days / 30.4), "month"] as const)
          : ([Math.round(days / 365), "year"] as const);
  return new Intl.RelativeTimeFormat(bcp47, { numeric: "auto" }).format(-n, unit);
}
