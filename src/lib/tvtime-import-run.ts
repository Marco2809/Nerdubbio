import {
  parseCSV,
  parseTvTimeExport,
  readTvTimeZip,
  deriveEpisodeProgress,
  matchQueryFromRow,
  isLikelyMediaTitle,
  renumberRow,
  type ParsedRow,
  type TvTimeImportSummary,
} from "@/lib/tvtime-import";
import {
  tmdbAiredEpisodes,
  tmdbEpisodesByTvdbId,
  tmdbMatchTitles,
  tmdbShowsToRenumber,
  type TmdbItem,
} from "@/lib/tmdb/tmdb.functions";
import { libraryApi, LIBRARY_QUERY_KEY, type LibraryState } from "@/lib/php/library-client";
import { applyResolvedTvStatuses } from "@/lib/resolve-show-statuses";
import type { UserMediaEntry } from "@/lib/user-store";
import type { QueryClient } from "@tanstack/react-query";

export type TvTimeImportMode = "replace" | "merge" | "repair";

export type TvTimeMatchRow = {
  row: ParsedRow;
  match: TmdbItem | null;
};

const IMPORT_CHUNK = 35;

export async function parseTvTimeFile(file: File): Promise<TvTimeImportSummary> {
  if (file.name.toLowerCase().endsWith(".zip")) {
    const files = await readTvTimeZip(file);
    return parseTvTimeExport(files);
  }

  const text = await file.text();
  const raw = parseCSV(text);
  if (raw.length === 0) throw new Error("CSV vuoto o non valido.");

  const first = raw[0] ?? {};
  const looksGdpr = "tv_show_id" in first || "tv_show_name" in first || "episode_id" in first;
  if (looksGdpr) {
    const res = parseTvTimeExport({ [file.name]: text });
    if (res.rows.length > 0) return res;
  }

  throw new Error("Formato non riconosciuto. Usa lo zip GDPR di TV Time.");
}

export async function matchTvTimeRows(rows: ParsedRow[]): Promise<TvTimeMatchRow[]> {
  const valid = rows.filter(r => isLikelyMediaTitle(r.title));
  const out: TvTimeMatchRow[] = [];
  for (let i = 0; i < valid.length; i += 60) {
    const chunk = valid.slice(i, i + 60);
    const { results } = await tmdbMatchTitles({
      data: { items: chunk.map(r => matchQueryFromRow(r)) },
    });
    results.forEach((r, idx) => {
      out.push({ row: chunk[idx], match: r.match });
    });
  }
  return out;
}

/** Ultima puntata vista di ogni stagione, in ordine. */
function lastSeenBySeason(watched: string[]) {
  const last = new Map<number, number>();
  for (const key of watched) {
    const m = /^S(\d+)E(\d+)$/.exec(key);
    if (m) last.set(Number(m[1]), Math.max(last.get(Number(m[1])) ?? 0, Number(m[2])));
  }
  return [...last]
    .map(([season, episode]) => ({ season, episode }))
    .sort((a, b) => a.season - b.season);
}

/** Riporta ai numeri di TMDB le serie che TV Time numera in un altro modo. */
export async function alignEpisodeNumbers<T extends TvTimeMatchRow>(
  matches: T[],
  onProgress?: (done: number, total: number) => void,
): Promise<T[]> {
  const shows = matches.filter(
    (m) => m.match?.type === "tv" && m.row.watchedEpisodes?.length && m.row.episodeIds,
  );
  const toFix = new Set<number>();
  const items = shows.map(({ row, match }) => ({
    tmdbId: match!.tmdb_id,
    lastSeen: lastSeenBySeason(row.watchedEpisodes!)
      .slice(-100)
      .map((e) => ({ ...e, tvdbId: row.episodeIds![`S${e.season}E${e.episode}`] })),
  }));
  // Il server accetta al massimo 30 serie e 200 stagioni per richiesta.
  for (let from = 0, to = 0; from < items.length; from = to) {
    let seasons = 0;
    while (to < items.length && to - from < 30 && seasons + items[to].lastSeen.length <= 200) {
      seasons += items[to++].lastSeen.length;
    }
    onProgress?.(from, shows.length * 2);
    const { tmdbIds } = await tmdbShowsToRenumber({ data: { items: items.slice(from, to) } });
    for (const id of tmdbIds) toFix.add(id);
  }

  const fixed = new Map<T, T>();
  for (const [n, m] of shows.entries()) {
    if (!toFix.has(m.match!.tmdb_id)) continue;
    onProgress?.(shows.length + n, shows.length * 2);
    const ids = Object.entries(m.row.episodeIds!);
    const numbers: Record<string, string> = {};
    for (let i = 0; i < ids.length; i += 200) {
      const part = ids.slice(i, i + 200);
      const { episodes } = await tmdbEpisodesByTvdbId({
        data: { tmdbId: m.match!.tmdb_id, tvdbIds: part.map(([, id]) => id) },
      });
      part.forEach(([key], j) => {
        const real = episodes[j];
        if (real) numbers[key] = real;
      });
    }
    const row = renumberRow(m.row, numbers);
    if (row === m.row) continue;
    // Chi ha già importato può avere i numeri vecchi: il server sposta quelli che non esistono.
    const seasons = await tmdbAiredEpisodes({
      data: {
        tmdbId: m.match!.tmdb_id,
        seasons: lastSeenBySeason(m.row.watchedEpisodes!).map((e) => e.season),
      },
    });
    const real = new Set(
      seasons.flatMap((s) => s.episodes.map((e) => `S${s.seasonNumber}E${e}`)),
    );
    const renumbered = Object.fromEntries(
      Object.entries(numbers).filter(([from, to]) => from !== to && !real.has(from)),
    );
    fixed.set(m, { ...m, row: { ...row, renumbered } });
  }
  return matches.map((m) => fixed.get(m) ?? m);
}

