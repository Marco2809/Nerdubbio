import { AsyncLocalStorage } from "node:async_hooks";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { hasMoreToWatch } from "@/lib/next-episode";
import type { ItaArriving } from "@/lib/php/ita-client";
import { tmdbGenreIds, genreNamesFromIds } from "@/lib/recommendation/genre-map";
import { tmdbToCatalogItem } from "@/lib/recommendation/tmdb-catalog";
import { providerMatchesUser, streamingOffers, uniqueServices } from "@/lib/platforms";
import { KNOWN_TITLE_VOTES, plainTitle, titleTypo, typoQueries } from "./typo";

const TMDB_BASE = "https://api.themoviedb.org/3";
const IMG_BASE = "https://image.tmdb.org/t/p";

export interface SeasonSummary {
  seasonNumber: number;
  episodeCount: number;
  airDate: string | null;
}
export interface TmdbItem {
  id: string;              // "movie-123" | "tv-456"
  tmdb_id: number;
  type: "movie" | "tv";
  title: string;
  year: number;
  rating: number;
  voteCount?: number;
  popularity: number;
  overview: string;
  posterUrl: string | null;
  backdropUrl: string | null;
  genres: string[];
  runtimeMin?: number;
  seasons?: number;
  seasonsInfo?: SeasonSummary[];
  /** TMDB status: Ended, Returning Series, In Production, … */
  seriesStatus?: string;
  /** ID genere: a differenza dei nomi non dipendono dalla lingua. */
  genreIds?: number[];
  episodes?: number;
  /** La stagione in onda (o con la prossima puntata in calendario), per il calendario delle uscite. */
  airingSeason?: number;
  originCountry?: string[];
  /** Solo se richiesti con append_to_response (Nerdacolo). */
  keywords?: string[];
  overviewEn?: string;
}

// Locale per-richiesta: le server function girano sul server, quindi la lingua
// dell'utente viene passata dal client e propagata a tutte le chiamate TMDB
// (anche quelle annidate: enrichDiscoverRow, similar, season…) via AsyncLocalStorage,
// senza dover aggiungere un parametro a ogni funzione interna.
const localeStore = new AsyncLocalStorage<string>();

const ALLOWED_LOCALES = new Set(["it-IT", "en-US", "es-ES", "fr-FR", "de-DE"]);

function normalizeTmdbLocale(locale?: string): string {
  if (!locale) return "it-IT";
  if (ALLOWED_LOCALES.has(locale)) return locale;
  // Accetta anche codici a 2 lettere ("en" → "en-US").
  const short = locale.slice(0, 2).toLowerCase();
  for (const l of ALLOWED_LOCALES) if (l.startsWith(short)) return l;
  return "it-IT";
}

function currentTmdbLanguage(): string {
  return localeStore.getStore() ?? "it-IT";
}

/** Esegue l'handler con il locale TMDB richiesto attivo per tutta la catena async. */
function runWithLocale<T>(locale: string | undefined, fn: () => Promise<T>): Promise<T> {
  return localeStore.run(normalizeTmdbLocale(locale), fn);
}

async function tmdb<T = any>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
  const bearer = process.env.TMDB_READ_ACCESS_TOKEN;
  const apiKey = process.env.TMDB_API_KEY;
  if (!bearer && !apiKey) {
    throw new Error("TMDB credentials missing (TMDB_READ_ACCESS_TOKEN or TMDB_API_KEY)");
  }

  const url = new URL(`${TMDB_BASE}${path}`);
  url.searchParams.set("language", currentTmdbLanguage());
  if (apiKey && !bearer) url.searchParams.set("api_key", apiKey);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  if (bearer) headers.Authorization = `Bearer ${bearer}`;

  const key = url.toString();
  const hit = tmdbCache.get(key);
  if (hit && hit.expires > Date.now()) return JSON.parse(await hit.text) as T;

  const text = (async () => {
    const res = await fetchWithRateLimitRetry(url, headers);
    if (!res.ok) throw new Error(`TMDB ${res.status}: ${await res.text()}`);
    return res.text();
  })();
  tmdbCache.set(key, { text, expires: Date.now() + TMDB_CACHE_TTL_MS });
  if (tmdbCache.size > TMDB_CACHE_MAX) {
    // Map mantiene l'ordine di inserimento: via la voce più vecchia.
    tmdbCache.delete(tmdbCache.keys().next().value as string);
  }
  try {
    return JSON.parse(await text) as T;
  } catch (e) {
    tmdbCache.delete(key); // mai tenere in cache un errore
    throw e;
  }
}

/**
 * Cache in memoria delle risposte TMDB (processo server). Ogni utente e ogni
 * richiesta rifacevano le stesse fetch (/tv/{id}, stagioni…), anche due volte
 * nella stessa operazione. Salviamo il TESTO e lo ri-parsiamo a ogni uso: così
 * nessun chiamante può modificare un oggetto condiviso. Le richieste in volo
 * sono deduplicate (stessa promise). TTL breve: le date TMDB cambiano piano.
 */
const TMDB_CACHE_TTL_MS = 10 * 60 * 1000;
const TMDB_CACHE_MAX = 3000;
const tmdbCache = new Map<string, { text: Promise<string>; expires: number }>();

/**
 * Liste uguali per tutti (film e serie nuove in uscita): costano decine di chiamate
 * TMDB e cambiano piano. Una lista di oltre tre ore si dà subito e si rifà dietro le
 * quinte; solo oltre le 24 ore (o al primo avvio) si aspetta quella nuova.
 */
const SHARED_FRESH_MS = 3 * 60 * 60 * 1000;
const SHARED_STALE_MS = 24 * 60 * 60 * 1000;
/** Paese e lingua arrivano dal client: un tetto, o la memoria crescerebbe a piacere. */
const SHARED_MAX = 40;
const sharedLists = new Map<string, { items: unknown[]; at: number }>();
const sharedBuilds = new Map<string, Promise<unknown[]>>();

async function sharedList<T>(name: string, build: () => Promise<T[]>): Promise<T[]> {
  const key = `${name}:${currentTmdbLanguage()}`;
  const hit = sharedLists.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && age < SHARED_FRESH_MS) return hit.items as T[];

  let run = sharedBuilds.get(key) as Promise<T[]> | undefined;
  if (!run) {
    run = build()
      .then((items) => {
        // Una lista vuota è quasi sempre TMDB che non risponde: non si conserva.
        if (items.length) {
          sharedLists.delete(key);
          sharedLists.set(key, { items, at: Date.now() });
          if (sharedLists.size > SHARED_MAX) sharedLists.delete(sharedLists.keys().next().value as string);
        }
        return items;
      })
      .finally(() => sharedBuilds.delete(key));
    sharedBuilds.set(key, run);
  }
  if (hit && age < SHARED_STALE_MS) {
    run.catch((e) => console.error("sharedList", key, e));
    return hit.items as T[];
  }
  return run;
}

/**
 * TMDB risponde 429 quando una schermata fa molte richieste insieme (es. la
 * home che calcola i prossimi episodi di N serie). Senza retry l'errore
 * risaliva come "nessun episodio", svuotando le sezioni: qui aspettiamo e
 * riproviamo, rispettando Retry-After.
 */
async function fetchWithRateLimitRetry(url: URL, headers: Record<string, string>): Promise<Response> {
  await acquireTmdbSlot();
  try {
    return await fetchWithRetryInner(url, headers);
  } finally {
    releaseTmdbSlot();
  }
}

/**
 * Limite globale di fetch TMDB contemporanee (per processo): così i chiamanti
 * possono usare Promise.all liberamente senza far scattare il 429.
 */
const TMDB_MAX_CONCURRENT = 10;
/** Una chiamata appesa non deve bloccare l'intero Nerdacolo per decine di secondi. */
const TMDB_TIMEOUT_MS = 8000;
let tmdbInFlight = 0;
const tmdbWaiters: (() => void)[] = [];
function acquireTmdbSlot(): Promise<void> {
  if (tmdbInFlight < TMDB_MAX_CONCURRENT) {
    tmdbInFlight++;
    return Promise.resolve();
  }
  return new Promise((resolve) => tmdbWaiters.push(() => { tmdbInFlight++; resolve(); }));
}
function releaseTmdbSlot() {
  tmdbInFlight--;
  tmdbWaiters.shift()?.();
}

async function fetchWithRetryInner(url: URL, headers: Record<string, string>): Promise<Response> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(TMDB_TIMEOUT_MS) });
    if (res.status !== 429) return res;
    const retryAfter = Number(res.headers.get("retry-after") ?? "1");
    const waitMs = Math.min(Number.isFinite(retryAfter) ? retryAfter : 1, 5) * 1000 + 150;
    await new Promise((r) => setTimeout(r, waitMs));
  }
  return fetch(url, { headers, signal: AbortSignal.timeout(TMDB_TIMEOUT_MS) });
}

/** Fetch TMDB con lingua custom (es. fallback EN). */
async function tmdbFetch(path: string, language: string): Promise<Response> {
  const bearer = process.env.TMDB_READ_ACCESS_TOKEN;
  const apiKey = process.env.TMDB_API_KEY;
  if (!bearer && !apiKey) throw new Error("TMDB credentials missing");

  const url = new URL(`${TMDB_BASE}${path}`);
  url.searchParams.set("language", language);
  if (apiKey && !bearer) url.searchParams.set("api_key", apiKey);

  const headers: Record<string, string> = { Accept: "application/json" };
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  return fetch(url, { headers });
}

const posterUrl = (p?: string | null, size = "w342") => (p ? `${IMG_BASE}/${size}${p}` : null);
const backdropUrl = (p?: string | null, size = "w780") => (p ? `${IMG_BASE}/${size}${p}` : null);

function mapMulti(r: any): TmdbItem | null {
  const type: "movie" | "tv" | null = r.media_type === "movie" ? "movie" : r.media_type === "tv" ? "tv" : null;
  if (!type) return null;
  const title = type === "movie" ? r.title : r.name;
  const dateStr = type === "movie" ? r.release_date : r.first_air_date;
  return {
    id: `${type}-${r.id}`,
    tmdb_id: r.id,
    type,
    title: title ?? "Senza titolo",
    year: dateStr ? Number(String(dateStr).slice(0, 4)) : 0,
    rating: Number(r.vote_average ?? 0),
    voteCount: Number(r.vote_count ?? 0),
    popularity: Number(r.popularity ?? 0),
    overview: r.overview ?? "",
    posterUrl: posterUrl(r.poster_path),
    backdropUrl: backdropUrl(r.backdrop_path),
    // I risultati "multi" hanno genre_ids numerici: mappali sul vocabolario app.
    genres: genreNamesFromIds(Array.isArray(r.genre_ids) ? r.genre_ids : [], type),
    genreIds: Array.isArray(r.genre_ids) ? r.genre_ids : [],
  };
}

/** La stagione della prossima puntata, o dell'ultima se è uscita da meno di 3 settimane (date mancanti). */
function airingSeasonOf(r: any): number | undefined {
  const next = r.next_episode_to_air;
  if (next?.season_number > 0) return next.season_number;
  const last = r.last_episode_to_air;
  const limit = new Date(Date.now() - 21 * 86400000).toISOString().slice(0, 10);
  if (last?.season_number > 0 && typeof last.air_date === "string" && last.air_date >= limit) return last.season_number;
  return undefined;
}

function mapDetail(r: any, type: "movie" | "tv"): TmdbItem {
  const title = type === "movie" ? r.title : r.name;
  const dateStr = type === "movie" ? r.release_date : r.first_air_date;
  return {
    id: `${type}-${r.id}`,
    tmdb_id: r.id,
    type,
    title: title ?? "Senza titolo",
    year: dateStr ? Number(String(dateStr).slice(0, 4)) : 0,
    rating: Number(r.vote_average ?? 0),
    voteCount: Number(r.vote_count ?? 0),
    popularity: Number(r.popularity ?? 0),
    overview: r.overview ?? "",
    posterUrl: posterUrl(r.poster_path, "w500"),
    backdropUrl: backdropUrl(r.backdrop_path, "w1280"),
    genres: (r.genres ?? []).map((g: any) => g.name).filter(Boolean),
    runtimeMin: type === "movie" ? r.runtime ?? undefined : r.episode_run_time?.[0] ?? undefined,
    seasons: type === "tv" ? r.number_of_seasons ?? undefined : undefined,
    seasonsInfo: type === "tv" && Array.isArray(r.seasons)
      ? r.seasons
          .filter((s: any) => s && s.season_number > 0 && (s.episode_count ?? 0) > 0)
          .map((s: any) => ({
            seasonNumber: s.season_number,
            episodeCount: s.episode_count ?? 0,
            airDate: s.air_date ?? null,
          }))
      : undefined,
    seriesStatus: type === "tv" ? (r.status ?? undefined) : undefined,
    genreIds: (r.genres ?? []).map((g: any) => Number(g.id)).filter(Boolean),
    episodes: type === "tv" ? r.number_of_episodes ?? undefined : undefined,
    airingSeason: type === "tv" ? airingSeasonOf(r) : undefined,
    originCountry: type === "tv" && Array.isArray(r.origin_country) ? r.origin_country : undefined,
    keywords: (r.keywords?.keywords ?? r.keywords?.results)?.map((k: any) => String(k.name).toLowerCase()),
    overviewEn: r.translations?.translations
      ?.find((t: any) => t.iso_639_1 === "en")?.data?.overview || undefined,
  };
}

