import assert from "node:assert/strict";
import { test } from "node:test";
import { isProviderStatusMedia, resolveExternalTicket, selectPlaybackSource } from "../src/lib/playbackSource.ts";

test("external ticket resolution keeps the account token out of the request URL", async (t) => {
  const ticket = "https://api.torbox.app/v1/api/webdl/requestdl?token=test-account-key&web_id=1";
  const signedUrl = "https://tb-cdn.io/movie.mkv?ref=a%20b&sig=a%2Bb";
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "/api/resolve");
    assert.equal(init.method, "POST");
    assert.equal(init.cache, "no-store");
    assert.deepEqual(JSON.parse(init.body), { url: ticket });
    return Response.json({ url: signedUrl });
  });
  assert.equal(await resolveExternalTicket(ticket, new AbortController().signal), signedUrl);
});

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

test("CORS-blocked and HTTP addon stream URLs resolve via /api/resolve without failing", async (t) => {
  const httpAddon = "http://hdhub.thevolecitor.qzz.io/tb/play?id=1";
  const resolvedCdn = "https://nexus-081.indi.tb-cdn.pw/dld/video.mkv?token=signed";
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push(String(url));
    if (url === "/api/resolve") {
      assert.equal(init.method, "POST");
      assert.deepEqual(JSON.parse(init.body), { url: httpAddon, playback: true });
      return Response.json({ url: resolvedCdn });
    }
    return new Response(null, { status: 206, headers: featureFilm });
  });

  const selected = await selectPlaybackSource(httpAddon, {
    relayEnabled: true,
    preferRelay: false,
    signal: new AbortController().signal,
  });
  assert.equal(selected, resolvedCdn);
  assert.ok(calls.includes("/api/resolve"));
});

test("TorBox playback sends the account token only in the resolver body and uses the encrypted relay URL", async (t) => {
  const addonUrl = "https://api.torbox.app/v1/api/torrents/requestdl?token=account-secret";
  const relayUrl = "/api/streamProxy?id=opaque&ticket=encrypted";
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url === "/api/resolve") {
      assert.equal(init.method, "POST");
      assert.deepEqual(JSON.parse(init.body), { url: addonUrl, playback: true });
      return Response.json({ url: null, relayUrl });
    }
    return new Response(null, { status: 0 });
  });

  const selected = await selectPlaybackSource(addonUrl, {
    relayEnabled: true,
    preferRelay: false,
    signal: new AbortController().signal,
  });
  assert.equal(selected, relayUrl);

  await assert.rejects(selectPlaybackSource(addonUrl, {
    relayEnabled: false,
    preferRelay: false,
    signal: new AbortController().signal,
  }), /media relay/i);
});

test("CORS-blocked non-native stream surfaces provider HTTP error instead of decode failure", async (t) => {
  const addonUrl = "https://torrentio.strem.fun/resolve/torbox/broken";
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url === "/api/resolve") {
      return Response.json({ error: "Media source could not be resolved." }, { status: 502 });
    }
    throw new TypeError("Failed to fetch");
  });

  await assert.rejects(selectPlaybackSource(addonUrl, {
    relayEnabled: true,
    preferRelay: false,
    signal: new AbortController().signal,
  }), /did not provide a playable link \(HTTP 502\)/);
});

test("player metadata can identify the status media if the byte probe is unavailable", () => {
  assert.equal(isProviderStatusMedia(resolver, 118784, 30), true);
  assert.equal(isProviderStatusMedia(resolver, 118784, 8551), false);
  assert.equal(isProviderStatusMedia(resolver, 8000000000, 30), false);
  assert.equal(isProviderStatusMedia("https://media.example.test/clip.mp4", 118784, 30), false);
  assert.equal(isProviderStatusMedia(resolver, 0, 30), false);
});
