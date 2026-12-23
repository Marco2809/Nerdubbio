// La collezione: ogni serie finita è una carta. La finitura dice perché è speciale.
import type { UserMediaEntry } from "@/lib/user-store";

/** oro: preferita o voto 10. lampo: divorata, almeno 8 episodi in tre giorni. */
export type CardFinish = "oro" | "lampo" | "base";

export interface CollectionCard {
  id: string;
  title: string;
  posterUrl: string | null;
  finish: CardFinish;
  favorite: boolean;
  rating: number | null;
  episodes: number;
  /** I giorni più intensi, solo con date affidabili. */
  binge: { episodes: number; days: number } | null;
  /** Primo e ultimo episodio (AAAA-MM-GG): null se le date vengono da un import. */
  from: string | null;
  to: string | null;
}

const BINGE = 8;
const DAY = 86_400_000;

const count = <K>(keys: K[]) => {
  const out = new Map<K, number>();
  for (const k of keys) out.set(k, (out.get(k) ?? 0) + 1);
  return out;
};

/**
 * Import e «segna tutta la stagione» scrivono molti episodi con la stessa data: più di 3 nello
 * stesso secondo o più di 30 nello stesso giorno non sono visioni di quel giorno. È la stessa
 * regola di library_fetch_year.
 */
export function collectionCards(media: Record<string, UserMediaEntry>): CollectionCard[] {
  const all = Object.values(media);
  const dates = all.flatMap((m) => Object.values(m.episodeDates ?? {}));
  const seconds = count(dates.map((d) => d.slice(0, 19)));
  const days = count(dates.map((d) => d.slice(0, 10)));
  const reliable = (d: string) =>
    seconds.get(d.slice(0, 19))! <= 3 && days.get(d.slice(0, 10))! <= 30;

  const cards = all
    .filter((m) => m.status === "completed" && m.id.startsWith("tv-") && m.title)
    .map((m) => {
      const own = Object.values(m.episodeDates ?? {});
      const good = own.filter(reliable).map((d) => d.slice(0, 10));
      const byDay = count(good);
      let binge: CollectionCard["binge"] = null;
      for (const [day, n] of byDay) {
        const next = [1, 2].map(
          (i) => byDay.get(new Date(Date.parse(day) + i * DAY).toISOString().slice(0, 10)) ?? 0,
        );
        const episodes = n + next[0]! + next[1]!;
        if (episodes >= BINGE && episodes > (binge?.episodes ?? 0))
          binge = { episodes, days: next[1] ? 3 : next[0] ? 2 : 1 };
      }
      const complete = good.length > 0 && good.length === own.length;
      good.sort();
      const top = !!m.favorite || (m.rating ?? 0) >= 10;
      return {
        card: {
          id: m.id,
          title: m.title!,
          posterUrl: m.posterUrl ?? null,
          finish: top ? "oro" : binge ? "lampo" : "base",
          favorite: !!m.favorite,
          rating: m.rating ?? null,
          episodes: m.watchedEpisodes?.length ?? 0,
          binge,
          from: complete ? good[0]! : null,
          to: complete ? good[good.length - 1]! : null,
        } satisfies CollectionCard as CollectionCard,
        seen: m.lastWatchedAt ?? m.updatedAt ?? m.addedAt,
      };
    });
  const rank: Record<CardFinish, number> = { oro: 0, lampo: 1, base: 2 };
  cards.sort(
    (a, b) =>
      rank[a.card.finish] - rank[b.card.finish] || (b.seen > a.seen ? 1 : b.seen < a.seen ? -1 : 0),
  );
  return cards.map((c) => c.card);
}
