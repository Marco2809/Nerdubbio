import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "@/components/nerdubbio/AppShell";
import { Poster } from "@/components/nerdubbio/Cards";
import {
  parseCSV,
  toParsedRows,
  parseTvTimeExport,
  readTvTimeZip,
  deriveEpisodeProgress,
  pendingFromRow,
  matchQueryFromRow,
  cleanTitleForMatch,
  isLikelyMediaTitle,
  type ParsedRow,
  type TvTimeImportSummary,
  type TvTimePendingItem,
} from "@/lib/tvtime-import";
import { alignEpisodeNumbers } from "@/lib/tvtime-import-run";
import { tmdbMatchTitles, tmdbSearch, type TmdbItem } from "@/lib/tmdb/tmdb.functions";
import { useUserStore, type UserMediaEntry } from "@/lib/user-store";
import { libraryApi, LIBRARY_QUERY_KEY } from "@/lib/php/library-client";
import { applyResolvedTvStatuses } from "@/lib/resolve-show-statuses";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Search, UploadCloud } from "lucide-react";
import { errorText } from "@/lib/php/api-errors";
import { toast } from "@/lib/toast";
import { useI18n, pageTitle, translate } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/da-tvtime")({
  head: () => ({
    meta: [
      { title: pageTitle("tvtime") },
      { name: "description", content: translate("it", "meta.tvtimeOgDesc") },
      { property: "og:title", content: translate("it", "meta.tvtimeOgTitle") },
      { property: "og:description", content: translate("it", "meta.tvtimeOgDesc") },
    ],
  }),
  component: DaTvTimePage,
});

type MatchRow = {
  row: ParsedRow;
  match: TmdbItem | null;
  accept: boolean;
  suggestions: TmdbItem[];
};

