/**
 * Nerdacolo Engine — motore di raccomandazione stile Akinator per film/serie.
 *
 * Architettura pensata per MVP euristico; i punti marcati con `AI:` possono
 * essere sostituiti in futuro con inferenza LLM su overview/keywords TMDB.
 */
import type { CatalogItem } from "@/lib/mock-catalog";
import { CATALOG } from "@/lib/mock-catalog";
import type { LibraryState } from "@/lib/php/library-client";
import { normalizeLocale, type Locale } from "@/lib/i18n";
import { ncTexts, localizedPenalty } from "./nerdacolo-texts";
import {
  questionById,
  questionsForMode,
} from "./nerdacolo-questions";
import {
  catalogToCandidate,
  commitmentLabel,
  levelAtLeast,
  levelAtMost,
  moodLabelFromTraits,
  traitToNumber,
} from "./nerdacolo-traits";
import type {
  NerdacoloAnswer,
  NerdacoloAnswerResult,
  NerdacoloCandidate,
  NerdacoloFinalResult,
  NerdacoloMode,
  NerdacoloQuestion,
  NerdacoloSessionState,
  NerdacoloStartParams,
  NerdacoloStartResult,
  NerdacoloTraits,
  NerdacoloUserContext,
  ScoringEffects,
} from "./nerdacolo-types";
import type { NerdacoloFeedbackBias } from "./nerdacolo-types";
import {
  CONFIDENCE_STOP,
  ELIMINATION_THRESHOLD,
  MAX_QUESTIONS,
  MIN_CANDIDATES,
  MIN_QUESTIONS,
  SCORE_GAP_STOP,
} from "./nerdacolo-types";