export const tmdbSearch = createServerFn({ method: "GET" })
  .inputValidator((data) => z.object({ query: z.string().min(1).max(200), locale: z.string().optional() }).parse(data))
  .handler(async ({ data }) => runWithLocale(data.locale, async () => {
    const res = await tmdb<any>(`/search/multi`, { query: data.query, include_adult: "false", page: 1 });
    const items: TmdbItem[] = uniqueById<TmdbItem>((res.results ?? [])
      .map(mapMulti)
      .filter((x: TmdbItem | null): x is TmdbItem => x !== null))
      .slice(0, 30);
    return { items, similar: await similarTitles(data.query, res.results ?? []) };
  }));

/** TMDB ripete a volte la stessa voce nella stessa pagina di risultati. */
function uniqueById<T extends { id: string | number }>(items: T[]): T[] {
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

/** Il titolo o la persona non esiste (404): riprovare non serve, a differenza di un guasto. */
function isMissing(e: unknown): boolean {
  return e instanceof Error && e.message.startsWith("TMDB 404");
}

/** «Forse cercavi»: solo se tra i risultati nessun titolo noto contiene quello che è stato scritto. */
async function similarTitles(query: string, found: any[]): Promise<TmdbItem[]> {
  const q = plainTitle(query);
  const known = (r: any) => Number(r.vote_count ?? 0) >= KNOWN_TITLE_VOTES;
  const names = (r: any): (string | undefined)[] => [r.title ?? r.name, r.original_title ?? r.original_name];
  if (q.length < 4 || found.some((r) => known(r) && names(r).some((n) => n && plainTitle(n).includes(q)))) return [];
  const pages = await Promise.all(typoQueries(query).map((piece) =>
    tmdb<any>(`/search/multi`, { query: piece, include_adult: "false", page: 1 }).catch(() => null)));
  const near = new Map<string, { item: TmdbItem; typo: number }>();
  for (const r of pages.flatMap((p) => p?.results ?? [])) {
    const item = known(r) ? mapMulti(r) : null;
    const typo = item && titleTypo(q, names(r));
    if (item && typo != null) near.set(item.id, { item, typo });
  }
  const already = new Set(found.map((r) => `${r.media_type}-${r.id}`));
  return [...near.values()]
    .filter(({ item }) => !already.has(item.id))
    .sort((a, b) => a.typo - b.typo || (b.item.voteCount ?? 0) - (a.item.voteCount ?? 0))
    .slice(0, 6)
    .map(({ item }) => item);
}

export interface PersonResult {
  id: number;
  name: string;
  department: string;   // "Acting" | "Directing" | ...
  profileUrl: string | null;
  knownForTitles: string;  // 2-3 titoli noti, per contesto
  popularity: number;
}

/** Ricerca persone (attori/registi). `role` filtra per reparto principale. */
export const tmdbSearchPeople = createServerFn({ method: "GET" })
  .inputValidator((data) => z.object({
    query: z.string().min(1).max(200),
    role: z.enum(["actor", "director", "any"]).default("any"),
    locale: z.string().optional(),
  }).parse(data))
  .handler(async ({ data }) => runWithLocale(data.locale, async () => {
    const res = await tmdb<any>(`/search/person`, { query: data.query, include_adult: "false", page: 1 });
    let people: PersonResult[] = (res.results ?? []).map((p: any) => ({
      id: p.id,
      name: p.name ?? "",
      department: p.known_for_department ?? "",
      profileUrl: p.profile_path ? `${IMG_BASE}/w185${p.profile_path}` : null,
      knownForTitles: (p.known_for ?? [])
        .map((k: any) => k.title ?? k.name)
        .filter(Boolean)
        .slice(0, 3)
        .join(" · "),
      popularity: Number(p.popularity ?? 0),
    })).filter((p: PersonResult) => p.name);

    if (data.role === "actor") people = people.filter((p) => p.department === "Acting");
    else if (data.role === "director") people = people.filter((p) => p.department === "Directing" || p.department === "Writing");

    people.sort((a, b) => b.popularity - a.popularity);
    return { people: uniqueById(people).slice(0, 30) };
  }));

function cleanMatchTitle(title: string): { title: string; year?: number } {
  const paren = title.match(/^(.+?)\s*\((\d{4})\)\s*$/);
  if (paren) return { title: paren[1].trim(), year: Number(paren[2]) };
  return { title: title.trim() };
}

function rankMatches(mapped: TmdbItem[], q: { title: string; year?: number }): TmdbItem[] {
  const want = q.title.toLowerCase();
  return [...mapped].sort((a, b) => {
    const ay = q.year && a.year === q.year ? 1 : 0;
    const by = q.year && b.year === q.year ? 1 : 0;
    if (ay !== by) return by - ay;
    const at = a.title.toLowerCase() === want ? 1 : 0;
    const bt = b.title.toLowerCase() === want ? 1 : 0;
    if (at !== bt) return bt - at;
    const aInc = a.title.toLowerCase().includes(want) ? 1 : 0;
    const bInc = b.title.toLowerCase().includes(want) ? 1 : 0;
    if (aInc !== bInc) return bInc - aInc;
    // Omonimi (es. Scrubs 2001 vs revival): la popularity premia il trending
    // del momento e sceglie la serie NUOVA; il vote_count storico identifica
    // quella che l'utente ha realmente visto. Senza anno, vince lo storico.
    const av = a.voteCount ?? 0;
    const bv = b.voteCount ?? 0;
    if (av !== bv) return bv - av;
    return b.popularity - a.popularity;
  });
}

/** Match esatto via id TVDB (export GDPR TV Time) — niente ambiguità di titolo. */
async function matchByTvdbId(tvdbId: number): Promise<TmdbItem | null> {
  try {
    const found = await tmdb<any>(`/find/${tvdbId}`, { external_source: "tvdb_id" });
    const tv = (found.tv_results ?? [])[0];
    if (!tv) return null;
    return await enrichDiscoverRow(tv, "tv");
  } catch {
    return null;
  }
}

/** Match per titolo (best guess) con priorità all'id TVDB quando disponibile. */
export const tmdbMatchTitles = createServerFn({ method: "POST" })
  .inputValidator((data) => z.object({
    items: z.array(z.object({
      title: z.string().min(1),
      year: z.number().int().optional(),
      type: z.enum(["movie", "tv"]).optional(),
      tvdbId: z.number().int().positive().optional(),
    })).max(80),
    locale: z.string().optional(),
  }).parse(data))
  .handler(async ({ data }) => runWithLocale(data.locale, async () => {
    const results = await Promise.all(data.items.map(async (raw) => {
      // Id TVDB presente → match esatto, la ricerca per titolo è solo fallback.
      if (raw.tvdbId && raw.type !== "movie") {
        const exact = await matchByTvdbId(raw.tvdbId);
        if (exact) return { query: raw, match: exact, suggestions: [exact] };
      }
      const cleaned = cleanMatchTitle(raw.title);
      const q = {
        title: cleaned.title,
        year: raw.year ?? cleaned.year,
        type: raw.type,
      };
      try {
        const endpoint = q.type ? `/search/${q.type}` : `/search/multi`;
        const params: Record<string, string | number> = { query: q.title, include_adult: "false", page: 1 };
        if (q.year && q.type === "movie") params.year = q.year;
        if (q.year && q.type === "tv") params.first_air_date_year = q.year;
        const res = await tmdb<any>(endpoint, params);
        const raws = (res.results ?? []).slice(0, 8);
        const mapped = raws.map((r: any) => mapMulti(q.type ? { ...r, media_type: q.type } : r)).filter((x: TmdbItem | null): x is TmdbItem => !!x);
        const ranked = rankMatches(mapped, q);
        return { query: raw, match: ranked[0] ?? null, suggestions: ranked.slice(0, 6) };
      } catch {
        return { query: raw, match: null, suggestions: [] as TmdbItem[] };
      }
    }));
    return { results };
  }));

/** Dove sta su TMDB la puntata con questo id TheTVDB; null se non c'è o è di un'altra scheda. */
async function episodeByTvdbId(tmdbId: number, tvdbId: number): Promise<string | null> {
  type Found = {
    tv_episode_results?: { show_id: number; season_number: number; episode_number: number }[];
  };
  const read = () => tmdb<Found>(`/find/${tvdbId}`, { external_source: "tvdb_id" });
  // Un secondo tentativo: se cade anche quello l'import si ferma, meglio che numeri a metà.
  const found = await read().catch(read);
  // Le puntate speciali (stagione 0) l'app non le segue.
  const ep = found.tv_episode_results?.find((e) => e.show_id === tmdbId && e.season_number > 0);
  return ep ? `S${ep.season_number}E${ep.episode_number}` : null;
}

/**
 * Quali serie di TV Time (numeri TheTVDB) sono numerate diversamente su TMDB. Si guarda
 * l'ultima puntata vista; se qualcuna va oltre la fine della stagione, l'ultima di ognuna.
 */
export const tmdbShowsToRenumber = createServerFn({ method: "POST" })
  .inputValidator((data) => z.object({
    items: z.array(z.object({
      tmdbId: z.number().int().positive(),
      /** Ultima puntata vista di ogni stagione, in ordine. */
      lastSeen: z.array(z.object({
        season: z.number().int().positive(),
        episode: z.number().int().positive(),
        tvdbId: z.number().int().positive().optional(),
      })).max(100),
    })).max(30)
      // Ogni stagione può costare una lettura TMDB: il tetto vale per tutta la richiesta.
      .refine((items) => items.reduce((n, i) => n + i.lastSeen.length, 0) <= 200),
  }).parse(data))
  .handler(async ({ data }): Promise<{ tmdbIds: number[] }> => {
    const checked = await Promise.all(data.items.map(async ({ tmdbId, lastSeen }) => {
      const show = await tmdb<{ seasons?: { season_number: number; episode_count: number }[] }>(
        `/tv/${tmdbId}`,
      );
      const count = new Map((show.seasons ?? []).map((s) => [s.season_number, s.episode_count]));
      const beyond = lastSeen.some((e) => e.episode > (count.get(e.season) ?? 0));
      const moved = await Promise.all((beyond ? lastSeen : lastSeen.slice(-1)).map(async (e) => {
        const real = e.tvdbId ? await episodeByTvdbId(tmdbId, e.tvdbId) : null;
        return real !== null && real !== `S${e.season}E${e.episode}`;
      }));
      return moved.includes(true) ? tmdbId : null;
    }));
    return { tmdbIds: checked.filter((id): id is number => id !== null) };
  });

/** Numeri TMDB di un gruppo di puntate, dai loro id TheTVDB. */
export const tmdbEpisodesByTvdbId = createServerFn({ method: "POST" })
  .inputValidator((data) => z.object({
    tmdbId: z.number().int().positive(),
    tvdbIds: z.array(z.number().int().positive()).max(200),
  }).parse(data))
  .handler(async ({ data }): Promise<{ episodes: (string | null)[] }> => ({
    episodes: await Promise.all(data.tvdbIds.map((id) => episodeByTvdbId(data.tmdbId, id))),
  }));

export const tmdbTrending = createServerFn({ method: "GET" })
  .inputValidator((data) => z.object({ window: z.enum(["day", "week"]).default("week"), locale: z.string().optional() }).parse(data ?? {}))
  .handler(async ({ data }) => runWithLocale(data.locale, async () => {
    const res = await tmdb<any>(`/trending/all/${data.window}`);
    const items = (res.results ?? [])
      .map(mapMulti)
      .filter((x: TmdbItem | null): x is TmdbItem => x !== null)
      .slice(0, 20);
    return { items };
  }));

export const tmdbDetail = createServerFn({ method: "GET" })
  .inputValidator((data) => z.object({ type: z.enum(["movie", "tv"]), tmdbId: z.number().int().positive(), locale: z.string().optional() }).parse(data))
  .handler(async ({ data }) => runWithLocale(data.locale, async () => {
    const res = await tmdb<any>(`/${data.type}/${data.tmdbId}`).catch((e: unknown) => {
      if (isMissing(e)) return null;
      throw e;
    });
    if (!res) return { item: null };
    // Fallback EN per la trama se manca nella lingua scelta.
    if (!res.overview?.trim() && currentTmdbLanguage().slice(0, 2) !== "en") {
      try {
        const r = await tmdbFetch(`/${data.type}/${data.tmdbId}`, "en-US");
        if (r.ok) { const en = await r.json(); if (en.overview?.trim()) res.overview = en.overview; }
      } catch { /* ignore */ }
    }
    return { item: mapDetail(res, data.type) };
  }));

// ============================================================
// Ricerca avanzata / esplora catalogo (sezione Cerca)
// ============================================================

/** Un tipo per pagina di /discover, con i filtri applicati. */
async function discoverTypePage(
  type: "movie" | "tv",
  opts: {
    genreIds: number[];
    minRating: number;
    minVotes: number;
    yearFrom?: number;
    yearTo?: number;
    sort: "popularity" | "rating" | "recent";
    page: number;
  },
): Promise<TmdbItem[]> {
  const sortBy = opts.sort === "rating"
    ? "vote_average.desc"
    : opts.sort === "recent"
      ? (type === "movie" ? "primary_release_date.desc" : "first_air_date.desc")
      : "popularity.desc";

  // Ordinando per voto serve una soglia di voti alta, altrimenti TMDB pesca
  // titoli oscuri con pochissimi voti a 10/10.
  const minVotes = opts.sort === "rating" ? Math.max(opts.minVotes, 300) : opts.minVotes;
  const params: Record<string, string | number> = {
    sort_by: sortBy,
    include_adult: "false",
    "vote_count.gte": minVotes,
    page: opts.page,
  };
  if (opts.minRating > 0) params["vote_average.gte"] = opts.minRating;
  if (opts.genreIds.length) params.with_genres = opts.genreIds.slice(0, 5).join("|");
  if (type === "movie") {
    params.region = "IT";
    if (opts.yearFrom) params["primary_release_date.gte"] = `${opts.yearFrom}-01-01`;
    if (opts.yearTo) params["primary_release_date.lte"] = `${opts.yearTo}-12-31`;
    // Ordinando per data serve un tetto per non pescare uscite future senza voti.
    if (opts.sort === "recent") params["primary_release_date.lte"] = new Date().toISOString().slice(0, 10);
  } else {
    params.watch_region = "IT";
    if (opts.yearFrom) params["first_air_date.gte"] = `${opts.yearFrom}-01-01`;
    if (opts.yearTo) params["first_air_date.lte"] = `${opts.yearTo}-12-31`;
    if (opts.sort === "recent") params["first_air_date.lte"] = new Date().toISOString().slice(0, 10);
  }

  const res = await tmdb<any>(type === "movie" ? "/discover/movie" : "/discover/tv", params);
  return (res.results ?? [])
    .map((r: any) => mapMulti({ ...r, media_type: type }))
    .filter((x: TmdbItem | null): x is TmdbItem => x !== null);
}

/** Esplora l'intero catalogo TMDB con filtri avanzati (senza query testuale). */
export const tmdbDiscover = createServerFn({ method: "GET" })
  .inputValidator((data) => z.object({
    type: z.enum(["all", "movie", "tv"]).default("all"),
    genres: z.array(z.string()).default([]),
    minRating: z.number().min(0).max(10).default(0),
    minVotes: z.number().int().min(0).default(50),
    yearFrom: z.number().int().optional(),
    yearTo: z.number().int().optional(),
    sort: z.enum(["popularity", "rating", "recent"]).default("popularity"),
    page: z.number().int().min(1).max(20).default(1),
    locale: z.string().optional(),
  }).parse(data ?? {}))
  .handler(async ({ data }) => runWithLocale(data.locale, async () => {
    const types: ("movie" | "tv")[] = data.type === "all" ? ["movie", "tv"] : [data.type];
    const perType = await Promise.all(types.map(t => discoverTypePage(t, {
      genreIds: tmdbGenreIds(data.genres, t),
      minRating: data.minRating,
      minVotes: data.minVotes,
      yearFrom: data.yearFrom,
      yearTo: data.yearTo,
      sort: data.sort,
      page: data.page,
    }).catch(() => [] as TmdbItem[])));

    // Merge dei due tipi mantenendo l'ordine richiesto (interleave per non
    // mettere tutti i film prima di tutte le serie in modalità "all").
    let items: TmdbItem[];
    if (perType.length === 2) {
      const [a, b] = perType;
      const merged: TmdbItem[] = [];
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if (a[i]) merged.push(a[i]!);
        if (b[i]) merged.push(b[i]!);
      }
      items = merged;
    } else {
      items = perType[0] ?? [];
    }
    return { items: uniqueById(items), page: data.page };
  }));

