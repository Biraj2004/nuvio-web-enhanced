import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLocalBackup, mergeBackupProgress } from "../src/lib/localBackup.ts";

const backup = (data) => JSON.stringify({ app: "Nuvio Web Enhanced", version: "1.0.0", ...data });
const row = (updatedAt) => ({ id: "tt123", type: "tv", title: "Series", poster: "", season: 0, episode: 1, updatedAt, currentTime: 30, duration: 90 });

test("rejects malformed sections before a restore can write anything", () => {
  assert.throws(() => parseLocalBackup(backup({ watchHistory: { profile_1: [row(1), { id: "bad" }] } })), /resume positions/i);
  assert.throws(() => parseLocalBackup(backup({ addons: [{ url: "javascript:alert(1)", name: "Bad" }] })), /add-on/i);
  assert.throws(() => parseLocalBackup(backup({ library: { wrong_profile_1: [] } })), /profile/i);
});

test("restores guest provider URLs without activating imported sources", () => {
  const parsed = parseLocalBackup(backup({
    plugins: [{ url: "https://example.org/manifest.json", name: "Example", enabled: true, scrapers: [{ filename: "demo.js" }] }],
  }));
  assert.equal(parsed.plugins[0].enabled, false);
  assert.deepEqual(parsed.plugins[0].scrapers, []);
});

test("merging legacy and current resume positions keeps the newest identity and preserves unrelated rows", () => {
  const current = row(200);
  const other = { ...row(150), episode: 2 };
  assert.deepEqual(mergeBackupProgress([current], [{ ...row(100), type: "series" }, other]), [current, other]);
});