export function buildEntriesFromMatches(matches: TvTimeMatchRow[]): UserMediaEntry[] {
  return matches
    .filter(m => m.match)
    .map(m => {
      const progress = m.match!.type === "tv" ? deriveEpisodeProgress(m.row) : {};
      return {
        id: `${m.match!.type}-${m.match!.tmdb_id}`,
        status: m.row.status ?? "plan_to_watch",
        favorite: m.row.favorite,
        rating: m.row.rating,
        episodeDates: m.row.episodeDates,
        episodeWatchCounts: m.row.episodeWatchCounts,
        addedAt: new Date().toISOString(),
        source: "tvtime" as const,
        title: m.match!.title,
        posterUrl: m.match!.posterUrl,
        backdropUrl: m.match!.backdropUrl ?? null,
        type: m.match!.type,
        year: m.match!.year,
        ...progress,
      };
    });
}

export async function executeTvTimeImport(opts: {
  entries: UserMediaEntry[];
  mode: TvTimeImportMode;
  queryClient: QueryClient;
  initialState: LibraryState;
  onProgress?: (stage: string, pct: number) => void;
}): Promise<{ next: LibraryState; matched: number; unmatched: number; removed: number }> {
  const { entries, mode, queryClient, initialState, onProgress } = opts;
  const mergeImport = mode === "merge";
  // repair = replace (con preservazione server-side dei visti post-import)
  // + pulizia finale delle serie fantasma del vecchio import.
  const replaceEpisodes = mode === "replace" || mode === "repair";

  onProgress?.("Verifica serie concluse…", 5);
  await applyResolvedTvStatuses(entries, (done, total) => {
    onProgress?.(
      `Serie concluse (${done}/${total})…`,
      5 + Math.round((done / Math.max(total, 1)) * 25),
    );
  });

  let next = initialState;
  const totalChunks = Math.ceil(entries.length / IMPORT_CHUNK);
  for (let i = 0; i < entries.length; i += IMPORT_CHUNK) {
    const chunk = entries.slice(i, i + IMPORT_CHUNK);
    const chunkNum = Math.floor(i / IMPORT_CHUNK) + 1;
    onProgress?.(
      mergeImport ? `Aggiornamento (${chunkNum}/${totalChunks})…` : `Import (${chunkNum}/${totalChunks})…`,
      Math.round((chunkNum / totalChunks) * 100),
    );
    next = await libraryApi.bulkImport(chunk, undefined, {
      withXp: false,
      replaceEpisodes,
      mergeImport,
    });
    queryClient.setQueryData(LIBRARY_QUERY_KEY, next);
  }

  let removed = 0;
  if (mode === "repair") {
    // Pulizia con la lista COMPLETA degli id corretti (non per chunk).
    onProgress?.("Rimozione serie fantasma…", 98);
    const keepIds = entries.map(e => e.id).filter(id => id.startsWith("tv-"));
    const res = await libraryApi.repairCleanup(keepIds);
    removed = res.repairRemoved ?? 0;
    next = res;
    queryClient.setQueryData(LIBRARY_QUERY_KEY, next);
  }

  return { next, matched: entries.length, unmatched: 0, removed };
}
