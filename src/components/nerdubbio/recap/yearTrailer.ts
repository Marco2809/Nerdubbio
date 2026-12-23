// «Il tuo anno»: il copione del trailer costruito dai numeri dell'utente, senza AI.
// I tempi (campo b) sono fissi perché la colonna sonora è una sola per tutti: quando un dato manca
// la scena si sostituisce con un'altra della stessa durata, non si toglie.
import type { YearItem, YearStats } from "@/lib/php/library-client";
import type { TrailerScene, TrailerScript } from "@/lib/php/recap-client";
import type { TranslateVars } from "@/lib/i18n";

export const YEAR_MUSIC = "/recap-music/trailer-anno.mp3";

/** Nome del file su TMDB; vuoto se l'immagine manca o viene da altrove. */
export const tmdbFile = (url: string | null) =>
  /^https:\/\/image\.tmdb\.org\/t\/p\/[^/]+\/([\w.-]+)$/.exec(url ?? "")?.[1] ?? "";

export function yearTrailer(
  y: YearStats,
  t: (key: string, vars?: TranslateVars) => string,
  bcp47: string,
): TrailerScript {
  const day = (index: number, options: Intl.DateTimeFormatOptions) =>
    new Date(y.year, 0, index + 1).toLocaleDateString(bcp47, options);
  const active = y.days.filter((n) => n > 0).length;
  const months = Array<number>(12).fill(0);
  y.days.forEach((n, i) => (months[new Date(y.year, 0, i + 1).getMonth()]! += n));
  const busiest = months.indexOf(Math.max(...months));
  const month = new Date(y.year, busiest, 1).toLocaleDateString(bcp47, { month: "long" });

  const queen = y.topShows[0]!;
  // Le serie più viste non ancora in scena: prendono il posto dei dati che mancano.
  const used = new Set([queen, y.record, y.binge, y.dropped, y.worst].map((s) => s?.mediaKey));
  const spare = y.topShows.filter((s) => !used.has(s.mediaKey));
  const faces: YearItem[] = [...y.topShows];
  const face = (item: YearItem, first: string, second?: string): TrailerScene => {
    faces.push(item);
    const r: TrailerScene["r"] = [[2.5, first]];
    if (second) r.push([4, second]);
    return { b: 7, volto: item.title, colpo: 1, r };
  };
  // Finite le serie di scorta restano due numeri: la serie dell'anno non si anticipa.
  const numbers = [
    { valore: y.films, testo: t("year.filmsLabel") },
    { valore: months[busiest]!, testo: t("year.monthLabel", { month }) },
  ].filter((n) => n.valore > 0);
  const stillThere = (): TrailerScene => {
    const numero = spare.length ? undefined : numbers.shift();
    if (numero) return { b: 7, colpo: 1, numero };
    const s = spare.shift() ?? queen;
    return face(s, t("year.loyal"), t("year.episodes", { n: s.episodes ?? 0 }));
  };

  const scene: TrailerScene[] = [
    {
      atto: 1,
      b: 8,
      foto: "locandina",
      f: [0.5, 0.4],
      z: [1.05, 1.25],
      sfuma: 1,
      r: [
        [1.5, t("year.intro1")],
        [4, t("year.intro2")],
      ],
    },
    {
      b: 6,
      colpo: 0,
      foto: "sfondo",
      f: [0.5, 0.4],
      z: [1.2, 1.05],
      titolo: [t("year.titleTop"), String(y.year)],
    },
    { atto: 1, b: 7, colpo: 0, numero: { valore: y.episodes, testo: t("year.episodesLabel") } },
    {
      b: 6,
      colpo: 0,
      numero: { valore: y.hoursEstimate, testo: t("year.hoursLabel") },
      r: [[3, t("year.hoursDays", { n: Math.round(y.hoursEstimate / 24) })]],
    },
    {
      b: 11,
      giorni: y.days,
      r: [
        [2, t("year.activeDays", { n: active })],
        [6, t("year.busiest", { month }), 1],
      ],
    },
    {
      atto: 1,
      ...(y.record
        ? face(
            y.record,
            day(y.record.day ?? 0, { day: "numeric", month: "long" }),
            t("year.recordDay", { n: y.record.episodes ?? 0 }),
          )
        : stillThere()),
    },
    y.binge
      ? face(
          y.binge,
          t("year.binge", { n: y.binge.episodes ?? 0 }),
          y.binge.days === 1
            ? t("year.bingeOneDay")
            : t("year.bingeDays", { n: y.binge.days ?? 3 }),
        )
      : stillThere(),
    {
      atto: 1,
      ...(y.dropped ? face(y.dropped, t("year.dropped1"), t("year.dropped2")) : stillThere()),
    },
    y.worst
      ? face(
          y.worst,
          t("year.worst"),
          t("year.worstVote", { v: (y.worst.rating ?? 0).toLocaleString(bcp47) }),
        )
      : stillThere(),
    {
      atto: 1,
      b: 6,
      nero: 1,
      r: [
        [0.5, t("year.queen1")],
        [2.5, t("year.queen2")],
      ],
    },
    { ...face(queen, t("year.together", { n: queen.episodes ?? 0 })), b: 8 },
    { b: 11, mazzo: y.topShows.map((s) => [s.title]), testata: t("year.deck") },
    { b: 7, coda: [t("year.end1"), t("year.end2")] },
  ];

  const backdrops = [...y.topShows, y.binge, y.record].map((s) => tmdbFile(s?.backdrop ?? null));
  const [locandina = "", sfondo = locandina] = [...new Set(backdrops.filter(Boolean))];
  return {
    battuta: 0.6,
    lingua: bcp47,
    copertine: 1,
    foto: { locandina, sfondo },
    volti: Object.fromEntries(faces.map((s) => [s.title, tmdbFile(s.poster)])),
    scene,
  };
}