function DaTvTimePage() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { state } = useUserStore();
  const [rows, setRows] = useState<ParsedRow[]>([]);
  const [matches, setMatches] = useState<MatchRow[] | null>(null);
  const [busy, setBusy] = useState<"idle" | "matching" | "importing">("idle");
  const [fileName, setFileName] = useState<string | null>(null);
  const [kindOverride, setKindOverride] = useState<"auto" | "tv" | "movie">("auto");
  const [summary, setSummary] = useState<TvTimeImportSummary["counts"] | null>(null);
  const [parseProgress, setParseProgress] = useState<{ stage: string; pct: number } | null>(null);
  const cleanedPendingRef = useRef(false);

  const validPending = useMemo(
    () => (state.importPending ?? []).filter((p) => isLikelyMediaTitle(p.title)),
    [state.importPending],
  );

  useEffect(() => {
    const pending = state.importPending ?? [];
    if (cleanedPendingRef.current || pending.length === 0) return;
    const clean = pending.filter((p) => isLikelyMediaTitle(p.title));
    if (clean.length === pending.length) return;
    cleanedPendingRef.current = true;
    void libraryApi
      .patchSettings({ importPending: clean })
      .then((next) => {
        queryClient.setQueryData(LIBRARY_QUERY_KEY, next);
        toast.info(t("tvtime.toastCleaned"));
      })
      .catch(() => {
        cleanedPendingRef.current = false;
      });
  }, [state.importPending, queryClient]);

  const handleFile = async (file: File) => {
    setFileName(file.name);
    setMatches(null);
    setSummary(null);
    setParseProgress(null);

    // ZIP GDPR TV Time completo
    if (file.name.toLowerCase().endsWith(".zip")) {
      try {
        setParseProgress({ stage: t("tvtime.stageReading"), pct: 0 });
        const files = await readTvTimeZip(file, (loaded, total) => {
          setParseProgress({
            stage: t("tvtime.stageReading"),
            pct: Math.round((loaded / total) * 60),
          });
        });
        setParseProgress({ stage: t("tvtime.stageParsing"), pct: 65 });
        await new Promise((r) => setTimeout(r, 0));
        const res = parseTvTimeExport(files);
        setParseProgress({ stage: t("tvtime.stageDone"), pct: 100 });
        if (res.rows.length === 0) {
          toast.error(t("tvtime.toastZipEmpty"));
          return;
        }
        setRows(res.rows);
        setSummary(res.counts);
        toast.success(
          t("tvtime.toastZipRead", { shows: res.counts.shows, movies: res.counts.movies }),
          {
            description:
              res.counts.movies === 0
                ? t("tvtime.toastZipReadDescNoMovies", {
                    favorites: res.counts.favorites,
                    episodes: res.counts.episodes,
                  })
                : t("tvtime.toastZipReadDesc", {
                    favorites: res.counts.favorites,
                    forLater: res.counts.forLater,
                    episodes: res.counts.episodes,
                  }),
          },
        );
        if (res.filesFound.length) {
          console.info("[tvtime-import] file riconosciuti:", res.filesFound);
        }
      } catch (e) {
        toast.error(t("tvtime.toastZipError"));
      } finally {
        setTimeout(() => setParseProgress(null), 400);
      }
      return;
    }

    // CSV singolo
    const text = await file.text();
    const raw = parseCSV(text);
    if (raw.length === 0) {
      toast.error(t("tvtime.toastCsvEmpty"));
      return;
    }

    // Se sembra un file GDPR noto (contiene tv_show_id o simili), usa il parser dedicato
    const first = raw[0] ?? {};
    const looksGdpr = "tv_show_id" in first || "tv_show_name" in first || "episode_id" in first;
    if (looksGdpr) {
      const res = parseTvTimeExport({ [file.name]: text });
      if (res.rows.length > 0) {
        setRows(res.rows);
        setSummary(res.counts);
        toast.success(t("tvtime.toastFileRead", { file: file.name, count: res.rows.length }));
        return;
      }
    }

    const parsed = toParsedRows(raw, kindOverride === "auto" ? undefined : kindOverride).filter(
      (r) => isLikelyMediaTitle(r.title),
    );
    if (parsed.length === 0) {
      toast.error(t("tvtime.toastNoRows"));
      return;
    }
    setRows(parsed);
  };

  const runMatch = async () => {
    if (rows.length === 0) return;
    setBusy("matching");
    try {
      const chunks: ParsedRow[][] = [];
      for (let i = 0; i < rows.length; i += 60) chunks.push(rows.slice(i, i + 60));
      const all: MatchRow[] = [];
      for (const c of chunks) {
        const { results } = await tmdbMatchTitles({
          data: { items: c.map((r) => matchQueryFromRow(r)) },
        });
        results.forEach((r, i) =>
          all.push({
            row: c[i],
            match: r.match,
            accept: !!r.match,
            suggestions: r.suggestions ?? [],
          }),
        );
      }
      setMatches(all);
      const found = all.filter((m) => m.match).length;
      toast.success(t("tvtime.toastMatchFound", { found, total: all.length }));
    } catch (e) {
      toast.error(t("tvtime.toastMatchError"));
    } finally {
      setBusy("idle");
    }
  };

  const runImport = async () => {
    if (!matches) return;
    setBusy("importing");
    const IMPORT_CHUNK = 35;
    try {
      setParseProgress({ stage: t("tvtime.matching"), pct: 0 });
      const accepted = await alignEpisodeNumbers(
        matches.filter((m) => m.accept && m.match),
        (done, total) =>
          setParseProgress({
            stage: t("tvtime.matching"),
            pct: Math.round((done / Math.max(total, 1)) * 5),
          }),
      );
      const unmatched = matches.filter((m) => !m.match && isLikelyMediaTitle(m.row.title));

      const entries: UserMediaEntry[] = accepted.map((m) => {
        const progress = m.match!.type === "tv" ? deriveEpisodeProgress(m.row) : {};
        return {
          id: `${m.match!.type}-${m.match!.tmdb_id}`,
          status: m.row.status ?? "plan_to_watch",
          favorite: m.row.favorite,
          rating: m.row.rating,
          episodeDates: m.row.episodeDates,
          episodeWatchCounts: m.row.episodeWatchCounts,
          addedAt: new Date().toISOString(),
          source: "tvtime",
          title: m.match!.title,
          posterUrl: m.match!.posterUrl,
          backdropUrl: m.match!.backdropUrl ?? null,
          type: m.match!.type,
          year: m.match!.year,
          ...progress,
        };
      });

      setParseProgress({ stage: t("tvtime.stageVerify"), pct: 5 });
      const statusStats = await applyResolvedTvStatuses(entries, (done, total) => {
        setParseProgress({
          stage: t("tvtime.stageCompletedShows", { done, total }),
          pct: 5 + Math.round((done / Math.max(total, 1)) * 25),
        });
      });

      const existingPending = (state.importPending ?? []).filter((p) =>
        isLikelyMediaTitle(p.title),
      );
      const pendingById = new Map(existingPending.map((p) => [p.id, p]));
      for (const m of unmatched) {
        pendingById.set(pendingFromRow(m.row).id, pendingFromRow(m.row));
      }
      const importPending = [...pendingById.values()];

      let next = state;
      const totalChunks = Math.ceil(entries.length / IMPORT_CHUNK);
      for (let i = 0; i < entries.length; i += IMPORT_CHUNK) {
        const chunk = entries.slice(i, i + IMPORT_CHUNK);
        const isLast = i + IMPORT_CHUNK >= entries.length;
        const chunkNum = Math.floor(i / IMPORT_CHUNK) + 1;
        setParseProgress({
          stage: t("tvtime.stageLibraryImport", { current: chunkNum, total: totalChunks }),
          pct: Math.round((chunkNum / totalChunks) * 100),
        });
        next = await libraryApi.bulkImport(chunk, isLast ? importPending : undefined, {
          withXp: isLast,
          replaceEpisodes: true,
        });
        queryClient.setQueryData(LIBRARY_QUERY_KEY, next);
      }

      const epCount = entries.reduce((n, e) => n + (e.watchedEpisodes?.length ?? 0), 0);
      toast.success(t("tvtime.toastImportSuccess", { count: entries.length, episodes: epCount }), {
        description:
          [
            statusStats.completed
              ? t("tvtime.toastImportCompletedShows", { count: statusStats.completed })
              : null,
            importPending.length
              ? t("tvtime.toastImportPendingSaved", { count: importPending.length })
              : null,
          ]
            .filter(Boolean)
            .join(". ") || undefined,
      });
      setMatches(null);
      setRows([]);
      setFileName(null);
      setSummary(null);
    } catch (e) {
      const msg = errorText(e, t("common.unknownError"));
      toast.error(t("tvtime.toastImportError"), { description: msg });
    } finally {
      setBusy("idle");
      setTimeout(() => setParseProgress(null), 400);
    }
  };

  const pickMatch = (index: number, item: TmdbItem) => {
    setMatches((prev) =>
      prev ? prev.map((m, idx) => (idx === index ? { ...m, match: item, accept: true } : m)) : prev,
    );
  };

  const toggleAccept = (i: number) => {
    setMatches((prev) =>
      prev ? prev.map((m, idx) => (idx === i ? { ...m, accept: !m.accept } : m)) : prev,
    );
  };

  const sortedIndices = useMemo(() => {
    if (!matches) return [];
    return matches
      .map((_, i) => i)
      .sort((a, b) => Number(!!matches[a].match) - Number(!!matches[b].match));
  }, [matches]);

  const unmatchedIndices = sortedIndices.filter(
    (i) => !matches?.[i]?.match && isLikelyMediaTitle(matches![i].row.title),
  );
  const matchedIndices = sortedIndices.filter((i) => !!matches?.[i]?.match);
  const acceptedCount = matches?.filter((m) => m.accept && m.match).length ?? 0;
  const unresolvedCount = matches?.filter((m) => !m.match).length ?? 0;

  return (
    <AppShell title={t("tvtime.title")} subtitle={t("tvtime.heroLead")} back="/profile">
      <label className="flex min-h-28 cursor-pointer items-center gap-4 rounded-2xl border-2 border-dashed border-input p-4 focus-within:border-primary">
        <UploadCloud className="size-8 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-lg leading-tight font-bold break-words">
            {fileName ?? t("tvtime.uploadDefault")}
          </span>
          <span className="mt-1 block leading-snug text-muted-foreground">
            {rows.length > 0
              ? t("tvtime.uploadReady", { count: rows.length })
              : t("tvtime.uploadHint")}
          </span>
        </span>
        <input
          type="file"
          accept=".zip,.csv,text/csv,application/zip,application/x-zip-compressed"
          disabled={busy !== "idle"}
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void handleFile(f);
          }}
        />
      </label>

      {rows.length === 0 && (
        <details className="mt-3">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent">
            {t("tvtime.kindHint")}
          </summary>
          <div className="segments mt-2">
            {(["auto", "tv", "movie"] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kindOverride === k}
                onClick={() => setKindOverride(k)}
              >
                {t(
                  k === "auto"
                    ? "tvtime.kindAuto"
                    : k === "tv"
                      ? "tvtime.kindTv"
                      : "tvtime.kindMovie",
                )}
              </button>
            ))}
          </div>
        </details>
      )}

      {parseProgress && (
        <div className="mt-4">
          <div className="mb-2 flex justify-between gap-3 text-muted-foreground tabular-nums">
            <span role="status">{parseProgress.stage}</span>
            <span>{parseProgress.pct}%</span>
          </div>
          <div className="h-3 overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-primary transition-all duration-300"
              style={{ width: `${parseProgress.pct}%` }}
            />
          </div>
        </div>
      )}

      {summary && (
        <dl className="numbers mt-6 gap-y-4">
          {(
            [
              [summary.shows, "tvtime.statShows"],
              [summary.movies, "tvtime.statMovies"],
              [summary.episodes, "tvtime.statEpisodes"],
            ] as const
          ).map(([value, label]) => (
            <div key={label} className="flex flex-col-reverse justify-end">
              <dt className="text-muted-foreground">{t(label)}</dt>
              <dd>
                <b>{value}</b>
              </dd>
            </div>
          ))}
        </dl>
      )}

      {rows.length > 0 && !matches && (
        <button
          type="button"
          onClick={() => void runMatch()}
          disabled={busy !== "idle"}
          className="btn-main mt-5"
        >
          {busy === "matching" && <Loader2 className="animate-spin" aria-hidden />}
          {t(busy === "matching" ? "tvtime.matching" : "tvtime.findTmdb")}
        </button>
      )}

      {matches && (
        <section className="mt-9">
          <h2 className="text-[1.9rem]">{t("tvtime.step3")}</h2>

          {unresolvedCount > 0 && (
            <>
              <h3 className="mt-5 text-[1.5rem] text-primary">
                {t("tvtime.toResolve", { count: unresolvedCount })}
              </h3>
              <p className="mt-1 text-muted-foreground">{t("tvtime.resolveHint")}</p>
              {unmatchedIndices.map((i) => (
                <UnmatchedCard
                  key={`u-${i}-${matches[i].row.title}`}
                  m={matches[i]}
                  onPick={(item) => pickMatch(i, item)}
                />
              ))}
            </>
          )}

          {matchedIndices.length > 0 && (
            <>
              <h3 className="mt-6 mb-1 text-[1.5rem]">
                {t("tvtime.readyImport", { count: matchedIndices.length })}
              </h3>
              {matchedIndices.map((i) => (
                <MatchedRow
                  key={`m-${i}-${matches[i].row.title}`}
                  m={matches[i]}
                  onToggle={() => toggleAccept(i)}
                />
              ))}
            </>
          )}

          <button
            type="button"
            onClick={() => void runImport()}
            disabled={busy !== "idle" || acceptedCount === 0}
            className="btn-main mt-5"
          >
            {busy === "importing" && <Loader2 className="animate-spin" aria-hidden />}
            {t("tvtime.importBtn", { count: acceptedCount })}
          </button>
          {unresolvedCount > 0 && (
            <p className="mt-2 text-center text-muted-foreground">
              {t("tvtime.importPending", { count: unresolvedCount })}
            </p>
          )}
        </section>
      )}

      {validPending.length > 0 && <PendingSection pending={validPending} />}
    </AppShell>
  );
}

