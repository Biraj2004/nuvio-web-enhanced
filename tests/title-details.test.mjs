import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mergeTitleDetails,
  readAddonTitleDetails,
  readTmdbTitleDetails,
  resolveTitleReleaseStatus,
} from "../src/lib/titleDetails.ts";

const TODAY = "2026-12-14";

test("2027 movies and series resolve as Not Released even when linked to an older parent TMDB show", () => {
  const addonSeason3 = readAddonTitleDetails({
    releaseInfo: "2027",
    runtime: "24 min",
    certification: "PG",
  });
  const parentTmdb = readTmdbTitleDetails({
    status: "Returning Series",
    first_air_date: "2023-04-08",
    in_production: true,
    next_episode_to_air: { air_date: "2027-01-09", episode_number: 1 },
    episode_run_time: [23],
  }, "tv");

  const merged = mergeTitleDetails(addonSeason3, parentTmdb);
  assert.equal(merged.runtime, 24);
  assert.equal(merged.status, undefined);
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2027",
      details: merged,
      nextAiring: "Episode 1 releases in 26d",
      today: TODAY,
    }),
    { kind: "not_released", label: "Not Released" },
  );

  // Even without nextAiring or TMDB details, a 2027 movie or series is Not Released immediately.
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: false,
      date: "2027-06-18",
      details: readTmdbTitleDetails({ status: "Released", release_date: "2027-06-18" }, "movie"),
      today: TODAY,
    }),
    { kind: "not_released", label: "Not Released" },
  );
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2027",
      awaitingTmdbDetails: true,
      today: TODAY,
    }),
    { kind: "not_released", label: "Not Released" },
  );
});

test("same-year future dates and pre-premiere Episode 1 cues resolve as Not Released", () => {
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: false,
      date: "2026-12-25",
      today: TODAY,
    }),
    { kind: "not_released", label: "Not Released" },
  );

  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2026",
      details: readAddonTitleDetails({ releaseInfo: "2026", status: "Returning Series" }),
      nextAiring: "Episode 1 releases in 26d",
      episodes: [{ season: 1, episode: 2 }],
      today: TODAY,
    }),
    { kind: "not_released", label: "Not Released" },
  );
});

test("series status distinguishes Ongoing from Completed across TMDB and add-on signals", () => {
  const returning = readTmdbTitleDetails({
    status: "Returning Series",
    first_air_date: "2023-04-08",
  }, "tv");
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2023-04-08",
      details: returning,
      today: TODAY,
    }),
    { kind: "ongoing", label: "Ongoing" },
  );

  const ended = readTmdbTitleDetails({
    status: "Ended",
    first_air_date: "2008-01-20",
  }, "tv");
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2008-01-20",
      details: ended,
      today: TODAY,
    }),
    { kind: "completed", label: "Completed" },
  );

  // Open-ended vs closed add-on releaseInfo ranges
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "1999",
      details: readAddonTitleDetails({ releaseInfo: "1999–" }),
      today: TODAY,
    }),
    { kind: "ongoing", label: "Ongoing" },
  );
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2023",
      details: readAddonTitleDetails({ releaseInfo: "2023–2024" }),
      today: TODAY,
    }),
    { kind: "completed", label: "Completed" },
  );

  // Season 2 Episode 1 after aired Season 1 episodes is Ongoing
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2024",
      nextAiring: "Season 2 Episode 1 releases in 6d",
      episodes: [{ season: 1, episode: 12, released: "2024-03-30" }],
      today: TODAY,
    }),
    { kind: "ongoing", label: "Ongoing" },
  );
});

test("TMDB and add-on production statuses resolve accurately for movies and series", () => {
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: false,
      date: "2026-12-01",
      details: readTmdbTitleDetails({ status: "Released", release_date: "2026-12-01" }, "movie"),
      today: TODAY,
    }),
    { kind: "released", label: "Released" },
  );

  for (const status of ["Planned", "In Production", "Post Production", "Rumored"]) {
    assert.deepEqual(
      resolveTitleReleaseStatus({
        isSeries: false,
        details: readTmdbTitleDetails({ status }, "movie"),
        today: TODAY,
      }),
      { kind: "not_released", label: "Not Released" },
      status,
    );
  }

  // Series already past first air date in production for a new season is Ongoing; unaired In Production is Not Released
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2024-05-01",
      details: readTmdbTitleDetails({ status: "In Production", first_air_date: "2024-05-01" }, "tv"),
      today: TODAY,
    }),
    { kind: "ongoing", label: "Ongoing" },
  );
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      details: readTmdbTitleDetails({ status: "In Production" }, "tv"),
      today: TODAY,
    }),
    { kind: "not_released", label: "Not Released" },
  );
});

