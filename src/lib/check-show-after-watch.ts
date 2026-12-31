import { maxWatchedFrontier } from "@/lib/next-episode";
import { tmdbIdFromEntry } from "@/lib/resolve-show-statuses";
import {
  tmdbCheckShowProgress,
  type ShowProgressResult,
} from "@/lib/tmdb/tmdb.functions";
import { localeToBcp47, type Locale, type useI18n } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { showCelebration } from "@/lib/celebration-store";
import type { MediaMeta, UserMediaEntry, UserStatus } from "@/lib/user-store";

type Translate = ReturnType<typeof useI18n>["t"];

/** Dopo un episodio/stagione segnati, verifica TMDB e aggiorna lo stato se la serie è chiusa. */
export async function applyShowProgressAfterWatch(opts: {
  entry: UserMediaEntry;
  setStatus: (id: string, status: UserStatus, meta?: MediaMeta) => void | Promise<unknown>;
  title?: string;
  meta?: MediaMeta;
  t: Translate;
  locale: Locale;
  /** «Annulla» della notifica che questa sostituisce. */
  action?: { label: string; onClick: () => void };
}): Promise<void> {
  const tmdbId = tmdbIdFromEntry(opts.entry.id);
  if (!tmdbId) return;

  const frontier = maxWatchedFrontier(opts.entry);
  let result: ShowProgressResult;
  try {
    result = await tmdbCheckShowProgress({
      data: {
        tmdbId,
        watched: opts.entry.watchedEpisodes ?? [],
        lastSeason: frontier?.season,
        lastEpisode: frontier?.episode,
        currentStatus: opts.entry.status,
      },
    });
  } catch {
    return;
  }

  const title = opts.title ?? opts.entry.title ?? opts.t("celebration.untitled");

  // I buchi degli import sono normali; se invece li ha lasciati chi segna, non ha visto tutto.
  const manual = (opts.entry.source ?? "manual") === "manual";
  if (manual && result.skipped > 0 && (result.caughtUp || result.shouldAutoComplete)) {
    toast(title, { description: opts.t("media.skippedEpisodes", { count: result.skipped }), action: opts.action, duration: 6000 });
    return;
  }

  if (result.shouldAutoComplete) {
    await opts.setStatus(opts.entry.id, "completed", opts.meta);
  }

  // Traguardo? Modal celebrativo. Altrimenti (in pari settimanale) toast leggero.
  const finishedAvailable =
    !result.next || (!!frontier && result.next.season > frontier.season);

  if (result.seriesEnded && (result.caughtUp || result.shouldAutoComplete)) {
    showCelebration({ kind: "ended", title });
    return;
  }
  if (finishedAvailable && result.caughtUp) {
    if (result.next?.airDate) {
      showCelebration({
        kind: "nextSeasonDated",
        title,
        airDate: result.next.airDate,
        season: result.next.season,
        episode: result.next.episode,
      });
    } else {
      showCelebration({ kind: "caughtUpOpen", title });
    }
    return;
  }

  if (result.shouldAutoComplete) {
    showCelebration({ kind: "caughtUpOpen", title });
  } else if (result.caughtUp && result.next?.airDate) {
    const { season, episode, airDate } = result.next;
    toast(title, {
      description: opts.t("media.nextOut", {
        what: episode
          ? opts.t("nextEpisodes.episode", { s: season, e: episode })
          : opts.t("prossimi.newSeason", { n: season }),
        date: new Date(airDate).toLocaleDateString(localeToBcp47(opts.locale), {
          day: "numeric",
          month: "long",
        }),
      }),
      action: opts.action,
      duration: 6000,
    });
  }
}