export interface EpisodeInfo {
  episodeNumber: number;
  name: string;
  overview: string;
  airDate: string | null;
  runtime: number | null;
  voteAverage: number;
  voteCount: number;
  stillUrl: string | null;
  /** "standard" | "finale" | "mid_season" */
  episodeType?: string;
}
/** Nome episodio "segnaposto" TMDB (nessuna traduzione reale) in varie lingue. */
function isGenericEpisodeName(name: string | undefined | null): boolean {
  if (!name || !name.trim()) return true;
  return /^(episodio|episode|folge|épisode|episodi|cap[íi]tulo)\s*\d+$/i.test(name.trim());
}

export const tmdbSeason = createServerFn({ method: "GET" })
  .inputValidator((data) => z.object({
    tmdbId: z.number().int().positive(),
    seasonNumber: z.number().int().min(0),
    locale: z.string().optional(),
  }).parse(data))
  .handler(async ({ data }) => runWithLocale(data.locale, async () => {
    const res = await tmdb<any>(`/tv/${data.tmdbId}/season/${data.seasonNumber}`);
    const localized: any[] = res.episodes ?? [];

    // Fallback EN: se TMDB non ha la traduzione degli episodi nella lingua scelta
    // (nomi segnaposto "Episodio N" e trame vuote), riempi i buchi con l'inglese.
    const lang = currentTmdbLanguage();
    const needsFallback = lang.slice(0, 2) !== "en" && localized.some(
      e => isGenericEpisodeName(e.name) || !e.overview?.trim(),
    );
    let enMap = new Map<number, any>();
    let enSeason: any = null;
    if (needsFallback) {
      try {
        const r = await tmdbFetch(`/tv/${data.tmdbId}/season/${data.seasonNumber}`, "en-US");
        if (r.ok) {
          enSeason = await r.json();
          for (const e of (enSeason.episodes ?? [])) enMap.set(e.episode_number, e);
        }
      } catch { /* fallback non disponibile — teniamo i dati localizzati */ }
    }

    const episodes: EpisodeInfo[] = localized.map((e: any) => {
      const en = enMap.get(e.episode_number);
      const name = !isGenericEpisodeName(e.name)
        ? e.name
        : (en?.name && !isGenericEpisodeName(en.name) ? en.name : (e.name ?? `Episodio ${e.episode_number}`));
      const overview = e.overview?.trim() ? e.overview : (en?.overview ?? "");
      return {
        episodeNumber: e.episode_number,
        name,
        overview,
        airDate: e.air_date ?? null,
        runtime: e.runtime ?? null,
        voteAverage: Number(e.vote_average ?? 0),
        voteCount: Number(e.vote_count ?? 0),
        stillUrl: e.still_path ? `${IMG_BASE}/w300${e.still_path}` : null,
        episodeType: e.episode_type ?? undefined,
      };
    });
    return {
      seasonNumber: res.season_number,
      name: res.name ?? `Stagione ${res.season_number}`,
      overview: res.overview?.trim() ? res.overview : (enSeason?.overview ?? ""),
      posterUrl: res.poster_path ? `${IMG_BASE}/w342${res.poster_path}` : null,
      episodes,
    };
  }));

/** I numeri degli episodi già usciti, stagione per stagione: in certe serie la stagione 2 parte da 62. */
export const tmdbAiredEpisodes = createServerFn({ method: "GET" })
  .inputValidator((data) => z.object({
    tmdbId: z.number().int().positive(),
    seasons: z.array(z.number().int().positive()).max(200),
  }).parse(data))
  .handler(async ({ data }): Promise<{ seasonNumber: number; episodes: number[] }[]> => {
    const today = new Date().toISOString().slice(0, 10);
    // TMDB accetta venti stagioni per lettura.
    const chunks = Array.from({ length: Math.ceil(data.seasons.length / 20) }, (_, i) =>
      data.seasons.slice(i * 20, i * 20 + 20),
    );
    const parts = await Promise.all(chunks.map((seasons) =>
      tmdb<any>(`/tv/${data.tmdbId}`, { append_to_response: seasons.map((n) => `season/${n}`).join(",") }),
    ));
    return chunks.flatMap((seasons, i) => seasons.map((n) => ({
      seasonNumber: n,
      episodes: ((parts[i]![`season/${n}`]?.episodes ?? []) as any[])
        .filter((e) => e.air_date && e.air_date <= today)
        .map((e) => Number(e.episode_number)),
    })));
  });

export interface CastMember {
  id: number;
  name: string;
  character: string;
  profileUrl: string | null;
  order: number;
}
export const tmdbCredits = createServerFn({ method: "GET" })
  .inputValidator((data) => z.object({ type: z.enum(["movie", "tv"]), tmdbId: z.number().int().positive(), locale: z.string().optional() }).parse(data))
  .handler(async ({ data }) => runWithLocale(data.locale, async () => {
    // Per le serie /credits torna solo il cast dell'ultima stagione:
    // aggregate_credits aggrega tutte le stagioni (i personaggi stanno in roles[]).
    const endpoint = data.type === "tv"
      ? `/tv/${data.tmdbId}/aggregate_credits`
      : `/movie/${data.tmdbId}/credits`;
    const res = await tmdb<any>(endpoint);
    const cast: CastMember[] = (res.cast ?? [])
      .slice(0, 40)
      .map((c: any) => ({
        id: c.id,
        name: c.name ?? "",
        character: c.character
          ?? (c.roles ?? []).map((r: any) => r.character).filter(Boolean).slice(0, 2).join(" / "),
        profileUrl: c.profile_path ? `${IMG_BASE}/w185${c.profile_path}` : null,
        order: c.order ?? 999,
      }));
    return { cast };
  }));

export interface TrailerInfo {
  key: string;   // id YouTube
  name: string;
  type: string;  // Trailer | Teaser
}

/** Trailer YouTube del titolo. Prova nella lingua scelta, poi fallback EN. */
export const tmdbVideos = createServerFn({ method: "GET" })
  .inputValidator((data) => z.object({ type: z.enum(["movie", "tv"]), tmdbId: z.number().int().positive(), locale: z.string().optional() }).parse(data))
  .handler(async ({ data }) => runWithLocale(data.locale, async () => {
    const collect = (results: any[]): any[] =>
      (results ?? []).filter(v => v.site === "YouTube" && (v.type === "Trailer" || v.type === "Teaser"));

    let vids: any[] = [];
    try { vids = collect((await tmdb<any>(`/${data.type}/${data.tmdbId}/videos`)).results); }
    catch { /* ignore */ }

    // Se nella lingua scelta non ci sono trailer, prova in inglese.
    if (!vids.length && currentTmdbLanguage().slice(0, 2) !== "en") {
      try {
        const r = await tmdbFetch(`/${data.type}/${data.tmdbId}/videos`, "en-US");
        if (r.ok) vids = collect((await r.json()).results);
      } catch { /* ignore */ }
    }

    // Ordine: Trailer prima dei Teaser, ufficiali prima.
    vids.sort((a, b) => {
      const ta = a.type === "Trailer" ? 0 : 1;
      const tb = b.type === "Trailer" ? 0 : 1;
      if (ta !== tb) return ta - tb;
      return (b.official ? 1 : 0) - (a.official ? 1 : 0);
    });

    const trailers: TrailerInfo[] = vids.slice(0, 3).map(v => ({
      key: v.key,
      name: v.name ?? "",
      type: v.type,
    }));
    return { trailers };
  }));