function RowMeta({ row }: { row: Pick<ParsedRow, "status" | "watchedEpisodes" | "episodesSeen"> }) {
  const { t } = useI18n();
  const episodes = row.watchedEpisodes?.length || row.episodesSeen;
  if (!row.status && !episodes) return null;
  return (
    <span className="block text-[0.9375rem] text-muted-foreground">
      {row.status && t(`status.${row.status}`)}
      {row.status && episodes ? ", " : ""}
      {episodes ? t("tvtime.episodesInCsv", { count: episodes }) : ""}
    </span>
  );
}

function TmdbPickList({ items, onPick }: { items: TmdbItem[]; onPick: (item: TmdbItem) => void }) {
  const { t } = useI18n();
  return (
    <ul>
      {items.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            aria-label={t("tvtime.pick", { title: item.title })}
            onClick={() => onPick(item)}
            className="media-row"
          >
            <Poster src={item.posterUrl} title={item.title} />
            <span className="min-w-0">
              <span className="line-clamp-2 leading-tight font-semibold">{item.title}</span>
              <span className="text-[0.9375rem] text-muted-foreground">
                {t(item.type === "tv" ? "home.seriesShort" : "home.movieShort")}
                {item.year ? ` ${item.year}` : ""}
              </span>
            </span>
            <span className="tick">
              <Check className="size-6" aria-hidden />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function TmdbSearchPicker({
  defaultQuery,
  typeFilter,
  onPick,
}: {
  defaultQuery: string;
  typeFilter?: "movie" | "tv";
  onPick: (item: TmdbItem) => void;
}) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setTerm(q.trim()), 400);
    return () => clearTimeout(timer);
  }, [q]);

  const search = useQuery({
    queryKey: ["tmdb", "tvtime-search", term, typeFilter],
    queryFn: () => tmdbSearch({ data: { query: term } }),
    enabled: term.length >= 2,
    staleTime: 60_000,
  });
  const results = [...(search.data?.similar ?? []), ...(search.data?.items ?? [])]
    .filter((i: TmdbItem) => !typeFilter || i.type === typeFilter)
    .slice(0, 8);

  return (
    <>
      <label className="field mt-3 bg-background">
        <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <input
          type="search"
          value={q}
          onFocus={() => {
            if (!q) setQ(defaultQuery);
          }}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("tvtime.searchTmdb")}
          aria-label={t("tvtime.searchTmdb")}
        />
      </label>
      <p role="status" className="mt-2 text-muted-foreground empty:hidden">
        {search.isFetching
          ? t("tvtime.searching")
          : term.length >= 2 && search.isSuccess && results.length === 0
            ? t("tvtime.noResults", { query: term })
            : null}
      </p>
      {results.length > 0 && <TmdbPickList items={results} onPick={onPick} />}
    </>
  );
}

