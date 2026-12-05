import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildAddonArcOptions,
  isAddonDetailUnavailable,
  metadataImage,
  nextAddonEpisode,
  normalizeAddonEpisodes,
  readKitsuResumeMetadata,
  selectKitsuResumeEpisode,
  readAddonMetaPayload,
  selectPreferredEpisodeGroup,
  shouldUseAddonEpisodes,
  supportsAddonMeta,
} from "../src/lib/addonEpisodeState.ts";
import { MDBLIST_PROVIDERS, normalizeExternalRatings } from "../src/lib/ratingPresentation.ts";

test("synced Kitsu progress uses the exact add-on title and episode artwork", () => {
  const payload = {
    id: "kitsu:10", type: "series", name: "Monster", releaseInfo: "2004–2005",
    background: "https://images.example/monster-wide.jpg",
    videos: [
      { id: "kitsu:10:1", season: 1, episode: 1, title: "Herr Dr. Tenma", thumbnail: "https://images.example/tenma.jpg" },
      { id: "kitsu:10:2", season: 1, episode: 2, title: "Downfall" },
    ],
  };
  const metadata = readKitsuResumeMetadata(payload, "kitsu:10");
  assert.equal(metadata?.title, "Monster");
  assert.equal(metadata?.year, "2004");
  assert.equal(metadata?.artwork, "https://images.example/monster-wide.jpg");
  assert.equal(selectKitsuResumeEpisode(metadata.episodes, "kitsu:10:1", 1, 1)?.title, "Herr Dr. Tenma");
  assert.equal(selectKitsuResumeEpisode(metadata.episodes, undefined, 1, 1)?.thumbnail, "https://images.example/tenma.jpg");
  assert.equal(selectKitsuResumeEpisode(metadata.episodes, "kitsu:10:2", 1, 1), undefined);
  assert.equal(selectKitsuResumeEpisode(metadata.episodes, undefined, 2, 1), undefined);
  assert.equal(readKitsuResumeMetadata({ ...payload, id: "kitsu:244" }, "kitsu:10"), null);
  assert.equal(readKitsuResumeMetadata({ ...payload, type: "movie" }, "kitsu:10"), null);
  assert.equal(readKitsuResumeMetadata({ ...payload, id: "tt0434706" }, "kitsu:10"), null);
});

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

test("supportsAddonMeta distinguishes catalog-only manifests from meta-capable manifests", () => {
  assert.equal(supportsAddonMeta({ resources: ["catalog"], types: ["movie"] }, "movie", "tt1234567"), false);
  assert.equal(supportsAddonMeta({ resources: [] }, "movie", "tt1234567"), false);
  assert.equal(supportsAddonMeta({ resources: ["catalog", "meta"], types: ["movie", "series"] }, "movie", "tt1234567"), true);
  assert.equal(supportsAddonMeta({ resources: ["catalog", "meta"], types: ["series"] }, "movie", "tt1234567"), false);
  assert.equal(supportsAddonMeta({
    resources: [{ name: "meta", types: ["movie"], idPrefixes: ["tt"] }],
  }, "movie", "tt1234567"), true);
  assert.equal(supportsAddonMeta({
    resources: [{ name: "meta", types: ["movie"], idPrefixes: ["tt"] }],
  }, "movie", "tmdb:12345"), false);
  assert.equal(supportsAddonMeta(null, "movie", "tt1234567"), true);
});

test("readAddonMetaPayload accepts matching, omitted, and cross-provider IDs while rejecting bogus errors", () => {
  assert.equal(readAddonMetaPayload({ id: "tt123", name: "Title" }, "tt123")?.name, "Title");
  assert.equal(readAddonMetaPayload({ name: "Omitted ID" }, "tt123")?.name, "Omitted ID");
  assert.equal(readAddonMetaPayload({ id: "tt999", ids: { tmdb: 555 }, name: "Cross ID" }, "tmdb:555")?.name, "Cross ID");
  assert.equal(readAddonMetaPayload({ id: "tt999", name: "IMDb Cross" }, "tmdb:555")?.name, "IMDb Cross");
  assert.equal(readAddonMetaPayload({ id: "anilist:42", name: "Anime" }, "kitsu:7")?.name, "Anime");
  assert.equal(readAddonMetaPayload({ id: "imdb:tt123", name: "Prefixed IMDb" }, "tmdb:555")?.name, "Prefixed IMDb");
  assert.equal(readAddonMetaPayload({}, "tt123"), null);
  assert.equal(readAddonMetaPayload({ id: "error", name: "Not found" }, "tt123"), null);
  assert.equal(readAddonMetaPayload(null, "tt123"), null);
});

test("shouldUseAddonEpisodes uses add-on episodes for meta-capable add-ons and falls back to TMDB for catalog-only series", () => {
  assert.equal(shouldUseAddonEpisodes(null, false), false);
  assert.equal(shouldUseAddonEpisodes({ tmdbId: 1396, metaSupported: true }, false), true);
  assert.equal(shouldUseAddonEpisodes({ tmdbId: 1396, metaSupported: undefined }, false), true);
  assert.equal(shouldUseAddonEpisodes({ tmdbId: 1396, metaSupported: false }, false), false);
  assert.equal(shouldUseAddonEpisodes({ tmdbId: undefined, metaSupported: false }, false), true);
  assert.equal(shouldUseAddonEpisodes({ tmdbId: 1396, metaSupported: true }, true), false);
});