export interface PersonCredit {
  id: number;
  type: "movie" | "tv";
  title: string;
  character: string;
  year: number;
  posterUrl: string | null;
  popularity: number;
  voteCount: number;
  /** "crew": regia, sceneggiatura o ideazione; "guest": ospite nei panni di sé. */
  role: "cast" | "crew" | "guest";
}
export interface PersonDetail {
  id: number;
  name: string;
  biography: string;
  birthday: string | null;
  deathday: string | null;
  placeOfBirth: string | null;
  knownFor: string;
  profileUrl: string | null;
  credits: PersonCredit[];
  knownForCredits: PersonCredit[];
  guestCredits: PersonCredit[];
}
export const tmdbPerson = createServerFn({ method: "GET" })
  .inputValidator((data) => z.object({ personId: z.number().int().positive(), locale: z.string().optional() }).parse(data))
  .handler(async ({ data }) => runWithLocale(data.locale, async () => {
    const found = await Promise.all([
      tmdb<any>(`/person/${data.personId}`),
      tmdb<any>(`/person/${data.personId}/combined_credits`),
    ]).catch((e: unknown) => {
      if (isMissing(e)) return null;
      throw e;
    });
    if (!found) return { person: null };
    const [p, credits] = found;
    // Fallback biography EN se manca nella lingua scelta
    let biography: string = p.biography ?? "";
    if (!biography) {
      try {
        const r = await tmdbFetch(`/person/${data.personId}`, "en-US");
        if (r.ok) { const j = await r.json(); biography = j.biography ?? ""; }
      } catch { /* ignore */ }
    }
    const authored = (credits.crew ?? []).filter((c: any) =>
      ["Director", "Creator", "Writer", "Screenplay"].includes(c.job));
    // Chi dirige o scrive ha prima le sue opere: altrimenti di un regista restano solo le ospitate.
    const all = ["Directing", "Writing"].includes(p.known_for_department)
      ? [...authored, ...(credits.cast ?? [])]
      : [...(credits.cast ?? []), ...authored];
    const list: PersonCredit[] = all
      .filter((c: any) => c.media_type === "movie" || c.media_type === "tv")
      .map((c: any) => {
        const type: "movie" | "tv" = c.media_type;
        const title = type === "movie" ? c.title : c.name;
        const dateStr = type === "movie" ? c.release_date : c.first_air_date;
        return {
          id: c.id,
          type,
          title: title ?? "Senza titolo",
          character: c.character ?? "",
          year: dateStr ? Number(String(dateStr).slice(0, 4)) : 0,
          posterUrl: c.poster_path ? `${IMG_BASE}/w185${c.poster_path}` : null,
          popularity: Number(c.popularity ?? 0),
          voteCount: Number(c.vote_count ?? 0),
          role: c.job ? "crew" : /^(self|himself|herself|themselves)\b/i.test(c.character ?? "") ? "guest" : "cast",
        };
      });
    // Dedup su id+type, poi ordina per anno desc (0 in fondo) e popolarità
    const seen = new Set<string>();
    const dedup = list.filter(c => {
      const k = `${c.type}-${c.id}`;
      if (seen.has(k)) return false;
      seen.add(k); return true;
    });
    dedup.sort((a, b) => {
      if (!a.year && b.year) return 1;
      if (a.year && !b.year) return -1;
      if (a.year !== b.year) return b.year - a.year;
      return b.popularity - a.popularity;
    });
    // Una sola lettura in inglese per tutti i titoli non in alfabeto latino.
    if (dedup.some((c) => !readable(c.title))) {
      try {
        const res = await tmdbFetch(`/person/${data.personId}/combined_credits`, "en-US");
        const en = res.ok ? await res.json() : {};
        const titles = new Map<string, string>(
          [...(en.cast ?? []), ...(en.crew ?? [])].map((c: { media_type?: string; id: number; title?: string; name?: string }) => [`${c.media_type}-${c.id}`, c.title ?? c.name ?? ""]),
        );
        for (const c of dedup) {
          const english = titles.get(`${c.type}-${c.id}`);
          if (!readable(c.title) && english && readable(english)) c.title = english;
        }
      } catch { /* resta il titolo originale */ }
    }
    const detail: PersonDetail = {
      id: p.id,
      name: p.name ?? "",
      biography,
      birthday: p.birthday ?? null,
      deathday: p.deathday ?? null,
      placeOfBirth: p.place_of_birth ?? null,
      knownFor: p.known_for_department ?? "",
      profileUrl: p.profile_path ? `${IMG_BASE}/w342${p.profile_path}` : null,
      knownForCredits: dedup
        .filter((c) => c.role !== "guest" && c.voteCount > 0)
        .sort((a, b) => b.voteCount - a.voteCount)
        .slice(0, 6),
      credits: dedup.filter((c) => c.role !== "guest").slice(0, 60),
      guestCredits: dedup.filter((c) => c.role === "guest").slice(0, 30),
    };
    return { person: detail };
  }));

export interface ProviderInfo {
  id: number;
  name: string;
  logoUrl: string | null;
}
export interface WatchProviders {
  link: string | null;
  flatrate: ProviderInfo[];
  rent: ProviderInfo[];
  buy: ProviderInfo[];
  free: ProviderInfo[];
  ads: ProviderInfo[];
}
function mapProvider(p: any): ProviderInfo {
  return { id: p.provider_id, name: p.provider_name, logoUrl: p.logo_path ? `${IMG_BASE}/w92${p.logo_path}` : null };
}
async function fetchProviders(type: "movie" | "tv", tmdbId: number, region = "IT"): Promise<WatchProviders> {
  const res = await tmdb<any>(`/${type}/${tmdbId}/watch/providers`);
  const r = res.results?.[region] ?? {};
  return {
    link: r.link ?? null,
    flatrate: (r.flatrate ?? []).map(mapProvider),
    rent: (r.rent ?? []).map(mapProvider),
    buy: (r.buy ?? []).map(mapProvider),
    free: (r.free ?? []).map(mapProvider),
    ads: (r.ads ?? []).map(mapProvider),
  };
}

export const tmdbWatchProviders = createServerFn({ method: "GET" })
  .inputValidator((data) => z.object({ type: z.enum(["movie", "tv"]), tmdbId: z.number().int().positive(), region: z.string().length(2).default("IT") }).parse(data))
  .handler(async ({ data }) => ({ providers: await fetchProviders(data.type, data.tmdbId, data.region) }));

/** Disponibilità a colpo d'occhio per le copertine. */
export type AvailabilityStatus = "streaming" | "theaters" | "upcoming" | "rent" | "none";
export interface AvailabilityInfo {
  status: AvailabilityStatus;
  providers: ProviderInfo[];
  releaseDate?: string | null;
}

/** Tipi TMDB release_dates: 2/3 = cinema, 4 = digitale, 5 = fisico. */
function firstDateOfTypes(rel: any[], types: number[]): string | null {
  const dates = rel
    .filter((d: any) => types.includes(Number(d.type)))
    .map((d: any) => String(d.release_date ?? ""))
    .filter(Boolean)
    .sort();
  return dates[0] ?? null;
}

/**
 * Disponibilità per una lista di titoli, in batch.
 * Una sola chiamata TMDB per titolo grazie ad append_to_response.
 */
export const tmdbAvailability = createServerFn({ method: "POST" })
  .inputValidator((data) => z.object({
    items: z.array(z.object({
      type: z.enum(["movie", "tv"]),
      tmdbId: z.number().int().positive(),
    })).max(40),
    region: z.string().length(2).default("IT"),
  }).parse(data))
  .handler(async ({ data }) => {
    const region = data.region.toUpperCase();
    const nowIso = new Date().toISOString();
    const today = nowIso.slice(0, 10);
    const availability: Record<string, AvailabilityInfo> = {};

    await Promise.all(data.items.map(async (it) => {
      const key = `${it.type}-${it.tmdbId}`;
      try {
        const append = it.type === "movie" ? "watch/providers,release_dates" : "watch/providers";
        const res = await tmdb<any>(`/${it.type}/${it.tmdbId}`, { append_to_response: append });
        const r = res["watch/providers"]?.results?.[region] ?? {};

        // In abbonamento / gratis / con pubblicità: è la risposta migliore.
        const streaming = uniqueById([...(r.flatrate ?? []), ...(r.free ?? []), ...(r.ads ?? [])].map(mapProvider));
        if (streaming.length) {
          availability[key] = { status: "streaming", providers: streaming };
          return;
        }

        if (it.type === "movie") {
          const results = res.release_dates?.results ?? [];
          const local = results.find((x: any) => x.iso_3166_1 === region)
            ?? results.find((x: any) => x.iso_3166_1 === "US");
          const rel = local?.release_dates ?? [];
          const theatrical = firstDateOfTypes(rel, [2, 3]);
          const digital = firstDateOfTypes(rel, [4, 5]);

          if (theatrical && theatrical > nowIso) {
            availability[key] = { status: "upcoming", providers: [], releaseDate: theatrical.slice(0, 10) };
            return;
          }
          // Uscito al cinema, non ancora in digitale: verosimilmente ancora in sala.
          if (theatrical && (!digital || digital > nowIso)) {
            const days = (Date.now() - Date.parse(theatrical)) / 86_400_000;
            if (days <= 120) {
              availability[key] = { status: "theaters", providers: [], releaseDate: theatrical.slice(0, 10) };
              return;
            }
          }
          // Nessuna data per la regione ma uscita globale futura.
          if (!theatrical && res.release_date && String(res.release_date) > today) {
            availability[key] = { status: "upcoming", providers: [], releaseDate: String(res.release_date) };
            return;
          }
        }

        const rentBuy = uniqueById([...(r.rent ?? []), ...(r.buy ?? [])].map(mapProvider));
        availability[key] = rentBuy.length
          ? { status: "rent", providers: rentBuy.slice(0, 3) }
          : { status: "none", providers: [] };
      } catch {
        availability[key] = { status: "none", providers: [] };
      }
    }));

    return { availability };
  });

export interface UpcomingMovie extends TmdbItem {
  releaseDate: string;
}

export interface CinemaTitleMatch {
  title: string;
  match: TmdbItem | null;
}

/**
 * Abbina i titoli dei programmi dei cinema (I miei cinema) a TMDB. Diverso da
 * tmdbMatchTitles: un film in sala è recente, quindi fra gli omonimi vince il
 * più nuovo, non il più votato di sempre. Toglie «V.O.», «3D», «IMAX»…
 */
export const tmdbMatchCinemaTitles = createServerFn({ method: "POST" })
  .inputValidator((data) => z.object({
    titles: z.array(z.string().min(1).max(200)).max(80),
    locale: z.string().optional(),
  }).parse(data))
  .handler(async ({ data }) => runWithLocale(data.locale, async () => {
    const minYear = new Date().getFullYear() - 2;
    const clean = (t: string) => t
      .replace(/\s*[-–(\[]\s*(v\.?\s?o\.?|versione originale|lingua originale|sottotitolat\w*|3d|imax|4dx|dolby atmos|evento speciale)(?![a-z])[^)\]]*[)\]]?\s*$/i, "")
      .trim();
    const results: CinemaTitleMatch[] = await Promise.all(data.titles.map(async (title) => {
      try {
        const res = await tmdb<any>(`/search/movie`, { query: clean(title) || title, include_adult: "false", region: "IT", page: 1 });
        const raws: any[] = res.results ?? [];
        const recent = raws
          .filter(r => Number(String(r.release_date ?? "").slice(0, 4)) >= minYear)
          .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
        // «King» è King, non il «Mufasa: The Lion King» più popolare.
        const wanted = (clean(title) || title).toLowerCase();
        const best = recent.find(r => [r.title, r.original_title].some(x => String(x ?? "").toLowerCase() === wanted))
          ?? recent[0];
        return { title, match: best ? mapMulti({ ...best, media_type: "movie" }) : null };
      } catch {
        return { title, match: null };
      }
    }));
    return { results };
  }));

/**
 * Prima uscita al cinema (tipo 2 o 3) nel paese, da /release_dates. Null se non c'è
 * o se è la riedizione di un film già uscito nel mondo prima di minYear.
 */
async function regionalReleaseDate(movieId: number, region: string, minYear: number): Promise<string | null> {
  try {
    const res = await tmdb<any>(`/movie/${movieId}/release_dates`);
    const old = (res.results ?? []).some((c: any) =>
      (c.release_dates ?? []).some((d: any) => Number(String(d.release_date).slice(0, 4)) < minYear));
    if (old) return null;
    const country = (res.results ?? []).find((c: any) => c.iso_3166_1 === region);
    const dates: string[] = (country?.release_dates ?? [])
      .filter((d: any) => d.type === 2 || d.type === 3)
      .map((d: any) => String(d.release_date ?? "").slice(0, 10))
      .filter(Boolean)
      .sort();
    return dates[0] ?? null;
  } catch {
    return null;
  }
}
const readable = (s: string) => !!s && (!/\p{L}/u.test(s) || /\p{Script=Latin}/u.test(s));

/**
 * TMDB dà il titolo originale quando manca la traduzione. Se non è in alfabeto latino
 * si prova quello inglese; null se non c'è neanche quello.
 */
