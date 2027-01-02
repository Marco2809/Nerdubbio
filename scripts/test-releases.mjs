/** Serie proposte in Home e film appena aggiunti fra le uscite. Uso: npx tsx scripts/test-releases.mjs */
import assert from "node:assert/strict";
import { listTvShowsForNextEpisode } from "../src/lib/next-episode.ts";
import { isoDay, myReleases, recentlyAddedIds } from "../src/lib/release-calendar.ts";

const entry = (id, status, extra = {}) => ({
  id,
  status,
  title: id,
  type: id.split("-")[0],
  addedAt: new Date().toISOString(),
  ...extra,
});
const library = (...list) => Object.fromEntries(list.map((e) => [e.id, e]));

const home = listTvShowsForNextEpisode(
  library(
    entry("tv-1", "watching"),
    entry("tv-2", "paused", { watchedEpisodes: ["S1E1"] }),
    entry("tv-3", "paused", { favorite: true, watchedEpisodes: ["S1E1"] }),
    entry("tv-4", "completed", { watchedEpisodes: ["S1E1"] }),
  ),
);
assert.deepEqual(home.map((e) => e.id).sort(), ["tv-1", "tv-4"], "in pausa mai, nemmeno preferite");

const media = library(
  entry("movie-1", "plan_to_watch"),
  entry("movie-2", "completed"),
  entry("movie-3", "plan_to_watch", { addedAt: "2020-01-01T00:00:00Z" }),
  entry("tv-1", "watching"),
);
assert.deepEqual(recentlyAddedIds("movie", media, {}), [1], "solo i film nuovi e non visti");
assert.deepEqual(recentlyAddedIds("tv", media, {}), [1]);
const arriving = { date: isoDay(5), season: null, where: "", kind: "cinema", italy: true };
assert.deepEqual(recentlyAddedIds("movie", media, { "movie-1": { arriving } }), [], "già letto");

const options = { seasonPremieres: true, locale: "it" };
const days = myReleases(media, {}, { episodes: [], movies: { "movie-1": arriving } }, options);
assert.deepEqual(
  days.flatMap((d) => d.events.map((e) => [d.date, e.tmdbId, e.mediaType])),
  [[isoDay(5), 1, "movie"]],
);
console.log("OK");
