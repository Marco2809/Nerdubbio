import type { CatalogItem } from "@/lib/mock-catalog";
import { answerQuestion, initialNerdacoloState } from "./nerdacoloEngine";
import type { NerdacoloSessionState, NerdacoloUserContext } from "./nerdacolo-types";

export type DuoFilter = {
  mode: "movie" | "tv";
  minutes: number;
  mood: "any" | "laugh" | "mystery" | "action" | "cry" | "scare";
};

export type DuoCard = {
  key: string;
  title: string;
  year?: number | null;
  minutes?: number | null;
  overview: string;
  image?: string | null;
  services: string[];
};

export type DuoSession = {
  invite: string;
  expires: number;
  cards: DuoCard[];
  matches: number[] | null;
};

// Riusa esclusioni, generi canonici e punteggio del quiz. Il limite TV vale per episodio.
export function duoPool(
  items: CatalogItem[],
  profile: NerdacoloUserContext,
  filter: DuoFilter,
): NerdacoloSessionState | null {
  const catalogPool = items.filter(
    (item) =>
      !filter.minutes ||
      (item.runtimeMin && item.runtimeMin > 0 && item.runtimeMin <= filter.minutes),
  );
  const sessionState = initialNerdacoloState({
    mode: filter.mode,
    catalogPool,
    userProfile: profile,
  });
  if (!sessionState.candidates.length) return null;
  const session =
    filter.mood === "any"
      ? sessionState
      : answerQuestion(sessionState, "mood-night", filter.mood).updatedSessionState;
  const recent = new Set(session.recentPicks);
  session.candidates.sort(
    (a, b) => Number(recent.has(a.mediaKey)) - Number(recent.has(b.mediaKey)),
  );
  return session;
}

export function duoCards(session: NerdacoloSessionState, demo = false, count = 5): DuoCard[] {
  return session.candidates
    .filter((c) => demo || c.where?.length)
    .slice(0, count)
    .map((c) => ({
      key: c.mediaKey,
      title: c.title,
      year: c.releaseYear,
      minutes: c.runtimeMinutes ?? c.episodeRuntime,
      overview: c.overview.slice(0, 420),
      image: c.posterPath || c.backdropPath,
      services: demo ? [] : c.where!.slice(0, 5),
    }));
}

// Stesso criterio di duo_matches sul server. La demo non contatta l'API.
export function offlineMatches(host: number[], guest: number[]) {
  return host
    .map((_, i) => i)
    .filter((i) => host[i] && guest[i])
    .sort((a, b) => host[b] + guest[b] - (host[a] + guest[a]))
    .slice(0, 3);
}

export function whatsappInvite(message: string, url: string) {
  return "https://wa.me/?text=" + encodeURIComponent(message + "\n" + url);
}
