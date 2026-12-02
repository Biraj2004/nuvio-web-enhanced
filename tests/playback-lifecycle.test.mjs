import assert from "node:assert/strict";
import { test } from "node:test";
import { playbackEntry, releaseBrowserMedia } from "../src/lib/playbackLifecycle.ts";

test("automatic handoff is consumed by a history entry and a new selection is independent", () => {
  const first = playbackEntry(undefined, "movie:original", true);
  assert.equal(first.mode, "automatic");
  assert.equal(playbackEntry({ ...first, mode: "external" }, "movie:original", true).mode, "external");
  assert.equal(playbackEntry({ ...first, mode: "browser" }, "movie:original", true).mode, "browser");
  assert.equal(playbackEntry(first, "movie:other", true).mode, "automatic");
  assert.equal(playbackEntry(undefined, "movie:original", false).mode, "browser");
});

test("releasing browser media detaches its engine synchronously and keeps its position", () => {
  const media = { duration: 120, currentTime: 42, muted: false, remove: () => {
    assert.equal(media.muted, true);
    media.removed = true;
  } };
  const ref = { current: media };
  assert.equal(releaseBrowserMedia(ref), 42);
  assert.equal(ref.current, null);
  assert.equal(media.removed, true);
  assert.equal(releaseBrowserMedia(ref), undefined);
});
