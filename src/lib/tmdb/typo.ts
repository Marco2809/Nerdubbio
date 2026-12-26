/** Titoli scritti male: TMDB non corregge i refusi, quindi si cerca con pezzi della frase
 *  e si tengono solo i titoli noti che le somigliano davvero. */

export const KNOWN_TITLE_VOTES = 50;

export const plainTitle = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** La frase senza una parola alla volta, poi accorciata dal fondo. */
export function typoQueries(query: string): string[] {
  const q = plainTitle(query);
  const words = q.split(" ");
  const pieces =
    words.length > 1 && words.length <= 6
      ? words.map((_, i) => words.filter((_, j) => j !== i).join(" "))
      : [];
  for (const share of [0.8, 0.6, 0.45])
    pieces.push(q.slice(0, Math.round(q.length * share)).trim());
  return [...new Set(pieces)].filter((p) => p.length >= 3 && p !== q);
}

/** Lettere da cambiare, togliere, aggiungere o scambiare per passare da una scritta all'altra. */
export function typoDistance(a: string, b: string): number {
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      row[j] = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        row[j] = Math.min(row[j]!, before[j - 2]! + 1);
    }
    before = last;
    last = row;
  }
  return last[b.length]!;
}

/** Quanto il titolo è lontano da ciò che è stato scritto; null se non gli somiglia.
 *  Vale anche solo l'inizio: «gomora» per «Gomorra - La serie». */
export function titleTypo(query: string, titles: (string | undefined)[]): number | null {
  const q = plainTitle(query);
  if (q.length < 4) return null;
  const words = q.split(" ").length;
  const near = titles.filter(Boolean).flatMap((title) => {
    const full = plainTitle(title!);
    return [full, full.split(" ").slice(0, words).join(" ")].map((t) => typoDistance(q, t));
  });
  const best = Math.min(...near);
  return best <= Math.max(1, Math.floor(q.length / 5)) ? best : null;
}
