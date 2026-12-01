import assert from "node:assert/strict";
import { test } from "node:test";
import { applyCloudPlaybackSettings, remainingPlaybackChanges } from "../src/lib/playbackPreferences.ts";

test("pending local edits win over stale cloud values while other fields still sync", () => {
  const prefs = applyCloudPlaybackSettings(
    { subtitle_font_size_sp: { value: 12 }, preferred_audio_language: { value: "hi" } },
    { subtitleSize: 23, preferredAudioLanguage: "en" },
    { subtitleSize: 23 },
  );
  assert.equal(prefs.subtitleSize, 23);
  assert.equal(prefs.preferredAudioLanguage, "hi");
  assert.equal(prefs.subtitleBold, false);
});

test("an acknowledgement only clears the versions that were sent", () => {
  assert.deepEqual(remainingPlaybackChanges(
    { subtitleSize: 24, subtitleBold: true, useForcedSubtitles: true },
    { subtitleSize: 20, subtitleBold: true },
  ), { subtitleSize: 24, useForcedSubtitles: true });
});
