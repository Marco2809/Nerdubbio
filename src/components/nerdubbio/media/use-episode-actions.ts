import { useCallback, useRef, useState } from "react";
import { applyShowProgressAfterWatch } from "@/lib/check-show-after-watch";
import { useI18n } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import {
  getEpisodeWatchCount,
  useUserStore,
  type MediaMeta,
  type UserMediaEntry,
} from "@/lib/user-store";

/** Segna e togli episodi con annullamento. Un episodio in salvataggio non accetta altri tocchi. */
export function useEpisodeActions(mediaId: string, meta: MediaMeta, totalSeasons: number) {
  const { t, locale } = useI18n();
  const {
    state,
    setStatus,
    toggleEpisode,
    unwatchEpisode,
    unwatchEpisodes,
    markAllSeriesWatched,
    removeFromList,
  } = useUserStore();
  const entry = state.media[mediaId];
  const busy = useRef(new Set<string>());
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set());

  const guarded = useCallback(async (keys: string[], work: () => Promise<void>) => {
    if (keys.some((k) => busy.current.has(k))) return;
    keys.forEach((k) => busy.current.add(k));
    setSaving(new Set(busy.current));
    try {
      await work();
    } finally {
      keys.forEach((k) => busy.current.delete(k));
      setSaving(new Set(busy.current));
    }
  }, []);

  const failed = (err: unknown) =>
    toast.error(t("media.saveEpisodeError"), {
      description: err instanceof Error ? err.message : undefined,
    });

  type UndoAction = { label: string; onClick: () => void };
  const checkProgress = (updated: UserMediaEntry | undefined, action: UndoAction) => {
    if (updated) {
      void applyShowProgressAfterWatch({
        entry: updated,
        setStatus,
        title: meta.title,
        meta,
        t,
        locale,
        action,
      });
    }
  };

  /** Toglie solo ciò che ha segnato il gesto; un titolo entrato così esce anche dalla libreria. */
  const undoWatch = (s: number, episodes: number[], inSeason: number, wasNew: boolean) =>
    guarded(
      episodes.map((e) => `S${s}E${e}`),
      async () => {
        try {
          const next = await unwatchEpisodes(mediaId, s, episodes, inSeason);
          const left = next.media[mediaId];
          const untouched =
            !left?.watchedEpisodes?.length && !left?.rating && !left?.notes && !left?.favorite;
          if (wasNew && untouched) await removeFromList(mediaId);
        } catch (err) {
          failed(err);
        }
      },
    );

  const watch = (s: number, e: number, inSeason: number) =>
    guarded([`S${s}E${e}`], async () => {
      const before = getEpisodeWatchCount(entry, s, e);
      try {
        const next = await toggleEpisode(mediaId, s, e, inSeason, totalSeasons, meta);
        const action = {
          label: t("common.undo"),
          onClick: () => void undoWatch(s, [e], inSeason, !entry),
        };
        toast.reward(
          t(before > 0 ? "media.episodeRewatched" : "media.episodeWatched", { s, e }),
          15,
          {
            description: before > 0 ? t("media.viewCount", { n: before + 1 }) : undefined,
            action,
            duration: 6000,
          },
        );
        checkProgress(next.media[mediaId], action);
      } catch (err) {
        failed(err);
      }
    });

  const unwatch = (s: number, e: number, inSeason: number) =>
    guarded([`S${s}E${e}`], async () => {
      const before = getEpisodeWatchCount(entry, s, e);
      try {
        await unwatchEpisode(mediaId, s, e, inSeason, totalSeasons, meta);
        toast(
          before > 1
            ? t("media.episodeWatchDecrement", { s, e, from: before, to: before - 1 })
            : t("media.episodeUnwatched", { s, e }),
          {
            action: {
              label: t("common.undo"),
              onClick: () =>
                void toggleEpisode(mediaId, s, e, inSeason, totalSeasons, meta).catch(failed),
            },
            duration: 6000,
          },
        );
      } catch (err) {
        failed(err);
      }
    });

  // Una sola chiamata per la stagione. complete:false: la serie si chiude solo se
  // il controllo successivo dice che è davvero finita.
  const watchSeason = (s: number, missing: number[], inSeason: number) =>
    guarded(
      missing.map((e) => `S${s}E${e}`),
      async () => {
        try {
          const next = await markAllSeriesWatched(
            mediaId,
            [{ seasonNumber: s, episodes: missing }],
            { meta, complete: false },
          );
          const action = {
            label: t("common.undo"),
            onClick: () => void undoWatch(s, missing, inSeason, !entry),
          };
          toast.reward(t("media.seasonCompleted", { n: s }), missing.length * 15 + 50, {
            description: t("media.seasonCompletedDesc", { count: missing.length }),
            action,
            duration: 6000,
          });
          checkProgress(next.media[mediaId], action);
        } catch (err) {
          failed(err);
        }
      },
    );

  const unwatchSeason = (s: number, episodes: number[], inSeason: number) =>
    guarded(
      episodes.map((e) => `S${s}E${e}`),
      async () => {
        try {
          await unwatchEpisodes(mediaId, s, episodes, inSeason);
          toast(t("media.seasonUnmarked", { n: s }));
        } catch (err) {
          failed(err);
        }
      },
    );

  return { entry, saving, watch, unwatch, watchSeason, unwatchSeason };
}

export type EpisodeActions = ReturnType<typeof useEpisodeActions>;