async function readableTitle(type: "movie" | "tv", id: number, title: string): Promise<string | null> {
  if (readable(title)) return title;
  try {
    const res = await tmdbFetch(`/${type}/${id}`, "en-US");
    if (!res.ok) return null;
    const en = await res.json();
    const english = String((type === "movie" ? en.title : en.name) ?? "");
    return readable(english) ? english : null;
  } catch {
    return null;
  }
}

export const tmdbUpcomingMovies = createServerFn({ method: "GET" })
  .inputValidator((data) => z.object({ region: z.string().length(2).default("IT"), locale: z.string().optional() }).parse(data ?? {}))
  .handler(async ({ data }) => runWithLocale(data.locale, async () => ({
    items: await sharedList(`movies-${data.region}`, () => upcomingMovies(data.region)),
  })));

async function upcomingMovies(region: string): Promise<UpcomingMovie[]> {
  const now = new Date();
  const in90 = new Date(now.getTime() + 90 * 86400000);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const from = fmt(now);
  const to = fmt(in90);
  // release_date (non primary_release_date): con region conta l'uscita in
  // quel paese, così entra anche il film uscito in USA il mese scorso che
  // arriva da noi la settimana prossima.
  // Quattro pagine: tutte le uscite di tre mesi (una settantina). Con meno restano
  // fuori i film poco popolari, cioè proprio quelli che uno non sa che escono.
  const pages = await Promise.all([1, 2, 3, 4].map(page => tmdb<any>(`/discover/movie`, {
    region,
    sort_by: "popularity.desc",
    "release_date.gte": from,
    "release_date.lte": to,
    with_release_type: "3|2",
    include_adult: "false",
    page,
  })));
  const seen = new Set<number>();
  const minYear = now.getFullYear() - 1;
  const raws = pages.flatMap(res => res.results ?? []).filter((r: any) => {
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    // Le riedizioni di film vecchi non sono uscite: in discover release_date
    // è la prima uscita mondiale.
    return Number(String(r.release_date ?? "").slice(0, 4)) >= minYear;
  });
  const found = await Promise.all(raws.map(async (r: any): Promise<UpcomingMovie | null> => {
    const releaseDate = await regionalReleaseDate(r.id, region, minYear);
    if (!releaseDate || releaseDate < from || releaseDate > to) return null;
    const base = mapMulti({ ...r, media_type: "movie" })!;
    const title = await readableTitle("movie", r.id, base.title);
    if (!title) return null;
    return { ...base, title, releaseDate };
  }));
  const items = found.filter((x): x is UpcomingMovie => x !== null);
  // Ordine cronologico ascendente (prima le uscite più vicine).
  items.sort((a, b) => {
    if (!a.releaseDate) return 1;
    if (!b.releaseDate) return -1;
    return a.releaseDate.localeCompare(b.releaseDate);
  });
  return items;
}

export interface NextEpisodeInfo {
  tmdb_id: number;
  title: string;
  posterUrl: string | null;
  status: string;
  nextEpisode: {
    /** "episode" = singolo episodio in onda; "premiere" = prima puntata di una nuova stagione annunciata. */
    kind: "episode" | "premiere";
    season: number;
    /** Presente solo se kind === "episode". */
    episode?: number;
    name: string;
    airDate: string;
    overview: string;
  } | null;
  providers: ProviderInfo[];
}

/** Restituisce true se la serie è chiusa e non avrà più episodi. */
function isDeadSeries(status: string): boolean {
  const s = (status || "").toLowerCase();
  return s === "ended" || s === "canceled" || s === "cancelled";
}

/** Trova il prossimo evento reale per una serie: episodio in arrivo o premiere di stagione. */
async function nextEventForTv(tmdbId: number, region: string, today: string): Promise<NextEpisodeInfo | null> {
  let det: any;
  try {
    det = await tmdb<any>(`/tv/${tmdbId}`, { append_to_response: "watch/providers" });
  } catch {
    return null;
  }
  const status: string = det.status ?? "";
  const title: string = det.name ?? "Serie";
  const poster = posterUrl(det.poster_path);

  // 1) Prossimo episodio con air_date reale nel futuro (o oggi).
  const nxt = det.next_episode_to_air;
  let event: NextEpisodeInfo["nextEpisode"] = null;
  if (nxt?.air_date && nxt.air_date >= today) {
    event = {
      kind: "episode",
      season: nxt.season_number,
      episode: nxt.episode_number,
      name: nxt.name ?? "",
      airDate: nxt.air_date,
      overview: nxt.overview ?? "",
    };
  } else {
    // 2) Fallback: cerca la prossima stagione annunciata con air_date valido nel futuro.
    //    Escludi "Season 0" (speciali) e stagioni con air_date nel passato.
    const seasons: any[] = Array.isArray(det.seasons) ? det.seasons : [];
    const future = seasons
      .filter(s => s && s.season_number > 0 && typeof s.air_date === "string" && s.air_date >= today)
      .sort((a, b) => (a.air_date as string).localeCompare(b.air_date as string));
    const premiere = future[0];
    if (premiere) {
      event = {
        kind: "premiere",
        season: premiere.season_number,
        name: premiere.name ?? `Stagione ${premiere.season_number}`,
        airDate: premiere.air_date,
        overview: premiere.overview ?? "",
      };
    }
  }

  // Nessun evento reale → serie senza uscite programmate: la scartiamo a monte.
  if (!event) return null;

  // Se la serie risulta "chiusa" ma abbiamo trovato comunque un evento futuro
  // (raro: TMDB a volte non aggiorna lo status), fidiamoci dell'evento.
  // Se invece non c'è evento e lo status è chiuso, siamo già usciti sopra.

  const wp = det["watch/providers"]?.results?.[region] ?? {};
  const offers: any[] = wp.flatrate?.length ? wp.flatrate : wp.free?.length ? wp.free : (wp.ads ?? []);
  const providers = offers.map(mapProvider);

  return { tmdb_id: tmdbId, title, posterUrl: poster, status, nextEpisode: event, providers };
}

export const tmdbNextEpisodes = createServerFn({ method: "POST" })
  .inputValidator((data) => z.object({
    tvIds: z.array(z.number().int().positive()).max(30),
    region: z.string().length(2).default("IT"),
    locale: z.string().optional(),
  }).parse(data))
  .handler(async ({ data }) => runWithLocale(data.locale, async () => {
    const today = new Date().toISOString().slice(0, 10);
    const results = await Promise.all(data.tvIds.map(id => nextEventForTv(id, data.region, today)));
    // Filtra: escludi serie chiuse senza eventi + qualsiasi risultato nullo.
    const items = results.filter((x): x is NextEpisodeInfo => {
      if (!x) return false;
      if (isDeadSeries(x.status) && !x.nextEpisode) return false;
      return !!x.nextEpisode;
    });
    // Ordine cronologico crescente sulla data reale dell'evento.
    items.sort((a, b) => a.nextEpisode!.airDate.localeCompare(b.nextEpisode!.airDate));
    return { items };
  }));

/** La prossima uscita di un film: stessa regola di ita_arriving() in api/lib/ita.php. */
async function movieArrival(movieId: number, region: string): Promise<ItaArriving | null> {
  const det = await tmdb<any>(`/movie/${movieId}`, {
    append_to_response: "release_dates,watch/providers",
  });
  const today = new Date().toISOString().slice(0, 10);
  const country = (det.release_dates?.results ?? []).find((c: any) => c.iso_3166_1 === region);
  const first = (country?.release_dates ?? [])
    .map((d: any) => ({
      date: String(d.release_date ?? "").slice(0, 10),
      type: Number(d.type),
      note: String(d.note ?? "").trim(),
    }))
    .filter((d: { date: string }) => d.date >= today)
    .sort((a: any, b: any) => a.date.localeCompare(b.date) || a.type - b.type)[0];
  const base = { season: null, where: "", worldwide: false };
  if (!first) {
    const date = String(det.release_date ?? "");
    return date >= today ? { ...base, date, kind: "release", italy: false } : null;
  }
  const kind =
    first.type <= 3 ? "cinema"
    : first.type === 4 ? "streaming"
    : first.type === 6 ? "tv"
    : "homevideo";
  const service = det["watch/providers"]?.results?.[region]?.flatrate?.[0]?.provider_name ?? "";
  const where = kind === "streaming" ? first.note || service : kind === "tv" ? first.note : "";
  return { ...base, date: first.date, kind, where, italy: true };
}

/** Le uscite dei film appena aggiunti, che il server leggerà solo la notte dopo. */
export const tmdbMovieArrivals = createServerFn({ method: "POST" })
  .inputValidator((data) => z.object({
    movieIds: z.array(z.number().int().positive()).max(30),
    region: z.string().length(2).default("IT"),
    locale: z.string().optional(),
  }).parse(data))
  .handler(async ({ data }) => runWithLocale(data.locale, async () => {
    const items: Record<string, ItaArriving> = {};
    await Promise.all(data.movieIds.map(async (id) => {
      const arriving = await movieArrival(id, data.region).catch(() => null);
      if (arriving) items[`movie-${id}`] = arriving;
    }));
    return { items };
  }));

/** Serie che debuttano nei prossimi N giorni. */
export const tmdbUpcomingTv = createServerFn({ method: "GET" })
  .inputValidator((data) => z.object({
    region: z.string().length(2).default("IT"),
    days: z.number().int().min(1).max(120).default(45),
    locale: z.string().optional(),
  }).parse(data ?? {}))
  .handler(async ({ data }) => runWithLocale(data.locale, async () => ({
    items: await sharedList(`tv-${data.region}-${data.days}`, () => upcomingTv(data.region, data.days)),
  })));

async function upcomingTv(region: string, days: number): Promise<NextEpisodeInfo[]> {
  const now = new Date();
  const later = new Date(now.getTime() + days * 86400000);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  // first_air_date (non air_date): vogliamo serie NUOVE che debuttano nella
  // finestra, non serie qualsiasi con episodi in onda. 2 pagine per avere
  // abbastanza candidati dopo i filtri.
  const pages = await Promise.all([1, 2].map(page => tmdb<any>(`/discover/tv`, {
    sort_by: "popularity.desc",
    "first_air_date.gte": fmt(now),
    "first_air_date.lte": fmt(later),
    watch_region: region,
    include_adult: "false",
    page,
  })));
  const raws = pages.flatMap(res => res.results ?? []).slice(0, 40);
  const today = fmt(now);
  // Riusa la stessa logica "episodio o premiere" delle serie seguite → coerenza garantita.
  const details = await Promise.all(raws.map((r: any) => nextEventForTv(r.id, region, today)));
  const items = details
    .filter((x): x is NextEpisodeInfo => !!x && !!x.nextEpisode)
    .filter(i => {
      if (isDeadSeries(i.status) && !i.nextEpisode) return false;
      const d = i.nextEpisode!.airDate;
      return d >= today && d <= fmt(later);
    });
  items.sort((a, b) => a.nextEpisode!.airDate.localeCompare(b.nextEpisode!.airDate));
  const titled = await Promise.all(items.map(async (i) => {
    const title = await readableTitle("tv", i.tmdb_id, i.title);
    return title ? { ...i, title } : null;
  }));
  return titled.filter((i): i is NextEpisodeInfo => i !== null).slice(0, 30);
}

// ============================================================
// Prossimo episodio "personale" per una serie seguita
// ============================================================

export interface NextUnwatchedInfo {
  kind: "episode" | "upcoming" | "premiere";
  season: number;
  episode: number;
  name: string;
  airDate: string | null;
  overview: string;
  stillUrl: string | null;
  aired: boolean;
}

function isAfterEpisode(season: number, episode: number, lastS: number, lastE: number): boolean {
  return season > lastS || (season === lastS && episode > lastE);
}

function computeWatchFrontier(
  watched: string[],
  lastSeason?: number,
  lastEpisode?: number,
): { watched: Set<string>; lastS: number; lastE: number; hasFrontier: boolean } {
  const watchedSet = new Set(watched);
  let lastS = lastSeason ?? 0;
  let lastE = lastEpisode ?? 0;
  for (const key of watched) {
    const m = key.match(/^S(\d+)E(\d+)$/);
    if (!m) continue;
    const s = Number(m[1]);
    const e = Number(m[2]);
    if (s > lastS || (s === lastS && e > lastE)) {
      lastS = s;
      lastE = e;
    }
  }
  return { watched: watchedSet, lastS, lastE, hasFrontier: lastS > 0 && lastE > 0 };
}

