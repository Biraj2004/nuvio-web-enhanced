import assert from "node:assert/strict";
import { test } from "node:test";
import { createEpisodeSearchIndex, parseEpisodeNumberQuery, searchEpisodes } from "../src/lib/episodeSearch.ts";

const episodes = [
  { id: "provider:2:3", episode_number: 3, name: "I'm Used to It." },
  { id: "provider:2:13", episode_number: 13, name: "Écho — 起動" },
  { id: "provider:2:1180", episode_number: 1180, name: "A New World" },
];
const index = createEpisodeSearchIndex(episodes);

test("episode numbers match exactly and preserve provider IDs", () => {
  for (const query of ["3", "03", "#03", "ep. 03", "episode 3", "S02 E03", "2x03", "３"]) {
    assert.deepEqual(searchEpisodes(index, query, 2), [episodes[0]], query);
  }
  assert.deepEqual(searchEpisodes(index, "S1E3", 2), []);
  assert.deepEqual(searchEpisodes(index, "0", 2), []);
});

test("only complete episode coordinates select number-jump mode", () => {
  assert.deepEqual(parseEpisodeNumberQuery(" ＃１２３ "), { number: 123 });
  assert.deepEqual(parseEpisodeNumberQuery(" S02 E013 "), { season: 2, number: 13 });
  assert.deepEqual(parseEpisodeNumberQuery("2x0003"), { season: 2, number: 3 });
  assert.equal(parseEpisodeNumberQuery("S02E"), null);
  assert.equal(parseEpisodeNumberQuery("Episode 13: The return"), null);
});

test("episode titles match case, punctuation, diacritics, and non-Latin text", () => {
  assert.deepEqual(searchEpisodes(index, "USED im", 2), [episodes[0]]);
  assert.deepEqual(searchEpisodes(index, "echo 起動", 2), [episodes[1]]);
  assert.deepEqual(searchEpisodes(index, "  ", 2), episodes);
  assert.deepEqual(searchEpisodes(index, "(irrelevant+)+$", 2), []);
  assert.deepEqual(searchEpisodes(index, ".*", 2), []);
});

test("search includes late episodes even when only a first batch is visible", () => {
  const longSeason = Array.from({ length: 1200 }, (_, i) => ({ episode_number: i + 1, name: `Episode ${i + 1}` }));
  assert.deepEqual(searchEpisodes(createEpisodeSearchIndex(longSeason), "1180", 1), [longSeason[1179]]);
});
