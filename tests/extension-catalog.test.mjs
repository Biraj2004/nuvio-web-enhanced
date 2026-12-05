import assert from "node:assert/strict";
import { test } from "node:test";
import { knownReleases, normalizeExtensionVersion, selectPublishedRelease } from "../src/lib/extensionCatalog.ts";
import { canCheckMpvBridge, checkMpvBridge, mpvBridgeOrigin } from "../src/lib/extensionDetection.ts";

const release = (tag, names, flags = {}) => ({
  tag_name: tag, draft: false, prerelease: false, assets: names.map((name) => ({ name })), ...flags,
});

test("only published releases with the expected installable assets are listed", () => {
  const data = [
    release("v2.0.0", ["play-in-mpv-v2.0.0.zip"], { prerelease: true }),
    release("v1.4.0", ["mpv-config.zip"]),
    release("v1.3.0", ["play-in-mpv-v1.3.0.zip"], { draft: true }),
    release("v1.2.0", ["play-in-mpv-v1.2.0.zip"]),
  ];
  assert.deepEqual(selectPublishedRelease("mpv", data), {
    version: "1.2.0",
    releaseUrl: "https://github.com/Biraj2004/biraj-mpv-conf/releases/tag/v1.2.0",
    download: "https://github.com/Biraj2004/biraj-mpv-conf/releases/download/v1.2.0/play-in-mpv-v1.2.0.zip",
    alternate: undefined,
    verified: true,
  });
  assert.equal(selectPublishedRelease("cors", data), undefined);
  assert.equal(knownReleases.cors.verified, false);
});

test("search and MPV build links choose the correct separately packaged targets", () => {
  const search = selectPublishedRelease("search", [release("v1.4.0", [
    "nuvio-google-search-firefox-v1.4.0.zip", "nuvio-google-search-chromium-v1.4.0.zip",
  ])]);
  assert.match(search.download, /chromium-v1\.4\.0\.zip$/);
  assert.match(search.alternate, /firefox-v1\.4\.0\.zip$/);
  const build = selectPublishedRelease("winbuild", [release("2026-12-06-abcdef0012", [
    "mpv-x86_64-v3-20261206-git-abcdef0012.7z", "mpv-x86_64-20261206-git-abcdef0012.7z",
    "mpv-aarch64-20261206-git-abcdef0012.7z",
  ])]);
  assert.match(build.download, /mpv-x86_64-20261206-git-abcdef0012\.7z$/);
  assert.match(build.alternate, /mpv-aarch64-20261206-git-abcdef0012\.7z$/);
});

test("extension release versions are normalized and validated", () => {
  assert.equal(normalizeExtensionVersion(" v1.10.0 "), "1.10.0");
  assert.equal(normalizeExtensionVersion("v1.0-beta"), undefined);
});

test("the MPV check sends an empty URL and accepts only a matching rejection from its bridge", async (t) => {
  const userAgent = "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0";
  assert.equal(canCheckMpvBridge("http://localhost:3000", userAgent), false);
  assert.equal(canCheckMpvBridge(mpvBridgeOrigin, "Mozilla/5.0 (Macintosh) Chrome/120.0.0.0"), false);
  t.mock.getter(globalThis, "navigator", () => ({ userAgent }));
  const page = new EventTarget();
  page.location = { origin: mpvBridgeOrigin };
  page.setTimeout = setTimeout;
  page.clearTimeout = clearTimeout;
  function reply(origin, data) {
    const event = new MessageEvent("message", { origin, data });
    Object.defineProperty(event, "source", { value: page });
    page.dispatchEvent(event);
  }
  page.postMessage = (probe, origin) => {
    assert.equal(origin, mpvBridgeOrigin);
    assert.equal(probe.type, "nuvio:open-mpv");
    assert.equal(probe.url, "");
    const data = { type: "nuvio:mpv-result", success: false, id: probe.id };
    reply("https://another.example", data);
    reply(origin, { ...data, id: "other-probe" });
    queueMicrotask(() => reply(origin, data));
  };
  const previousWindow = globalThis.window;
  globalThis.window = page;
  t.after(() => { if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow; });
  assert.equal(await checkMpvBridge(new AbortController().signal), true);
  page.postMessage = () => {};
  const request = new AbortController();
  const pending = checkMpvBridge(request.signal);
  request.abort();
  assert.equal(await pending, false);
});