async function scanSeasonsForNext(
  tmdbId: number,
  seasons: any[],
  today: string,
  opts: {
    watchedSet: Set<string>;
    lastS: number;
    lastE: number;
    hasFrontier: boolean;
    mode: "after_frontier" | "any_unwatched";
  },
): Promise<NextUnwatchedInfo | null> {
  const { watchedSet, lastS, lastE, hasFrontier, mode } = opts;

  for (const s of seasons) {
    if (mode === "after_frontier" && hasFrontier && s.season_number < lastS) continue;
    if (
      mode === "after_frontier"
      && s.air_date
      && s.air_date > today
      && (!hasFrontier || s.season_number > lastS)
    ) {
      return {
        kind: "premiere",
        season: s.season_number,
        episode: 1,
        name: s.name ?? `Stagione ${s.season_number}`,
        airDate: s.air_date,
        overview: s.overview ?? "",
        stillUrl: posterUrl(s.poster_path),
        aired: false,
      };
    }
    // Se la stagione non si carica NON saltarla in silenzio: proseguire darebbe
    // un episodio di una stagione successiva (sbagliato). Meglio far risalire
    // l'errore e lasciare al chiamante la stima locale.
    const sd: any = await tmdb<any>(`/tv/${tmdbId}/season/${s.season_number}`);
    const eps: any[] = Array.isArray(sd.episodes) ? sd.episodes : [];
    for (const e of eps) {
      const key = `S${e.season_number}E${e.episode_number}`;
      if (mode === "after_frontier") {
        if (hasFrontier) {
          if (!isAfterEpisode(e.season_number, e.episode_number, lastS, lastE)) continue;
        } else if (watchedSet.has(key)) {
          continue;
        }
      } else if (watchedSet.has(key)) {
        continue;
      }
      const aired = !!e.air_date && e.air_date <= today;
      return {
        kind: aired ? "episode" : "upcoming",
        season: e.season_number,
        episode: e.episode_number,
        name: e.name ?? "",
        airDate: e.air_date ?? null,
        overview: e.overview ?? "",
        stillUrl: e.still_path ? `${IMG_BASE}/w300${e.still_path}` : null,
        aired,
      };
    }
  }
  return null;
}

async function findNextUnwatchedEpisode(
  tmdbId: number,
  watched: string[],
  lastSeason?: number,
  lastEpisode?: number,
): Promise<NextUnwatchedInfo | null> {
  const today = new Date().toISOString().slice(0, 10);
  const { watched: watchedSet, lastS, lastE, hasFrontier } = computeWatchFrontier(watched, lastSeason, lastEpisode);

  // NON silenziare gli errori: null qui significa "sei in pari" e farebbe
  // sparire la serie dalla home. Se TMDB non risponde, l'errore deve risalire
  // così il client mostra la stima locale.
  const det: any = await tmdb<any>(`/tv/${tmdbId}`);
  const seasons: any[] = (det.seasons ?? [])
    .filter((s: any) => s && s.season_number > 0 && (s.episode_count ?? 0) > 0)
    .sort((a: any, b: any) => a.season_number - b.season_number);

  // Solo episodi dopo il frontier: se non c'è nulla, l'utente è in pari (o il
  // numbering dell'import supera i dati TMDB) — meglio null che ripescare
  // "buchi" storici pre-frontier (es. S2E33 su una serie completata).
  return scanSeasonsForNext(tmdbId, seasons, today, {
    watchedSet,
    lastS,
    lastE,
    hasFrontier,
    mode: "after_frontier",
  });
}

type ResolvedShowStatus = "watching" | "completed" | "plan_to_watch";

export function formatSeriesStatusLabel(status: string): string {
  const map: Record<string, string> = {
    Ended: "Conclusa",
    "Returning Series": "In onda",
    "In Production": "In produzione",
    Planned: "In programmazione",
    Canceled: "Annullata",
    Cancelled: "Annullata",
  };
  return map[status] ?? status;
}

export interface ShowProgressResult {
  inferredStatus: ResolvedShowStatus;
  seriesEnded: boolean;
  seriesStatus: string;
  seriesStatusLabel: string;
  /** Nessun episodio già uscito da recuperare dopo l'ultimo visto. */
  caughtUp: boolean;
  next: NextUnwatchedInfo | null;
  /** Episodi mai segnati prima dell'ultimo visto. */
  skipped: number;
  /** Sposta automaticamente in "Vista" se la serie è chiusa e in pari. */
  shouldAutoComplete: boolean;
}

/** Si contano gli episodi, non i numeri: in certe serie la stagione 2 riparte da 13. */
function skippedEpisodes(seasons: any[], watched: Set<string>, lastS: number, lastE: number): number {
  const seen = new Map<number, number>();
  for (const key of watched) {
    const season = Number(/^S(\d+)E\d+$/.exec(key)?.[1] ?? 0);
    seen.set(season, (seen.get(season) ?? 0) + 1);
  }
  return seasons.reduce((sum: number, s: any) => {
    if (s.season_number < 1 || s.season_number > lastS) return sum;
    const count = Number(s.episode_count ?? 0);
    const due = s.season_number === lastS ? Math.min(lastE, count) : count;
    return sum + Math.max(0, due - (seen.get(s.season_number) ?? 0));
  }, 0);
}

async function analyzeShowProgress(
  tmdbId: number,
  watched: string[],
  lastSeason?: number,
  lastEpisode?: number,
  currentStatus?: string,
): Promise<ShowProgressResult> {
  const locked = currentStatus === "paused" || currentStatus === "dropped";
  const hasProgress = watched.length > 0 || (lastSeason ?? 0) > 0;

  // Se TMDB non risponde NON si inventa uno stato: senza dati una serie
  // completata verrebbe retrocessa a "in corso" (il sync stati la corrompeva
  // a ogni errore di rete). Meglio lasciare quello che c'è.
  const keepCurrent = (): ShowProgressResult => ({
    inferredStatus: (currentStatus as ResolvedShowStatus) ?? (hasProgress ? "watching" : "plan_to_watch"),
    seriesEnded: false,
    seriesStatus: "",
    seriesStatusLabel: "",
    caughtUp: false,
    next: null,
    skipped: 0,
    shouldAutoComplete: false,
  });

  let seriesStatus = "";
  let seasons: any[] = [];
  try {
    const det = await tmdb<any>(`/tv/${tmdbId}`);
    seriesStatus = det.status ?? "";
    seasons = det.seasons ?? [];
  } catch {
    return keepCurrent();
  }

  let next: NextUnwatchedInfo | null;
  try {
    next = await findNextUnwatchedEpisode(tmdbId, watched, lastSeason, lastEpisode);
  } catch {
    return keepCurrent();
  }
  const seriesEnded = isDeadSeries(seriesStatus);
  const caughtUp = !next?.aired;
  const frontier = computeWatchFrontier(watched, lastSeason, lastEpisode);

  let inferredStatus: ResolvedShowStatus = "watching";
  if (locked) {
    inferredStatus = (currentStatus as ResolvedShowStatus) ?? "watching";
  } else if (!hasProgress) {
    inferredStatus = "plan_to_watch";
  } else if (hasMoreToWatch(next, frontier.lastS)) {
    inferredStatus = "watching";
  } else {
    // In pari: serie conclusa, cancellata, o stagione nuova non ancora uscita,
    // anche se ha già una data. Tenerla "in corso" intasa la lista: va in Vista
    // e il sync la riporta in corso quando esce il primo episodio.
    inferredStatus = "completed";
  }

  const shouldAutoComplete =
    !locked
    && inferredStatus === "completed"
    && currentStatus !== "completed";

  return {
    inferredStatus,
    seriesEnded,
    seriesStatus,
    seriesStatusLabel: formatSeriesStatusLabel(seriesStatus),
    caughtUp,
    next,
    skipped: skippedEpisodes(seasons, frontier.watched, frontier.lastS, frontier.lastE),
    shouldAutoComplete,
  };
}

async function inferTvShowStatus(
  tmdbId: number,
  watched: string[],
  lastSeason?: number,
  lastEpisode?: number,
  currentStatus?: string,
): Promise<ResolvedShowStatus> {
  const r = await analyzeShowProgress(tmdbId, watched, lastSeason, lastEpisode, currentStatus);
  return r.inferredStatus;
}

export const tmdbCheckShowProgress = createServerFn({ method: "POST" })
  .inputValidator((data) => z.object({
    tmdbId: z.number().int().positive(),
    watched: z.array(z.string()).default([]),
    lastSeason: z.number().int().positive().optional(),
    lastEpisode: z.number().int().positive().optional(),
    currentStatus: z.string().optional(),
  }).parse(data))
  .handler(async ({ data }): Promise<ShowProgressResult> => {
    return analyzeShowProgress(
      data.tmdbId,
      data.watched,
      data.lastSeason,
      data.lastEpisode,
      data.currentStatus,
    );
  });

export const tmdbResolveShowStatuses = createServerFn({ method: "POST" })
  .inputValidator((data) => z.object({
    items: z.array(z.object({
      tmdbId: z.number().int().positive(),
      watched: z.array(z.string()).default([]),
      lastSeason: z.number().int().positive().optional(),
      lastEpisode: z.number().int().positive().optional(),
      currentStatus: z.string().optional(),
    })).max(12),
  }).parse(data))
  .handler(async ({ data }) => {
    const results = await Promise.all(
      data.items.map(async (item) => ({
        tmdbId: item.tmdbId,
        status: await inferTvShowStatus(
          item.tmdbId,
          item.watched,
          item.lastSeason,
          item.lastEpisode,
          item.currentStatus,
        ),
      })),
    );
    return { results };
  });

export const tmdbNextUnwatched = createServerFn({ method: "POST" })
  .inputValidator((data) => z.object({
    tmdbId: z.number().int().positive(),
    watched: z.array(z.string()).default([]),
    /** Ultimo episodio segnato visto — il prossimo sarà quello immediatamente dopo. */
    lastSeason: z.number().int().positive().optional(),
    lastEpisode: z.number().int().positive().optional(),
    locale: z.string().optional(),
  }).parse(data))
  .handler(async ({ data }): Promise<NextUnwatchedInfo | null> => runWithLocale(data.locale, () =>
    findNextUnwatchedEpisode(
      data.tmdbId,
      data.watched,
      data.lastSeason,
      data.lastEpisode,
    )));

export const tmdbNextUnwatchedBatch = createServerFn({ method: "POST" })
  .inputValidator((data) => z.object({
    items: z.array(z.object({
      tmdbId: z.number().int().positive(),
      watched: z.array(z.string()).default([]),
      lastSeason: z.number().int().positive().optional(),
      lastEpisode: z.number().int().positive().optional(),
    })).max(24),
    locale: z.string().optional(),
  }).parse(data))
  .handler(async ({ data }): Promise<{ tmdbId: number; next: NextUnwatchedInfo }[]> => runWithLocale(data.locale, async () => {
    const results = await Promise.all(
      data.items.map(async (item) => ({
        tmdbId: item.tmdbId,
        next: await findNextUnwatchedEpisode(
          item.tmdbId,
          item.watched,
          item.lastSeason,
          item.lastEpisode,
        ),
      })),
    );
    return results.filter((r): r is { tmdbId: number; next: NextUnwatchedInfo } => !!r.next);
  }));


// ============================================================
// Main Quest — pool candidati TMDB + watchlist
// ============================================================

function parseMediaKey(key: string): { type: "movie" | "tv"; tmdbId: number } | null {
  const m = key.match(/^(tv|movie)-(\d+)$/);
  if (!m) return null;
  return { type: m[1] as "movie" | "tv", tmdbId: Number(m[2]) };
}

/** Tutto nella stessa chiamata del dettaglio: disponibilità, parole chiave e trama inglese. */
const NERDACOLO_APPEND = "watch/providers,keywords,translations";

/**
 * Per una serata film: niente cortometraggi, spettacoli comici dal vivo e concerti,
 * che TMDB tiene tra i film. Un titolo messo in lista dall'utente resta.
 */
const MIN_FILM_MINUTES = 60;
/** Parole chiave e unici generi ammessi: Whiplash e A Star Is Born hanno concerti, ma sono film. */
const LIVE_SHOWS: [RegExp, Set<number>][] = [
  [/^(stand-?up comedy|stand-?up special|comedy special)$/, new Set([35, 99, 10402, 10770])],
  [/^(concert|concert film|live performance)$/, new Set([99, 10402, 10770])],
];
const notAFilm = (t: TmdbItem) => t.type === "movie"
  && ((!!t.runtimeMin && t.runtimeMin < MIN_FILM_MINUTES)
    || LIVE_SHOWS.some(([words, genres]) =>
      !!t.keywords?.some(k => words.test(k)) && !!t.genreIds?.every(id => genres.has(id))));

/** Disponibilità IT (flatrate/free/ads) dei titoli arricchiti dal Nerdacolo. */
const providersOf = new WeakMap<object, string[]>();