test("isAddonDetailUnavailable hides false alarms for catalog-only and TMDB-resolved titles", () => {
  assert.equal(isAddonDetailUnavailable({
    metaSupported: false, hasDetails: false, hasOfficialTmdb: true, isSeries: false, useAddonEpisodes: false,
  }), false);
  assert.equal(isAddonDetailUnavailable({
    metaSupported: false, hasDetails: false, hasOfficialTmdb: false, isSeries: false, useAddonEpisodes: false,
  }), false);
  assert.equal(isAddonDetailUnavailable({
    metaSupported: true, hasDetails: false, hasOfficialTmdb: true, isSeries: false, useAddonEpisodes: false,
  }), false);
  assert.equal(isAddonDetailUnavailable({
    metaSupported: true, hasDetails: false, hasOfficialTmdb: true, isSeries: true, useAddonEpisodes: false,
  }), false);
  assert.equal(isAddonDetailUnavailable({
    metaSupported: true, hasDetails: false, hasOfficialTmdb: true, isSeries: true, useAddonEpisodes: true,
  }), true);
  assert.equal(isAddonDetailUnavailable({
    metaSupported: true, hasDetails: false, hasOfficialTmdb: false, isSeries: false, useAddonEpisodes: false,
  }), true);
  assert.equal(isAddonDetailUnavailable({
    metaSupported: true, hasDetails: true, hasOfficialTmdb: false, isSeries: true, useAddonEpisodes: true,
  }), false);
});

test("normalizeAddonEpisodes hides future-dated and trailing unannounced placeholder episodes", () => {
  const episodes = normalizeAddonEpisodes([
    { id: "op:1:1", season: 1, episode: 1, title: "I'm Luffy!", released: "1999-10-20" },
    { id: "op:1:500", season: 1, episode: 500, title: "Episode 500" },
    { id: "op:1:1180", season: 1, episode: 1180, title: "Latest Aired", released: "2026-12-01" },
    { id: "op:1:1181", season: 1, episode: 1181, title: "Future Dated", released: "2027-01-15" },
    { id: "op:1:1182", season: 1, episode: 1182 },
    { id: "op:1:1410", season: 1, episode: 1410, title: "TBA" },
  ], "2026-12-05");
  assert.deepEqual(episodes.map((ep) => ep.episode), [1, 500, 1180]);

  // Entirely undated legacy catalogs remain intact.
  const undated = normalizeAddonEpisodes([
    { id: "old:1:1", season: 1, episode: 1 },
    { id: "old:1:2", season: 1, episode: 2 },
  ], "2026-12-05");
  assert.deepEqual(undated.map((ep) => ep.episode), [1, 2]);
});

test("selectPreferredEpisodeGroup and buildAddonArcOptions group single-season anime into arcs cleanly", () => {
  const preferred = selectPreferredEpisodeGroup([
    { id: "abs", name: "Absolute (No Specials)", type: 2, group_count: 1, episode_count: 1180 },
    { id: "es", name: "Spanish Seasons", type: 1, group_count: 20, episode_count: 1180 },
    { id: "official", name: "Arcs (Official)", type: 5, group_count: 21, episode_count: 1100 },
    { id: "story", name: "Story Arc", type: 5, group_count: 55, episode_count: 1219 },
    { id: "sagas", name: "Sagas", type: 5, group_count: 12, episode_count: 1219 },
  ], 1180);
  assert.equal(preferred?.id, "story");

  const addonEpisodes = [
    { id: "kitsu:0:1", season: 0, episode: 1, title: "Special 1" },
    { id: "kitsu:1:1", season: 1, episode: 1, title: "Ep 1" },
    { id: "kitsu:1:2", season: 1, episode: 2, title: "Ep 2" },
    { id: "kitsu:1:3", season: 1, episode: 3, title: "Ep 3" },
    { id: "kitsu:1:4", season: 1, episode: 4, title: "Ep 4" },
  ];
  const arcs = buildAddonArcOptions(addonEpisodes, {
    id: "story",
    name: "Story Arc",
    type: 5,
    groups: [
      {
        id: "g2",
        name: "Orange Town",
        order: 2,
        episodes: [{ season_number: 1, episode_number: 3 }, { season_number: 0, episode_number: 1 }],
      },
      {
        id: "g1",
        name: "Romance Dawn",
        order: 1,
        episodes: [{ season_number: 1, episode_number: 1 }, { season_number: 1, episode_number: 2 }],
      },
    ],
  });
  assert.deepEqual(arcs.map((arc) => [arc.key, arc.label, arc.episodes.map((ep) => ep.id)]), [
    ["season:1:all", "All Episodes (Ep 1–4)", ["kitsu:1:1", "kitsu:1:2", "kitsu:1:3", "kitsu:1:4"]],
    ["arc:g1", "Romance Dawn (Ep 1–2)", ["kitsu:1:1", "kitsu:1:2"]],
    ["arc:g2", "Orange Town (Ep 3)", ["kitsu:1:3"]],
    ["arc:uncovered", "Latest Episodes (Ep 4)", ["kitsu:1:4"]],
    ["season:0", "Specials", ["kitsu:0:1"]],
  ]);
});
