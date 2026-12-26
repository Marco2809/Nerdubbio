// Ricerca con refusi: node --test scripts/test-search-typo.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { titleTypo, typoDistance, typoQueries } from "../src/lib/tmdb/typo.ts";

test("i titoli scritti male si riconoscono", () => {
  for (const [query, ...titles] of [
    ["breking bad", "Breaking Bad"],
    ["game of trones", "Il Trono di Spade", "Game of Thrones"],
    ["squid gaem", "Squid Game"],
    ["gomora", "Gomorra - La serie"],
    ["harry poter", "Harry Potter e la pietra filosofale"],
    ["la casa di carte", "La casa di carta"],
    ["perche no", "Perché no?"],
  ]) assert.notEqual(titleTypo(query, titles), null, query);
});

test("i titoli diversi non si propongono", () => {
  for (const [query, title] of [
    ["breking bad", "Bad Boys"],
    ["the last of as", "The Last Days of Disco"],
    ["dark", "Barbie"],
    ["it", "ET"],
  ]) assert.equal(titleTypo(query, [title, undefined]), null, query);
});

test("si cerca con pezzi della frase, mai con la frase intera né con pezzi minuscoli", () => {
  assert.ok(typoQueries("Breking Bad").includes("bad"));
  assert.ok(typoQueries("oppenhaimer").includes("oppen"));
  for (const q of ["Breking Bad", "it", "a b c d", "%%", "uno due tre quattro cinque sei sette otto"]) {
    const pieces = typoQueries(q);
    assert.ok(pieces.length <= 9 && pieces.every((p) => p.length >= 3 && p !== q.toLowerCase()), q);
  }
  assert.equal(typoDistance("gaem", "game"), 1);
  assert.equal(typoDistance("", "abc"), 3);
});
