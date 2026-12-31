import type { Locale } from '@/lib/i18n';
import { setApiLocale } from '@/lib/php/api-errors';
import { api } from '@/lib/php/client';
import type { MediaMeta, UserMediaEntry, UserStatus } from '@/lib/user-store';
import type { TvTimePendingItem } from '@/lib/tvtime-import';
import type { NerdacoloFeedbackBias } from '@/lib/recommendation/nerdacolo-types';

function syncApiLocale(state: LibraryState): LibraryState {
  if (state.language) setApiLocale(state.language);
  return state;
}

export interface LibraryState {
  xp: number;
  level: number;
  streak: number;
  lastActiveDay?: string;
  media: Record<string, UserMediaEntry>;
  dismissed: string[];
  achievements: string[];
  onboardingDone: boolean;
  language: Locale;
  favoriteGenres: string[];
  moodProfile?: string[];
  platforms?: string[];
  upcomingFilters: {
    newSeries: boolean;
    seasonPremieres: boolean;
    includeMovies: boolean;
  };
  localMigrated: boolean;
  importPending: TvTimePendingItem[];
  /** Gusti imparati dal Nerdacolo (feedback), sincronizzati tra dispositivi. */
  nerdacoloBias?: NerdacoloFeedbackBias | null;
}

/** Risposta leggera del toggle episodio: solo la serie toccata + stat. */
export interface LibraryEpisodePatch {
  patch: true;
  mediaKey: string;
  entry: UserMediaEntry | null;
  xp: number;
  level: number;
  streak: number;
  lastActiveDay?: string;
}

