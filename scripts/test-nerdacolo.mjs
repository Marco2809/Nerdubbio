// node scripts/test-nerdacolo.mjs — motore e handler TMDB reali, rete simulata.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";

const bundle = await build({
  stdin: {
    contents: `
      export * from "./src/lib/recommendation/nerdacoloEngine";
      export * from "./src/lib/recommendation/duo";
      export { fetchDubbioPool, verifyFirstSeasons } from "./src/lib/recommendation/dubbio-pool";
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  platform: "node",
  format: "cjs",
  packages: "external",
  plugins: [{
    name: "local-server-functions",
    setup(builder) {
      builder.onResolve({ filter: /^@tanstack\/react-start$/ }, () => ({ path: "transport", namespace: "test" }));
      builder.onLoad({ filter: /.*/, namespace: "test" }, () => ({
        contents: `export const createServerFn = () => ({
          inputValidator(validate) {
            return { handler: fn => ({ data }) => fn({ data: validate(data) }) };
          }
        })`,
      }));
    },
  }],
});
const mod = { exports: {} };
new Function("require", "module", "exports", bundle.outputFiles[0].text)(
  createRequire(import.meta.url), mod, mod.exports,
);
const { startNerdacoloSession, answerQuestion, generateFinalRecommendation, fetchDubbioPool, verifyFirstSeasons,
  rememberPick, buildNerdacoloUserContext } = mod.exports;

const profile = {
  userId: "test", language: "it", country: "IT", favoriteGenres: ["Action"], excludedGenres: [],
  seenIds: [], dismissedIds: [], watchlistIds: [], moodProfile: [], highlyRatedIds: [],
};
const film = (id, runtimeMin, genre = "Comedy") => ({
  id: "movie-" + id, type: "movie", tmdb_id: id, title: "Test " + id, year: 2020, genreKeys: [genre],
  genres: ["Genere tradotto"], moods: genre === "Comedy" ? ["funny"] : [], runtimeMin,
  overview: "Una sinossi di prova abbastanza lunga.", rating: 7, popularity: 50,
});
const start = (catalogPool, mode = "movie", userProfile = profile) =>
  startNerdacoloSession({ mode, catalogPool, userProfile }).sessionState;
const answer = (s, q, a) => answerQuestion(s, q, a).updatedSessionState;

test("Coppia: voti, veti, preferenze, parità e link WhatsApp", () => {
  const { offlineMatches, whatsappInvite } = mod.exports;
  assert.deepEqual(offlineMatches([1, 2, 0, 1, 2], [2, 2, 2, 1, 1]), [1, 0, 4]);
  assert.deepEqual(offlineMatches([0, 1], [1, 0]), []);
  const link = "https://example.test/invito#" + "a".repeat(48);
  const url = new URL(whatsappInvite("Io & te 🍿", link));
  assert.equal(url.origin, "https://wa.me");
  assert.equal(url.searchParams.get("text"), "Io & te 🍿\n" + link);
});

test("Coppia: tempo per episodio, disponibilità e dati privati", () => {
  const { duoCards, duoPool } = mod.exports;
  const filter = { mode: "tv", mood: "laugh", minutes: 45 };
  const items = [30, 45, 50, 0, 44, 44].map((rt, i) => ({
    ...film(i + 1, rt, i === 4 ? "Drama" : "Comedy"), id: "tv-" + (i+1), type: "tv",
    where: i === 5 ? [] : ["RaiPlay"], becauseOf: "Privato",
  }));
  const session = duoPool(items, { ...profile, dismissedIds: ["tv-1"] }, filter);
  assert.deepEqual(duoCards(session).map(c => c.key), ["tv-2"]);
  assert.equal("becauseOf" in duoCards(session)[0], false);
  assert.equal(duoPool(items, profile, { ...filter, minutes: 10 }), null);
});

test("90, 120 e 180 sono limiti effettivi anche con un solo risultato", () => {
  const films = [90, 91, 110, 120, 121, 180, 181, 0, undefined].map((m, i) => film(i, m));
  const s = answer(start(films), "mood-night", "laugh");
  for (const [limit, count] of [[90, 1], [120, 4], [180, 6]]) {
    const r = answer(s, "time-movie", String(limit));
    assert.equal(r.candidates.length, count);
    assert.ok(r.candidates.every(c => c.runtimeMinutes > 0 && c.runtimeMinutes <= limit));
  }
});

test("nessun riempimento con esempi o titoli incompatibili, si può cambiare risposta", () => {
  assert.throws(() => start([]));
  const s = start([film(1, 108)]);
  assert.equal(s.candidates.length, 1);
  const r = answerQuestion(s, "mood-night", "scare");
  assert.equal(r.finalRecommendation, null);
  assert.equal(r.updatedSessionState.candidates.length, 0);
  const comedy = answerQuestion(s, "mood-night", "laugh");
  assert.equal(comedy.nextQuestion.id, "time-movie");
  assert.equal(answerQuestion(comedy.updatedSessionState, "time-movie", "90").finalRecommendation, null);
  assert.equal(answerQuestion(comedy.updatedSessionState, "time-movie", "120").finalRecommendation.mainRecommendation.tmdbId, 1);
});

test("i due horror sopravvivono ai preferiti e alle traduzioni, anche per la seconda scelta", () => {
  const items = [film(1, 80, "Horror"), film(2, 88, "Horror"), film(3, 70, "Action"), film(4, 80)];
  for (const language of ["it", "en", "de", "fr", "es"]) {
    const state = start(items, "movie", { ...profile, language, watchlistIds: ["movie-3"] });
    const horror = answer(state, "mood-night", "scare");
    const result = answerQuestion(horror, "time-movie", "90").finalRecommendation;
    const picks = [result.mainRecommendation, ...result.alternativeRecommendations];
    assert.deepEqual(picks.map(c => c.tmdbId).sort(), [1, 2]);
    assert.equal(answer(state, "mood-night", "action").candidates[0].tmdbId, 3);
    assert.equal(answer(state, "mood-night", "laugh").candidates[0].tmdbId, 4);
  }
});

test("horror TV da parole chiave e limite di una stagione per la miniserie", () => {
  const series = [1, 2, 5].map(i => ({
    ...film(i, 45, "Mystery"), id: "tv-" + i, type: "tv", seasons: i, keywords: ["slasher"],
  }));
  const tv = answer(start(series, "tv"), "mood-night", "scare");
  const only = answer(tv, "time-tv", "miniseries");
  assert.deepEqual(only.candidates.map(c => c.mediaKey), ["tv-1"]);
  const mixed = start([film(5, 85), ...series], "surprise");
  assert.equal(answer(mixed, "time-tv", "miniseries").candidates.length, 2);
});

test("niente duplicati, visti, abbandonati, scartati o in corso", () => {
  const user = buildNerdacoloUserContext({
    ...profile, dismissed: ["movie-5"], media: {
      "movie-1": { status: "completed" }, "movie-2": { status: "watching" },
      "movie-3": { status: "dropped" }, "movie-4": { status: "paused" },
    },
  });
  const items = [1, 2, 3, 4, 5, 6, 6].map(i => film(i, 80));
  assert.deepEqual(start(items, "movie", user).candidates.map(c => c.tmdbId), [6]);
});

test("gli ultimi verdetti ruotano per profilo, senza rendere vuoto il catalogo", () => {
  const memory = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: { getItem: k => memory.get(k), setItem: (k, v) => memory.set(k, v) },
  });
  try {
    const items = [1, 2, 3].map(i => film(i, 80));
    const sequence = [];
    for (let i = 0; i < 6; i++) {
      const { mainRecommendation } = generateFinalRecommendation(start(items));
      sequence.push(mainRecommendation.mediaKey);
      rememberPick("test", mainRecommendation.mediaKey);
    }
    assert.equal(new Set(sequence.slice(0, 3)).size, 3);
    assert.deepEqual(sequence.slice(3), sequence.slice(0, 3));
    assert.deepEqual(start(items, "movie", { ...profile, userId: "altro" }).recentPicks, []);
  } finally {
    delete globalThis.localStorage;
  }
});

test("Discover parte dal mood e verifica l'offerta IT anche se la lista provider fallisce", async () => {
  const calls = [];
  const fake = [
    ["flatrate", "Amazon Prime Video"], ["rent", "Amazon Prime Video"], ["flatrate", "Paramount+ Amazon Channel"],
    ["buy", "Amazon Prime Video"], ["free", "Rai Play"], ["ads", "Mediaset Infinity"],
    ["flatrate", "Netflix"], ["flatrate", "Amazon Prime Video"], ["flatrate", "Amazon Prime Video"],
  ];
  const originalFetch = globalThis.fetch;
  const token = process.env.TMDB_READ_ACCESS_TOKEN;
  process.env.TMDB_READ_ACCESS_TOKEN = "test";
  globalThis.fetch = async url => {
    calls.push(url);
    const path = url.pathname;
    if (path.includes("/season/1/watch/providers")) {
      const name = path.includes("/tv/2/") ? "Netflix" : "Amazon Prime Video";
      return Response.json({ results: { IT: { flatrate: [{ provider_id: 1, provider_name: name }] } } });
    }
    if (path.includes("/watch/providers/")) return Response.json({}, { status: 503 });
    if (path.includes("/discover/")) return Response.json({ results: fake.map((_, i) => ({ id: i + 1 })) });
    if (!path.match(/\/movie\/\d+$/)) return Response.json({ results: [] });
    const id = Number(path.split("/").at(-1));
    const [kind, name] = fake[id - 1];
    const offers = { [kind]: [{ provider_id: id, provider_name: name }] };
    return Response.json({
      id, title: "Test " + id, genres: [{ id: 27, name: "Horror" }],
      release_date: id === 8 ? "2999-12-31" : "2020-03-01",
      "watch/providers": { results: { [id === 9 ? "US" : "IT"]: offers } },
    });
  };
  try {
    const items = await fetchDubbioPool("movie", { ...profile, platforms: ["Prime Video", "RaiPlay", "Mediaset Infinity"] }, "scare", "en-US");
    assert.deepEqual(items.map(i => i.tmdb_id).sort(), [1, 5, 6]);
    assert.deepEqual(items.find(i => i.tmdb_id === 1).where, ["Amazon Prime Video"]);
    assert.ok(calls.some(url => url.searchParams.get("with_genres") === "27"));
    const empty = await fetchDubbioPool("movie", { ...profile, platforms: ["Disney+"] }, "scare");
    assert.deepEqual(empty, []);
    const tv = [1, 2].map(id => ({
      ...film(id, 50), id: "tv-" + id, type: "tv", where: ["Netflix", "Rai Play"],
    }));
    const checked = await verifyFirstSeasons(start(tv, "tv"));
    assert.deepEqual(checked.candidates.map(c => [c.tmdbId, c.where]), [[2, ["Netflix"]]]);
  } finally {
    globalThis.fetch = originalFetch;
    if (token) process.env.TMDB_READ_ACCESS_TOKEN = token;
    else delete process.env.TMDB_READ_ACCESS_TOKEN;
  }
});

test("i gusti si capiscono dai titoli visti, non solo dai voti", () => {
  const year = new Date().getFullYear();
  const media = {
    "movie-1": { status: "completed", title: "Amato", favorite: true, year },
    "movie-2": { status: "completed", title: "Visto", year },
    "movie-3": { status: "completed", title: "Bocciato", rating: 4, year },
    "movie-4": { status: "plan_to_watch", title: "In lista", year },
    "movie-5": { status: "dropped", title: "Lasciato", year },
    "tv-6": { status: "watching", title: "Appena iniziata", watchedEpisodes: ["S1E1"], year },
    "tv-7": { status: "watching", title: "Seguita", watchedEpisodes: Array.from({ length: 8 }, (_, i) => "S1E" + i), year },
  };
  const user = buildNerdacoloUserContext({ ...profile, dismissed: [], media });
  assert.deepEqual(user.tasteSeeds.map(s => [s.key, s.weight]).sort(), [["movie-1", 3], ["movie-2", 1], ["tv-7", 1]]);
  assert.deepEqual(user.dislikedIds, ["movie-3", "movie-5"]);
  assert.equal(user.eraFrom.movie, undefined, "con pochi titoli non si indovina l'epoca");
  const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => ["movie-" + i, { status: "completed", title: "F" + i, year: 1990 + i }]));
  assert.equal(buildNerdacoloUserContext({ ...profile, dismissed: [], media: many }).eraFrom.movie, 1994);
});

test("«quale rivedresti» porta ai parenti del titolo scelto, e senza parenti non si chiede", () => {
  const link = (key, title) => ({ key, title });
  const items = Array.from({ length: 12 }, (_, i) => ({
    ...film(i + 1, 80), affinity: 0.3, links: [i % 2 ? link("movie-90", "Pari") : link("movie-91", "Dispari")],
  }));
  let r = answerQuestion(start(items), "mood-night", "laugh");
  r = answerQuestion(r.updatedSessionState, "time-movie", "90");
  assert.equal(r.nextQuestion.id, "taste");
  assert.deepEqual(r.nextQuestion.options.map(o => o.id).sort(), ["movie-90", "movie-91", "none"]);
  const picked = answer(r.updatedSessionState, "taste", "movie-90");
  assert.ok(picked.candidates.slice(0, 6).every(c => c.links[0].key === "movie-90"));
  assert.ok(generateFinalRecommendation(picked).mainRecommendation.links[0].title === "Pari");
  assert.throws(() => answerQuestion(r.updatedSessionState, "taste", "movie-1"));

  const plain = answer(start(items.map(({ links, ...f }) => f)), "mood-night", "laugh");
  assert.notEqual(answerQuestion(plain, "time-movie", "90").nextQuestion?.id, "taste");
});

test("la raccolta parte dai titoli visti e scarta voti deboli e titoli non tradotti", async () => {
  const originalFetch = globalThis.fetch;
  const token = process.env.TMDB_READ_ACCESS_TOKEN;
  process.env.TMDB_READ_ACCESS_TOKEN = "test";
  const row = (id, title, vote_count = 900, vote_average = 7.4) => ({ id, title, vote_count, vote_average, genre_ids: [35] });
  globalThis.fetch = async url => {
    const path = url.pathname;
    if (path.endsWith("/movie/500/recommendations"))
      return Response.json({ results: [row(41, "Parente"), row(42, "文豪 DEAD APPLE"), row(43, "Quasi ignoto", 4), row(500, "Già visto")] });
    if (path.includes("/discover/")) return Response.json({ results: [row(44, "Dal tono")] });
    if (!path.match(/\/movie\/\d+$/)) return Response.json({ results: [] });
    const id = Number(path.split("/").at(-1));
    return Response.json({ id, title: "Film " + id, genres: [{ id: 35, name: "Comedy" }], release_date: "2020-03-01", runtime: 90,
      "watch/providers": { results: { IT: { flatrate: [{ provider_id: 8, provider_name: "Netflix" }] } } } });
  };
  try {
    const user = { ...profile, seenIds: ["movie-500"], tasteSeeds: [{ key: "movie-500", title: "Già visto", weight: 3 }] };
    const items = await fetchDubbioPool("movie", user, "laugh", "it");
    assert.deepEqual(items.map(i => i.tmdb_id).sort(), [41, 44]);
    const kin = items.find(i => i.tmdb_id === 41);
    assert.deepEqual(kin.links, [{ key: "movie-500", title: "Già visto" }]);
    assert.ok(kin.affinity > 0.6 && !items.find(i => i.tmdb_id === 44).affinity);
  } finally {
    globalThis.fetch = originalFetch;
    if (token) process.env.TMDB_READ_ACCESS_TOKEN = token;
    else delete process.env.TMDB_READ_ACCESS_TOKEN;
  }
});

test("per commuoversi si parte dai film commoventi già visti, non dagli altri", async () => {
  const originalFetch = globalThis.fetch;
  const token = process.env.TMDB_READ_ACCESS_TOKEN;
  process.env.TMDB_READ_ACCESS_TOKEN = "test";
  const row = (id, genre_ids = [18]) => ({ id, title: "Film " + id, vote_count: 900, vote_average: 7.4, genre_ids });
  const asked = [];
  globalThis.fetch = async url => {
    const path = url.pathname, q = url.searchParams;
    if (path.endsWith("/search/keyword")) return Response.json({ results: [{ id: 7, name: q.get("query") }] });
    const from = path.match(/\/movie\/(\d+)\/recommendations$/);
    if (from) { asked.push(Number(from[1])); return Response.json({ results: [row(1000 + Number(from[1]))] }); }
    // L'elenco dei commoventi non guarda dove si vedono: 601-608 visti, 609 lasciato a metà, 610 thriller, 611 mai visto.
    if (path.includes("/discover/") && !q.get("watch_region"))
      return Response.json({ results: q.get("page") === "1" ? [601, 602, 603, 604, 605, 606, 607, 608, 609, 611].map(id => row(id)).concat(row(610, [18, 53])) : [] });
    if (!path.match(/\/movie\/\d+$/)) return Response.json({ results: [] });
    const id = Number(path.split("/").at(-1));
    return Response.json({ id, title: "Film " + id, genres: [{ id: 18, name: "Drama" }], release_date: "2020-03-01", runtime: 90,
      "watch/providers": { results: { IT: { flatrate: [{ provider_id: 8, provider_name: "Netflix" }] } } } });
  };
  try {
    const user = {
      ...profile, seenIds: [500, 601, 602, 603, 604, 605, 606, 607, 608, 609, 610].map(id => "movie-" + id), dislikedIds: ["movie-609"],
      tasteSeeds: [{ key: "movie-500", title: "Azione", weight: 3 }, { key: "movie-601", title: "Film 601", weight: 3 }],
    };
    const items = await fetchDubbioPool("movie", user, "cry", "it");
    assert.deepEqual(asked.sort(), [601, 602, 603, 604, 605, 606, 607, 608]);
    const affinity = id => items.find(i => i.tmdb_id === id).affinity;
    assert.ok(affinity(1601) > affinity(1602), "il film votato alto conta di più");
    asked.length = 0;
    await fetchDubbioPool("movie", { ...user, dislikedIds: user.seenIds.slice(4) }, "cry", "en");
    assert.deepEqual(asked.sort(), [500, 601, 602, 603], "con pochi film commoventi restano anche gli altri");
  } finally {
    globalThis.fetch = originalFetch;
    if (token) process.env.TMDB_READ_ACCESS_TOKEN = token;
    else delete process.env.TMDB_READ_ACCESS_TOKEN;
  }
});

test("serie commoventi: niente gialli o supereroi, anime solo se triste, e si parte dai drammi seguiti", async () => {
  const originalFetch = globalThis.fetch;
  const token = process.env.TMDB_READ_ACCESS_TOKEN;
  process.env.TMDB_READ_ACCESS_TOKEN = "test";
  const names = { 16: "Animation", 18: "Drama", 80: "Crime", 10765: "Sci-Fi & Fantasy" };
  // 901 dramma, 902 giallo, 903 anime senza etichette, 904 anime triste, 905 giallo in lista, 906 anime triste in lista.
  const genres = { 901: [18], 902: [18, 80], 903: [16, 18], 904: [16, 18], 905: [18, 80], 906: [16, 18, 10765] };
  const row = (id, genre_ids = [18]) => ({ id, name: "Serie " + id, vote_count: 900, vote_average: 7.4, genre_ids });
  const asked = [];
  globalThis.fetch = async url => {
    const path = url.pathname, q = url.searchParams;
    if (path.endsWith("/search/keyword")) return Response.json({ results: [{ id: 7, name: q.get("query") }] });
    const from = path.match(/\/tv\/(\d+)\/recommendations$/);
    if (from) { asked.push(Number(from[1])); return Response.json({ results: [901, 902, 903].map(id => row(id, genres[id])) }); }
    if (path.includes("/discover/")) {
      if (q.get("page") !== "1") return Response.json({ results: [] });
      if (q.get("watch_region")) return Response.json({ results: q.get("with_keywords") ? [row(904, genres[904])] : [] });
      // Elenchi senza piattaforma: 801 triste, 802 triste ma giallo; 811-818 drammi puri.
      return Response.json({ results: q.get("with_keywords") ? [row(801), row(802, [18, 80])] : [811, 812, 813, 814, 815, 816, 817, 818].map(id => row(id)) });
    }
    const id = Number(path.match(/\/tv\/(\d+)$/)?.[1]);
    if (!genres[id]) return Response.json({ results: [] });
    return Response.json({ id, name: "Serie " + id, genres: genres[id].map(g => ({ id: g, name: names[g] })), first_air_date: "2020-03-01",
      number_of_seasons: 1, episode_run_time: [45], keywords: { results: id === 904 || id === 906 ? [{ id: 7, name: "tragedy" }] : [] },
      "watch/providers": { results: { IT: { flatrate: [{ provider_id: 8, provider_name: "Netflix" }] } } } });
  };
  try {
    const seen = [700, 801, 802, 811, 812, 813, 814, 815, 816, 817, 818].map(id => "tv-" + id);
    const user = { ...profile, seenIds: seen, dislikedIds: ["tv-818"], watchlistIds: ["tv-905", "tv-906"], tasteSeeds: [{ key: "tv-700", title: "Supereroi", weight: 3 }] };
    const items = await fetchDubbioPool("tv", user, "cry", "it");
    assert.deepEqual(asked.sort(), [801, 811, 812, 813, 814, 815, 816, 817]);
    assert.deepEqual(items.map(i => i.tmdb_id).sort(), [901, 904, 906]);
  } finally {
    globalThis.fetch = originalFetch;
    if (token) process.env.TMDB_READ_ACCESS_TOKEN = token;
    else delete process.env.TMDB_READ_ACCESS_TOKEN;
  }
});

test("horror vero: niente commedie, né film né serie", () => {
  const funny = { ...film(1, 80, "Horror"), genreKeys: ["Horror", "Comedy"] };
  const series = { ...film(3, 45, "Comedy"), id: "tv-3", type: "tv", seasons: 1, keywords: ["zombie", "slasher"] };
  const s = start([funny, film(2, 80, "Horror"), series], "surprise");
  assert.deepEqual(answer(s, "mood-night", "scare").candidates.map(c => c.mediaKey), ["movie-2"]);
});

test("niente cortometraggi, comici dal vivo e concerti; i film con un concerto e la lista da vedere restano", async () => {
  const originalFetch = globalThis.fetch;
  const token = process.env.TMDB_READ_ACCESS_TOKEN;
  process.env.TMDB_READ_ACCESS_TOKEN = "test";
  // [durata, generi, parole chiave]
  const films = {
    1: [90, [35], []], 2: [9, [35, 16], []], 3: [70, [35], ["stand-up comedy"]], 4: [130, [10402, 99], ["concert film"]],
    5: [107, [18, 10402], ["concert"]], 6: [109, [35, 18], ["stand-up comedy"]], 7: [0, [35], []], 8: [9, [35], []], 9: [59, [35], []],
  };
  globalThis.fetch = async url => {
    const path = url.pathname;
    if (path.includes("/discover/")) return Response.json({ results: Object.keys(films).filter(id => id !== "8").map(id => ({ id: Number(id), title: "Film " + id, vote_count: 900, vote_average: 7 })) });
    const id = Number(path.match(/\/movie\/(\d+)$/)?.[1]);
    if (!films[id]) return Response.json({ results: [] });
    const [runtime, genres, keywords] = films[id];
    return Response.json({ id, title: "Film " + id, genres: genres.map(g => ({ id: g, name: "G" + g })), release_date: "2020-03-01", runtime,
      keywords: { keywords: keywords.map(name => ({ id: 1, name })) },
      "watch/providers": { results: { IT: { flatrate: [{ provider_id: 8, provider_name: "Netflix" }] } } } });
  };
  try {
    for (const mood of ["laugh", undefined]) {
      const items = await fetchDubbioPool("movie", { ...profile, watchlistIds: ["movie-8"] }, mood, "fr-FR");
      assert.deepEqual(items.map(i => i.tmdb_id).sort(), [1, 5, 6, 7, 8], mood ?? "dado");
    }
  } finally {
    globalThis.fetch = originalFetch;
    if (token) process.env.TMDB_READ_ACCESS_TOKEN = token;
    else delete process.env.TMDB_READ_ACCESS_TOKEN;
  }
});
