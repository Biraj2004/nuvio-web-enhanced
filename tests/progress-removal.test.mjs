import assert from "node:assert/strict";
import { test } from "node:test";
import { isRemovedProgress, planProgressDeletion } from "../src/lib/progressRemoval.ts";

const removal = { ids: ["tmdb:12", "tt0012"], type: "series", through: 100 };
const cloud = (id, type, time, episode, key) => ({
  content_id: id, content_type: type, last_watched: time, season: episode ? 1 : null,
  episode, progress_key: key,
});

test("a title clear suppresses older resume aliases and preserves newer and unrelated playback", () => {
  assert.equal(isRemovedProgress([removal], "12", "tv", 100), true);
  assert.equal(isRemovedProgress([removal], "tt0012", "series", 75), true);
  assert.equal(isRemovedProgress([removal], "tt0012", "series", 101), false);
  assert.equal(isRemovedProgress([removal], "tt0012", "movie", 90), false);
  assert.equal(isRemovedProgress([removal], "13", "series", 85), false);
});

test("cloud deletion takes exact provider keys and leaves newer episodes alone", () => {
  assert.deepEqual(planProgressDeletion([
    cloud("12", "series", 80, 2, "stored-key"),
    cloud("tt0012", "series", 95, 3),
    cloud("tt0012", "series", 101, 4),
    cloud("12", "movie", 85, null),
  ], [removal]), { keys: ["stored-key", "tt0012_s1e3"], blocked: false });
});

test("a key shared with a retained row is never sent to the delete RPC", () => {
  assert.deepEqual(planProgressDeletion([
    cloud("12", "series", 80, null),
    cloud("12", "movie", 85, null),
  ], [removal]), { keys: [], blocked: true });
});