export const libraryApi = {
  get(): Promise<LibraryState> {
    return api<LibraryState>('/api/library.php?action=get').then(syncApiLocale);
  },

  patchSettings(patch: Partial<LibraryState>): Promise<LibraryState> {
    return api<LibraryState>('/api/library.php?action=patch_settings', 'PATCH', patch).then(syncApiLocale);
  },

  addToList(id: string, status: UserStatus, meta?: MediaMeta): Promise<LibraryEpisodePatch> {
    return api<LibraryEpisodePatch>('/api/library.php?action=add_to_list', 'POST', { id, status, meta });
  },

  setStatus(id: string, status: UserStatus, meta?: MediaMeta): Promise<LibraryEpisodePatch> {
    return api<LibraryEpisodePatch>('/api/library.php?action=set_status', 'POST', { id, status, meta });
  },

  setFavorite(id: string, favorite: boolean, meta?: MediaMeta): Promise<LibraryEpisodePatch> {
    return api<LibraryEpisodePatch>('/api/library.php?action=set_favorite', 'POST', { id, favorite, meta });
  },

  removeFromList(id: string): Promise<LibraryEpisodePatch> {
    return api<LibraryEpisodePatch>('/api/library.php?action=remove_from_list', 'POST', { id });
  },

  dismiss(id: string): Promise<LibraryState> {
    return api<LibraryState>('/api/library.php?action=dismiss', 'POST', { id });
  },

  toggleEpisode(
    id: string,
    season: number,
    episode: number,
    episodesPerSeason: number,
    totalSeasons: number,
    meta?: MediaMeta,
    opts?: { unwatch?: boolean },
  ): Promise<LibraryEpisodePatch> {
    return api<LibraryEpisodePatch>('/api/library.php?action=toggle_episode', 'POST', {
      id,
      season,
      episode,
      episodesPerSeason,
      totalSeasons,
      meta,
      unwatch: opts?.unwatch ?? false,
    });
  },

  logMovieWatch(id: string, meta?: MediaMeta): Promise<LibraryEpisodePatch> {
    return api<LibraryEpisodePatch>('/api/library.php?action=log_movie_watch', 'POST', { id, meta });
  },

  markAllSeriesWatched(
    id: string,
    seasons: { seasonNumber: number; episodes: number[] }[],
    opts: { meta?: MediaMeta; complete?: boolean } = {},
  ): Promise<LibraryEpisodePatch> {
    return api<LibraryEpisodePatch>('/api/library.php?action=mark_all_watched', 'POST', {
      id,
      seasons,
      meta: opts.meta,
      complete: opts.complete ?? true,
    });
  },

  /** Toglie una visione a tutti gli episodi indicati di una stagione, in una volta. */
  unwatchEpisodes(
    id: string,
    season: number,
    episodes: number[],
    episodesPerSeason: number,
  ): Promise<LibraryEpisodePatch> {
    return api<LibraryEpisodePatch>('/api/library.php?action=unwatch_episodes', 'POST', {
      id,
      season,
      episodes,
      episodesPerSeason,
    });
  },

  clearWatchedEpisodes(id: string, restoreStatus?: UserStatus): Promise<LibraryEpisodePatch> {
    return api<LibraryEpisodePatch>('/api/library.php?action=clear_watched', 'POST', {
      id,
      restoreStatus,
    });
  },

  setRating(id: string, rating: number | undefined): Promise<LibraryEpisodePatch> {
    return api<LibraryEpisodePatch>('/api/library.php?action=set_rating', 'POST', { id, rating });
  },

  setNotes(id: string, notes: string): Promise<LibraryEpisodePatch> {
    return api<LibraryEpisodePatch>('/api/library.php?action=set_notes', 'POST', { id, notes });
  },

  setReaction(id: string, season: number, episode: number, emoji: string | null): Promise<LibraryEpisodePatch> {
    return api<LibraryEpisodePatch>('/api/library.php?action=set_reaction', 'POST', {
      id,
      season,
      episode,
      emoji,
    });
  },

  bulkImport(
    entries: UserMediaEntry[],
    importPending?: TvTimePendingItem[],
    opts?: { withXp?: boolean; replaceEpisodes?: boolean; mergeImport?: boolean },
  ): Promise<LibraryState> {
    return api<LibraryState>('/api/library.php?action=bulk_import', 'POST', {
      entries,
      importPending,
      withXp: opts?.withXp,
      replaceEpisodes: opts?.replaceEpisodes,
      mergeImport: opts?.mergeImport,
    });
  },

  /** Rimuove le serie fantasma di un vecchio import TV Time (match sbagliati mai toccati dopo). */
  repairCleanup(keepIds: string[]): Promise<LibraryState & { repairRemoved?: number }> {
    return api<LibraryState & { repairRemoved?: number }>(
      '/api/library.php?action=repair_cleanup',
      'POST',
      { keepIds },
    );
  },

  importLocal(localState: LibraryState): Promise<LibraryState> {
    return api<LibraryState>('/api/library.php?action=import_local', 'POST', localState);
  },

  skipLocalMigration(): Promise<LibraryState> {
    return api<LibraryState>('/api/library.php?action=skip_local_migration', 'POST', {});
  },

  getWatchStats(): Promise<WatchStats> {
    return api<WatchStats>('/api/library.php?action=watch_stats');
  },
};

export interface WatchStats {
  totalEpisodes: number;
  hoursEstimate: number;
  byMonth: { month: string; episodes: number }[];
  topShows: { title: string; mediaKey: string; episodes: number }[];
  /** «Il tuo anno»: null se ci sono troppo poche visioni con una data affidabile. */
  year: YearStats | null;
}

export interface YearItem {
  mediaKey: string;
  title: string;
  poster: string | null;
  backdrop: string | null;
  episodes?: number;
  /** Giorni di fila in cui è stata vista. */
  days?: number;
  /** Giorno dell'anno, da 0. */
  day?: number;
  rating?: number;
}

/** Solo episodi segnati man mano: import e stagioni segnate in blocco restano fuori. */
export interface YearStats {
  year: number;
  episodes: number;
  films: number;
  hoursEstimate: number;
  /** Puntate viste ogni giorno, dal 1° gennaio. */
  days: number[];
  topShows: YearItem[];
  record: YearItem | null;
  binge: YearItem | null;
  dropped: YearItem | null;
  worst: YearItem | null;
}

export const LIBRARY_QUERY_KEY = ['user-library'] as const;
