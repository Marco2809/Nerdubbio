import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import { Poster } from "@/components/nerdubbio/Cards";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PremiereReminderButton } from "@/components/nerdubbio/PremiereReminderButton";
import { TrailerSection } from "@/components/nerdubbio/TrailerSection";
import { useI18n } from "@/lib/i18n";
import type { ReleaseReminder } from "@/lib/release-calendar";
import { useTmdbLocale } from "@/lib/tmdb/use-tmdb-locale";
import { tmdbVideos } from "@/lib/tmdb/tmdb.functions";
import { useUserStore } from "@/lib/user-store";
import { toast } from "@/lib/toast";

export interface ReleasePreviewItem {
  type: "movie" | "tv";
  tmdbId: number;
  title: string;
  posterUrl: string | null;
  /** Riga sotto il titolo: data e cosa esce («S2 · E1», «Al cinema»…). */
  when: string;
  overview?: string;
  year?: number;
  /** Se c'è, la scheda offre «Avvisami». */
  reminder?: ReleaseReminder;
}

/**
 * Scheda di un'uscita dalla pagina Prossimamente: trailer e «Da vedere» senza
 * aprire la pagina del titolo. Chi vuole tutto il resto ha «Apri la scheda».
 */
export function ReleasePreviewDialog({ item, onClose }: { item: ReleasePreviewItem | null; onClose: () => void }) {
  const { t } = useI18n();
  const locale = useTmdbLocale();
  const { state, addToList } = useUserStore();
  const [saving, setSaving] = useState(false);

  const videosQuery = useQuery({
    queryKey: ["tmdb", "videos", item?.type, item?.tmdbId, locale],
    queryFn: () => tmdbVideos({ data: { type: item!.type, tmdbId: item!.tmdbId, locale } }),
    enabled: !!item,
    staleTime: 1000 * 60 * 60,
  });

  const id = item ? `${item.type}-${item.tmdbId}` : "";
  const entry = item ? state.media[id] : undefined;

  const add = async () => {
    if (!item || entry) return;
    setSaving(true);
    try {
      await addToList(id, "plan_to_watch", {
        title: item.title, type: item.type, year: item.year ?? 0, posterUrl: item.posterUrl, backdropUrl: null,
      });
      toast.success(t("prossimi.addedToWatch", { title: item.title }));
    } catch (e) {
      toast.error(t("media.saveStatusError"), { description: e instanceof Error ? e.message : undefined });
    } finally {
      setSaving(false);
    }
  };

  const trailers = videosQuery.data?.trailers ?? [];

  return (
    <Dialog open={!!item} onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
        {item && (
          <>
            <DialogHeader>
              <div className="grid grid-cols-[92px_1fr] items-center gap-4 text-left">
                <Poster src={item.posterUrl} title={item.title} />
                <div className="min-w-0">
                  <DialogTitle className="text-[1.9rem] leading-[0.95]">{item.title}</DialogTitle>
                  <DialogDescription className="mt-2">{item.when}</DialogDescription>
                </div>
              </div>
            </DialogHeader>

            {item.overview && <p>{item.overview}</p>}

            {item.reminder && (
              <PremiereReminderButton tmdbId={item.tmdbId} title={item.title} {...item.reminder} />
            )}

            {videosQuery.isLoading && (
              <p role="status" className="text-muted-foreground">
                {t("prossimi.loadingTrailer")}
              </p>
            )}
            {!videosQuery.isLoading && trailers.length > 0 && <TrailerSection key={id} trailers={trailers} />}
            {!videosQuery.isLoading && trailers.length === 0 && (
              <p className="text-muted-foreground">{t("prossimi.noTrailer")}</p>
            )}

            <div className="mt-1 grid gap-2.5">
              {entry ? (
                <p className="flex min-h-11 items-center justify-center gap-2 font-semibold text-neon">
                  <Check className="size-5" aria-hidden /> {t(`status.${entry.status}`)}
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => void add()}
                  disabled={saving}
                  className="btn-main"
                >
                  {saving && <Loader2 className="animate-spin" aria-hidden />}
                  {t("search.addToWatchlist")}
                </button>
              )}
              <Link
                to="/media/$type/$id"
                params={{ type: item.type, id: String(item.tmdbId) }}
                onClick={onClose}
                className="btn-line"
              >
                {t("prossimi.openPage")}
              </Link>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