test("series awaiting TMDB details waits before assuming Completed on past-year fallback", () => {
  assert.equal(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2023-04-08",
      awaitingTmdbDetails: true,
      today: TODAY,
    }),
    undefined,
  );
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2023-04-08",
      awaitingTmdbDetails: false,
      today: TODAY,
    }),
    { kind: "completed", label: "Completed" },
  );
});

test("handles ambiguous current-year In Production, generic Released status on ongoing series, question-mark ranges, and seasonal 2027 strings", () => {
  // Bare current-year "2026" with In Production and no full air date or aired episodes stays Not Released
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2026",
      details: readAddonTitleDetails({ releaseInfo: "2026", status: "In Production" }),
      today: TODAY,
    }),
    { kind: "not_released", label: "Not Released" },
  );

  // Generic "Released" status on a series does not hide active Next Airing or open-ended ongoing cues
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2024",
      details: readAddonTitleDetails({ releaseInfo: "2024–?", status: "Released" }),
      nextAiring: "Episode 24 releases in 4d",
      today: TODAY,
    }),
    { kind: "ongoing", label: "Ongoing" },
  );

  // Non-ISO seasonal release strings in 2027 resolve as Not Released
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      details: readAddonTitleDetails({ releaseInfo: "Spring 2027" }),
      today: TODAY,
    }),
    { kind: "not_released", label: "Not Released" },
  );

  // Completely blank metadata returns undefined rather than guessing
  assert.equal(
    resolveTitleReleaseStatus({
      isSeries: false,
      today: TODAY,
    }),
    undefined,
  );
});

test("series never resolves to Released and handles generic addon Released, Canceled, and TMDB S01E01 pre-premiere", () => {
  // Mini-series / ended series in current year resolves as Completed, not Released
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2026",
      details: readTmdbTitleDetails({ status: "Ended", first_air_date: "2026-09-10" }, "tv"),
      today: TODAY,
    }),
    { kind: "completed", label: "Completed" },
  );

  // Canceled series resolves as Completed after airing and Not Released if never aired
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2022-05-01",
      details: readTmdbTitleDetails({ status: "Canceled", first_air_date: "2022-05-01" }, "tv"),
      today: TODAY,
    }),
    { kind: "completed", label: "Completed" },
  );
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      details: readTmdbTitleDetails({ status: "Canceled" }, "tv"),
      today: TODAY,
    }),
    { kind: "not_released", label: "Not Released" },
  );

  // Generic addon "Released" waits while TMDB is loading and yields to TMDB's specific series status once merged
  const addonReleasedSeries = readAddonTitleDetails({ releaseInfo: "2024", status: "Released" });
  assert.equal(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2024",
      details: addonReleasedSeries,
      awaitingTmdbDetails: true,
      today: TODAY,
    }),
    undefined,
  );
  const tmdbReturningBetweenSeasons = readTmdbTitleDetails({
    status: "Returning Series",
    first_air_date: "2024-04-01",
    in_production: false,
    next_episode_to_air: null,
  }, "tv");
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2024",
      details: mergeTitleDetails(addonReleasedSeries, tmdbReturningBetweenSeasons),
      awaitingTmdbDetails: false,
      today: TODAY,
    }),
    { kind: "ongoing", label: "Ongoing" },
  );

  // Addon "Released" without TMDB ongoing signals resolves to Completed for series
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2024",
      details: addonReleasedSeries,
      awaitingTmdbDetails: false,
      today: TODAY,
    }),
    { kind: "completed", label: "Completed" },
  );

  // TMDB series with future S01E01 next_episode_to_air and no past air date stays Not Released
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: true,
      date: "2026",
      details: mergeTitleDetails(
        readAddonTitleDetails({ releaseInfo: "2026" }),
        readTmdbTitleDetails({
          status: "Returning Series",
          next_episode_to_air: { season_number: 1, episode_number: 1, air_date: "2026-12-25" },
        }, "tv"),
      ),
      today: TODAY,
    }),
    { kind: "not_released", label: "Not Released" },
  );

  // Movies always stay strictly Released or Not Released
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: false,
      date: "2024-05-01",
      details: { status: "Returning Series", cast: [] },
      today: TODAY,
    }),
    { kind: "released", label: "Released" },
  );

  // Bare current-year movie ("2026" without YYYY-MM-DD or status) waits for TMDB before claiming Released
  assert.equal(
    resolveTitleReleaseStatus({
      isSeries: false,
      date: "2026",
      awaitingTmdbDetails: true,
      today: TODAY,
    }),
    undefined,
  );
  assert.deepEqual(
    resolveTitleReleaseStatus({
      isSeries: false,
      date: "2026-12-01",
      awaitingTmdbDetails: true,
      today: TODAY,
    }),
    { kind: "released", label: "Released" },
  );
});
