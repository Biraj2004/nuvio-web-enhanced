import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { knownReleases, normalizeExtensionVersion, selectPublishedRelease } from "../src/lib/extensionCatalog.ts";
import {
  canCheckCorsExtension,
  canCheckMpvBridge,
  canCheckSearchExtension,
  checkCorsExtension,
  checkMpvBridge,
  checkMpvBridgeStatus,
  checkSearchExtension,
  mpvBridgeOrigin,
} from "../src/lib/extensionDetection.ts";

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

test("the CORS status script confirms its version only for a same-page request", async (t) => {
  const userAgent = "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0";
  const origin = "http://localhost:3000";
  assert.equal(canCheckCorsExtension("https://another.example", userAgent), false);
  assert.equal(canCheckCorsExtension(origin, `${userAgent} Mobile`), false);
  t.mock.getter(globalThis, "navigator", () => ({ userAgent }));

  const page = new EventTarget();
  page.location = { origin };
  page.setTimeout = setTimeout;
  page.clearTimeout = clearTimeout;
  const messages = [];
  const dispatch = (data, eventOrigin, source = page) => {
    const event = new MessageEvent("message", { origin: eventOrigin, data });
    Object.defineProperty(event, "source", { value: source });
    page.dispatchEvent(event);
  };
  page.postMessage = (data, target) => {
    assert.equal(target, origin);
    messages.push(data);
    queueMicrotask(() => dispatch(data, origin));
  };
  const version = "1.3.0";
  const script = readFileSync(new URL("../NuvioCorsExtension/status.js", import.meta.url), "utf8");
  const previousWindow = globalThis.window;
  globalThis.window = page;
  t.after(() => { if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow; });

  const canceled = new AbortController();
  const unanswered = checkCorsExtension(canceled.signal);
  canceled.abort();
  assert.equal(await unanswered, null);
  messages.length = 0;

  runInNewContext(script, { window: page, chrome: { runtime: { getManifest: () => ({ version }) } } });
  const probe = { type: "nuvio:cors-status-request", id: crypto.randomUUID() };
  dispatch(probe, "https://another.example");
  dispatch(probe, origin, {});
  assert.equal(messages.length, 0);
  const status = checkCorsExtension(new AbortController().signal);
  dispatch({ type: "nuvio:cors-status-response", id: messages[0].id, version: "invalid" }, origin);
  assert.equal(await status, version);
  assert.deepEqual(Object.keys(messages.at(-1)).sort(), ["id", "type", "version"]);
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

test("the search extension check confirms its version across Chromium and Firefox on the hosted origin", async (t) => {
  const chromeUa = "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0";
  const firefoxUa = "Mozilla/5.0 (Windows NT 10.0; rv:128.0) Gecko/20100101 Firefox/128.0";
  assert.equal(canCheckSearchExtension("http://localhost:3000", chromeUa), false);
  assert.equal(canCheckSearchExtension(mpvBridgeOrigin, `${chromeUa} Mobile`), false);
  assert.equal(canCheckSearchExtension(mpvBridgeOrigin, chromeUa), true);
  assert.equal(canCheckSearchExtension(mpvBridgeOrigin, firefoxUa), true);

  t.mock.getter(globalThis, "navigator", () => ({ userAgent: firefoxUa }));
  const page = new EventTarget();
  page.location = { origin: mpvBridgeOrigin };
  page.setTimeout = setTimeout;
  page.clearTimeout = clearTimeout;
  const messages = [];
  const dispatch = (data, eventOrigin, source = page) => {
    const event = new MessageEvent("message", { origin: eventOrigin, data });
    Object.defineProperty(event, "source", { value: source });
    page.dispatchEvent(event);
  };
  page.postMessage = (data, target) => {
    assert.equal(target, mpvBridgeOrigin);
    messages.push(data);
    queueMicrotask(() => dispatch({ type: "nuvio:search-status-response", id: data.id, version: "1.2.2" }, mpvBridgeOrigin));
  };
  const previousWindow = globalThis.window;
  globalThis.window = page;
  t.after(() => { if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow; });

  assert.equal(await checkSearchExtension(new AbortController().signal), "1.2.2");
  assert.equal(messages[0].type, "nuvio:search-status-request");

  const canceled = new AbortController();
  const aborted = checkSearchExtension(canceled.signal);
  canceled.abort();
  assert.equal(await aborted, null);
});

test("checkMpvBridgeStatus captures optional version when provided by the bridge", async (t) => {
  const userAgent = "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0.0.0";
  t.mock.getter(globalThis, "navigator", () => ({ userAgent }));
  const page = new EventTarget();
  page.location = { origin: mpvBridgeOrigin };
  page.setTimeout = setTimeout;
  page.clearTimeout = clearTimeout;
  page.postMessage = (probe, origin) => {
    const event = new MessageEvent("message", {
      origin,
      data: { type: "nuvio:mpv-result", success: false, id: probe.id, version: "1.2.0" },
    });
    Object.defineProperty(event, "source", { value: page });
    queueMicrotask(() => page.dispatchEvent(event));
  };
  const previousWindow = globalThis.window;
  globalThis.window = page;
  t.after(() => { if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow; });
  assert.deepEqual(await checkMpvBridgeStatus(new AbortController().signal), { detected: true, version: "1.2.0" });
});
