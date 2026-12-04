import assert from "node:assert/strict";
import { test } from "node:test";
import { metadataImage, nextAddonEpisode, normalizeAddonEpisodes } from "../src/lib/addonEpisodeState.ts";
import { MDBLIST_PROVIDERS, normalizeExternalRatings } from "../src/lib/ratingPresentation.ts";

test("add-on episode selection preserves original IDs, dates, runtime and sparse numbering", () => {
  const episodes = normalizeAddonEpisodes([
    { id: "kitsu:1:65", season: 3, episode: 65, title: "Next arc", released: "2006-03-02", runtime: "24 min" },
    { id: "kitsu:1:64", season: 1, episode: 64, title: "Arc finale", overview: "Add-on overview", thumbnail: "https://images.example/64.jpg" },
    { id: "duplicate", season: 1, episode: 64, title: "Duplicate" },
  ]);
  assert.deepEqual(episodes.map(({ id }) => id), ["kitsu:1:64", "kitsu:1:65"]);
  assert.equal(episodes[0].overview, "Add-on overview");
  assert.equal(episodes[1].runtime, 24);
  assert.equal(nextAddonEpisode(episodes, 1, 64)?.id, "kitsu:1:65");
  assert.equal(nextAddonEpisode(episodes, 1, 63), null);
  assert.equal(metadataImage(episodes[0].thumbnail, "https://image.tmdb.org/t/p/w500"), "https://images.example/64.jpg");
});

test("MDBList ratings use source scales and omit unavailable scores", () => {
  assert.deepEqual(normalizeExternalRatings([
    { source: "imdb", value: 7.5, score: 75 },
    { source: "tmdb", value: 78, score: 78 },
    { source: "letterboxd", value: 6.8, score: 68 },
    { source: "tomatoes", value: 95, score: 95 },
    { source: "audience", value: 90, score: 90 },
    { source: "myanimelist", value: null, score: null },
  ], MDBLIST_PROVIDERS), [
    { source: "imdb", value: "7.5/10" },
    { source: "tmdb", value: "78%" },
    { source: "letterboxd", value: "3.4/5" },
    { source: "tomatoes", value: "95%" },
    { source: "audience", value: "90%" },
  ]);
});