function UnmatchedCard({ m, onPick }: { m: MatchRow; onPick: (item: TmdbItem) => void }) {
  const { t } = useI18n();
  const cleaned = cleanTitleForMatch(m.row.title);
  const year = m.row.year ?? cleaned.year;
  return (
    <div className="panel">
      <p className="text-lg leading-tight font-bold break-words">
        {m.row.title}
        {year ? ` (${year})` : ""}
      </p>
      <RowMeta row={m.row} />
      {m.suggestions.length > 0 && (
        <>
          <p className="mt-3 font-semibold text-accent">{t("tvtime.suggestions")}</p>
          <TmdbPickList items={m.suggestions} onPick={onPick} />
        </>
      )}
      <TmdbSearchPicker defaultQuery={cleaned.title} typeFilter={m.row.type} onPick={onPick} />
    </div>
  );
}

function MatchedRow({ m, onToggle }: { m: MatchRow; onToggle: () => void }) {
  const { t } = useI18n();
  const match = m.match!;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={m.accept}
      aria-label={t("tvtime.include", { title: match.title })}
      onClick={onToggle}
      className="media-row"
    >
      <Poster src={match.posterUrl} title={match.title} className={m.accept ? "" : "opacity-50"} />
      <span className="min-w-0">
        <span className="line-clamp-2 leading-tight font-semibold">
          {match.title}
          {match.year ? ` (${match.year})` : ""}
        </span>
        {m.row.title !== match.title && (
          <span className="block truncate text-[0.9375rem] text-muted-foreground">
            {t("tvtime.tvTimeLabel")} {m.row.title}
          </span>
        )}
        <RowMeta row={m.row} />
      </span>
      <span className="tick" data-on={m.accept}>
        {m.accept && <Check className="size-6" aria-hidden />}
      </span>
    </button>
  );
}

