import type { CatalogItem } from "@/lib/mock-catalog";
import type { LibraryState } from "@/lib/php/library-client";
import { tmdbDubbioCandidates, tmdbFirstSeasonStreaming } from "@/lib/tmdb/tmdb.functions";
import type { NerdacoloSessionState } from "./nerdacolo-types";
import type { DoubtMode, QuizAnswers, UserProfile } from "./engine";
import { serializePool } from "./tmdb-catalog";

export const DUBBIO_POOL_KEY = "nerdubbio:dubbio-pool:v1";
export const DUBBIO_SESSION_KEY = "nerdubbio:dubbio-session:v1";

export type DubbioSession = {
  mode: DoubtMode;
  answers: QuizAnswers;
};

export function saveDubbioSession(session: DubbioSession) {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.setItem(DUBBIO_SESSION_KEY, JSON.stringify(session));
}

export function loadDubbioSession(): DubbioSession | null {
  if (typeof sessionStorage === "undefined") return null;
  const raw = sessionStorage.getItem(DUBBIO_SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as DubbioSession;
  } catch {
    return null;
  }
}

export function clearDubbioSession() {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.removeItem(DUBBIO_SESSION_KEY);
}

export function buildDubbioProfile(state: LibraryState): UserProfile {
  const seenIds = Object.entries(state.media)
    .filter(([, m]) => m.status === "completed" || m.status === "dropped")
    .map(([k]) => k);

  // Le serie già in corso non si ripropongono: escluse dal pool, non boostate.
  const watchingIds = Object.entries(state.media)
    .filter(([, m]) => m.status === "watching")
    .map(([k]) => k);
  const watchlistIds = Object.entries(state.media)
    .filter(([, m]) => m.status !== "watching" && (m.favorite || m.status === "plan_to_watch"))
    .map(([k]) => k);

  const highlyRatedIds = Object.entries(state.media)
    .filter(([, m]) => (m.rating ?? 0) >= 7 || m.favorite)
    .sort(([, a], [, b]) => (b.rating ?? 8) - (a.rating ?? 8))
    .map(([k]) => k)
    .slice(0, 200);

  return {
    seenIds,
    dismissedIds: state.dismissed,
    favoriteGenres: state.favoriteGenres,
    moodProfile: state.moodProfile ?? undefined,
    watchlistIds,
    highlyRatedIds,
    watchingIds,
    platforms: state.platforms ?? [],
  };
}

export function saveDubbioPool(items: CatalogItem[]) {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.setItem(DUBBIO_POOL_KEY, JSON.stringify(serializePool(items)));
}

export function loadDubbioPool(): CatalogItem[] | null {
  if (typeof sessionStorage === "undefined") return null;
  const raw = sessionStorage.getItem(DUBBIO_POOL_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CatalogItem[];
  } catch {
    return null;
  }
}

export function clearDubbioPool() {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.removeItem(DUBBIO_POOL_KEY);
}

const MOOD_GENRES: Record<string, string[]> = {
  cozy: ["Comedy", "Animation"],
  laugh: ["Comedy"],
  mystery: ["Mystery", "Thriller", "Crime"],
  action: ["Action"],
  scare: ["Horror"],
  cry: ["Drama", "Romance"],
  weird: ["Sci-Fi", "Fantasy", "Mystery"],
};

export async function fetchDubbioPool(
  mode: DoubtMode,
  profile: UserProfile,
  mood?: string,
  locale?: string,
  seedKey?: string,
): Promise<CatalogItem[]> {
  const { items } = await tmdbDubbioCandidates({
    data: {
      mode,
      favoriteGenres: profile.favoriteGenres,
      mood,
      tasteSeeds: mood ? profile.tasteSeeds : undefined,
      dislikedIds: mood ? profile.dislikedIds : undefined,
      moodGenres: mood ? MOOD_GENRES[mood] : undefined,
      streamingOnly: !!mood,
      watchlistIds: profile.watchlistIds,
      highlyRatedIds: profile.highlyRatedIds,
      excludeIds: [
        ...(profile.seenIds ?? []),
        ...(profile.dismissedIds ?? []),
        ...(profile.watchingIds ?? []),
      ],
      platforms: profile.platforms?.length ? profile.platforms : undefined,
      seedKey,
      locale,
    },
  });

  if (!mood) saveDubbioPool(items);
  return items;
}

export async function verifyFirstSeasons(session: NerdacoloSessionState, count = 12): Promise<NerdacoloSessionState> {
  const series = session.candidates.filter(c => c.mediaType === "tv");
  if (!series.length) return session;

  const checked = new Map<number, string[]>();
  const ids = series.slice(0, count).map(c => c.tmdbId);
  const rows = await tmdbFirstSeasonStreaming({ data: ids });
  for (const { id, services } of rows) checked.set(id, services);
  const candidates = session.candidates.flatMap(c => {
    if (c.mediaType === "movie") return [c];
    const first = checked.get(c.tmdbId);
    const where = c.where?.filter(name => first?.includes(name));
    return where?.length ? [{ ...c, where }] : [];
  });
  return { ...session, candidates };
}
