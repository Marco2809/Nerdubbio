import type { Locale } from "@/lib/i18n";
import { ncTexts } from "./nerdacolo-texts";
import { tmdbGenreIds } from "./genre-map";
import type { CatalogItem } from "@/lib/mock-catalog";
import type {
  CommitmentLevel,
  ComplexityLevel,
  EmotionalLevel,
  MainstreamLevel,
  NerdacoloCandidate,
  NerdacoloTraits,
  NerdacoloUserContext,
  PaceLevel,
  TraitLevel,
} from "./nerdacolo-types";

/** Converte livelli enumerati in numeri per scoring/varianza. */
export function traitToNumber(
  key: keyof NerdacoloTraits,
  value: string | string[],
): number {
  if (key === "mood") {
    const moods = Array.isArray(value) ? value : [value];
    if (moods.some(m => ["dark", "sad", "thriller"].includes(m))) return -1;
    if (moods.some(m => ["funny", "cozy", "romantic"].includes(m))) return 1;
    return 0;
  }
  const map3: Record<string, number> = {
    none: -1,
    low: -0.5,
    medium: 0,
    high: 1,
    slow: -1,
    fast: 1,
    easy: -1,
    complex: 1,
    light: -1,
    heavy: 1,
    hidden_gem: -1,
    balanced: 0,
    mainstream: 1,
    short: -1,
    long: 1,
  };
  if (typeof value === "string") return map3[value] ?? 0;
  return 0;
}

function levelFromScore(score: number, labels: [string, string, string, string]): string {
  if (score <= 0) return labels[0];
  if (score <= 0.2) return labels[1];
  if (score <= 0.6) return labels[2];
  return labels[3];
}

