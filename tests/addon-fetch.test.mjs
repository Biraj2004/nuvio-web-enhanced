import test from "node:test";
import assert from "node:assert/strict";
import {
  fetchWith503Retry,
  optimizeCardImageUrl,
  readCachedCatalog,
  writeCachedCatalog,
} from "../src/lib/addonFetch.ts";

test("fetchWith503Retry retries once on HTTP 503 with bounded Retry-After and stops immediately on abort", async () => {
  let calls = 0;
  const response = await fetchWith503Retry(
    "https://example.test/meta/series/tvdb:1.json",
    undefined,
    async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("warming", { status: 503, headers: { "retry-after": "0.05" } });
      }
      return new Response(JSON.stringify({ meta: { id: "tvdb:1" } }), { status: 200 });
    },
  );
  assert.equal(calls, 2);
  assert.equal(response.status, 200);

  const controller = new AbortController();
  let abortCalls = 0;
  const aborted = fetchWith503Retry(
    "https://example.test/slow.json",
    { signal: controller.signal },
    async () => {
      abortCalls += 1;
      queueMicrotask(() => controller.abort(new Error("cancelled")));
      return new Response("warming", { status: 503, headers: { "retry-after": "5" } });
    },
  );
  await assert.rejects(aborted, /cancelled/);
  assert.equal(abortCalls, 1);

  let handoffCalls = 0;
  const handoffRecovered = await fetchWith503Retry(
    "https://example.test/catalog/movie/trending.json",
    undefined,
    async () => {
      handoffCalls += 1;
      if (handoffCalls === 1) throw new TypeError("Failed to fetch");
      return new Response(JSON.stringify({ metas: [] }), { status: 200 });
    },
  );
  assert.equal(handoffCalls, 2);
  assert.equal(handoffRecovered.status, 200);
});

test("optimizeCardImageUrl downscales oversized TMDB card rasters while keeping vectors and backdrops", () => {
  assert.equal(
    optimizeCardImageUrl("https://image.tmdb.org/t/p/original/poster.jpg", "poster"),
    "https://image.tmdb.org/t/p/w500/poster.jpg",
  );
  assert.equal(
    optimizeCardImageUrl("https://image.tmdb.org/t/p/w780/poster.webp", "poster"),
    "https://image.tmdb.org/t/p/w500/poster.webp",
  );
  assert.equal(
    optimizeCardImageUrl("https://image.tmdb.org/t/p/original/backdrop.jpg", "landscape"),
    "https://image.tmdb.org/t/p/w780/backdrop.jpg",
  );
  assert.equal(
    optimizeCardImageUrl("https://image.tmdb.org/t/p/original/vector.svg", "poster"),
    "https://image.tmdb.org/t/p/original/vector.svg",
  );
  assert.equal(
    optimizeCardImageUrl("https://media.kitsu.app/poster/123.jpg", "poster"),
    "https://media.kitsu.app/poster/123.jpg",
  );
});

test("scoped catalog cache isolates profiles, honors TTL, and ignores empty catalogs", () => {
  const items = [{ id: "tt1", type: "movie", name: "Sample" }];
  writeCachedCatalog("user1:1", "https://addon.test/tokA/manifest.json", "movie", "top", undefined, items, 1000);
  assert.deepEqual(
    readCachedCatalog("user1:1", "https://addon.test/tokA/manifest.json", "movie", "top", undefined, 2000),
    items,
  );
  assert.equal(
    readCachedCatalog("user1:2", "https://addon.test/tokA/manifest.json", "movie", "top", undefined, 2000),
    null,
  );
  assert.equal(
    readCachedCatalog("user1:1", "https://addon.test/tokA/manifest.json", "movie", "top", undefined, 1000 + 4 * 60_000),
    null,
  );
  writeCachedCatalog("user1:1", "https://addon.test/tokA/manifest.json", "movie", "empty", undefined, [], 1000);
  assert.equal(
    readCachedCatalog("user1:1", "https://addon.test/tokA/manifest.json", "movie", "empty", undefined, 1500),
    null,
  );
});