function randomId(): string {
  return `nc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function pickOracleLine(lang: Locale, extra?: string): string {
  if (extra) return extra;
  const lines = ncTexts(lang).oracleLines;
  return lines[Math.floor(Math.random() * lines.length)]!;
}

const SEEDS_PER_TYPE = 30;
const RECENT_MS = 180 * 24 * 60 * 60 * 1000;

/**
 * Da quali titoli visti si capiscono i gusti. Quasi nessuno vota, quindi conta anche
 * cosa si è rivisto, finito o guardato da poco; il resto è un campione che cambia a
 * ogni partita, così la stessa libreria non porta sempre allo stesso titolo.
 */
function tasteSeeds(state: LibraryState): NonNullable<NerdacoloUserContext["tasteSeeds"]> {
  const seeds = Object.entries(state.media).flatMap(([key, m]) => {
    if (!m.title || m.status === "plan_to_watch" || m.status === "dropped") return [];
    if (!m.favorite && m.rating != null && m.rating < 6.5) return [];
    const episodes = m.watchedEpisodes?.length ?? 0;
    if (key.startsWith("tv-") && m.status !== "completed" && !m.favorite && !m.rating && episodes < 6) return [];
    let weight = 1;
    if (m.favorite || (m.rating ?? 0) >= 7.5) weight = 3;
    else if ((m.watchCount ?? 0) >= 2) weight = 2.5;
    else if (m.lastWatchedAt && Date.now() - Date.parse(m.lastWatchedAt) < RECENT_MS) weight = 1.5;
    else if (episodes >= 40) weight = 1.3;
    return [{ key, title: m.title, weight, order: weight + Math.random() }];
  }).sort((a, b) => b.order - a.order);
  return ["movie-", "tv-"].flatMap(type => {
    const own = seeds.filter(s => s.key.startsWith(type));
    // Due terzi dal segnale più forte, un terzo a sorpresa dal resto della libreria.
    const strong = own.slice(0, (SEEDS_PER_TYPE * 2) / 3);
    const others = own.slice(strong.length).sort(() => Math.random() - 0.5).slice(0, SEEDS_PER_TYPE - strong.length);
    return [...strong, ...others].map(({ key, title, weight }) => ({ key, title, weight }));
  });
}

/** Nove titoli visti su dieci sono di quest'anno o più recenti. Con pochi titoli non si sa. */
function eraFrom(state: LibraryState, type: string): number | undefined {
  const years = Object.entries(state.media)
    .flatMap(([key, m]) => (key.startsWith(type) && m.year && m.status !== "plan_to_watch" ? [m.year] : []))
    .sort((a, b) => a - b);
  return years.length >= 30 ? years[Math.floor(years.length / 10)] : undefined;
}

/** Costruisce contesto utente dalla libreria Nerdubbio. */
export function buildNerdacoloUserContext(
  state: LibraryState,
  userId?: string,
): NerdacoloUserContext {
  const seenIds = Object.entries(state.media)
    .filter(([, m]) => m.status === "completed" || m.status === "dropped")
    .map(([k]) => k);

  // Le serie che stai già guardando NON sono "watchlist": proporle come cosa
  // guardare stasera è inutile (lo sai già). Le escludiamo dal pool.
  const watchingIds = Object.entries(state.media)
    .filter(([, m]) => m.status === "watching" || m.status === "paused")
    .map(([k]) => k);
  const watchlistIds = Object.entries(state.media)
    .filter(([, m]) => m.status !== "watching" && (m.favorite || m.status === "plan_to_watch"))
    .map(([k]) => k);

  // Titoli amati: voto alto o cuore, i migliori per primi. Da qui partono i
  // "parenti" su TMDB, quindi soglia e ordine contano.
  const highlyRated = Object.entries(state.media)
    .filter(([, m]) => (m.rating ?? 0) >= 7 || m.favorite)
    .sort(([, a], [, b]) => (b.rating ?? 8) - (a.rating ?? 8));
  const highlyRatedIds = highlyRated.map(([k]) => k).slice(0, 200);
  const highlyRatedTitles = highlyRated
    .map(([, m]) => m.title)
    .filter((t): t is string => !!t)
    .slice(0, 6);

  return {
    userId,
    tasteSeeds: tasteSeeds(state),
    dislikedIds: [
      ...state.dismissed,
      ...Object.entries(state.media).filter(([, m]) => m.status === "dropped" || (!m.favorite && m.rating != null && m.rating < 6.5)).map(([k]) => k),
    ],
    eraFrom: { movie: eraFrom(state, "movie-"), tv: eraFrom(state, "tv-") },
    seenIds,
    dismissedIds: state.dismissed,
    watchlistIds,
    watchingIds,
    platforms: state.platforms ?? [],
    favoriteGenres: state.favoriteGenres,
    excludedGenres: [],
    moodProfile: state.moodProfile ?? [],
    highlyRatedIds,
    highlyRatedTitles,
    language: normalizeLocale(state.language),
    country: "IT",
  };
}

// ============================================================
// Feedback bias persistente — il feedback post-risultato pesa
// sulle sessioni future (spec: "il feedback deve aggiornare pesi futuri").
// ============================================================

const FEEDBACK_BIAS_KEY = "nerdubbio:nerdacolo-feedback-bias:v1";
const EMPTY_BIAS: NerdacoloFeedbackBias = { lighter: 0, heavier: 0, shorter: 0, action: 0, niche: 0 };

export function loadFeedbackBias(): NerdacoloFeedbackBias {
  if (typeof localStorage === "undefined") return { ...EMPTY_BIAS };
  try {
    const raw = localStorage.getItem(FEEDBACK_BIAS_KEY);
    return raw ? { ...EMPTY_BIAS, ...(JSON.parse(raw) as Partial<NerdacoloFeedbackBias>) } : { ...EMPTY_BIAS };
  } catch {
    return { ...EMPTY_BIAS };
  }
}

/** Registra feedback dell'utente sul risultato. "perfect" fa decadere i bias. */
export function recordNerdacoloFeedback(
  kind: keyof NerdacoloFeedbackBias | "perfect",
): NerdacoloFeedbackBias {
  const bias = loadFeedbackBias();
  if (kind === "perfect") {
    for (const k of Object.keys(bias) as (keyof NerdacoloFeedbackBias)[]) {
      bias[k] = Math.max(0, bias[k] - 1);
    }
  } else {
    bias[kind] = Math.min(3, bias[kind] + 1);
  }
  if (typeof localStorage !== "undefined") localStorage.setItem(FEEDBACK_BIAS_KEY, JSON.stringify(bias));
  // Il chiamante lo salva anche sull'account (sincronizzato tra dispositivi).
  return bias;
}

/**
 * Allinea il bias del dispositivo con quello dell'account: se l'account ne ha
 * uno vince lui. Se l'account è vuoto ma il dispositivo ha già imparato
 * qualcosa (prima della sincronizzazione), lo restituisce da caricare.
 */
export function reconcileFeedbackBias(
  server: NerdacoloFeedbackBias | null | undefined,
): NerdacoloFeedbackBias | null {
  if (typeof localStorage === "undefined") return null;
  if (server) {
    localStorage.setItem(FEEDBACK_BIAS_KEY, JSON.stringify({ ...EMPTY_BIAS, ...server }));
    return null;
  }
  const local = loadFeedbackBias();
  return Object.values(local).some(v => v > 0) ? local : null;
}

/** Applica il bias accumulato allo score iniziale dei candidati (effetto soft, max ±9). */
function applyFeedbackBias(c: NerdacoloCandidate, bias: NerdacoloFeedbackBias): number {
  let delta = 0;
  if (bias.lighter) {
    delta += traitToNumber("comedyLevel", c.traits.comedyLevel) * bias.lighter * 2;
    if (c.traits.emotionalImpact === "heavy") delta -= bias.lighter * 3;
    if (c.traits.horrorLevel === "high") delta -= bias.lighter * 3;
  }
  if (bias.heavier) {
    if (c.traits.emotionalImpact === "heavy") delta += bias.heavier * 3;
    if (c.traits.comedyLevel === "high") delta -= bias.heavier * 2;
  }
  if (bias.shorter) {
    if (c.traits.commitment === "short") delta += bias.shorter * 3;
    if (c.traits.commitment === "long") delta -= bias.shorter * 3;
  }
  if (bias.action) {
    if (c.traits.pace === "fast") delta += bias.action * 2;
    if (c.traits.visualSpectacle === "high") delta += bias.action * 1;
  }
  if (bias.niche) {
    if (c.traits.mainstreamLevel === "hidden_gem") delta += bias.niche * 3;
    if (c.traits.mainstreamLevel === "mainstream") delta -= bias.niche * 2;
  }
  return Math.max(-9, Math.min(9, Math.round(delta)));
}

function filterPoolByMode(
  items: CatalogItem[],
  mode: NerdacoloMode,
  profile: NerdacoloUserContext,
): CatalogItem[] {
  const seen = new Set([...profile.seenIds, ...profile.dismissedIds, ...(profile.watchingIds ?? [])]);
  let pool = items.filter(c => {
    const key = `${c.type}-${c.tmdb_id}`;
    if (seen.has(c.id) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (mode === "movie") pool = pool.filter(c => c.type === "movie");
  if (mode === "tv") pool = pool.filter(c => c.type === "tv");
  if (profile.excludedGenres.length) {
    pool = pool.filter(c => !c.genres.some(g => profile.excludedGenres.includes(g)));
  }
  return pool;
}

function buildInitialCandidates(
  catalog: CatalogItem[],
  profile: NerdacoloUserContext,
): NerdacoloCandidate[] {
  // Un pizzico di caso per sessione: a parità di risposte non sempre lo stesso titolo.
  return catalog
    .map(item => {
      const c = catalogToCandidate(item, profile);
      return { ...c, score: c.score + Math.floor(Math.random() * 7) };
    })
    .sort((a, b) => b.score - a.score);
}

function passesHardFilters(
  c: NerdacoloCandidate,
  filters: ScoringEffects["hardFilters"],
): boolean {
  if (!filters) return true;
  if (filters.mediaType && c.mediaType !== filters.mediaType) return false;
  // Ogni limite vale per il suo tipo: in "sorpresa" la durata non deve toccare
  // le serie, né il numero di stagioni eliminare tutti i film.
  if (c.mediaType === "movie" && filters.maxRuntimeMinutes != null) {
    const rt = c.runtimeMinutes ?? 999;
    if (rt > filters.maxRuntimeMinutes) return false;
  }
  if (c.mediaType === "movie" && filters.minRuntimeMinutes != null) {
    const rt = c.runtimeMinutes ?? 0;
    if (rt < filters.minRuntimeMinutes) return false;
  }
  if (c.mediaType === "tv" && filters.maxSeasons != null && (c.numberOfSeasons ?? 99) > filters.maxSeasons) return false;
  if (filters.maxCommitment && !levelAtMost(c.traits.commitment, filters.maxCommitment)) return false;
  if (filters.maxViolence && !levelAtMost(c.traits.violenceLevel, filters.maxViolence)) return false;
  if (filters.maxHorror && !levelAtMost(c.traits.horrorLevel, filters.maxHorror)) return false;
  if (filters.minHorror && !levelAtLeast(c.traits.horrorLevel, filters.minHorror)) return false;
  if (filters.maxComplexity && !levelAtMost(c.traits.complexity, filters.maxComplexity)) return false;
  if (filters.minComplexity && !levelAtLeast(c.traits.complexity, filters.minComplexity)) return false;
  if (filters.maxEmotional && !levelAtMost(c.traits.emotionalImpact, filters.maxEmotional)) return false;
  if (filters.minEmotional && !levelAtLeast(c.traits.emotionalImpact, filters.minEmotional)) return false;
  if (filters.maxPace && !levelAtMost(c.traits.pace, filters.maxPace)) return false;
  if (filters.minPace && !levelAtLeast(c.traits.pace, filters.minPace)) return false;
  if (filters.minMainstream === "balanced" && c.traits.mainstreamLevel === "hidden_gem") return false;
  if (filters.maxSubtitleEffort && !levelAtMost(c.traits.subtitleEffort, filters.maxSubtitleEffort)) return false;
  if (filters.requireMoods?.length && !filters.requireMoods.some(m => c.traits.mood.includes(m))) return false;
  if (filters.requireGenres?.length) {
    const all = [...c.genres, ...(c.genreKeys ?? [])];
    const hit = filters.requireGenres.some(g =>
      all.some(cg => cg.toLowerCase().includes(g.toLowerCase())),
    );
    if (!hit) return false;
  }
  if (filters.excludeGenres?.length) {
    const all = [...c.genres, ...(c.genreKeys ?? [])];
    const bad = filters.excludeGenres.some(g =>
      all.some(cg => cg.toLowerCase().includes(g.toLowerCase())),
    );
    if (bad) return false;
  }
  return true;
}

function applyTraitDelta(
  c: NerdacoloCandidate,
  trait: keyof NerdacoloTraits,
  delta: number,
): number {
  const val = c.traits[trait];
  const num = traitToNumber(trait, typeof val === "string" ? val : (val as string[]));
  const alignment = delta > 0 ? num * delta : -num * Math.abs(delta);
  return alignment * 4;
}

function applyEffectsToCandidate(
  c: NerdacoloCandidate,
  effects: ScoringEffects,
  mode: NerdacoloMode,
): { score: number; reasons: string[]; penalties: string[]; eliminated: boolean } {
  if (!passesHardFilters(c, effects.hardFilters)) {
    return { score: 0, reasons: [], penalties: ["incompatibile"], eliminated: true };
  }

  let score = c.score;
  const reasons = [...c.reasons];
  const penalties = [...c.penalties];

  if (effects.boostLink) {
    if (c.links?.some(l => l.key === effects.boostLink)) {
      score += 22;
      reasons.push("vicino al titolo scelto");
    }
  }
  if (effects.boostTraits) {
    for (const [k, v] of Object.entries(effects.boostTraits)) {
      if (k in c.traits) {
        const boost = applyTraitDelta(c, k as keyof NerdacoloTraits, v ?? 0);
        score += boost;
        if (boost > 3) reasons.push(`allineato: ${k}`);
      }
    }
  }
  if (effects.penalizeTraits) {
    for (const [k, v] of Object.entries(effects.penalizeTraits)) {
      if (k in c.traits) {
        score -= applyTraitDelta(c, k as keyof NerdacoloTraits, Math.abs(v ?? 0));
      }
    }
  }
  if (effects.boostMoods?.length) {
    const hits = effects.boostMoods.filter(m => c.traits.mood.includes(m)).length;
    score += hits * 5;
    if (hits >= 2) reasons.push("mood perfetto");
  }
  if (effects.penalizeMoods?.length) {
    const hits = effects.penalizeMoods.filter(m => c.traits.mood.includes(m)).length;
    score -= hits * 4;
    if (hits >= 2) penalties.push("mood sbagliato");
  }
  if (effects.softFilters?.preferComfort) {
    const comfortNum = traitToNumber("comfortLevel", c.traits.comfortLevel);
    score += comfortNum * (effects.softFilters.preferComfort ?? 0) * 2;
  }
  if (effects.softFilters?.preferDiscovery) {
    const ms = traitToNumber("mainstreamLevel", c.traits.mainstreamLevel);
    score -= ms * (effects.softFilters.preferDiscovery ?? 0) * 2;
  }
  if (effects.softFilters?.preferBinge && c.mediaType === "tv") {
    const b = traitToNumber("bingeability", c.traits.bingeability);
    score += b * (effects.softFilters.preferBinge ?? 0) * 2;
  }
  if (effects.softFilters?.preferShort) {
    if (c.traits.commitment === "short") score += 6;
    if (c.traits.commitment === "long") score -= 6;
  }

  // Nessun tetto superiore: il cap a 100 schiacciava main e alternative sullo
  // stesso valore ("Match 100%" ovunque). Il % mostrato è calcolato a parte.
  score = Math.max(0, Math.round(score));
  const eliminated = score < ELIMINATION_THRESHOLD;
  return { score, reasons, penalties, eliminated };
}

function applyAnswerToCandidates(
  candidates: NerdacoloCandidate[],
  answer: NerdacoloAnswer,
  mode: NerdacoloMode,
  prevEliminated: number,
): { candidates: NerdacoloCandidate[]; eliminatedCount: number } {
  let eliminatedCount = prevEliminated;
  const updated = candidates
    .map(c => {
      const r = applyEffectsToCandidate(c, answer.effects, mode);
      if (r.eliminated) eliminatedCount++;
      return {
        ...c,
        score: r.score,
        reasons: [...new Set([...r.reasons])],
        penalties: [...new Set([...r.penalties])],
      };
    })
    .filter(c => c.score >= ELIMINATION_THRESHOLD)
    .sort((a, b) => b.score - a.score);

  return { candidates: updated, eliminatedCount };
}

function traitVariance(
  candidates: NerdacoloCandidate[],
  trait: keyof NerdacoloTraits | "mood",
): number {
  if (candidates.length < 2) return 0;
  const vals = candidates.map(c => {
    if (trait === "mood") {
      const m = c.traits.mood[0] ?? "neutral";
      return traitToNumber("mood", m);
    }
    const v = c.traits[trait];
    return traitToNumber(trait, typeof v === "string" ? v : String(v));
  });
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  return vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length;
}

/**
 * Potere discriminante di una domanda sui candidati rimasti.
 *
 * Simula ogni opzione sul pool e misura:
 * - quanto le opzioni dividono il campo (varianza dei sopravvissuti);
 * - se opzioni diverse producono vincitori diversi (la domanda può
 *   davvero cambiare il risultato finale, non solo lo score).
 * AI: in futuro sostituibile con information gain su embedding dei candidati.
 */
export function calculateQuestionValue(
  question: NerdacoloQuestion,
  session: NerdacoloSessionState,
): number {
  if (session.askedQuestionIds.includes(question.id)) return -999;

  const candidates = session.candidates;
  if (!candidates.length) return -999;

  // Campione (top 60) per tenere il costo costante anche con pool grandi.
  const sample = candidates.slice(0, 60);
  const survivorFractions: number[] = [];
  const leaders = new Set<string>();
  for (const opt of question.options) {
    const sim = applyAnswerToCandidates(sample, opt, session.mode, 0);
    survivorFractions.push(sim.candidates.length / Math.max(sample.length, 1));
    leaders.add(sim.candidates[0]?.mediaKey ?? "none");
  }
  const meanSurv = survivorFractions.reduce((a, b) => a + b, 0) / Math.max(survivorFractions.length, 1);
  const survSpread =
    survivorFractions.reduce((s, f) => s + (f - meanSurv) ** 2, 0) / Math.max(survivorFractions.length, 1);
  // Opzioni che eliminano quote diverse di pool = domanda che taglia davvero.
  // Vincitori diversi tra opzioni = domanda che può ribaltare la classifica.
  const leaderChange = (leaders.size - 1) / Math.max(question.options.length - 1, 1);
  const candidateSplitPower = Math.min(1, survSpread * 8 + leaderChange * 0.7);

  let uncertaintyReduction = 0;
  for (const trait of question.discriminates) {
    uncertaintyReduction += traitVariance(candidates, trait);
  }
  uncertaintyReduction = Math.min(1, uncertaintyReduction / question.discriminates.length);

  let relevance = 0;
  for (const trait of question.discriminates) {
    if (traitVariance(candidates, trait) > 0.15) relevance += 1;
  }
  relevance = relevance / Math.max(question.discriminates.length, 1);

  const categoryKnown =
    session.acceptedTraits[question.category] != null;
  const userProfileUnknownFactor = categoryKnown ? 0 : 1;

  const repetitionPenalty = session.askedQuestionIds.filter(id => {
    const q = questionById(session.language, id);
    return q?.category === question.category;
  }).length * 0.3;

  return (
    candidateSplitPower * 0.4 +
    uncertaintyReduction * 0.3 +
    relevance * 0.2 +
    userProfileUnknownFactor * 0.1 -
    repetitionPenalty +
    question.priority * 0.02
  );
}

/** Dopo "che serata è?" si approfondisce quella risposta, non una domanda a caso. */
const FOLLOW_UP: Record<string, string> = {
  cozy: "comedy-style",
  laugh: "comedy-style",
  mystery: "twist",
  cry: "romance",
  action: "pace",
  scare: "horror",
  weird: "scifi-depth",
};

const TASTE_ID = "taste";

/**
 * "Quale rivedresti stasera?": quattro titoli già visti dall'utente che portano a
 * qualcosa fra i candidati rimasti. Dipende solo dalla sessione, quindi la stessa
 * sessione ridà la stessa domanda quando arriva la risposta.
 */
function tasteQuestion(s: NerdacoloSessionState): NerdacoloQuestion | null {
  const covered = new Map<string, { title: string; reach: Set<string> }>();
  for (const c of s.candidates.slice(0, 80)) {
    for (const { key, title } of c.links ?? []) {
      const seed = covered.get(key) ?? { title, reach: new Set<string>() };
      seed.reach.add(c.mediaKey);
      covered.set(key, seed);
    }
  }
  // A ogni passo il titolo che apre più strade nuove: quattro scelte davvero diverse.
  const open = new Set<string>();
  const picked: { key: string; title: string }[] = [];
  while (picked.length < 4) {
    let best: { key: string; title: string; fresh: string[] } | null = null;
    for (const [key, { title, reach }] of covered) {
      const fresh = [...reach].filter(k => !open.has(k));
      if (fresh.length > (best?.fresh.length ?? 0)) best = { key, title, fresh };
    }
    if (!best) break;
    best.fresh.forEach(k => open.add(k));
    covered.delete(best.key);
    picked.push(best);
  }
  if (picked.length < 2) return null;
  const T = ncTexts(s.language).taste;
  return {
    id: TASTE_ID,
    category: "taste",
    text: T.question,
    subtitle: T.hint,
    appliesTo: "both",
    priority: 9,
    maxAskOnce: true,
    discriminates: [],
    options: [
      ...picked.map(({ key, title }) => ({
        id: key, label: title, funnyReaction: T.reaction, effects: { boostLink: key },
      })),
      { id: "none", label: T.none, funnyReaction: T.reaction, effects: {} },
    ],
  };
}

/**
 * Apertura fissa: cosa vuoi, quanto tempo hai, quale rivedresti, approfondimento. Solo dopo
 * decide la formula statistica, che da sola non faceva quasi mai le domande
 * legate a ciò che l'utente aveva appena chiesto.
 */
function scriptedQuestion(s: NerdacoloSessionState, pool: NerdacoloQuestion[]): NerdacoloQuestion | null {
  const open = (id: string) => pool.find(q => q.id === id) ?? null;
  const first = open("mood-night");
  if (first) return first;
  const time = s.mode === "tv" ? "time-tv" : s.mode === "movie" ? "time-movie" : null;
  const second = time ? open(time) : null;
  if (second) return second;
  const taste = s.askedQuestionIds.includes(TASTE_ID) ? null : tasteQuestion(s);
  if (taste) return taste;
  const mood = s.answers.find(a => a.questionId === "mood-night")?.answerId;
  const follow = mood ? FOLLOW_UP[mood] : undefined;
  return follow ? open(follow) : null;
}

export function chooseNextQuestion(
  sessionState: NerdacoloSessionState,
): NerdacoloQuestion | null {
  if (sessionState.questionCount >= MAX_QUESTIONS) return null;
  if (!sessionState.candidates.length) return null;

  const pool = questionsAvailable(sessionState);

  if (!pool.length) return null;

  const scripted = scriptedQuestion(sessionState, pool);
  if (scripted) return scripted;
  if (sessionState.candidates.length <= MIN_CANDIDATES) return null;

  let best: NerdacoloQuestion | null = null;
  let bestVal = -Infinity;
  for (const q of pool) {
    const v = calculateQuestionValue(q, sessionState);
    if (v > bestVal) {
      bestVal = v;
      best = q;
    }
  }
  return bestVal > 0 ? best : pool.sort((a, b) => b.priority - a.priority)[0] ?? null;
}

function computeConfidence(candidates: NerdacoloCandidate[]): number {
  if (!candidates.length) return 0;
  const sorted = [...candidates].sort((a, b) => b.score - a.score);
  const top = sorted[0]!;
  const second = sorted[1];
  const gap = second ? top.score - second.score : top.score;
  const poolFactor = Math.min(1, 1 / Math.max(candidates.length / 8, 1));
  // Il termine sullo score è normalizzato a 100: gli score grezzi non hanno
  // più tetto e non devono gonfiare la confidence.
  return Math.min(99, Math.round(Math.min(top.score, 100) * 0.6 + gap * 1.2 + poolFactor * 15));
}

function questionsAvailable(session: NerdacoloSessionState): NerdacoloQuestion[] {
  return questionsForMode(session.mode, session.language).filter(q => {
    // Il voto TMDB non dice se il servizio offre il doppiaggio.
    if (q.category === "language") return false;
    if (session.mode === "surprise" && q.appliesTo !== "both") return false;
    if (session.askedQuestionIds.includes(q.id)) return false;
    if (q.appliesTo === "movie" && session.mode === "tv") return false;
    if (q.appliesTo === "tv" && session.mode === "movie") return false;
    return true;
  }).map(q => {
    if (q.category === "time" || q.id === "mood-night") return q;
    const options = q.options.filter(opt => {
      if (opt.id === "no-laugh" && session.acceptedTraits.mood === "laugh") return false;
      return !opt.effects.hardFilters || session.candidates.some(c => passesHardFilters(c, opt.effects.hardFilters));
    });
    return { ...q, options };
  }).filter(q => q.options.length >= 2);
}

function shouldStopSession(session: NerdacoloSessionState): boolean {
  const conf = computeConfidence(session.candidates);
  session.confidence = conf;
  const sorted = [...session.candidates].sort((a, b) => b.score - a.score);
  const gap = sorted.length >= 2 ? sorted[0]!.score - sorted[1]!.score : sorted[0]?.score ?? 0;
  if (session.questionCount >= MAX_QUESTIONS) return true;
  if (session.questionCount === 1 && session.mode !== "surprise") return false;
  if (session.candidates.length <= MIN_CANDIDATES) return true;
  // Confidence/gap chiudono solo dopo un minimo di domande: il distacco
  // iniziale arriva dallo scoring del pool, non dalle risposte dell'utente.
  if (session.questionCount < MIN_QUESTIONS) return false;
  return conf >= CONFIDENCE_STOP || gap >= SCORE_GAP_STOP;
}

export function initialNerdacoloState(params: NerdacoloStartParams): NerdacoloSessionState {
  const lang = normalizeLocale(params.language ?? params.userProfile.language ?? "it");
  const filtered = filterPoolByMode(params.catalogPool, params.mode, params.userProfile);
  let candidates = buildInitialCandidates(filtered, params.userProfile);

  // Il feedback delle sessioni passate ("troppo pesante", "meno mainstream"…)
  // pesa sullo score iniziale — effetto soft, l'utente può sempre smentirlo rispondendo.
  const bias = loadFeedbackBias();
  if (Object.values(bias).some(v => v > 0)) {
    candidates = candidates
      .map(c => ({ ...c, score: Math.max(0, Math.min(100, c.score + applyFeedbackBias(c, bias))) }))
      .sort((a, b) => b.score - a.score);
  }

  const sessionState: NerdacoloSessionState = {
    sessionId: randomId(),
    mode: params.mode,
    candidates,
    recentPicks: recentPicks(params.userProfile.userId),
    ratedTitles: (params.userProfile.highlyRatedTitles ?? []).slice(0, 3),
    initialPoolSize: candidates.length,
    eliminatedCount: 0,
    acceptedTraits: {},
    rejectedTraits: {},
    askedQuestionIds: [],
    answers: [],
    questionCount: 0,
    confidence: 0,
    language: lang,
    country: params.country ?? params.userProfile.country ?? "IT",
  };

  return sessionState;
}

export function startNerdacoloSession(params: NerdacoloStartParams): NerdacoloStartResult {
  const sessionState = initialNerdacoloState(params);
  const lang = sessionState.language;
  const firstQuestion = chooseNextQuestion(sessionState);
  if (!firstQuestion) {
    throw new Error("Nerdacolo: nessuna domanda disponibile");
  }

  return {
    sessionId: sessionState.sessionId,
    candidatePool: sessionState.candidates,
    firstQuestion,
    sessionState,
    oracleLine: pickOracleLine(lang, ncTexts(lang).opening),
  };
}

export function answerQuestion(
  sessionState: NerdacoloSessionState,
  questionId: string,
  answerId: string,
): NerdacoloAnswerResult {
  const question = questionId === TASTE_ID
    ? tasteQuestion(sessionState)
    : questionById(sessionState.language, questionId);
  if (!question) throw new Error(`Domanda sconosciuta: ${questionId}`);

  const answer = question.options.find(o => o.id === answerId);
  if (!answer) throw new Error(`Risposta sconosciuta: ${answerId}`);

  const applied = applyAnswerToCandidates(
    sessionState.candidates,
    answer,
    sessionState.mode,
    sessionState.eliminatedCount,
  );
  const survivors = applied.candidates;

  const kept = survivors.length;
  const eliminatedCount = Math.min(applied.eliminatedCount, Math.max(0, sessionState.initialPoolSize - kept));

  const updated: NerdacoloSessionState = {
    ...sessionState,
    candidates: survivors,
    eliminatedCount,
    askedQuestionIds: [...sessionState.askedQuestionIds, questionId],
    answers: [
      ...sessionState.answers,
      { questionId, answerId, funnyReaction: answer.funnyReaction },
    ],
    questionCount: sessionState.questionCount + 1,
    acceptedTraits: {
      ...sessionState.acceptedTraits,
      [question.category]: answerId,
    },
    lastOracleLine: answer.funnyReaction,
    confidence: computeConfidence(survivors),
  };

  if (!survivors.length) {
    return { updatedSessionState: updated, nextQuestion: null, finalRecommendation: null, oracleLine: "", shouldStop: true };
  }
  if (shouldStopSession(updated)) {
    return {
      updatedSessionState: updated,
      nextQuestion: null,
      finalRecommendation: generateFinalRecommendation(updated),
      oracleLine: pickOracleLine(updated.language, ncTexts(updated.language).spoken),
      shouldStop: true,
    };
  }

  const nextQuestion = chooseNextQuestion(updated);
  if (!nextQuestion) {
    return {
      updatedSessionState: updated,
      nextQuestion: null,
      finalRecommendation: generateFinalRecommendation(updated),
      oracleLine: pickOracleLine(updated.language),
      shouldStop: true,
    };
  }

  const oracleLine = answer.funnyReaction;

  return {
    updatedSessionState: { ...updated, lastOracleLine: oracleLine },
    nextQuestion,
    finalRecommendation: null,
    oracleLine,
    shouldStop: false,
  };
}

/** Differenza chiave alt vs main — per un "perché no" concreto invece dei punti. */
function keyDifference(main: NerdacoloCandidate, alt: NerdacoloCandidate, lang: Locale): string {
  const k = ncTexts(lang).keyDiff;
  if (alt.traits.commitment === "long" && main.traits.commitment !== "long") return k.long;
  if (alt.traits.emotionalImpact === "heavy" && main.traits.emotionalImpact !== "heavy") return k.heavy;
  if (alt.traits.horrorLevel === "high" && main.traits.horrorLevel !== "high") return k.horror;
  if (alt.traits.comedyLevel === "high" && main.traits.comedyLevel !== "high") return k.light;
  if (alt.traits.complexity === "complex" && main.traits.complexity !== "complex") return k.complex;
  if (alt.traits.pace === "slow" && main.traits.pace !== "slow") return k.slow;
  if (alt.traits.mainstreamLevel === "mainstream" && main.traits.mainstreamLevel !== "mainstream") return k.mainstream;
  return k.generic;
}

/** Fino a tre alternative, privilegiando generi diversi a parità di pertinenza. */
function diverseAlternatives(sorted: NerdacoloCandidate[], main: NerdacoloCandidate): NerdacoloCandidate[] {
  const pool = sorted.slice(1, 15);
  const picked: NerdacoloCandidate[] = [];
  const genreSets = [new Set(main.genres)];
  for (const c of pool) {
    if (picked.length >= 3) break;
    const overlapMax = Math.max(
      ...genreSets.map(gs => c.genres.filter(g => gs.has(g)).length),
      0,
    );
    if (overlapMax <= 1) {
      picked.push(c);
      genreSets.push(new Set(c.genres));
    }
  }
  // Se la diversità non basta, completa con i migliori per score.
  for (const c of pool) {
    if (picked.length >= 3) break;
    if (!picked.includes(c)) picked.push(c);
  }
  return picked;
}

/** Trait penalizzati dalle risposte ma comunque presenti (moderati) nel vincitore. */
function recoveredTraits(session: NerdacoloSessionState, main: NerdacoloCandidate): string[] {
  const penalized = new Set<string>();
  for (const a of session.answers) {
    const q = questionById(session.language, a.questionId);
    const opt = q?.options.find(o => o.id === a.answerId);
    for (const k of Object.keys(opt?.effects.penalizeTraits ?? {})) penalized.add(k);
  }
  const labels: Record<string, string> = ncTexts(session.language).recovered;
  const out: string[] = [];
  for (const [k, label] of Object.entries(labels)) {
    if (!penalized.has(k)) continue;
    const v = main.traits[k as keyof NerdacoloTraits];
    if (v === "medium") out.push(label);
  }
  return out;
}

export function generateFinalRecommendation(
  sessionState: NerdacoloSessionState,
): NerdacoloFinalResult {
  const recent = sessionState.recentPicks ?? [];
  // Prima gli inediti, poi i verdetti più lontani se il catalogo è esaurito.
  const rank = (key: string) => {
    const i = recent.indexOf(key);
    return i < 0 ? 0 : recent.length - i;
  };
  const sorted = [...sessionState.candidates].sort((a, b) =>
    rank(a.mediaKey) - rank(b.mediaKey) || b.score - a.score);
  if (!sorted.length) throw new Error("Nessun titolo compatibile");
  const main = sorted[0]!;
  const confidence = computeConfidence(sorted.filter(c => rank(c.mediaKey) === rank(main.mediaKey)));
  const isBoldPick = confidence < 55;
  const rawAlternatives = diverseAlternatives(sorted, main);

  // % di match per la UI: derivata da confidence (main) e dal rapporto tra gli
  // score grezzi (alternative) — mai un piatto "100% ovunque".
  const mainPercent = Math.max(55, Math.min(97, Math.round(58 + confidence * 0.4)));
  const mainForUi = { ...main, score: mainPercent };
  const alternatives = rawAlternatives.map(alt => ({
    ...alt,
    score: Math.max(40, Math.min(mainPercent - 3, Math.round(mainPercent * (main.score > 0 ? alt.score / main.score : 0.8)))),
  }));

  const lang = sessionState.language;
  const T = ncTexts(lang);
  const matchedTraits: string[] = [];
  if (main.traits.mysteryLevel === "high") matchedTraits.push(T.matched.mystery);
  if (main.traits.comedyLevel === "high") matchedTraits.push(T.matched.comedy);
  if (main.traits.emotionalImpact === "heavy") matchedTraits.push(T.matched.emotional);
  if (main.traits.pace === "fast") matchedTraits.push(T.matched.fast);
  if (main.traits.complexity === "complex") matchedTraits.push(T.matched.cerebral);
  if (main.traits.horrorLevel === "high") matchedTraits.push(T.matched.horror);
  if (main.traits.comfortLevel === "high") matchedTraits.push(T.matched.comfort);

  const whyNotOthers = alternatives.map(alt => {
    const penalty = alt.penalties[0] ? localizedPenalty(alt.penalties[0], lang) : null;
    return `${alt.title}: ${penalty ?? keyDifference(main, alt, lang)}`;
  });

  // Spiegazione con fatti veri del titolo: genere/anno, durata o forma della
  // serie, se era in lista, di quale titolo amato è parente, voto.
  const parts: string[] = [isBoldPick ? T.explain.openBold(main.title) : T.explain.open(main.title)];
  const genreStr = main.genres.slice(0, 3).join(", ");
  if (genreStr) parts.push(T.explain.genreYear(genreStr, main.releaseYear));
  if (main.mediaType === "movie" && main.runtimeMinutes) parts.push(T.explain.runtime(main.runtimeMinutes));
  if (main.mediaType === "tv" && main.numberOfSeasons) {
    parts.push(T.explain.seriesShape(main.numberOfSeasons, main.numberOfEpisodes, main.episodeRuntime));
  }
  if (main.reasons.includes("in watchlist")) parts.push(T.explain.watchlist);
  const chosen = sessionState.answers.find(a => a.questionId === TASTE_ID)?.answerId;
  const again = main.links?.find(l => l.key === chosen);
  const near = (main.links ?? []).slice(0, 2).map(l => l.title);
  if (again) parts.push(T.taste.again(again.title));
  else if (main.becauseOf) parts.push(T.explain.lovedSimilar(main.becauseOf));
  else if (near.length) parts.push(T.taste.near(near));
  if (main.tmdbRating >= 7) parts.push(T.explain.rating(main.tmdbRating.toFixed(1)));
  parts.push(isBoldPick ? T.explain.bold : T.explain.discarded(sessionState.eliminatedCount));
  const explanation = parts.join(" ");

  return {
    mainRecommendation: mainForUi,
    alternativeRecommendations: alternatives,
    explanation,
    compatibilityScore: mainPercent,
    matchedTraits,
    rejectedButRecoveredTraits: recoveredTraits(sessionState, main),
    whyNotOthers,
    confidence,
    isBoldPick,
    commitmentLabel: commitmentLabel(main, lang),
    moodLabel: moodLabelFromTraits(main.traits, lang),
    similarTo: main.genres.slice(0, 2),
  };
}

export function startMockNerdacoloSession(mode: NerdacoloMode = "surprise"): NerdacoloStartResult {
  return startNerdacoloSession({
    mode,
    userProfile: {
      seenIds: [],
      dismissedIds: [],
      watchlistIds: [],
      favoriteGenres: ["Drama", "Sci-Fi"],
      excludedGenres: [],
      moodProfile: ["thriller"],
      highlyRatedIds: [],
      language: "it",
      country: "IT",
    },
    catalogPool: CATALOG,
  });
}

export const NERDACOLO_SESSION_KEY = "nerdubbio:nerdacolo-session:v2";
export const NERDACOLO_RESULT_KEY = "nerdubbio:nerdacolo-result:v2";
const NERDACOLO_QUIZ_KEY = "nerdubbio:nerdacolo-quiz:v1";

const RECENT_KEY = "nerdubbio:nerdacolo-recent:";

function recentPicks(userId?: string): string[] {
  if (!userId || typeof localStorage === "undefined") return [];
  try {
    const keys = JSON.parse(localStorage.getItem(RECENT_KEY + userId) ?? "[]");
    return Array.isArray(keys) ? keys.filter(k => typeof k === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
}

export function rememberPick(userId: string | undefined, key: string) {
  if (!userId || typeof localStorage === "undefined") return;
  try {
    const keys = [key, ...recentPicks(userId).filter(k => k !== key)].slice(0, 5);
    localStorage.setItem(RECENT_KEY + userId, JSON.stringify(keys));
  } catch {
    // La cronologia locale è facoltativa.
  }
}

export function saveNerdacoloSession(state: NerdacoloSessionState) {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.setItem(NERDACOLO_SESSION_KEY, JSON.stringify(state));
}

export function loadNerdacoloSession(): NerdacoloSessionState | null {
  if (typeof sessionStorage === "undefined") return null;
  const raw = sessionStorage.getItem(NERDACOLO_SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as NerdacoloSessionState;
  } catch {
    return null;
  }
}

/** Domande già risposte, per ricaricare o tornare indietro senza ricominciare. */
export interface NerdacoloQuiz {
  /** Persona, gruppo, titolo di partenza e lingua: con altri non vale. */
  owner: string;
  mode: NerdacoloMode;
  steps: { session: NerdacoloSessionState; question: NerdacoloQuestion }[];
}

export function saveNerdacoloQuiz(quiz: NerdacoloQuiz) {
  try {
    sessionStorage.setItem(NERDACOLO_QUIZ_KEY, JSON.stringify(quiz));
  } catch {
    // Memoria piena: si continua, ma una copia vecchia non deve riapparire.
    sessionStorage.removeItem(NERDACOLO_QUIZ_KEY);
  }
}

export function loadNerdacoloQuiz(owner: string): NerdacoloQuiz | null {
  try {
    const quiz = JSON.parse(sessionStorage.getItem(NERDACOLO_QUIZ_KEY) ?? "null") as NerdacoloQuiz | null;
    return quiz?.owner === owner ? quiz : null;
  } catch {
    return null;
  }
}

export function saveNerdacoloResult(result: NerdacoloFinalResult) {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.setItem(NERDACOLO_RESULT_KEY, JSON.stringify(result));
}

export function loadNerdacoloResult(): NerdacoloFinalResult | null {
  if (typeof sessionStorage === "undefined") return null;
  const raw = sessionStorage.getItem(NERDACOLO_RESULT_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as NerdacoloFinalResult;
  } catch {
    return null;
  }
}

export function clearNerdacoloSession() {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.removeItem(NERDACOLO_SESSION_KEY);
  sessionStorage.removeItem(NERDACOLO_RESULT_KEY);
  sessionStorage.removeItem(NERDACOLO_QUIZ_KEY);
}