function PendingSection({ pending }: { pending: TvTimePendingItem[] }) {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const { state } = useUserStore();
  const [busyId, setBusyId] = useState<string | null>(null);

  const resolvePending = async (p: TvTimePendingItem, item: TmdbItem) => {
    setBusyId(p.id);
    try {
      const [{ row }] = await alignEpisodeNumbers([{ row: p, match: item }]);
      const progress = deriveEpisodeProgress(row);
      const entry: UserMediaEntry = {
        id: `${item.type}-${item.tmdb_id}`,
        status: p.status ?? "plan_to_watch",
        rating: p.rating,
        episodeDates: row.episodeDates,
        addedAt: new Date().toISOString(),
        source: "tvtime",
        title: item.title,
        posterUrl: item.posterUrl,
        backdropUrl: item.backdropUrl ?? null,
        type: item.type,
        year: item.year,
        ...progress,
      };
      const nextPending = (state.importPending ?? []).filter((x) => x.id !== p.id);
      const next = await libraryApi.bulkImport([entry], nextPending, { replaceEpisodes: true });
      queryClient.setQueryData(LIBRARY_QUERY_KEY, next);
      toast.success(t("tvtime.toastImported", { title: item.title }));
    } catch {
      toast.error(t("tvtime.toastImportItemError"));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="mt-9">
      <h2 className="text-[1.9rem]">{t("tvtime.pendingTitle", { count: pending.length })}</h2>
      <p className="mt-1 text-muted-foreground">{t("tvtime.pendingHint")}</p>
      {pending.slice(0, 20).map((p) => (
        <div key={p.id} className="panel">
          <p className="text-lg leading-tight font-bold break-words">{p.title}</p>
          <RowMeta row={p} />
          {busyId === p.id ? (
            <p role="status" className="mt-3 flex items-center gap-2">
              <Loader2 className="size-5 animate-spin" aria-hidden /> {t("tvtime.importing")}
            </p>
          ) : (
            <>
              <PendingSuggestions pending={p} onPick={(item) => void resolvePending(p, item)} />
              <TmdbSearchPicker
                defaultQuery={cleanTitleForMatch(p.title).title}
                typeFilter={p.type}
                onPick={(item) => void resolvePending(p, item)}
              />
            </>
          )}
        </div>
      ))}
    </section>
  );
}

function PendingSuggestions({
  pending,
  onPick,
}: {
  pending: TvTimePendingItem;
  onPick: (item: TmdbItem) => void;
}) {
  const { t } = useI18n();
  const q = matchQueryFromRow({
    title: pending.title,
    year: pending.year,
    type: pending.type,
    status: pending.status,
  });
  const { data, isLoading } = useQuery({
    queryKey: ["tmdb", "pending-suggest", q.title, q.year, q.type],
    queryFn: async () => {
      const { results } = await tmdbMatchTitles({ data: { items: [q] } });
      return results[0]?.suggestions ?? [];
    },
    staleTime: 300_000,
  });

  if (isLoading) {
    return <p className="mt-3 text-muted-foreground">{t("tvtime.loadingSuggestions")}</p>;
  }
  if (!data?.length) return null;
  return (
    <>
      <p className="mt-3 font-semibold text-accent">{t("tvtime.suggestions")}</p>
      <TmdbPickList items={data} onPick={onPick} />
    </>
  );
}
