import assert from "node:assert/strict";
import { test } from "node:test";
import {
  collectTrailingTmdbSeasonEpisodes,
  getAddonPlayerTmdbLookupId,
  getExtraPlayerTmdbSeasons,
  getPlayerNextEpisodeKey,
  resolvePlayerNextEpisode,
  resolvePlayerSeasonEpisodes,
  resolvePlayerSeasons,
} from "../src/lib/addonEpisodeState.ts";

const campusBeatsAddonEpisodes = [
  { id: "tt29261323:1:1", season: 1, episode: 1, title: "Status Quo", released: "2023-09-21" },
  { id: "tt29261323:6:15", season: 6, episode: 15, title: "Finale", released: "2026-05-15" },
];

const campusBeatsTmdbDetails = {
  number_of_seasons: 8,
  seasons: [
    { season_number: 1, episode_count: 10, air_date: "2023-09-20" },
    { season_number: 6, episode_count: 15, air_date: "2026-04-29" },
    { season_number: 7, episode_count: 15, air_date: "2026-07-24" },
    { season_number: 8, episode_count: 15, air_date: "2026-12-09" },
  ],
};

test("player episode helpers bridge TVDB-lagging series into aligned TMDB trailing seasons", async () => {
  const metadata = { id: "tt29261323", first_air_date: "2023-09-21", genre_names: ["Drama", "Romance"] };

  assert.deepEqual(
    getExtraPlayerTmdbSeasons(metadata, campusBeatsAddonEpisodes, campusBeatsTmdbDetails.seasons),
    [7, 8],
  );

  // S6 E15 advances cleanly into TMDB S7 E1
  const nextFromS6E15 = await resolvePlayerNextEpisode({
    metadata,
    addonEpisodes: campusBeatsAddonEpisodes,
    resolvedTmdbId: 236445,
    season: 6,
    episode: 15,
    fetchTvDetails: async () => campusBeatsTmdbDetails,
    fetchNextEpisode: async (_id, s, e) => ({
      season: s + 1,
      episode: 1,
      title: "The Heartbreak",
      thumbnail: null,
      overview: `Followed from S${s}E${e}`,
      airDate: "2026-07-24",
      hasAired: true,
    }),
  });
  assert.equal(nextFromS6E15?.season, 7);
  assert.equal(nextFromS6E15?.episode, 1);

  // S7 E1 advances cleanly to S7 E2
  const nextFromS7E1 = await resolvePlayerNextEpisode({
    metadata,
    addonEpisodes: campusBeatsAddonEpisodes,
    resolvedTmdbId: 236445,
    season: 7,
    episode: 1,
    fetchTvDetails: async () => campusBeatsTmdbDetails,
    fetchNextEpisode: async (_id, s, e) => ({
      season: s,
      episode: e + 1,
      title: "My Girlfriend's Boyfriend",
      thumbnail: null,
      overview: null,
      airDate: "2026-07-24",
      hasAired: true,
    }),
  });
  assert.equal(nextFromS7E1?.season, 7);
  assert.equal(nextFromS7E1?.episode, 2);

  // Season drawer sees all appended TMDB seasons and hides unreleased future episodes
  const seasonMeta = await resolvePlayerSeasons({
    metadata,
    addonEpisodes: campusBeatsAddonEpisodes,
    resolvedTmdbId: 236445,
    fetchTvDetails: async () => campusBeatsTmdbDetails,
  });
  assert.deepEqual(seasonMeta.extraSeasons, [7, 8]);
  assert.equal(seasonMeta.totalSeasons, 4);

  const s7List = await resolvePlayerSeasonEpisodes({
    metadata,
    addonEpisodes: campusBeatsAddonEpisodes,
    resolvedTmdbId: 236445,
    seasonNum: 7,
    fetchTvDetails: async () => campusBeatsTmdbDetails,
    fetchTvSeason: async () => ({
      episodes: [
        { episode_number: 1, name: "The Heartbreak", air_date: "2026-07-24", still_path: null },
        { episode_number: 2, name: "Future Episode", air_date: "2099-01-01", still_path: null },
      ],
    }),
  });
  assert.deepEqual(s7List.episodes.map((e) => e.episode_number), [1]);
});

test("player episode helpers never apply TMDB season fallback to anime or completed shows", async () => {
  let calledTmdb = false;
  const animeMeta = { id: "kitsu:100", genre_names: ["Animation", "Action"], addon: { source: { type: "anime" } } };

  const animeNext = await resolvePlayerNextEpisode({
    metadata: animeMeta,
    addonEpisodes: campusBeatsAddonEpisodes,
    resolvedTmdbId: 236445,
    season: 6,
    episode: 15,
    fetchTvDetails: async () => {
      calledTmdb = true;
      return campusBeatsTmdbDetails;
    },
    fetchNextEpisode: async () => {
      calledTmdb = true;
      return null;
    },
  });
  assert.equal(animeNext, null);
  assert.equal(calledTmdb, false);

  // Regular show without newer TMDB seasons returns null without fetching next episode
  const completedMeta = { id: "tt999", first_air_date: "2023-09-21", genre_names: ["Drama"] };
  const completedNext = await resolvePlayerNextEpisode({
    metadata: completedMeta,
    addonEpisodes: campusBeatsAddonEpisodes,
    resolvedTmdbId: 123,
    season: 6,
    episode: 15,
    fetchTvDetails: async () => ({
      number_of_seasons: 6,
      seasons: [{ season_number: 1, episode_count: 10, air_date: "2023-09-20" }, { season_number: 6, episode_count: 15, air_date: "2026-04-29" }],
    }),
    fetchNextEpisode: async () => {
      throw new Error("Should not fetch TMDB next episode when no extra seasons exist");
    },
  });
  assert.equal(completedNext, null);
});

