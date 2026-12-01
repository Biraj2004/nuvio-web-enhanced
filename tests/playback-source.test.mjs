import assert from "node:assert/strict";
import { test } from "node:test";
import { isProviderStatusMedia, selectPlaybackSource } from "../src/lib/playbackSource.ts";

const resolver = "https://torrentio.strem.fun/resolve/torbox/example";
const statusClip = { "Content-Type": "video/mp4", "Content-Range": "bytes 0-0/118784" };
const featureFilm = { "Content-Type": "video/mp4", "Content-Range": "bytes 0-0/8000000000" };

test("a Torrentio status clip is rejected before entering the player", async (t) => {
  const request = t.mock.method(globalThis, "fetch", async () => new Response(null, {
    status: 206, headers: statusClip,
  }));
  await assert.rejects(selectPlaybackSource(resolver, {
    relayEnabled: false, preferRelay: false, signal: new AbortController().signal,
  }), /provider returned a status video/i);
  assert.equal(request.mock.calls[0].arguments[1].headers.Range, "bytes=0-0");
  assert.equal(request.mock.calls[0].arguments[1].credentials, "omit");
  assert.equal(request.mock.calls[0].arguments[1].cache, "no-store");
});

test("large media and unrelated short media remain playable", async (t) => {
  t.mock.method(globalThis, "fetch", async (url) => new Response(null, {
    status: 206, headers: url === resolver ? featureFilm : statusClip,
  }));
  const options = { relayEnabled: true, preferRelay: false, signal: new AbortController().signal };
  for (const url of [resolver, "https://media.example.test/clip.mp4"]) {
    assert.equal(await selectPlaybackSource(url, options), url);
  }
});

test("player metadata can identify the status media if the byte probe is unavailable", () => {
  assert.equal(isProviderStatusMedia(resolver, 118784, 30), true);
  assert.equal(isProviderStatusMedia(resolver, 118784, 8551), false);
  assert.equal(isProviderStatusMedia(resolver, 8000000000, 30), false);
  assert.equal(isProviderStatusMedia("https://media.example.test/clip.mp4", 118784, 30), false);
  assert.equal(isProviderStatusMedia(resolver, 0, 30), false);
});
