import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appendMissingTmdbSeasons,
  buildAddonArcOptions,
  buildAlignedAddonEpisodeMap,
  buildAlignedTmdbEpisodeMap,
  buildStrictEpisodeStillSupplementMap,
  filterAiredEpisodeEntries,
  findReplaceableAddonThumbnailSet,
  formatOverviewForDisplay,
  isAddonDetailUnavailable,
  isFutureReleaseDate,
  isGenericEpisodeTitle,
  metadataImage,
  nextAddonEpisode,
  normalizeAddonEpisodes,
  parseDirectTmdbId,
  readKitsuResumeMetadata,
  sanitizeEpisodeThumbnail,
  selectKitsuResumeEpisode,
  readAddonMetaPayload,
  selectPreferredEpisodeGroup,
  selectVerifiedArcTmdbCandidate,
  shouldUseAddonEpisodes,
  stripArcLookupTitle,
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

test("normalizeAddonEpisodes keeps one upcoming TBA slot and hides trailing placeholders", () => {
  const episodes = normalizeAddonEpisodes([
    { id: "op:1:1", season: 1, episode: 1, title: "I'm Luffy!", released: "1999-10-20" },
    { id: "op:1:500", season: 1, episode: 500, title: "Episode 500" },
    { id: "op:1:1180", season: 1, episode: 1180, title: "Latest Aired", released: "2026-12-01" },
    { id: "op:1:1181", season: 1, episode: 1181, title: "Future Dated", released: "2027-01-15" },
    { id: "op:1:1182", season: 1, episode: 1182 },
    { id: "op:1:1410", season: 1, episode: 1410, title: "TBA" },
  ], "2026-12-05");
  assert.deepEqual(episodes.map((ep) => ep.episode), [1, 500, 1180, 1181]);
  assert.equal(episodes.at(-1)?.unavailable, true);
  assert.equal(nextAddonEpisode(episodes, 1, 1180)?.hasAired, false);

  // Undated TBA after the latest aired episode keeps only the single next slot and drops trailing slots.
  const ongoingSeason = normalizeAddonEpisodes([
    { id: "bc:2:11", season: 2, episode: 11, title: "Aired Finale", released: "2026-12-12" },
    { id: "bc:2:12", season: 2, episode: 12, title: "TBA" },
    { id: "bc:2:13", season: 2, episode: 13, title: "TBA" },
    { id: "bc:3:1", season: 3, episode: 1, title: "TBA", released: "2027-06-01" },
  ], "2026-12-12");
  assert.deepEqual(ongoingSeason.map((ep) => `${ep.season}:${ep.episode}:${Boolean(ep.unavailable)}`), [
    "2:11:false",
    "2:12:true",
  ]);
  assert.equal(nextAddonEpisode(ongoingSeason, 2, 11)?.hasAired, false);

  // Completed Season 1 with an announced future Season 2 premiere preserves the single +1 Season 2 TBA slot (matching Mobile).
  const futureSeason = normalizeAddonEpisodes([
    { id: "jk:1:10", season: 1, episode: 10, title: "Episode 10", released: "2024-12-12" },
    { id: "jk:2:1", season: 2, episode: 1, title: "TBA", released: "2027-03-01" },
    { id: "jk:2:2", season: 2, episode: 2, title: "TBA", released: "2027-03-08" },
  ], "2026-12-12");
  assert.deepEqual(futureSeason.map((ep) => `${ep.season}:${ep.episode}:${Boolean(ep.unavailable)}`), [
    "1:10:false",
    "2:1:true",
  ]);

  // Entirely undated legacy catalogs remain intact.
  const undated = normalizeAddonEpisodes([
    { id: "old:1:1", season: 1, episode: 1 },
    { id: "old:1:2", season: 1, episode: 2 },
  ], "2026-12-05");
  assert.deepEqual(undated.map((ep) => ep.episode), [1, 2]);
  assert.equal(undated.some((ep) => ep.unavailable), false);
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

test("selectPreferredEpisodeGroup excludes filler-free, manga-only, partial, and non-Latin groups across real anime patterns", () => {
  // Bleach: skips "Arcs (No Filler)" (251) and picks full 366 Story Arc
  assert.equal(selectPreferredEpisodeGroup([
    { id: "nofiller", name: "Arcs (No Filler)", type: 5, group_count: 12, episode_count: 251 },
    { id: "story366", name: "Story Arc", type: 5, group_count: 25, episode_count: 366 },
  ], 366)?.id, "story366");

  // Naruto: plural "Arcs" matches Story Arcs with Filler, rejecting Manga Story Arcs
  assert.equal(selectPreferredEpisodeGroup([
    { id: "manga", name: "Manga Story Arcs", type: 5, group_count: 5, episode_count: 129 },
    { id: "filler", name: "Story Arcs with Filler", type: 5, group_count: 24, episode_count: 222 },
    { id: "official", name: "Official Story Arcs", type: 5, group_count: 9, episode_count: 220 },
  ], 220)?.id, "filler");

  // Naruto Shippuden: picks 500-ep English Story Arcs over partial 304 and non-Latin CJK groups
  assert.equal(selectPreferredEpisodeGroup([
    { id: "partial", name: "Story Arcs", type: 5, group_count: 14, episode_count: 304 },
    { id: "cjk", name: "故事线", type: 2, group_count: 20, episode_count: 500 },
    { id: "postwar", name: "Story Arcs (Post War Arcs combined)", type: 5, group_count: 21, episode_count: 500 },
  ], 500)?.id, "postwar");

  // Detective Conan: rejects partial (<50% / manga-only) type-5 groups and falls back cleanly to Aired Order
  assert.equal(selectPreferredEpisodeGroup([
    { id: "manga623", name: "Manga based Episode Order", type: 5, group_count: 12, episode_count: 623 },
    { id: "main374", name: "Main Storyline (TV Version)", type: 5, group_count: 1, episode_count: 374 },
    { id: "aired", name: "Aired Order (Season Split)", type: 1, group_count: 35, episode_count: 1250 },
  ], 1224)?.id, "aired");
});

test("selectVerifiedArcTmdbCandidate enforces Ep-1 air date & title alignment and guards sequels/remakes", () => {
  const makeEps = (count, ep1Released) => Array.from({ length: count }, (_, idx) => ({
    season: 1,
    episode: idx + 1,
    ...(idx === 0 && ep1Released ? { released: ep1Released } : {}),
  }));

  // Exact match including diacritic normalization ("Naruto Shippūden" === "Naruto Shippuden")
  assert.equal(selectVerifiedArcTmdbCandidate([
    { id: 46260, name: "Naruto", first_air_date: "2002-10-03" },
    { id: 31910, name: "Naruto Shippūden", first_air_date: "2007-02-15" },
  ], "Naruto Shippuden", "2007-2017", makeEps(500, "2007-02-15")), 31910);

  // Guard: never attach Part 1 TMDB arcs onto Shippuden when only Part 1 is returned
  assert.equal(selectVerifiedArcTmdbCandidate([
    { id: 46260, name: "Naruto", first_air_date: "2002-10-03" },
  ], "Naruto", "2007", makeEps(500, "2007-02-15")), undefined);

  // Disambiguate 2011 remake vs 1999 original via Ep 1 air date + stripped year suffix
  assert.equal(stripArcLookupTitle("Hunter x Hunter (2011)"), "Hunter x Hunter");
  assert.equal(selectVerifiedArcTmdbCandidate([
    { id: 45952, name: "Hunter x Hunter", first_air_date: "1999-10-16" },
    { id: 46298, name: "Hunter x Hunter", first_air_date: "2011-10-02" },
  ], "Hunter x Hunter (2011)", "2011", makeEps(148, "2011-10-02")), 46298);

  // Skip split seasonal cours (<30 episodes) cleanly
  assert.equal(selectVerifiedArcTmdbCandidate([
    { id: 30984, name: "Bleach", first_air_date: "2022-10-11" },
  ], "Bleach", "2022", makeEps(13, "2022-10-11")), undefined);
});

test("buildAddonArcOptions rejects weak (<50%) matches and handles blank TMDB group names safely", () => {
  const tenEps = Array.from({ length: 10 }, (_, idx) => ({
    id: `kitsu:9:${idx + 1}`, season: 1, episode: idx + 1, title: `[Filler] Ep ${idx + 1}`,
  }));
  assert.deepEqual(buildAddonArcOptions(tenEps, {
    id: "weak", name: "Weak", type: 5,
    groups: [{ id: "g1", name: "Arc 1", order: 1, episodes: [{ season_number: 1, episode_number: 1 }, { season_number: 1, episode_number: 2 }] }],
  }), []);

  const unnamed = buildAddonArcOptions(tenEps.slice(0, 4), {
    id: "clean", name: "Story", type: 5,
    groups: [
      { id: "g1", name: "   ", order: 1, episodes: [{ season_number: 1, episode_number: 1 }, { season_number: 1, episode_number: 2 }] },
      { id: "g2", name: "Second", order: 2, episodes: [{ season_number: 1, episode_number: 3 }, { season_number: 1, episode_number: 4 }] },
    ],
  });
  assert.deepEqual(unnamed.map((o) => o.label), ["All Episodes (Ep 1–4)", "Arc 1 (Ep 1–2)", "Second (Ep 3–4)"]);
  assert.equal(unnamed[1].episodes[0].title, "[Filler] Ep 1");
});

test("formatOverviewForDisplay removes duplicate bold or bracketed Title lines and extracts Next Airing badges cleanly", () => {
  // Duplicate bracketed bold title matches MovieModal heading -> stripped cleanly, body preserved.
  assert.deepEqual(
    formatOverviewForDisplay("[𝗧𝗶𝘁𝗹𝗲: 𝗦𝗽𝗶𝗱𝗲𝗿-𝗠𝗮𝗻: 𝗕𝗿𝗮𝗻𝗱 𝗡𝗲𝘄 𝗗𝗮𝘆]\n\nFighting crime full-time.", "Spider-Man: Brand New Day"),
    { body: "Fighting crime full-time." },
  );

  // Duplicate unbracketed bold title + accented characters + [Next Airing] badge.
  assert.deepEqual(
    formatOverviewForDisplay(
      "𝗧𝗶𝘁𝗹𝗲: 𝗣𝗼𝗸𝗲́𝗺𝗼𝗻\n[Next Airing: Episode 12 releases in 6d]\n\nPara 1.\n\nPara 2.",
      "Pokémon",
    ),
    { nextAiring: "Episode 12 releases in 6d", body: "Para 1.\n\nPara 2." },
  );

  // When add-on title includes a season suffix missing from fallback heading, keep it as clean subtitleCue.
  assert.deepEqual(
    formatOverviewForDisplay(
      "[𝗧𝗶𝘁𝗹𝗲: 𝗕𝗹𝗮𝗰𝗸 𝗖𝗹𝗼𝘃𝗲𝗿 𝗦𝗲𝗮𝘀𝗼𝗻 𝟮]\n[Next Airing: Episode 12 releases in 6d]\n\nAs tyranny engulfs...",
      "Black Clover",
    ),
    {
      subtitleCue: "Black Clover Season 2",
      nextAiring: "Episode 12 releases in 6d",
      body: "As tyranny engulfs...",
    },
  );
});

test("sanitizeEpisodeThumbnail strips placeholder thumbnails and buildAlignedTmdbEpisodeMap safely supplements aligned TMDB stills", () => {
  assert.equal(sanitizeEpisodeThumbnail("https://aiometadata.stremio.ru/missing_thumbnail.png"), undefined);
  assert.equal(sanitizeEpisodeThumbnail("https://cdn.example/no-thumbnail.jpg"), undefined);
  assert.equal(
    sanitizeEpisodeThumbnail("https://aiometadata.stremio.ru/poster-cache/thumbnail/https://image.tmdb.org/t/p/w500/still.jpg"),
    "https://aiometadata.stremio.ru/poster-cache/thumbnail/https://image.tmdb.org/t/p/w500/still.jpg",
  );

  const addonEps = normalizeAddonEpisodes([
    {
      id: "tt37803840:1:1",
      season: 1,
      episode: 1,
      title: "The Clash of Paths",
      released: "2025-09-19",
      thumbnail: "https://aiometadata.stremio.ru/missing_thumbnail.png",
    },
    {
      id: "tt37803840:1:2",
      season: 1,
      episode: 2,
      title: "Episode 2",
      released: "2025-09-19",
      thumbnail: "https://aiometadata.stremio.ru/missing_thumbnail.png",
    },
  ], "2026-12-16");
  assert.equal(addonEps[0].thumbnail, undefined);
  assert.equal(addonEps[1].thumbnail, undefined);
  assert.equal(isGenericEpisodeTitle(addonEps[0].title), false);
  assert.equal(isGenericEpisodeTitle(addonEps[1].title), true);

  const tmdbSeason1 = [
    { episode_number: 1, name: "The Clash of Paths", still_path: "/ep1.jpg", air_date: "2025-09-19" },
    { episode_number: 2, name: "A Chance at Redemption", still_path: "/ep2.jpg", air_date: "2025-09-19" },
  ];
  const aligned = buildAlignedTmdbEpisodeMap(addonEps, tmdbSeason1);
  assert.equal(aligned.get(1)?.still_path, "/ep1.jpg");
  assert.equal(aligned.get(2)?.name, "A Chance at Redemption");
  assert.equal(aligned.get(2)?.still_path, "/ep2.jpg");

  // Standalone sequel season whose dates diverge from TMDB Season 1 must not misalign stills
  const sequelMismatch = normalizeAddonEpisodes([
    { id: "kitsu:999:1", season: 1, episode: 1, title: "Arc Premiere", released: "2023-04-09" },
  ], "2026-12-16");
  const rejected = buildAlignedTmdbEpisodeMap(sequelMismatch, [
    { episode_number: 1, name: "Original Ep 1", still_path: "/s1e1.jpg", air_date: "2019-04-06" },
  ]);
  assert.equal(rejected.size, 0);
});

test("timezone-shifted timestamps and unreleased Season 2 keep strictly +1 TBA slot and append aligned newer TMDB seasons", () => {
  // UTC timestamp 2026-12-16T18:30:00Z represents 2026-12-17 00:00 IST -> before 18:30Z it stays upcoming,
  // collapsing Ep 13..16 to only 1 Unavailable slot (Ep 13).
  const middayUtcNow = Date.parse("2026-12-16T12:00:00.000Z");
  assert.equal(isFutureReleaseDate("2026-12-16T18:30:00.000Z", "2026-12-16", middayUtcNow), true);
  assert.equal(isFutureReleaseDate("2026-12-16T00:00:00.000Z", "2026-12-16", middayUtcNow), false);

  const dhaiChaal = filterAiredEpisodeEntries([
    { id: "tt41496092:1:12", season: 1, episode: 12, title: "Saam Daam Dand Bhed!", released: "2026-12-09T18:30:00.000Z" },
    { id: "tt41496092:1:13", season: 1, episode: 13, title: "Episode 13", released: "2026-12-16T18:30:00.000Z" },
    { id: "tt41496092:1:14", season: 1, episode: 14, title: "Episode 14", released: "2026-12-16T18:30:00.000Z" },
    { id: "tt41496092:1:15", season: 1, episode: 15, title: "Episode 15", released: "2026-12-16T18:30:00.000Z" },
  ], "2026-12-16", middayUtcNow);
  assert.deepEqual(dhaiChaal.map((e) => `${e.episode}:${Boolean(e.unavailable)}`), ["12:false", "13:true"]);

  // An all-future Season 2 (e.g. Police Police S2) shows only 1 upcoming TBA slot instead of 0 or 4
  const futureS2 = filterAiredEpisodeEntries([
    { id: "s2e1", season: 2, episode: 1, title: "Episode 1", released: "2026-12-22" },
    { id: "s2e2", season: 2, episode: 2, title: "Episode 2", released: "2026-12-22" },
    { id: "s2e3", season: 2, episode: 3, title: "Episode 3", released: "2026-12-22" },
  ], "2026-12-16", middayUtcNow);
  assert.deepEqual(futureS2.map((e) => `${e.episode}:${Boolean(e.unavailable)}`), ["1:true"]);

  // Extra aired/upcoming TMDB seasons beyond add-on max season (e.g. Campus Beats S7-S8) are appended only when allowed
  assert.deepEqual(
    appendMissingTmdbSeasons([1, 2, 3, 4, 5, 6], [
      { season_number: 0, episode_count: 2 },
      { season_number: 6, episode_count: 15 },
      { season_number: 7, episode_count: 15, air_date: "2026-07-24" },
      { season_number: 8, episode_count: 15, air_date: "2026-12-09" },
    ], true),
    [7, 8],
  );
  assert.deepEqual(appendMissingTmdbSeasons([1], [{ season_number: 2, episode_count: 15 }], false), []);

  // Old completed series (>365 days old) with a single undated generic finale stays playable and does not invent a TBA slot
  const completedOld = filterAiredEpisodeEntries([
    { id: "old:1:1", season: 1, episode: 1, title: "Pilot", released: "2020-05-01" },
    { id: "old:1:2", season: 1, episode: 2, title: "Episode 2" },
  ], "2026-12-16", middayUtcNow);
  assert.deepEqual(completedOld.map((e) => `${e.episode}:${Boolean(e.unavailable)}`), ["1:false", "2:false"]);
});

test("parseDirectTmdbId, repeated-backdrop replacement, and TMDB->addon still backfill maintain parity", () => {
  assert.equal(parseDirectTmdbId(300523), 300523);
  assert.equal(parseDirectTmdbId("tmdb:300523"), 300523);
  assert.equal(parseDirectTmdbId("series:130622"), 130622);
  assert.equal(parseDirectTmdbId("tt38336631"), undefined);

  // Repeated series backdrop across Indian OTT episodes (e.g. Campus Beats / Police Police / Dhindora) is flagged replaceable
  const backdropUrl = "https://image.tmdb.org/t/p/original/d7PdOq58bf4EdzT2RHs2g3EOrMF.jpg";
  const repeatedSeason = [
    { id: "cb:1:1", season: 1, episode: 1, title: "Ep 1", thumbnail: backdropUrl },
    { id: "cb:1:2", season: 1, episode: 2, title: "Ep 2", thumbnail: backdropUrl },
    { id: "cb:1:3", season: 1, episode: 3, title: "Ep 3", thumbnail: backdropUrl },
    { id: "cb:2:1", season: 2, episode: 1, title: "Ep 1", thumbnail: "https://artworks.thetvdb.com/ep1.jpg" },
  ];
  const replaceable = findReplaceableAddonThumbnailSet(repeatedSeason, ["/d7PdOq58bf4EdzT2RHs2g3EOrMF.jpg"]);
  assert.equal(replaceable.has(backdropUrl), true);
  assert.equal(replaceable.has("https://artworks.thetvdb.com/ep1.jpg"), false);
  // Unique per-episode still that also happens to be used as show backdrop must not be flagged (e.g. O Saathi Re)
  const uniqueBackdropMatch = findReplaceableAddonThumbnailSet(
    [
      { id: "osr:1:1", season: 1, episode: 1, title: "Ep 1", thumbnail: "https://artworks.thetvdb.com/ep1.jpg" },
      { id: "osr:1:2", season: 1, episode: 2, title: "Ep 2", thumbnail: "https://artworks.thetvdb.com/ep2.jpg" },
    ],
    ["https://artworks.thetvdb.com/ep1.jpg"],
  );
  assert.equal(uniqueBackdropMatch.size, 0);

  // Reverse supplement: TMDB episodes lacking still_path (e.g. In Search of The Frog Boys) accept aligned TVDB stills
  const tmdbMissingStills = [
    { episode_number: 1, name: "Without a Trace", still_path: null, air_date: "2019-11-11" },
    { episode_number: 2, name: "Bones and Bullets", still_path: null, air_date: "2019-11-18" },
  ];
  const addonWithTvdbStills = [
    { id: "tt15303308:1:1", season: 1, episode: 1, title: "Without a Trace", released: "2019-11-11T12:00:00.000Z", thumbnail: "https://artworks.thetvdb.com/banners/v4/episode/8842185/screencap/6194e0e8c25e5.jpg" },
    { id: "tt15303308:1:2", season: 1, episode: 2, title: "Bones and Bullets", released: "2019-11-18T12:00:00.000Z", thumbnail: "https://artworks.thetvdb.com/banners/v4/episode/8842186/screencap/6193d58294b3a.jpg" },
  ];
  const filled = buildAlignedAddonEpisodeMap(tmdbMissingStills, addonWithTvdbStills);
  assert.equal(filled.get(1)?.thumbnail, "https://artworks.thetvdb.com/banners/v4/episode/8842185/screencap/6194e0e8c25e5.jpg");
  assert.equal(filled.get(2)?.thumbnail, "https://artworks.thetvdb.com/banners/v4/episode/8842186/screencap/6193d58294b3a.jpg");

  // Divergent release dates reject cross-series episode still injection
  const mismatch = buildAlignedAddonEpisodeMap(
    [{ episode_number: 1, name: "Other Show", still_path: null, air_date: "2025-01-01" }],
    addonWithTvdbStills,
  );
  assert.equal(mismatch.size, 0);
});

test("buildStrictEpisodeStillSupplementMap fills air-date-aligned anime stills and rejects mismatched segments", () => {
  assert.equal(sanitizeEpisodeThumbnail("https://artworks.thetvdb.com/banners/images/missing/episode.jpg"), undefined);
  assert.equal(sanitizeEpisodeThumbnail("https://media.kitsu.app/episodes/missing.png"), undefined);

  const tmdbSeason = [
    { episode_number: 1, season_number: 1, air_date: "1992-04-13" },
    { episode_number: 382, season_number: 1, air_date: "2001-01-12" },
    { episode_number: 383, season_number: 1, air_date: "2001-01-19" },
  ];

  // Accepts matching dates (within 7 days) and strips placeholders
  const aligned = buildStrictEpisodeStillSupplementMap(
    tmdbSeason,
    [
      { episode: 1, season: 1, airDate: "1992-04-13T00:00:00Z", image: "https://media.kitsu.app/ep1.jpg" },
      { episode: 382, season: 1, airDate: "2001-01-12T00:00:00Z", image: "https://artworks.thetvdb.com/banners/ep382.jpg" },
      { episode: 383, season: 1, airDate: "2001-01-19T00:00:00Z", image: "https://artworks.thetvdb.com/banners/images/missing/episode.jpg" },
    ],
    1,
  );
  assert.equal(aligned.get(1), "https://media.kitsu.app/ep1.jpg");
  assert.equal(aligned.get(382), "https://artworks.thetvdb.com/banners/ep382.jpg");
  assert.equal(aligned.get(383), undefined);

  // Rejects mismatched bundle vs segment schedules completely
  const mismatched = buildStrictEpisodeStillSupplementMap(
    tmdbSeason,
    [
      { episode: 382, season: 1, airDate: "2008-06-06T00:00:00Z", image: "https://artworks.thetvdb.com/wrong.jpg" },
    ],
    1,
  );
  assert.equal(mismatched.size, 0);
});
