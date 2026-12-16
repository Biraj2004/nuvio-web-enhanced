import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canRequestAddonStreams,
  getVisibleStreamSources,
  orderStreamAddons,
  replaceStreamAddonSources,
  resolveStreamEpisodeState,
  settleStreamSource,
} from "../src/lib/streamPickerState.ts";

test("reloading replaces only add-on sources and keeps their previous results until they settle", () => {
  const original = [
    { id: "addon:existing", name: "Existing", status: "ready", streams: [{ title: "Previous stream" }] },
    { id: "addon:removed", name: "Removed", status: "ready", streams: [] },
    { id: "repo:keep", name: "Plugin", status: "ready", streams: [{ title: "Plugin stream" }] },
  ];
  const reloading = replaceStreamAddonSources(original, [
    { id: "addon:new", name: "New" },
    { id: "addon:existing", name: "Existing" },
  ]);
  assert.deepEqual(reloading.map(({ id, status }) => [id, status]), [
    ["addon:new", "loading"], ["addon:existing", "loading"], ["repo:keep", "ready"],
  ]);
  assert.deepEqual(reloading[1].streams, original[0].streams);
  assert.equal(reloading[2], original[2]);
  assert.deepEqual(settleStreamSource(reloading, "addon:existing", [{ title: "Current stream" }])[1].streams,
    [{ title: "Current stream" }]);
  assert.deepEqual(settleStreamSource(reloading, "addon:existing", null)[1].streams, []);
});

test("account order is independent of response order and same-name addons stay separate", () => {
  const addons = orderStreamAddons([
    { url: "second", sort_order: 2 },
    { url: "first", sort_order: 1 },
    { url: "third", sort_order: 2 },
  ]);
  const initial = addons.map(({ url: id }) => ({ id, name: "Same name", status: "loading", streams: [] }));
  const partial = settleStreamSource(initial, "second", [{ name: "Fast result" }]);
  assert.deepEqual(partial.map(({ id, status }) => [id, status]),
    [["first", "loading"], ["second", "ready"], ["third", "loading"]]);

  const complete = settleStreamSource(partial, "first", [{ name: "Slow result" }]);
  assert.deepEqual(complete.flatMap(({ streams }) => streams.map(({ name }) => name)),
    ["Slow result", "Fast result"]);
  assert.equal(settleStreamSource(complete, "third", null)[2].status, "failed");
  assert.equal(settleStreamSource(complete, "third", [])[2].status, "empty");
});

test("settled sources without streams are hidden while loading and ready sources remain visible", () => {
  const settled = [
    { id: "a", name: "Loading Addon", status: "loading", streams: [] },
    { id: "b", name: "Ready Addon", status: "ready", streams: [{ name: "1080p" }] },
    { id: "c", name: "Empty Addon", status: "empty", streams: [] },
    { id: "d", name: "Failed Addon", status: "failed", streams: [] },
  ];
  assert.deepEqual(
    getVisibleStreamSources(settled).map((source) => source.id),
    ["a", "b"],
  );
});

test("metadata providers such as AIOMetadata are excluded from stream requests without blocking stream addons", () => {
  assert.equal(canRequestAddonStreams({ url: "https://aiometadata.example/manifest.json", name: "AIOMetadata", enabled: true, sort_order: 0 }), false);
  assert.equal(canRequestAddonStreams({ url: "https://example.org/addon/manifest.json", name: "AIO Metadata", enabled: true, sort_order: 1 }), false);
  assert.equal(canRequestAddonStreams({ url: "https://cinemeta.strem.io/manifest.json", name: "Cinemeta", enabled: true, sort_order: 2 }), false);
  assert.equal(canRequestAddonStreams({ url: "https://opensubtitles-v3.strem.io/manifest.json", name: "OpenSubtitles v3", enabled: true, sort_order: 3 }), false);
  assert.equal(canRequestAddonStreams({
    url: "https://custom.example/manifest.json",
    name: "Custom Addon",
    enabled: true,
    sort_order: 4,
    manifest: { resources: ["catalog", "meta"] },
  }), false);

  assert.equal(canRequestAddonStreams({ url: "https://aiostreams.example/manifest.json", name: "AIOStreams", enabled: true, sort_order: 5 }), true);
  assert.equal(canRequestAddonStreams({ url: "https://duck.example/manifest.json", name: "DUCK - 4K (Eng)", enabled: true, sort_order: 6 }), true);
});

test("resolveStreamEpisodeState allows TMDB-appended seasons absent from incomplete add-on rosters", () => {
  const addonEpisodes = [
    { id: "tt29261323:6:1", season: 6, episode: 1 },
    { id: "tt29261323:6:2", season: 6, episode: 2, unavailable: true },
  ];

  // Season 7 episode appended from TMDB when TVDB-backed add-on stops at Season 6
  const tmdbSeason7 = resolveStreamEpisodeState({
    isSeries: true,
    season: 7,
    episode: 1,
    addonEpisodes,
    episodeUnavailable: false,
  });
  assert.equal(tmdbSeason7.addonEpisode, undefined);
  assert.equal(tmdbSeason7.unavailableEpisode, false);

  // Episode explicitly marked unavailable in add-on metadata remains blocked
  const unairedAddon = resolveStreamEpisodeState({
    isSeries: true,
    season: 6,
    episode: 2,
    addonEpisodes,
  });
  assert.equal(unairedAddon.addonEpisode?.id, "tt29261323:6:2");
  assert.equal(unairedAddon.unavailableEpisode, true);

  // Episode marked unavailable by TMDB fallback remains blocked
  const unairedTmdb = resolveStreamEpisodeState({
    isSeries: true,
    season: 8,
    episode: 15,
    addonEpisodes,
    episodeUnavailable: true,
  });
  assert.equal(unairedTmdb.unavailableEpisode, true);

  // Regular aired add-on episode preserves exact add-on video ID
  const airedAddon = resolveStreamEpisodeState({
    isSeries: true,
    season: 6,
    episode: 1,
    addonEpisodes,
  });
  assert.equal(airedAddon.addonEpisode?.id, "tt29261323:6:1");
  assert.equal(airedAddon.unavailableEpisode, false);
});