/** Euristiche trait — sostituibili in futuro con AI/keywords TMDB. */
export function inferTraitsFromCatalog(item: CatalogItem): NerdacoloTraits {
  // Sempre segnali indipendenti dalla lingua: generi canonici, trama inglese,
  // keyword TMDB. Con i nomi tradotti "Azione" non era mai "action".
  const g = (item.genreKeys ?? item.genres).map(x => x.toLowerCase());
  const text = `${item.overviewEn || item.overview} ${(item.keywords ?? []).join(" ")}`.toLowerCase();
  const moods = item.moods;

  const has = (...keys: string[]) => g.some(x => keys.some(k => x.includes(k)));
  const moodHit = (...keys: string[]) => moods.some(m => keys.includes(m));

  let violence = 0;
  if (has("horror", "crime", "war")) violence += 0.8;
  if (has("action")) violence += 0.4;
  if (moodHit("dark", "action", "thriller")) violence += 0.3;
  if (/\b(blood\w*|killers?|murder\w*|war|brutal|violent|gore|massacre)\b/.test(text)) violence += 0.4;

  // TMDB non ha il genere Horror per le serie: lì contano le keyword.
  let horror = has("horror") ? 1 : 0;
  // Le keyword sono forti; la trama pesa poco: "demoni" e "fantasmi" compaiono
  // anche nel Signore degli Anelli, che non è un horror.
  const kw = (item.keywords ?? []).join(" | ");
  const tone = (words: RegExp) => (item.keywords ?? []).filter(k => words.test(k)).length;
  if (/\b(horror|slasher|zombie|haunted house|haunting|exorcism)\b/.test(kw)) horror += 0.8;
  else if (/\b(haunted|ghosts?|demons?|slasher|zombies?)\b/.test(text)) horror += 0.3;

  let comedy = has("comedy", "commedia") ? 0.8 : 0;
  if (moodHit("funny", "cozy")) comedy += 0.5;
  if (/\b(funny|hilarious|parody|sitcom|satire)\b/.test(text)) comedy += 0.3;
  if (tone(/^(hilarious|amused|witty|playful|lighthearted|slapstick comedy|romcom)$/)) comedy += 0.4;
  // Parasite è "Commedia" per TMDB, ma non è una serata leggera.
  if (has("thriller", "horror", "war", "crime")) comedy -= 0.7;

  let romance = has("romance", "romantic") ? 0.8 : 0;
  if (moodHit("romantic")) romance += 0.5;

  let mystery = has("mystery", "mistero", "thriller") ? 0.6 : 0;
  if (moodHit("mind-bending", "thriller")) mystery += 0.5;
  if (/\b(mystery|plot twist|conspiracy|detective|whodunit)\b/.test(text)) mystery += 0.3;

  let pace: PaceLevel = "medium";
  if (moodHit("fast-paced", "action")) pace = "fast";
  else if (moodHit("slow-burn", "cozy")) pace = "slow";

  let complexity: ComplexityLevel = "medium";
  const twisted = tone(/^(complex|complicated|philosophical|nonlinear timeline|time loop|surrealism|unreliable narrator|plot twist|psychological drama)$/);
  if (moodHit("mind-bending") || twisted) complexity = "complex";
  else if (moodHit("cozy", "funny") && !moodHit("mind-bending")) complexity = "easy";

  // "Commuove" non è "cupo": una storia di zombie è dark, ma non fa piangere nessuno.
  const tears = tone(/tearjerker|heartbreak|grief|mourning|terminal illness|cancer|traged|tragic|melanchol|loss of |death of |suicide|dying|unrequited|holocaust|compassionate|depression|orphan/);
  let sorrow = Math.min(tears, 3) * 0.45 + (has("drama") ? 0.35 : 0) + (has("romance", "war", "history") ? 0.15 : 0);
  if (has("comedy")) sorrow -= 0.4;
  if (has("action", "horror", "animation")) sorrow -= 0.3;
  let emotional: EmotionalLevel = "medium";
  if (sorrow >= 0.7) emotional = "heavy";
  else if (sorrow <= 0 && comedy > 0.2) emotional = "light";

  const runtime = item.runtimeMin ?? (item.type === "movie" ? 110 : 45);
  const seasons = item.seasons ?? (item.type === "tv" ? 2 : 0);

  let bingeability: "low" | "medium" | "high" = "medium";
  if (item.type === "tv") {
    if (moodHit("binge") || seasons >= 3) bingeability = "high";
    else if (seasons <= 1 || runtime > 55) bingeability = "low";
  } else {
    bingeability = "low";
  }

  let commitment: CommitmentLevel = "medium";
  if (item.type === "movie") {
    if (runtime <= 100) commitment = "short";
    else if (runtime >= 150) commitment = "long";
  } else {
    if (seasons <= 1 || (seasons === 2 && runtime <= 45)) commitment = "short";
    else if (seasons >= 5) commitment = "long";
  }

  // Quanto è conosciuto: i voti ricevuti misurano la fama meglio della
  // popolarità TMDB, che su questa scala rendeva "chicca" anche Interstellar.
  let mainstream: MainstreamLevel = "balanced";
  if (item.voteCount != null) {
    const [gem, famous] = item.type === "movie" ? [800, 6000] : [200, 1500];
    if (item.voteCount >= famous || moodHit("iconic")) mainstream = "mainstream";
    else if (item.voteCount < gem) mainstream = "hidden_gem";
  } else if (item.popularity >= 85 || moodHit("iconic")) mainstream = "mainstream";
  else if (item.popularity <= 45 || moodHit("hidden-gem")) mainstream = "hidden_gem";

  let comfort: "low" | "medium" | "high" = "medium";
  if (moodHit("cozy", "funny", "iconic")) comfort = "high";
  else if (moodHit("mind-bending", "dark") && complexity === "complex") comfort = "low";

  let spectacle: TraitLevel = "medium";
  if (has("action", "sci-fi", "fantasy", "avventura") || moodHit("epic", "sci-fi", "fantasy")) {
    spectacle = "high";
  } else if (has("comedy", "romance", "drama") && !has("action")) {
    spectacle = "low";
  }

  const moodTags = [...new Set([
    ...moods,
    ...(comedy > 0.5 ? ["funny"] : []),
    ...(mystery > 0.5 ? ["mystery"] : []),
    ...(emotional === "heavy" ? ["sad"] : []),
    ...(pace === "fast" ? ["action"] : []),
    ...(has("sci-fi") ? ["sci-fi"] : []),
    ...(has("fantasy") ? ["fantasy"] : []),
  ])];

  return {
    mood: moodTags,
    pace,
    complexity,
    emotionalImpact: emotional,
    violenceLevel: levelFromScore(violence, ["none", "low", "medium", "high"]) as TraitLevel,
    comedyLevel: levelFromScore(comedy, ["none", "low", "medium", "high"]) as TraitLevel,
    romanceLevel: levelFromScore(romance, ["none", "low", "medium", "high"]) as TraitLevel,
    mysteryLevel: levelFromScore(mystery, ["none", "low", "medium", "high"]) as TraitLevel,
    horrorLevel: levelFromScore(horror, ["none", "low", "medium", "high"]) as TraitLevel,
    bingeability,
    comfortLevel: comfort,
    mainstreamLevel: mainstream,
    visualSpectacle: spectacle,
    subtitleEffort: "medium",
    commitment,
  };
}

/** Voto TMDB pesato sui voti ricevuti: un 9.7 con 30 voti non vale un 8.5 con 20.000. */
function weightedRating(item: CatalogItem): number {
  if (item.voteCount == null) return item.rating;
  const prior = 200;
  return (item.voteCount * item.rating + prior * 6.8) / (item.voteCount + prior);
}

