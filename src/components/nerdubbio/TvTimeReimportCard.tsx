import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Upload } from "lucide-react";
import { useUserStore } from "@/lib/user-store";
import { LIBRARY_QUERY_KEY } from "@/lib/php/library-client";
import {
  parseTvTimeFile,
  alignEpisodeNumbers,
  matchTvTimeRows,
  buildEntriesFromMatches,
  executeTvTimeImport,
} from "@/lib/tvtime-import-run";
import { errorText } from "@/lib/php/api-errors";
import { toast } from "@/lib/toast";
import { useI18n } from "@/lib/i18n";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type Preview = {
  fileName: string;
  shows: number;
  movies: number;
  episodes: number;
  matched: number;
  total: number;
};

export function TvTimeReimportCard() {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const { state } = useUserStore();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);

  const handleFile = async (file: File) => {
    setBusy(true);
    setProgress(t("reimport.progressRead"));
    try {
      const summary = await parseTvTimeFile(file);
      if (summary.rows.length === 0) {
        toast.error(t("reimport.noMedia"));
        return;
      }
      setProgress(t("reimport.progressMatch"));
      const matches = await matchTvTimeRows(summary.rows);
      const matched = matches.filter((m) => m.match).length;
      setPendingFile(file);
      setPreview({
        fileName: file.name,
        shows: summary.counts.shows,
        movies: summary.counts.movies,
        episodes: summary.counts.episodes,
        matched,
        total: matches.length,
      });
    } catch (e) {
      toast.error(errorText(e, t("reimport.fileReadError")));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const runUpdate = async (mode: "merge" | "repair") => {
    if (!pendingFile || !preview) return;
    setBusy(true);
    try {
      const summary = await parseTvTimeFile(pendingFile);
      const matches = await alignEpisodeNumbers(await matchTvTimeRows(summary.rows));
      const entries = buildEntriesFromMatches(matches);
      if (entries.length === 0) {
        toast.error(t("reimport.noMatches"));
        return;
      }

      const beforeIds = new Set(Object.keys(state.media));
      const beforeEps = Object.values(state.media).reduce(
        (n, m) => n + (m.watchedEpisodes?.length ?? 0),
        0,
      );

      const { removed } = await executeTvTimeImport({
        entries,
        mode,
        queryClient,
        initialState: state,
        onProgress: (stage, pct) => setProgress(`${stage} ${pct}%`),
      });

      const after = queryClient.getQueryData<typeof state>(LIBRARY_QUERY_KEY) ?? state;
      const newTitles = entries.filter((e) => !beforeIds.has(e.id)).length;
      const afterEps = Object.values(after.media).reduce(
        (n, m) => n + (m.watchedEpisodes?.length ?? 0),
        0,
      );
      const addedEps = Math.max(0, afterEps - beforeEps);

      toast.success(mode === "repair" ? t("reimport.repairSuccessTitle") : t("reimport.successTitle"), {
        description: [
          t("reimport.successProcessed", { count: preview.matched }),
          newTitles > 0 ? t("reimport.successNew", { count: newTitles }) : null,
          mode === "repair" && removed > 0 ? t("reimport.repairRemoved", { count: removed }) : null,
          addedEps > 0 ? t("reimport.successEpisodes", { count: addedEps }) : t("reimport.successRewatches"),
        ]
          .filter(Boolean)
          .join(". "),
      });
      setPreview(null);
      setPendingFile(null);
    } catch (e) {
      toast.error(t("reimport.updateError"), {
        description: errorText(e, t("common.unknownError")),
      });
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return (
    <>
      <button type="button" disabled={busy} onClick={() => inputRef.current?.click()}>
        <span className="min-w-0 flex-1 py-1.5">
          {t("reimport.title")}
          <span
            role="status"
            className="block text-[0.9375rem] leading-snug font-normal text-muted-foreground"
          >
            {busy ? (progress ?? t("reimport.processing")) : t("reimport.hint")}
          </span>
        </span>
        {busy ? (
          <Loader2 className="size-5 animate-spin text-accent" aria-hidden />
        ) : (
          <Upload className="size-5 text-accent" aria-hidden />
        )}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept=".zip,.csv"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFile(f);
          e.target.value = "";
        }}
      />

      <AlertDialog
        open={!!preview}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setPreview(null);
            setPendingFile(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("reimport.confirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-left">
                <p>
                  {t("reimport.confirmFile")}{" "}
                  <strong className="text-foreground">{preview?.fileName}</strong>
                </p>
                <ul className="list-inside list-disc space-y-1">
                  <li>
                    {t("reimport.confirmMatched", {
                      matched: preview?.matched ?? 0,
                      total: preview?.total ?? 0,
                    })}
                  </li>
                  <li>
                    {t("reimport.confirmStats", {
                      shows: preview?.shows ?? 0,
                      movies: preview?.movies ?? 0,
                    })}
                  </li>
                  <li>{t("reimport.confirmEpisodes", { episodes: preview?.episodes ?? 0 })}</li>
                </ul>
                <p>
                  {t("reimport.confirmMergeHint")}
                </p>
                <p>
                  {t("reimport.repairHint")}
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void runUpdate("repair");
              }}
              className="border-2 border-input bg-transparent text-foreground"
            >
              {busy ? t("reimport.repairing") : t("reimport.repairAction")}
            </AlertDialogAction>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void runUpdate("merge");
              }}
            >
              {busy ? t("reimport.updating") : t("reimport.confirmAction")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