function itServices(det: any, type: "movie" | "tv"): string[] {
  const date = type === "movie" ? det.release_date : det.first_air_date;
  if (!date || date > new Date().toISOString().slice(0, 10)) return [];
  return streamingOffers(det["watch/providers"]?.results?.IT).map(p => p.provider_name);
}

/** Un servizio può avere solo le ultime stagioni. Verifichiamo la prima
 * sui finalisti, per evitare una richiesta extra per ogni serie del catalogo. */
export const tmdbFirstSeasonStreaming = createServerFn({ method: "POST" })
  .inputValidator(data => z.array(z.number().int().positive()).max(36).parse(data))
  .handler(async ({ data }) => Promise.all(data.map(async id => {
    const offers = await tmdb<any>(`/tv/${id}/season/1/watch/providers`).catch(() => null);
    return { id, services: streamingOffers(offers?.results?.IT).map(p => p.provider_name) };
  })));

/**
 * Nomi piattaforme dell'utente ("Prime Video", "Sky / NOW"…) → ID provider
 * TMDB in Italia, confrontando con l'elenco ufficiale (niente ID a mano).
 */
async function resolveProviderIds(names: string[]): Promise<Set<number>> {
  const ids = new Set<number>();
  const lists = await Promise.all((["movie", "tv"] as const).map(t =>
    tmdb<any>(`/watch/providers/${t}`, { watch_region: "IT" }).catch(() => ({ results: [] }))));
  for (const list of lists) {
    for (const p of list.results ?? []) {
      if (providerMatchesUser(String(p.provider_name ?? ""), names)) ids.add(Number(p.provider_id));
    }
  }
  return ids;
}

function providerParams(providerIds?: Set<number>): Record<string, string> {
  if (!providerIds?.size) return {};
  return {
    with_watch_providers: [...providerIds].join("|"),
    watch_region: "IT",
    with_watch_monetization_types: "flatrate|free|ads",
  };
}

async function discoverPage(
  type: "movie" | "tv",
  genreIds: number[],
  page: number,
  providerIds?: Set<number>,
): Promise<any[]> {
  const params: Record<string, string | number> = {
    sort_by: "popularity.desc",
    include_adult: "false",
    "vote_count.gte": 80,
    "vote_average.gte": 6.2,
    page,
    ...providerParams(providerIds),
  };
  if (genreIds.length) params.with_genres = genreIds.slice(0, 4).join("|");
  if (type === "movie") params.region = "IT";
  else params.watch_region = "IT";

  const path = type === "movie" ? "/discover/movie" : "/discover/tv";
  const res = await tmdb<any>(path, params);
  return res.results ?? [];
}

function discoverPageByGenre(type: "movie" | "tv", genreId: number, providerIds?: Set<number>): Promise<any[]> {
  return tmdb<any>(`/discover/${type}`, {
    sort_by: "vote_count.desc",
    include_adult: "false",
    "vote_average.gte": 6.5,
    with_genres: genreId,
    ...providerParams(providerIds),
  }).then(r => r.results ?? []);
}

async function enrichDiscoverRow(r: any, type: "movie" | "tv"): Promise<TmdbItem | null> {
  try {
    const det = await tmdb<any>(`/${type}/${r.id}`, { append_to_response: NERDACOLO_APPEND });
    const item = mapDetail(det, type);
    if (item) providersOf.set(item, itServices(det, type));
    return item;
  } catch {
    const base = mapMulti({ ...r, media_type: type });
    return base;
  }
}

async function similarItems(type: "movie" | "tv", tmdbId: number, limit = 8): Promise<TmdbItem[]> {
  try {
    const res = await tmdb<any>(`/${type}/${tmdbId}/similar`, { page: 1 });
    const rows = (res.results ?? []).slice(0, limit);
    return (await Promise.all(rows.map((r: any) => enrichDiscoverRow(r, type)))).filter(Boolean) as TmdbItem[];
  } catch {
    return [];
  }
}

async function recommendationItems(type: "movie" | "tv", tmdbId: number, limit = 6): Promise<TmdbItem[]> {
  try {
    const res = await tmdb<any>(`/${type}/${tmdbId}/recommendations`, { page: 1 });
    const rows = (res.results ?? []).slice(0, limit);
    return (await Promise.all(rows.map((r: any) => enrichDiscoverRow(r, type)))).filter(Boolean) as TmdbItem[];
  } catch {
    return [];
  }
}

async function hiddenGemPage(type: "movie" | "tv", page: number, providerIds?: Set<number>): Promise<any[]> {
  const params: Record<string, string | number> = {
    sort_by: "vote_average.desc",
    include_adult: "false",
    "vote_count.gte": 120,
    "vote_average.gte": 7.4,
    page,
    ...providerParams(providerIds),
  };
  if (type === "movie") {
    params.region = "IT";
    params["with_runtime.lte"] = 180;
  } else {
    params.watch_region = "IT";
  }
  const path = type === "movie" ? "/discover/movie" : "/discover/tv";
  const res = await tmdb<any>(path, params);
  return res.results ?? [];
}

/**
 * Il tono di una serata: TMDB etichetta i titoli anche così, e dice molto più del
 * genere ("Drama" è mezzo catalogo). Sono nomi: gli ID li risolve TMDB.
 */
const MOOD_KEYWORDS: Record<string, string[]> = {
  cozy: ["lighthearted", "heartwarming", "cheerful", "feel-good", "joyful", "friendship"],
  laugh: ["hilarious", "witty", "sitcom", "parody", "amused", "slapstick comedy"],
  mystery: ["murder mystery", "whodunit", "psychological thriller", "suspenseful", "investigation", "missing person"],
  action: ["exhilarated", "intense", "martial arts", "heist", "shootout", "one man army"],
  scare: ["horror", "supernatural horror", "survival horror", "psychological horror", "haunted house", "slasher"],
  cry: ["tearjerker", "heartbreaking", "grief", "loss of loved one", "tragedy", "terminal illness", "melancholy"],
  weird: ["surrealism", "absurd", "time loop", "parallel universe", "mind-bending", "philosophical", "dark fantasy"],
};
const keywordIds = new Map<string, Promise<number[]>>();

function moodKeywordIds(mood: string): Promise<number[]> {
  const names = MOOD_KEYWORDS[mood];
  if (!names) return Promise.resolve([]);
  let ids = keywordIds.get(mood);
  if (!ids) {
    ids = Promise.all(names.map(async query => {
      const res = await tmdb<any>("/search/keyword", { query });
      return (res.results ?? []).filter((k: any) => k.name === query).map((k: any) => Number(k.id));
    })).then(found => found.flat());
    ids.catch(() => keywordIds.delete(mood));
    keywordIds.set(mood, ids);
  }
  return ids;
}

/** Azione, horror, thriller, crime, mistero: anche se c'è un lutto, non si guardano per piangere. */
const NOT_SAD = new Set([27, 28, 53, 80, 9648, 10759]);
/** Anime e fantasy: qualcuno commuove davvero, ma solo se TMDB lo dice. */
const RARELY_SAD = new Set([16, 10765]);

/** Una serie che non farebbe piangere nessuno: TMDB chiama "Drama" anche polizieschi e supereroi. */
const drySeries = (genreIds: number[], sad: boolean) =>
  genreIds.some(id => NOT_SAD.has(id) || (!sad && RARELY_SAD.has(id)));

/**
 * I titoli commoventi che l'utente ha già visto. La libreria non dice il tono, quindi si
 * parte dagli elenchi TMDB e si tengono i suoi: un campione dei visti qualsiasi porta
 * quasi solo ad azione e commedie. Le serie etichettate così sono poche: valgono anche
 * i drammi puri, che contano meno.
 */
async function sadTitlesSeen(type: "movie" | "tv", tone: number[], genres: number[], liked: Set<string>) {
  const list = (pages: number, params: Record<string, string>) => Promise.all(Array.from({ length: pages }, (_, i) =>
    tmdb<any>(`/discover/${type}`, {
      include_adult: "false", with_genres: genres.join("|"), sort_by: "vote_count.desc", ...params, page: i + 1,
    }).catch(() => ({ results: [] })))).then(found => found.flatMap(res => res.results ?? []));
  const [toned, plain] = await Promise.all([
    list(12, { with_keywords: tone.join("|") }),
    type === "tv" ? list(12, { without_genres: [...NOT_SAD, ...RARELY_SAD].join(",") }) : [],
  ]);
  const own = new Map<string, { key: string; title: string; weight: number; type: "movie" | "tv"; tmdbId: number }>();
  const keep = (rows: any[], weight: number, sad: boolean) => rows.forEach((r: any) => {
    const key = `${type}-${r.id}`, title = String(r.title ?? r.name ?? "");
    if (!title || own.has(key) || !liked.has(key) || drySeries(r.genre_ids ?? [], sad)) return;
    own.set(key, { key, title, weight, type, tmdbId: Number(r.id) });
  });
  keep(toned, 1.5, true);
  keep(plain, 1, false);
  return [...own.values()].sort((a, b) => b.weight + Math.random() - a.weight - Math.random()).slice(0, 30);
}

type MoodRow = {
  r: any;
  type: "movie" | "tv";
  tone?: boolean;
  weight: number;
  links: { key: string; title: string; weight: number }[];
};

/** Il dettaglio di ogni titolo costa una chiamata: si chiede solo per i più promettenti. */
const MOOD_ROWS = 170;

/**
 * Candidati per una serata: i parenti di ciò che l'utente ha già visto (più titoli
 * suoi portano allo stesso, più è nelle sue corde), la sua lista e i titoli con quel tono.
 */
async function moodRows(o: {
  mood: string;
  genreNames: string[];
  types: ("movie" | "tv")[];
  exclude: Set<string>;
  providerIds?: Set<number>;
  tasteSeeds?: { key: string; title: string; weight: number }[];
  dislikedIds?: string[];
  watchlistIds?: string[];
}) {
  const rows = new Map<string, MoodRow>();
  const put = (r: any, type: "movie" | "tv") => {
    const key = `${type}-${r.id}`;
    if (o.exclude.has(key)) return null;
    // «文豪ストレイドッグス» vuol dire che la traduzione manca: nessuno saprebbe cosa cercare.
    if (/[^\P{L}\p{Script=Latin}]/u.test(r.title ?? r.name ?? "")) return null;
    let row = rows.get(key);
    if (!row) rows.set(key, row = { r, type, weight: 0, links: [] });
    return row;
  };
  const solid = (r: any) => Number(r.vote_count ?? 0) >= 50 && Number(r.vote_average ?? 0) >= 6.2;
  const genres = { movie: tmdbGenreIds(o.genreNames, "movie"), tv: tmdbGenreIds(o.genreNames, "tv") };
  const none = () => ({ results: [] });

  let seeds = (o.tasteSeeds ?? []).flatMap(seed => {
    const media = parseMediaKey(seed.key);
    return media && o.types.includes(media.type) ? [{ ...seed, ...media }] : [];
  });
  const tone = await moodKeywordIds(o.mood).catch(() => []);
  if (o.mood === "cry" && tone.length && seeds.length) {
    const disliked = new Set(o.dislikedIds);
    const liked = new Set([...o.exclude].filter(k => !disliked.has(k)));
    // Un voto alto o una revisione contano ancora di più.
    const known = new Map(seeds.map(s => [s.key, s.weight]));
    const own = await Promise.all(o.types.map(type => sadTitlesSeen(type, tone, genres[type], liked)));
    seeds = o.types.flatMap((type, i) => {
      const sad = own[i]!.map(s => ({ ...s, weight: Math.max(s.weight, known.get(s.key) ?? 0) }));
      const keys = new Set(sad.map(s => s.key));
      // Con abbastanza titoli commoventi gli altri confondono: Top Gun non dice cosa ti fa piangere.
      return sad.length >= 8 ? sad : [...sad, ...seeds.filter(s => s.type === type && !keys.has(s.key))];
    });
  }
  const where = {
    watch_region: "IT",
    with_watch_monetization_types: "flatrate|free|ads",
    ...providerParams(o.providerIds),
  };
  const pages = o.types.flatMap(type => {
    const base = { include_adult: "false", "vote_average.gte": 6.3, ...where };
    const byGenre = genres[type].length ? { with_genres: genres[type].join("|") } : {};
    // Per le serie TMDB non ha il genere Horror: lì il tono arriva dalle parole chiave.
    const toned = o.mood === "scare" && type === "tv" ? {} : byGenre;
    return [
      ...(tone.length ? [1, 2, 3].map(page => ({
        type, tone: true,
        params: { ...base, ...toned, with_keywords: tone.join("|"), sort_by: "vote_count.desc", "vote_count.gte": 80, page },
      })) : []),
      ...[1, 2, 3].map(page => ({
        type, tone: false, params: { ...base, ...byGenre, sort_by: "vote_count.desc", "vote_count.gte": 80, page },
      })),
      { type, tone: false, params: { ...base, ...byGenre, sort_by: "popularity.desc", "vote_count.gte": 150, page: 1 } },
      { type, tone: false, params: { ...base, ...byGenre, sort_by: "vote_average.desc", "vote_count.gte": 200, "vote_count.lte": 2500, page: 1 } },
    ];
  });

  const [related, found] = await Promise.all([
    Promise.all(seeds.map(s => tmdb<any>(`/${s.type}/${s.tmdbId}/recommendations`, { page: 1 }).catch(none))),
    Promise.all(pages.map(p => tmdb<any>(`/discover/${p.type}`, p.params).catch(none))),
  ]);
  related.forEach((res, i) => {
    const { type, key, title, weight } = seeds[i]!;
    for (const r of res.results ?? []) {
      const ids: number[] = r.genre_ids ?? [];
      if (!solid(r) || (genres[type].length && !ids.some(id => genres[type].includes(id)))) continue;
      const row = put(r, type);
      if (!row) continue;
      row.weight += weight;
      row.links.push({ key, title, weight });
    }
  });
  found.forEach((res, i) => {
    for (const r of res.results ?? []) {
      const row = put(r, pages[i]!.type);
      if (row && pages[i]!.tone) row.tone = true;
    }
  });

  const affinity = (row: MoodRow) => 1 - Math.exp(-row.weight / 3);
  const promise = (row: MoodRow) => {
    const votes = Number(row.r.vote_count ?? 0);
    const rating = (votes * Number(row.r.vote_average ?? 0) + 200 * 6.8) / (votes + 200);
    return affinity(row) * 24 + (rating - 6.5) * 6 + (row.tone ? 8 : 0) + Math.random() * 4;
  };
  const best = o.types.flatMap(type => [...rows.values()]
    .filter(row => row.type === type && !(o.mood === "cry" && type === "tv" && drySeries(row.r.genre_ids ?? [], !!row.tone)))
    .map(row => ({ row, value: promise(row) }))
    .sort((a, b) => b.value - a.value)
    .slice(0, Math.round(MOOD_ROWS / o.types.length))
    .map(({ row }) => row));
  // La lista da vedere c'è sempre: l'ha scelta l'utente.
  const listed = [...(o.watchlistIds ?? [])].sort(() => Math.random() - 0.5).flatMap(key => {
    const media = parseMediaKey(key);
    if (!media || !o.types.includes(media.type)) return [];
    const row = put({ id: media.tmdbId }, media.type);
    return row && !best.includes(row) ? [row] : [];
  }).slice(0, 40);

  return [...best, ...listed].map(row => {
    const links = row.links.sort((a, b) => b.weight - a.weight);
    return {
      r: row.r,
      type: row.type,
      affinity: affinity(row),
      links: links.slice(0, 8).map(({ key, title }) => ({ key, title })),
      loved: links[0] && links[0].weight >= 2.5 ? links[0].title : undefined,
    };
  });
}

