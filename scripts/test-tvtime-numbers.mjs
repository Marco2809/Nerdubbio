/** Numeri delle puntate nell'import da TV Time. Uso: npx tsx scripts/test-tvtime-numbers.mjs */
import assert from "node:assert/strict";
import { parseTvTimeExport, renumberRow } from "../src/lib/tvtime-import.ts";

const { rows } = parseTvTimeExport({
  "seen_episode_source.csv": [
    "created_at,tv_show_name,episode_season_number,episode_number,episode_id",
    "2020-01-01 10:00:00,Serie,1,1,101",
    "2020-01-02 10:00:00,Serie,2,1,102",
    "2020-01-03 10:00:00,Serie,2,2,",
  ].join("\n"),
  "rewatched_episode.csv":
    "tv_show_name,episode_season_number,episode_number,episode_id\nSerie,2,1,102",
});
const row = rows[0];
assert.deepEqual(row.episodeIds, { S1E1: 101, S2E1: 102 }, "gli id restano, quelli vuoti no");

const moved = renumberRow(row, { S1E1: "S1E1", S2E1: "S1E36" });
assert.deepEqual(moved.watchedEpisodes, ["S1E1", "S1E36", "S2E2"], "chi non si trova resta");
assert.equal(moved.episodeDates.S1E36, row.episodeDates.S2E1, "la data segue la puntata");
assert.equal(moved.episodeWatchCounts.S1E36, 2, "anche le volte");

assert.equal(renumberRow(row, { S1E1: "S1E1", S2E1: "S2E1" }), row, "numeri uguali: non cambia");
assert.equal(renumberRow(row, { S2E1: "S1E36" }), row, "meno di metà trovate: non cambia");

const same = renumberRow(row, { S1E1: "S1E2", S2E1: "S1E2" });
assert.deepEqual(same.watchedEpisodes, ["S1E2", "S2E2"], "due numeri, una puntata sola");
assert.equal(same.episodeDates.S1E2, row.episodeDates.S2E1, "vale la data più recente");

const over = renumberRow(row, { S1E1: "S2E2", S2E1: "S1E1" });
assert.deepEqual(
  over.watchedEpisodes,
  ["S1E1", "S2E2"],
  "chi non si trova non copre una puntata sistemata",
);
assert.equal(over.episodeDates.S2E2, row.episodeDates.S1E1);
// Titoli fatti di soli numeri: buoni dalle colonne del titolo, non dalle impostazioni.
const numeric = parseTvTimeExport({
  "followed_tv_show.csv": "tv_show_id,tv_show_name,active\n76290,24,1",
  "seen_episode_source.csv":
    "tv_show_name,episode_season_number,episode_number,episode_id\n24,1,1,189256",
  "tracking-prod-records.csv":
    "type,movie_name,entity_type,release_date\nwatch,1917,movie,2019-12-25",
  "preferenze.csv": "title,value\n42,x",
  "movie_preferenze.csv": "name,value\n7,x",
});
assert.deepEqual(numeric.rows.map((r) => `${r.type}:${r.title}`).sort(), ["movie:1917", "tv:24"]);
assert.deepEqual(numeric.rows.find((r) => r.title === "24").watchedEpisodes, ["S1E1"]);
console.log("ok");
