import { queryOptions } from "@tanstack/react-query";
import {
  buildNextUnwatchedPayload,
  localNextAfterFrontier,
  nextEpisodeQueryKey,
} from "@/lib/next-episode";
import { tmdbNextUnwatched, type NextUnwatchedInfo } from "@/lib/tmdb/tmdb.functions";
import type { UserMediaEntry } from "@/lib/user-store";

export type NextEpisode = { entry: UserMediaEntry; next: NextUnwatchedInfo; fromLocal: boolean };

/** Il prossimo episodio da vedere di una serie: stessa cache per Stasera e per la scheda. */
export function nextEpisodeQuery(entry: UserMediaEntry, locale: string) {
  const payload = buildNextUnwatchedPayload(entry);
  return queryOptions({
    queryKey: [...nextEpisodeQueryKey(entry), locale],
    queryFn: async (): Promise<NextEpisode | null> => {
      if (!payload) return null;
      try {
        const next = await tmdbNextUnwatched({ data: { ...payload, locale } });
        // null = sei in pari con la serie: niente riga, NON inventare episodi.
        return next ? { entry, next, fromLocal: false } : null;
      } catch {
        // Solo se TMDB è giù: stima locale frontier+1.
        const local = localNextAfterFrontier(entry);
        return local ? { entry, next: local, fromLocal: true } : null;
      }
    },
    enabled: !!payload,
    // La chiave include già la frontiera (stagione/episodio visti): dopo un
    // "visto" cambia e la lettura si rifà da sola. Nessun refetch a ogni visita.
    staleTime: 1000 * 60 * 30,
    gcTime: 1000 * 60 * 60 * 12,
  });
}
