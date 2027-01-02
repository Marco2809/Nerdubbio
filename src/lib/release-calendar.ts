import { arrivingWhat } from "@/lib/ita-format";
import { localeToBcp47, translate, type Locale } from "@/lib/i18n";
import { entryToDisplayItem } from "@/lib/library-display";
import type { ItaArriving, ItaMapItem, ItaNext } from "@/lib/php/ita-client";
import type { NextEpisodeInfo } from "@/lib/tmdb/tmdb.functions";
import type { UserMediaEntry } from "@/lib/user-store";

export interface ReleaseReminder {
  id: string;
  label: string;
  airDate: string;
  href: string;
}

export interface CalendarEvent {
  id: string;
  date: string;
  title: string;
  tmdbId: number;
  mediaType: "tv" | "movie";
  posterUrl: string | null;
  /** «Stagione 2, episodio 4» e, se si sa, «in originale su HBO». */
  what: string;
  where: string;
  /** Chiave e destinazione del promemoria, le stesse della scheda. */
  reminder: ReleaseReminder;
}

export interface CalendarDayGroup {
  date: string;
  label: string;
  events: CalendarEvent[];
}

/** Le uscite entro quattro settimane stanno in cima, le altre sotto «Più avanti». */
export const NEAR_DAYS = 28;

const RECENT_MS = 48 * 60 * 60 * 1000;

export function isoDay(offset = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${String(d.getDate()).padStart(2, "0")}`;
}

export function parseDay(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
}

/** «Oggi», «Domani» o «giovedì 24 dicembre». */
export function dayLabel(iso: string, locale: Locale): string {
  if (iso === isoDay()) return translate(locale, "calendar.today");
  if (iso === isoDay(1)) return translate(locale, "calendar.tomorrow");
  return parseDay(iso).toLocaleDateString(localeToBcp47(locale), {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

function parseKey(id: string): { type: "tv" | "movie"; tmdbId: number } | null {
  const m = /^(tv|movie)-(\d+)$/.exec(id);
  return m ? { type: m[1] as "tv" | "movie", tmdbId: Number(m[2]) } : null;
}

/** Interessa ancora: non l'ho lasciato e, se è un film, non l'ho già visto. */
function isAwaited(entry: UserMediaEntry, type: "tv" | "movie"): boolean {
  return entry.status !== "dropped" && !(type === "movie" && entry.status === "completed");
}

/**
 * I titoli aggiunti da poco: il server li legge la notte dopo, quindi per loro
 * (e solo per loro) la prossima uscita si chiede subito a TMDB.
 */
export function recentlyAddedIds(
  type: "tv" | "movie",
  media: Record<string, UserMediaEntry>,
  map: Record<string, ItaMapItem>,
): number[] {
  return Object.values(media)
    .filter((e) => Date.now() - Date.parse(e.addedAt) < RECENT_MS)
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt))
    .flatMap((e) => {
      const key = parseKey(e.id);
      if (key?.type !== type || !isAwaited(e, type)) return [];
      return map[e.id]?.next || map[e.id]?.arriving ? [] : [key.tmdbId];
    })
    .slice(0, 30);
}

function fromLive(info: NextEpisodeInfo | undefined): ItaNext | undefined {
  const ev = info?.nextEpisode;
  if (!ev) return undefined;
  return {
    date: ev.airDate,
    season: ev.season,
    episode: ev.episode ?? 1,
    where: info.providers[0]?.name ?? "",
    italy: true,
  };
}

/** Tutto quello che deve uscire fra i titoli in libreria, giorno per giorno. */
export function myReleases(
  media: Record<string, UserMediaEntry>,
  map: Record<string, ItaMapItem>,
  live: { episodes: NextEpisodeInfo[]; movies: Record<string, ItaArriving> },
  options: { seasonPremieres: boolean; locale: Locale },
): CalendarDayGroup[] {
  const { locale, seasonPremieres } = options;
  const t = (key: string, vars?: Record<string, string | number>) => translate(locale, key, vars);
  const liveById = new Map(live.episodes.map((i) => [i.tmdb_id, i]));
  const today = isoDay();
  const byDate = new Map<string, CalendarEvent[]>();

  for (const entry of Object.values(media)) {
    const key = parseKey(entry.id);
    if (!key || !isAwaited(entry, key.type)) continue;
    const info = map[entry.id];
    const next = info?.next ?? (key.type === "tv" ? fromLive(liveById.get(key.tmdbId)) : undefined);
    const arriving = info?.arriving ?? live.movies[entry.id];
    if (!next && !arriving) continue;
    const item = entryToDisplayItem(entry);
    if (!item) continue;

    const add = (
      date: string,
      what: string,
      where: string,
      reminder: Pick<ReleaseReminder, "id" | "href">,
    ) => {
      if (date < today) return;
      const event: CalendarEvent = {
        id: `${entry.id}-${date}-${reminder.id}`,
        date,
        title: item.title,
        tmdbId: key.tmdbId,
        mediaType: key.type,
        posterUrl: item.posterUrl ?? null,
        what,
        where,
        reminder: { ...reminder, label: what, airDate: date },
      };
      byDate.set(date, [...(byDate.get(date) ?? []), event]);
    };
    const episode = (season: number, number: number) => ({
      id: `${key.tmdbId}:S${season}E${number}`,
      href: `/media/tv/${key.tmdbId}#ep-S${season}E${number}`,
    });

    if (next) {
      const premiere = next.episode === 1;
      const [what, where] = arrivingWhat(
        {
          kind: next.season === 1 ? "series" : "season",
          season: next.season,
          where: next.where,
          italy: next.italy,
        },
        t,
      );
      if (!premiere || seasonPremieres) {
        add(
          next.date,
          premiere ? what : t("nextEpisodes.episode", { s: next.season, e: next.episode }),
          where,
          episode(next.season, next.episode),
        );
      }
    }
    if (arriving && !(next && next.season === arriving.season)) {
      const [what, where] = arrivingWhat(arriving, t);
      if (key.type === "movie") {
        add(arriving.date, what, where, { id: entry.id, href: `/media/movie/${key.tmdbId}` });
      } else if (seasonPremieres) {
        add(arriving.date, what, where, episode(arriving.season ?? 1, 1));
      }
    }
  }

  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, events]) => ({
      date,
      label: dayLabel(date, locale),
      events: events.sort((a, b) => a.title.localeCompare(b.title, localeToBcp47(locale))),
    }));
}
