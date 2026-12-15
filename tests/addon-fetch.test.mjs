import test from "node:test";
import assert from "node:assert/strict";
import {
  createManifestSwrStore,
  fetchWith503Retry,
  optimizeCardImageUrl,
  readCachedCatalog,
  readCachedManifest,
  readManifestCacheEntry,
  scheduleCatalogRow,
  writeCachedCatalog,
  writeCachedManifest,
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
    optimizeCardImageUrl("https://image.tmdb.org/t/p/w600_and_h900_bestv2/poster.jpg", "poster"),
    "https://image.tmdb.org/t/p/w500/poster.jpg",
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

test("scheduleCatalogRow dispatches lower rowIndex first under bounded concurrency and cancels cleanly", async () => {
  const started = [];
  let releaseFirst;
  const blockers = Array.from({ length: 3 }, () => new Promise((resolve) => {
    const prev = releaseFirst;
    releaseFirst = [...(prev ?? []), resolve];
  }));
  const p0 = scheduleCatalogRow(0, undefined, async () => { started.push(0); await blockers[0]; return 0; }, 0);
  const p1 = scheduleCatalogRow(1, undefined, async () => { started.push(1); await blockers[1]; return 1; }, 0);
  const p2 = scheduleCatalogRow(2, undefined, async () => { started.push(2); await blockers[2]; return 2; }, 0);
  const p5 = scheduleCatalogRow(5, undefined, async () => { started.push(5); return 5; }, 0);
  const p3 = scheduleCatalogRow(3, undefined, async () => { started.push(3); return 3; }, 0);
  const ac = new AbortController();
  const p4 = scheduleCatalogRow(4, ac.signal, async () => { started.push(4); return 4; }, 0);
  ac.abort(new Error("unmounted"));
  await assert.rejects(p4, /unmounted/);

  await Promise.resolve();
  assert.deepEqual(started, [0, 1, 2]);
  releaseFirst.forEach((fn) => fn());
  assert.deepEqual(await Promise.all([p0, p1, p2, p3, p5]), [0, 1, 2, 3, 5]);
  // Row 3 must start ahead of row 5 even though row 5 was queued earlier.
  assert.deepEqual(started, [0, 1, 2, 3, 5]);
});

test("scoped manifest SWR cache isolates profiles, honors TTL, and hashes URLs", () => {
  const prevWindow = globalThis.window;
  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
    },
  };
  try {
    const manifest = { id: "com.unifiedmeta.gateway", name: "UnifiedMeta", catalogs: [] };
    writeCachedManifest("user1:1", "https://gw.example/secret-token/manifest.json", manifest, 1000);
    assert.deepEqual(
      readCachedManifest("user1:1", "https://gw.example/secret-token/manifest.json", 2000),
      manifest,
    );
    assert.equal(
      readCachedManifest("user1:2", "https://gw.example/secret-token/manifest.json", 2000),
      null,
    );
    assert.equal(
      readCachedManifest("user1:1", "https://gw.example/secret-token/manifest.json", 1000 + 6 * 60_000),
      null,
    );
    assert.deepEqual(
      readManifestCacheEntry("user1:1", "https://gw.example/secret-token/manifest.json", 1000 + 6 * 60_000),
      { manifest, stale: true },
    );
    assert.equal(
      readManifestCacheEntry("user1:1", "https://gw.example/secret-token/manifest.json", 1000 + 8 * 24 * 60 * 60_000),
      null,
    );
    const raw = store.get("nuvio_manifest_swr_v1") || "";
    assert.equal(raw.includes("secret-token"), false);
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test("stale manifest warmed via readCached still triggers coalesced background revalidation on getOrFetch", async () => {
  const prevWindow = globalThis.window;
  const store = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
    },
  };
  try {
    const swr = createManifestSwrStore();
    const url = "https://addon.example/stale-swr/manifest.json";
    const staleManifest = { id: "com.test.stale", name: "Old", version: "1.0.0", catalogs: [] };
    const freshManifest = { id: "com.test.stale", name: "Updated", version: "1.1.0", catalogs: [{ type: "movie", id: "new", name: "New Releases" }] };
    const now = 10_000_000;
    writeCachedManifest("guest:1", url, staleManifest, now - 6 * 60_000);

    let fetchCalls = 0;
    let resolveFetch;
    const fetcher = () => {
      fetchCalls += 1;
      return new Promise((resolve) => {
        resolveFetch = () => resolve({ status: "ok", manifest: freshManifest });
      });
    };

    const cached = swr.readCached("guest:1", url, now);
    assert.deepEqual(cached, staleManifest);
    assert.equal(fetchCalls, 0);

    const immediate = await swr.getOrFetch("guest:1", url, fetcher, { now });
    assert.deepEqual(immediate, staleManifest);
    assert.equal(fetchCalls, 1);

    // Second call while revalidation is in-flight coalesces and does not double-fetch.
    assert.deepEqual(await swr.getOrFetch("guest:1", url, fetcher, { now }), staleManifest);
    assert.equal(fetchCalls, 1);

    resolveFetch();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(await swr.getOrFetch("guest:1", url, fetcher, { now }), freshManifest);
    assert.equal(fetchCalls, 1);
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});
