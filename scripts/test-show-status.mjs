// node scripts/test-show-status.mjs — stato di una serie dopo l'ultimo episodio visto: handler reale, TMDB simulato.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";

const bundle = await build({
  stdin: { contents: `export { tmdbCheckShowProgress } from "./src/lib/tmdb/tmdb.functions";`, resolveDir: process.cwd() },
  bundle: true, write: false, platform: "node", format: "cjs", packages: "external",
  plugins: [{
    name: "local-server-functions",
    setup(builder) {
      builder.onResolve({ filter: /^@tanstack\/react-start$/ }, () => ({ path: "transport", namespace: "test" }));
      builder.onLoad({ filter: /.*/, namespace: "test" }, () => ({
        contents: `export const createServerFn = () => ({
          inputValidator: validate => ({ handler: fn => ({ data }) => fn({ data: validate(data) }) })
        })`,
      }));
    },
  }],
});
const mod = { exports: {} };
new Function("require", "module", "exports", bundle.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);

const day = n => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
let show = [];
process.env.TMDB_API_KEY ??= "test";
globalThis.fetch = async url => {
  const season = /\/season\/(\d+)/.exec(String(url))?.[1];
  const episodes = dates => dates.map((air_date, i) => ({ season_number: Number(season), episode_number: i + 1, air_date }));
  return Response.json(season
    ? { episodes: episodes(show[season - 1]) }
    : { status: "Returning Series", seasons: show.map((dates, i) => ({ season_number: i + 1, episode_count: dates.length, air_date: dates[0] })) });
};
let id = 1;
const check = (seasons, watched, currentStatus = "watching") => {
  show = seasons;
  return mod.exports.tmdbCheckShowProgress({ data: { tmdbId: id++, watched, currentStatus } });
};
const first = [day(-90), day(-83)];

test("stagione nuova solo annunciata: la serie va tra le viste, con la data", async () => {
  const r = await check([first, [day(12), day(19)]], ["S1E1", "S1E2"]);
  assert.equal(r.inferredStatus, "completed");
  assert.equal(r.shouldAutoComplete, true);
  assert.equal(r.next.airDate, day(12));
});
test("esce il primo episodio: torna in corso", async () => {
  assert.equal((await check([first, [day(0), day(7)]], ["S1E1", "S1E2"], "completed")).inferredStatus, "watching");
});
test("stagione che sta uscendo, in pari: resta in corso", async () => {
  const r = await check([first, [day(-2), day(5)]], ["S1E1", "S1E2", "S2E1"]);
  assert.equal(r.inferredStatus, "watching");
  assert.equal(r.shouldAutoComplete, false);
});
test("in pausa resta in pausa", async () => {
  assert.equal((await check([first, [day(12)]], ["S1E1", "S1E2"], "paused")).inferredStatus, "paused");
});
test("stagioni saltate: si contano gli episodi mai segnati", async () => {
  const r = await check([first, first, first], ["S1E1", "S1E2", "S3E1", "S3E2"]);
  assert.equal(r.skipped, 2);
  assert.equal((await check([first, first], ["S1E1", "S1E2", "S2E2"])).skipped, 1);
});
test("tutto visto, o stagione 2 numerata da 13: nessun buco", async () => {
  assert.equal((await check([first, first], ["S1E1", "S1E2", "S2E1", "S2E2"])).skipped, 0);
  assert.equal((await check([first, first], ["S1E1", "S1E2", "S2E13", "S2E14"])).skipped, 0);
});
