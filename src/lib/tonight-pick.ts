/** Il titolo scelto per stasera: resta su questo dispositivo per 24 ore. */
export type TonightPick = {
  key: string;
  type: "movie" | "tv";
  tmdbId: number;
  title: string;
  posterUrl: string | null;
  at: number;
};

const DAY = 86_400_000;
const storageKey = (userId: string) => `nb_tonight:${userId}`;

export function loadTonightPick(userId: string): TonightPick | null {
  try {
    const pick = JSON.parse(
      localStorage.getItem(storageKey(userId)) ?? "null",
    ) as TonightPick | null;
    return pick?.key && Date.now() - pick.at < DAY ? pick : null;
  } catch {
    return null;
  }
}

export function saveTonightPick(userId: string, pick: Omit<TonightPick, "at"> | null) {
  try {
    if (pick) {
      localStorage.setItem(storageKey(userId), JSON.stringify({ ...pick, at: Date.now() }));
    } else {
      localStorage.removeItem(storageKey(userId));
    }
  } catch {
    /* Memoria del dispositivo non disponibile: la scelta resta solo in libreria. */
  }
}
