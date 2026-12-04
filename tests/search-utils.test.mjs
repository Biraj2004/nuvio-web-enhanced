import assert from "node:assert/strict";
import { test } from "node:test";
import {
  adjacentFirstLetterQueries,
  buildFallbackQueries,
  categorizeTmdbSearchResults,
  extractYear,
  formatCatalogSectionTitle,
  getSearchableCatalogs,
  matchesCorrection,
  normalizeSuggestionTitle,
} from "../src/lib/searchUtils.ts";

test("categorizeTmdbSearchResults separates movies, series, and anime cleanly without mixing", () => {
  const movie = {
    id: 101,
    title: "Daredevil",
    overview: "",
    backdrop_path: "",
    poster_path: "/dd.jpg",
    vote_average: 5.3,
    release_date: "2003-02-14",
    genre_ids: [28, 80],
    original_language: "en",
  };
  const series = {
    id: 202,
    name: "Daredevil: Born Again",
    overview: "",
    backdrop_path: "",
    poster_path: "/ddba.jpg",
    vote_average: 8.1,
    first_air_date: "2025-03-04",
    genre_ids: [18, 80],
    original_language: "en",
  };
  const animeMovie = {
    id: 303,
    title: "Solo Leveling: ReAwakening",
    overview: "",
    backdrop_path: "",
    poster_path: "/slm.jpg",
    vote_average: 7.9,
    release_date: "2024-11-29",
    genre_ids: [16, 28],
    original_language: "ja",
  };
  const animeSeries = {
    id: 404,
    name: "Solo Leveling",
    overview: "",
    backdrop_path: "",
    poster_path: "/sls.jpg",
    vote_average: 8.6,
    first_air_date: "2024-01-07",
    genre_ids: [16, 10759],
    original_language: "ja",
  };

  const result = categorizeTmdbSearchResults([movie, movie, animeMovie], [series, animeSeries]);
  assert.deepEqual(result.movies.map((m) => m.title), ["Daredevil"]);
  assert.deepEqual(result.series.map((s) => s.title), ["Daredevil: Born Again"]);
  assert.deepEqual(result.anime.map((a) => a.title), ["Solo Leveling: ReAwakening", "Solo Leveling"]);
});

test("buildFallbackQueries and normalizeSuggestionTitle recover common spelling mistakes", () => {
  assert.ok(buildFallbackQueries("solo levelling").includes("solo leveling"));
  assert.equal(normalizeSuggestionTitle("Interstellar (film)"), "Interstellar");
  assert.equal(normalizeSuggestionTitle("Daredevil (TV series)"), "Daredevil");
});

test("a first-letter typo can find Bleach while suggestions require a matching title", () => {
  assert.ok(adjacentFirstLetterQueries("vleach").includes("bleach"));
  assert.ok(matchesCorrection("Bleach: Thousand-Year Blood War", "bleach"));
  assert.ok(matchesCorrection("Solo Leveling", "solo leveling"));
  assert.equal(matchesCorrection("The Letter for the King", "panchayat"), false);
});

test("getSearchableCatalogs extracts search-enabled addon catalogs and formats section titles", () => {
  const catalogs = getSearchableCatalogs([
    {
      url: "https://cinemeta-catalogs.strem.io/top/manifest.json",
      name: "Cinemeta Popular",
      enabled: true,
      sort_order: 0,
      manifest: {
        id: "com.linvo.cinemeta",
        name: "Cinemeta",
        catalogs: [
          { type: "movie", id: "top", name: "Popular", extra: [{ name: "search" }] },
          { type: "series", id: "top", name: "Popular", extraSupported: ["genre"] },
        ],
      },
    },
    {
      url: "https://aiometadata.example/manifest.json",
      name: "AIOMetadata",
      enabled: true,
      sort_order: 1,
      manifest: {
        id: "aio.metadata",
        name: "AIOMetadata",
        catalogs: [
          { type: "anime.series", id: "mal.search", name: "MAL Anime - Search", extra: [{ name: "search", isRequired: true }] },
        ],
      },
    },
  ]);

  assert.equal(catalogs.length, 2);
  assert.equal(catalogs[0].manifestUrl, "https://v3-cinemeta.strem.io/manifest.json");
  assert.equal(formatCatalogSectionTitle(catalogs[0].catalogName, catalogs[0].type), "Popular · Movies");
  assert.equal(formatCatalogSectionTitle(catalogs[1].catalogName, catalogs[1].type), "MAL Anime - Search · Anime Series");
});

test("extractYear handles ISO dates, ranges, and missing edge cases cleanly", () => {
  assert.equal(extractYear("2025-03-04"), "2025");
  assert.equal(extractYear("2008-2015"), "2008");
  assert.equal(extractYear("2024-"), "2024");
  assert.equal(extractYear(undefined), "");
  assert.equal(extractYear("TBA"), "");
});
