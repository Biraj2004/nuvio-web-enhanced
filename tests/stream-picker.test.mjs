import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canRequestAddonStreams,
  getVisibleStreamSources,
  orderStreamAddons,
  settleStreamSource,
} from "../src/lib/streamPickerState.ts";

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