export function catalogToCandidate(
  item: CatalogItem,
  profile: NerdacoloUserContext,
): NerdacoloCandidate {
  const traits = inferTraitsFromCatalog(item);
  const mediaKey = `${item.type}-${item.tmdb_id}`;
  const reasons: string[] = [];
  const penalties: string[] = [];
  let score = 50;

  // Confronto per ID: i preferiti sono salvati in inglese, i titoli arrivano
  // tradotti, quindi per nome in italiano non combaciavano mai.
  const favIds = new Set(tmdbGenreIds(profile.favoriteGenres, item.type));
  const genreOverlap = item.genreIds
    ? item.genreIds.filter(id => favIds.has(id)).length
    : item.genres.filter(g => profile.favoriteGenres.includes(g)).length;
  if (genreOverlap > 0) {
    // Tetto: i gusti orientano, ma devono decidere le risposte di stasera.
    score += Math.min(genreOverlap, 2) * 5;
    reasons.push("generi che ami");
  }

  if (profile.watchlistIds.includes(mediaKey) || profile.watchlistIds.includes(item.id)) {
    score += 14;
    reasons.push("in watchlist");
  }

  if (item.affinity != null) {
    // Quanti dei titoli che hai visto portano qui: è il segnale più forte che abbiamo.
    score += item.affinity * 24;
    if (item.becauseOf) reasons.push("parente di un titolo amato");
  } else if (item.becauseOf) {
    score += 14;
    reasons.push("parente di un titolo amato");
  }

  const rating = weightedRating(item);
  score += Math.max(-12, Math.min(10, (rating - 6.8) * 8));
  if (rating >= 7.5) reasons.push(`TMDB ${item.rating.toFixed(1)}`);
  else if (rating < 6.5) penalties.push("voto TMDB basso");
  // Chi guarda quasi solo cose recenti non vuole un film del '74, a meno che sia in lista.
  if (item.year && item.year < (profile.eraFrom?.[item.type] ?? 0)) score -= 22;
  // Un voto altissimo con quattro gatti non è un voto.
  if (item.voteCount != null && item.voteCount < 50) score -= 10;

  if (profile.moodProfile.length) {
    const moodMatch = traits.mood.some(m =>
      profile.moodProfile.some(p => m.includes(p) || p.includes(m.slice(0, 4))),
    );
    if (moodMatch) {
      score += 8;
      reasons.push("coerente col profilo");
    }
  }

  if ((item.overviewEn || item.overview || "").length < 20) {
    score -= 8;
    penalties.push("poche info");
  }

  return {
    tmdbId: item.tmdb_id,
    mediaType: item.type,
    title: item.title,
    overview: item.overview,
    genres: item.genres,
    keywords: item.keywords ?? [],
    genreKeys: item.genreKeys,
    where: item.where,
    becauseOf: item.becauseOf,
    links: item.links,
    numberOfEpisodes: item.episodes,
    runtimeMinutes: item.type === "movie" && item.runtimeMin ? item.runtimeMin : undefined,
    episodeRuntime: item.type === "tv" && item.runtimeMin ? item.runtimeMin : undefined,
    numberOfSeasons: item.seasons,
    releaseYear: item.year,
    popularity: item.popularity,
    tmdbRating: item.rating,
    originalLanguage: "en",
    posterPath: item.posterUrl,
    backdropPath: item.backdropUrl,
    traits,
    score: Math.max(0, Math.min(100, Math.round(score))),
    reasons,
    penalties,
    mediaKey,
  };
}

export function commitmentLabel(c: NerdacoloCandidate, lang?: Locale): string {
  const T = ncTexts(lang).commitment;
  if (c.mediaType === "movie") {
    const m = c.runtimeMinutes;
    if (!m) return "—";
    if (m <= 95) return T.movie(m);
    if (m <= 130) return T.movieLong(m);
    return T.movieEpic(m);
  }
  const eps = c.episodeRuntime;
  const s = c.numberOfSeasons;
  if (!eps || !s) return "—";
  if (s <= 1) return T.mini(eps);
  if (s <= 3) return T.seasons(s, eps);
  return T.long(s);
}

export function moodLabelFromTraits(traits: NerdacoloTraits, lang?: Locale): string {
  const T = ncTexts(lang).mood;
  if (traits.comedyLevel === "high") return T.comedy;
  if (traits.horrorLevel === "high" || traits.violenceLevel === "high") return T.dark;
  if (traits.mysteryLevel === "high") return T.mystery;
  if (traits.emotionalImpact === "heavy") return T.emotional;
  if (traits.pace === "fast") return T.fast;
  if (traits.pace === "slow") return T.slow;
  return T.balanced;
}

export const LEVEL_ORDER: Record<string, number> = {
  none: 0,
  low: 1,
  medium: 2,
  high: 3,
  slow: 0,
  fast: 3,
  easy: 0,
  complex: 3,
  light: 0,
  heavy: 3,
  hidden_gem: 0,
  balanced: 1,
  mainstream: 2,
  short: 0,
  long: 3,
};

export function levelAtMost(actual: string, max: string): boolean {
  return (LEVEL_ORDER[actual] ?? 1) <= (LEVEL_ORDER[max] ?? 3);
}

export function levelAtLeast(actual: string, min: string): boolean {
  return (LEVEL_ORDER[actual] ?? 1) >= (LEVEL_ORDER[min] ?? 0);
}