export const tmdbDubbioCandidates = createServerFn({ method: "POST" })
  .inputValidator((data) =>
    z
      .object({
        mode: z.enum(["movie", "tv", "surprise"]),
        favoriteGenres: z.array(z.string()).optional(),
        moodGenres: z.array(z.string()).optional(),
        mood: z.string().max(20).optional(),
        tasteSeeds: z.array(z.object({
          key: z.string().max(20),
          title: z.string().max(255),
          weight: z.number().min(0).max(3),
        })).max(60).optional(),
        /** Visti ma non piaciuti: restano fuori dai consigli e non dicono niente dei gusti. */
        dislikedIds: z.array(z.string()).optional(),
        streamingOnly: z.boolean().optional(),
        watchlistIds: z.array(z.string()).optional(),
        highlyRatedIds: z.array(z.string()).optional(),
        excludeIds: z.array(z.string()).optional(),
        /** Chiave "tv-123"/"movie-45": pool = simili+raccomandati di QUESTO titolo. */
        seedKey: z.string().optional(),
        /** Piattaforme dell'utente (nomi): il pool si limita a ciò che è visibile lì in IT. */
        platforms: z.array(z.string()).optional(),
        locale: z.string().optional(),
      })
      .parse(data),
  )
  .handler(async ({ data }) => runWithLocale(data.locale, async () => {
    const exclude = new Set(data.excludeIds ?? []);
    const genreNames = data.moodGenres?.length ? data.moodGenres : data.favoriteGenres ?? [];

    const types: ("movie" | "tv")[] =
      data.mode === "movie" ? ["movie"] : data.mode === "tv" ? ["tv"] : ["movie", "tv"];

    const byKey = new Map<string, ReturnType<typeof tmdbToCatalogItem>>();

    // "Solo cosa puoi vedere stasera": se l'utente ha indicato le piattaforme,
    // verifichiamo il dettaglio anche per watchlist, simili e trending.
    const providerIds = data.platforms?.length ? await resolveProviderIds(data.platforms) : undefined;
    const add = (t: TmdbItem | null, becauseOf?: string) => {
      if (!t) return;
      const key = `${t.type}-${t.tmdb_id}`;
      if (exclude.has(key) || key === data.seedKey || !types.includes(t.type)) return;
      if (notAFilm(t) && !data.watchlistIds?.includes(key)) return;
      const where = uniqueServices(providersOf.get(t) ?? []).filter(name =>
        !data.platforms?.length || providerMatchesUser(name, data.platforms));
      if ((data.streamingOnly || data.platforms?.length) && !where.length) return;
      // "Perché hai amato X" non si perde se il titolo ricompare da un'altra fonte.
      const because = becauseOf ?? byKey.get(key)?.becauseOf;
      byKey.set(key, { ...tmdbToCatalogItem(t, { becauseOf: because }), where });
    };

    // Modalità seed ("Nerdacolo su questo titolo"): il pool sono i parenti
    // stretti del titolo — simili e raccomandati — e nient'altro.
    const seed = data.seedKey ? parseMediaKey(data.seedKey) : null;
    // Le fetch di ogni fase partono in parallelo (il limite globale di
    // concorrenza in tmdb() evita il 429); gli add() restano nello STESSO
    // ordine di prima, quindi il pool risultante è identico — solo più veloce.
    // Prima erano centinaia di chiamate una dopo l'altra.
    const inMode = (t: "movie" | "tv") =>
      !(data.mode === "movie" && t !== "movie") && !(data.mode === "tv" && t !== "tv");
    const enrichRows = (rows: { r: any; type: "movie" | "tv" }[]) =>
      Promise.all(rows.map(({ r, type }) => enrichDiscoverRow(r, type)));

    if (seed) {
      const [rec, sim] = await Promise.all([
        recommendationItems(seed.type, seed.tmdbId, 20),
        similarItems(seed.type, seed.tmdbId, 20),
      ]);
      rec.forEach(s => add(s));
      sim.forEach(s => add(s));
      return { items: [...byKey.values()] };
    }

    if (data.mood) {
      const rows = await moodRows({ ...data, mood: data.mood, genreNames, types, exclude, providerIds });
      const found = await Promise.all(rows.map(({ r, type }) => enrichDiscoverRow(r, type)));
      found.forEach((item, i) => {
        // Vale anche per la lista da vedere, di cui prima del dettaglio non si sa il genere.
        if (item && data.mood === "cry" && item.type === "tv"
          && drySeries(item.genreIds ?? [], (item.keywords ?? []).some(k => MOOD_KEYWORDS.cry!.includes(k)))) return;
        add(item, rows[i]!.loved);
        const saved = item && byKey.get(`${item.type}-${item.tmdb_id}`);
        if (saved) Object.assign(saved, { links: rows[i]!.links, affinity: rows[i]!.affinity });
      });
      const items = [...byKey.values()];
      return { items, count: items.length };
    }

    // Watchlist utente (priorità)
    const wl = (data.watchlistIds ?? [])
      .map(parseMediaKey)
      .filter((p): p is NonNullable<typeof p> => !!p && inMode(p.type))
      .slice(0, 12);
    const wlResults = await Promise.all(wl.map(async (parsed) => {
      try {
        const [det, sim, rec] = await Promise.all([
          tmdb<any>(`/${parsed.type}/${parsed.tmdbId}`, { append_to_response: NERDACOLO_APPEND }),
          similarItems(parsed.type, parsed.tmdbId, 5),
          recommendationItems(parsed.type, parsed.tmdbId, 5),
        ]);
        const main = mapDetail(det, parsed.type);
        if (main) providersOf.set(main, itServices(det, parsed.type));
        return { main, sim, rec };
      } catch {
        return null; // come prima: se il dettaglio fallisce si salta il titolo
      }
    }));
    for (const res of wlResults) {
      if (!res) continue;
      add(res.main);
      res.sim.forEach(s => add(s));
      res.rec.forEach(s => add(s));
    }

    // Recommendations da titoli votati bene
    // Prima si filtra per tipo, poi si taglia: altrimenti con 8 serie in cima
    // la modalità film restava senza alcun titolo amato.
    const rated = (data.highlyRatedIds ?? [])
      .map(parseMediaKey)
      .filter((p): p is NonNullable<typeof p> => !!p && inMode(p.type))
      .slice(0, 8);
    const ratedResults = await Promise.all(rated.map(async (parsed) => {
      const [det, rec, sim] = await Promise.all([
        tmdb<any>(`/${parsed.type}/${parsed.tmdbId}`).catch(() => null),
        recommendationItems(parsed.type, parsed.tmdbId, 6),
        similarItems(parsed.type, parsed.tmdbId, 4),
      ]);
      return { seed: (det?.title ?? det?.name) as string | undefined, rec, sim };
    }));
    for (const { seed, rec, sim } of ratedResults) {
      rec.forEach(s => add(s, seed));
      sim.forEach(s => add(s, seed));
    }

    // Trending dopo i gusti per privilegiare i titoli vicini all'utente.
    try {
      const trend = await tmdb<any>("/trending/all/week");
      const rows = (trend.results ?? []).slice(0, 25)
        .map((r: any) => ({ r, type: r.media_type }))
        .filter((x: any) => (x.type === "movie" || x.type === "tv") && types.includes(x.type));
      (await enrichRows(rows)).forEach(t => add(t));
    } catch {
      /* skip */
    }

    // Discover TMDB per genere + hidden gems: tutte le pagine in parallelo.
    const discoverJobs = types.flatMap(type => {
      const ids = tmdbGenreIds(genreNames, type);
      return [1, 2, 3, 4].map(page => ({ type, load: () => discoverPage(type, ids, page, providerIds) }));
    });
    const gemJobs = types.flatMap(type =>
      [1, 2].map(page => ({ type, load: () => hiddenGemPage(type, page, providerIds) })));
    const pageRows = async (jobs: { type: "movie" | "tv"; load: () => Promise<any[]> }[]) => {
      const pages = await Promise.all(jobs.map(async j => {
        try {
          return (await j.load()).map((r: any) => ({ r, type: j.type }));
        } catch {
          return [];
        }
      }));
      return pages.flat();
    };
    // Il dado non conosce il mood. Nel quiz Discover è già mirato.
    const coverJobs = data.moodGenres?.length ? [] : types.flatMap(type =>
      (type === "movie" ? [27, 35, 53, 10749] : [35, 9648, 18, 10759]).map(id => ({
        type, load: () => discoverPageByGenre(type, id, providerIds),
      })));
    const [discoverRows, gemRows, coverRows] = await Promise.all([
      pageRows(discoverJobs), pageRows(gemJobs), pageRows(coverJobs),
    ]);
    const [discoverItems, gemItems, coverItems] = await Promise.all([
      enrichRows(discoverRows), enrichRows(gemRows), enrichRows(coverRows),
    ]);
    discoverItems.forEach(t => add(t));
    gemItems.forEach(t => add(t));
    coverItems.forEach(t => add(t));

    // Fallback popolari se pool troppo piccolo
    if (byKey.size < 40) {
      const fallbackJobs = types.flatMap(type =>
        [1, 2, 3].map(page => ({ type, load: () => discoverPage(type, [], page, providerIds) })));
      (await enrichRows(await pageRows(fallbackJobs))).forEach(t => add(t));
    }
    // Il limite non deve tagliare proprio le pagine del genere richiesto.
    const items = [...byKey.values()];
    if (data.moodGenres?.length) {
      const ids = { movie: tmdbGenreIds(genreNames, "movie"), tv: tmdbGenreIds(genreNames, "tv") };
      const matches = (item: typeof items[number]) =>
        Number(item.genreIds?.some(id => ids[item.type].includes(id)) ?? false);
      items.sort((a, b) => matches(b) - matches(a));
    }
    items.splice(220);
    return { items, count: items.length };
  }));