test("intra-season trailing TMDB episodes supplement lagging active seasons and player next-episode", async () => {
  const partialS6Addon = [
    { id: "tt123:1:1", season: 1, episode: 1, title: "Pilot", released: "2023-09-21" },
    { id: "tt123:6:1", season: 6, episode: 1, title: "Opener", released: "2026-04-29" },
    { id: "tt123:6:2", season: 6, episode: 2, title: "Middle", released: "2026-05-06" },
  ];
  const tmdbSeason6 = [
    { episode_number: 1, name: "Opener", air_date: "2026-04-29", still_path: "/1.jpg" },
    { episode_number: 2, name: "Middle", air_date: "2026-05-06", still_path: "/2.jpg" },
    { episode_number: 3, name: "New Aired", air_date: "2026-05-13", still_path: "/3.jpg" },
    { episode_number: 4, name: "Future", air_date: "2099-01-01", still_path: null },
  ];
  const tmdbDetails = {
    number_of_seasons: 6,
    seasons: [
      { season_number: 1, episode_count: 10, air_date: "2023-09-20" },
      { season_number: 6, episode_count: 4, air_date: "2026-04-29" },
    ],
  };

  const trailing = collectTrailingTmdbSeasonEpisodes(partialS6Addon.slice(1), tmdbSeason6, 6, true, true);
  assert.deepEqual(trailing.map((e) => [e.episode_number, Boolean(e.unavailable)]), [[3, false], [4, true]]);

  // Split season safety: if not max regular season, never append
  assert.deepEqual(collectTrailingTmdbSeasonEpisodes(partialS6Addon.slice(1), tmdbSeason6, 6, true, false), []);

  const meta = { id: "tt123", first_air_date: "2023-09-21", genre_names: ["Drama"] };
  const nextFromS6E2 = await resolvePlayerNextEpisode({
    metadata: meta,
    addonEpisodes: partialS6Addon,
    resolvedTmdbId: 236445,
    season: 6,
    episode: 2,
    fetchTvDetails: async () => tmdbDetails,
    fetchNextEpisode: async (_id, s, e) => ({
      season: s, episode: e + 1, title: "New Aired", thumbnail: null, overview: null, airDate: "2026-05-13", hasAired: true,
    }),
  });
  assert.deepEqual([nextFromS6E2?.season, nextFromS6E2?.episode], [6, 3]);

  const drawerEpisodes = await resolvePlayerSeasonEpisodes({
    metadata: meta,
    addonEpisodes: partialS6Addon,
    resolvedTmdbId: 236445,
    seasonNum: 6,
    fetchTvDetails: async () => tmdbDetails,
    fetchTvSeason: async () => ({ episodes: tmdbSeason6 }),
  });
  assert.deepEqual(drawerEpisodes.episodes.map((e) => e.episode_number), [1, 2, 3]);
});

test("player next-episode key transitions when async TMDB ID resolves and add-on lookup skips anime", () => {
  const keyBeforeTmdb = getPlayerNextEpisodeKey({
    movieId: "tt29261323",
    hasAddonEpisodes: true,
    resolvedTmdbId: null,
    mediaType: "series",
    season: "6",
    episode: "15",
  });
  const keyAfterTmdb = getPlayerNextEpisodeKey({
    movieId: "tt29261323",
    hasAddonEpisodes: true,
    resolvedTmdbId: 236445,
    mediaType: "series",
    season: "6",
    episode: "15",
  });
  assert.notEqual(keyBeforeTmdb, "");
  assert.notEqual(keyAfterTmdb, "");
  assert.notEqual(keyBeforeTmdb, keyAfterTmdb);

  assert.equal(getAddonPlayerTmdbLookupId({ id: "tt29261323", genre_names: ["Drama"] }, "tt29261323"), "tt29261323");
  assert.equal(getAddonPlayerTmdbLookupId({ id: "tvdb:443634", imdb_id: "tt29261323" }, "tvdb:443634"), "tt29261323");
  assert.equal(getAddonPlayerTmdbLookupId({ id: "tvdb:443634" }, "tvdb:443634"), "tvdb:443634");
  assert.equal(getAddonPlayerTmdbLookupId({ id: "kitsu:244", genre_names: ["Anime"] }, "kitsu:244"), null);
});
