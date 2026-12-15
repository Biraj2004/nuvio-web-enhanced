const CATALOG_SWR_KEY = "nuvio_cat_swr_v1";
const CATALOG_SWR_TTL_MS = 3 * 60_000;
const MAX_CATALOG_SWR_ENTRIES = 20;
const MANIFEST_SWR_KEY = "nuvio_manifest_swr_v1";
const MANIFEST_SWR_TTL_MS = 5 * 60_000;
const MANIFEST_STALE_TTL_MS = 7 * 24 * 60 * 60_000;
const MAX_MANIFEST_SWR_ENTRIES = 32;

const tmdbCardPosterPattern = /^\/t\/p\/(?:original|w780|w600_and_h900_bestv2)\/([^?#]+\.(?:jpe?g|png|webp))$/i;
const tmdbCardLandscapePattern = /^\/t\/p\/original\/([^?#]+\.(?:jpe?g|png|webp))$/i;

function fnv1aHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function waitWithAbort(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Retry once on transient HTTP 502/503/504 or carrier handoff network glitches while respecting Retry-After and AbortSignal. */
export async function fetchWith503Retry(
  url: string | URL,
  init?: RequestInit,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  const idempotent = method === "GET" || method === "HEAD";
  let response: Response;
  try {
    response = await fetchImpl(url, init);
  } catch (error) {
    if (!idempotent || init?.signal?.aborted) throw error;
    await waitWithAbort(600, init?.signal);
    return fetchImpl(url, init);
  }
  const transientStatus = response.status === 503 || (idempotent && (response.status === 502 || response.status === 504));
  if (!transientStatus) return response;
  const retryHeader = Number.parseFloat(response.headers.get("retry-after") ?? "");
  const delayMs = Number.isFinite(retryHeader) && retryHeader > 0
    ? Math.min(2500, Math.max(800, Math.round(retryHeader * 1000)))
    : response.status === 503
      ? 1200
      : 600;
  await response.body?.cancel().catch(() => undefined);
  await waitWithAbort(delayMs, init?.signal);
  return fetchImpl(url, init);
}

/** Downscale oversized TMDB poster/landscape card URLs without affecting SVG assets or detail banners. */
export function optimizeCardImageUrl(
  url: string | null | undefined,
  variant: "poster" | "landscape",
): string | undefined {
  if (!url) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  if (parsed.hostname !== "image.tmdb.org" || parsed.search) return url;
  if (variant === "poster") {
    const match = tmdbCardPosterPattern.exec(parsed.pathname);
    return match ? `https://image.tmdb.org/t/p/w500/${match[1]}` : url;
  }
  const match = tmdbCardLandscapePattern.exec(parsed.pathname);
  return match ? `https://image.tmdb.org/t/p/w780/${match[1]}` : url;
}

interface CatalogCacheEntry<T> {
  at: number;
  items: T[];
}

const memoryCatalogCache = new Map<string, CatalogCacheEntry<unknown>>();

function buildCatalogCacheKey(
  scope: string,
  manifestUrl: string,
  type: string,
  catalogId: string,
  genre?: string,
): string {
  const hash = fnv1aHash(JSON.stringify([manifestUrl, type, catalogId, genre?.trim() ?? ""]));
  return `${scope}:${hash}`;
}

function getBrowserStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readCachedCatalog<T>(
  scope: string | null | undefined,
  manifestUrl: string,
  type: string,
  catalogId: string,
  genre?: string,
  now = Date.now(),
): T[] | null {
  if (!scope) return null;
  const key = buildCatalogCacheKey(scope, manifestUrl, type, catalogId, genre);
  const inMem = memoryCatalogCache.get(key) as CatalogCacheEntry<T> | undefined;
  if (inMem && now - inMem.at < CATALOG_SWR_TTL_MS && inMem.items.length > 0) {
    return inMem.items;
  }
  const storage = getBrowserStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(CATALOG_SWR_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw) as Record<string, CatalogCacheEntry<T>>;
    const hit = store?.[key];
    if (!hit || now - hit.at >= CATALOG_SWR_TTL_MS || !Array.isArray(hit.items) || !hit.items.length) {
      return null;
    }
    memoryCatalogCache.set(key, hit);
    return hit.items;
  } catch {
    return null;
  }
}

export function writeCachedCatalog<T>(
  scope: string | null | undefined,
  manifestUrl: string,
  type: string,
  catalogId: string,
  genre: string | undefined,
  items: T[],
  now = Date.now(),
): void {
  if (!scope || !items.length) return;
  const key = buildCatalogCacheKey(scope, manifestUrl, type, catalogId, genre);
  const entry: CatalogCacheEntry<T> = { at: now, items };
  if (memoryCatalogCache.size >= MAX_CATALOG_SWR_ENTRIES) {
    const oldest = memoryCatalogCache.keys().next().value;
    if (oldest) memoryCatalogCache.delete(oldest);
  }
  memoryCatalogCache.set(key, entry);
  const storage = getBrowserStorage();
  if (!storage) return;
  try {
    const raw = storage.getItem(CATALOG_SWR_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, CatalogCacheEntry<unknown>>) : {};
    const pruned = Object.entries(parsed)
      .filter(([, val]) => val && now - val.at < CATALOG_SWR_TTL_MS)
      .slice(-(MAX_CATALOG_SWR_ENTRIES - 1));
    storage.setItem(
      CATALOG_SWR_KEY,
      JSON.stringify({ ...Object.fromEntries(pruned), [key]: entry }),
    );
  } catch {
    // Storage quota full or blocked; in-memory cache still works cleanly.
  }
}

export function readManifestCacheEntry<T>(
  scope: string | null | undefined,
  manifestUrl: string,
  now = Date.now(),
): { manifest: T; stale: boolean } | null {
  if (!scope || !manifestUrl) return null;
  const storage = getBrowserStorage();
  if (!storage) return null;
  const key = `${scope}:${fnv1aHash(manifestUrl)}`;
  try {
    const raw = storage.getItem(MANIFEST_SWR_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw) as Record<string, { at: number; manifest: T }>;
    const hit = store?.[key];
    if (!hit || !hit.manifest || now - hit.at >= MANIFEST_STALE_TTL_MS) return null;
    return { manifest: hit.manifest, stale: now - hit.at >= MANIFEST_SWR_TTL_MS };
  } catch {
    return null;
  }
}

export function readCachedManifest<T>(
  scope: string | null | undefined,
  manifestUrl: string,
  now = Date.now(),
): T | null {
  const entry = readManifestCacheEntry<T>(scope, manifestUrl, now);
  return entry && !entry.stale ? entry.manifest : null;
}

export function writeCachedManifest<T>(
  scope: string | null | undefined,
  manifestUrl: string,
  manifest: T,
  now = Date.now(),
): void {
  if (!scope || !manifestUrl || !manifest) return;
  const storage = getBrowserStorage();
  if (!storage) return;
  const key = `${scope}:${fnv1aHash(manifestUrl)}`;
  try {
    const raw = storage.getItem(MANIFEST_SWR_KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, { at: number; manifest: unknown }>) : {};
    const pruned = Object.entries(parsed)
      .filter(([, val]) => val && now - val.at < MANIFEST_STALE_TTL_MS)
      .slice(-(MAX_MANIFEST_SWR_ENTRIES - 1));
    storage.setItem(
      MANIFEST_SWR_KEY,
      JSON.stringify({ ...Object.fromEntries(pruned), [key]: { at: now, manifest } }),
    );
  } catch {
    // Ignore quota errors cleanly.
  }
}

export type ManifestFetchOutcome<T> =
  | { status: "ok"; manifest: T }
  | { status: "invalid" }
  | { status: "transient" };

/** Shared memory + localStorage SWR manifest coordinator so warm/stale reads never suppress background revalidation. */
export function createManifestSwrStore<T>() {
  const memory = new Map<string, T | null>();
  const staleUrls = new Set<string>();
  const inflight = new Map<string, Promise<T | null>>();

  const clear = (url?: string) => {
    if (url) {
      memory.delete(url);
      staleUrls.delete(url);
      inflight.delete(url);
    } else {
      memory.clear();
      staleUrls.clear();
      inflight.clear();
    }
  };

  const readCached = (scope: string | null | undefined, url: string, now = Date.now()): T | null => {
    if (memory.has(url)) return memory.get(url) ?? null;
    const entry = readManifestCacheEntry<T>(scope, url, now);
    if (entry) {
      memory.set(url, entry.manifest);
      if (entry.stale) staleUrls.add(url);
    }
    return entry?.manifest ?? null;
  };

  const fetchNetwork = (
    scope: string | null | undefined,
    url: string,
    fetcher: (targetUrl: string) => Promise<ManifestFetchOutcome<T>>,
    now = Date.now(),
  ): Promise<T | null> => {
    if (inflight.has(url)) return inflight.get(url)!;
    const promise = (async (): Promise<T | null> => {
      try {
        const outcome = await fetcher(url);
        if (outcome.status === "ok") {
          staleUrls.delete(url);
          memory.set(url, outcome.manifest);
          writeCachedManifest(scope, url, outcome.manifest, now);
          return outcome.manifest;
        }
        if (outcome.status === "invalid") {
          staleUrls.delete(url);
          memory.set(url, null);
        }
        return null;
      } catch {
        return null;
      } finally {
        inflight.delete(url);
      }
    })();
    inflight.set(url, promise);
    return promise;
  };

  const getOrFetch = async (
    scope: string | null | undefined,
    url: string,
    fetcher: (targetUrl: string) => Promise<ManifestFetchOutcome<T>>,
    { refresh = false, now = Date.now() } = {},
  ): Promise<T | null> => {
    if (!refresh) {
      if (memory.has(url)) {
        if (staleUrls.delete(url)) void fetchNetwork(scope, url, fetcher, now);
        return memory.get(url) ?? null;
      }
      const entry = readManifestCacheEntry<T>(scope, url, now);
      if (entry) {
        memory.set(url, entry.manifest);
        if (entry.stale) void fetchNetwork(scope, url, fetcher, now);
        return entry.manifest;
      }
    }
    return fetchNetwork(scope, url, fetcher, now);
  };

  return { clear, readCached, getOrFetch };
}

const MAX_CONCURRENT_CATALOG_ROWS = 3;
let activeCatalogRows = 0;
let catalogTaskSeq = 0;

interface PendingCatalogTask {
  priority: number;
  seq: number;
  start: () => void;
  cleanup?: () => void;
}

const pendingCatalogTasks: PendingCatalogTask[] = [];

function pumpCatalogQueue(): void {
  while (activeCatalogRows < MAX_CONCURRENT_CATALOG_ROWS && pendingCatalogTasks.length > 0) {
    let bestIndex = 0;
    for (let i = 1; i < pendingCatalogTasks.length; i += 1) {
      const candidate = pendingCatalogTasks[i];
      const current = pendingCatalogTasks[bestIndex];
      if (candidate.priority < current.priority || (candidate.priority === current.priority && candidate.seq < current.seq)) {
        bestIndex = i;
      }
    }
    const [next] = pendingCatalogTasks.splice(bestIndex, 1);
    next.cleanup?.();
    activeCatalogRows += 1;
    next.start();
  }
}

/** Schedule catalog row network fetches in strict top-to-bottom rowIndex order with bounded concurrency. */
export async function scheduleCatalogRow<T>(
  rowIndex: number,
  signal: AbortSignal | undefined,
  task: () => Promise<T>,
  staggerMs = rowIndex > 0 && rowIndex <= 2 ? rowIndex * 35 : 0,
): Promise<T> {
  if (signal?.aborted) return Promise.reject(signal.reason);
  if (staggerMs > 0) {
    await waitWithAbort(staggerMs, signal);
  }
  return new Promise<T>((resolve, reject) => {
    const entry: PendingCatalogTask = {
      priority: rowIndex,
      seq: ++catalogTaskSeq,
      start: () => {
        Promise.resolve()
          .then(() => {
            if (signal?.aborted) throw signal.reason;
            return task();
          })
          .then(resolve, reject)
          .finally(() => {
            activeCatalogRows = Math.max(0, activeCatalogRows - 1);
            pumpCatalogQueue();
          });
      },
    };
    if (signal) {
      const onAbort = () => {
        const idx = pendingCatalogTasks.indexOf(entry);
        if (idx !== -1) pendingCatalogTasks.splice(idx, 1);
        reject(signal.reason);
      };
      entry.cleanup = () => signal.removeEventListener("abort", onAbort);
      signal.addEventListener("abort", onAbort, { once: true });
    }
    pendingCatalogTasks.push(entry);
    pumpCatalogQueue();
  });
}
