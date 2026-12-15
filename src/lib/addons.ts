import { supabase } from "./supabase";
import { getActiveProfileId } from "./profiles";
import { getLibraryScope } from "./library";
import { deviceStorageKey, readDeviceList } from "./deviceStorage";
import { fetchWith503Retry, readManifestCacheEntry, writeCachedManifest } from "./addonFetch";

/**
 * Addon management — an Addon is a SINGLE Stremio addon (one manifest.json).
 * This is distinct from a Plugin (a repository of scrapers, see plugins.ts).
 *
 * Storage:
 *  - Supabase table `addons` (profile_id, url, name, enabled, sort_order)
 *  - RPC `sync_push_addons` { p_profile_id, p_addons: [{ url, name, enabled, sort_order }] }
 *  - Local cache scoped to the account and profile for offline use.
 */

export interface ManagedAddon {
  url: string;          // always ends in /manifest.json (query preserved)
  name: string;
  enabled: boolean;
  sort_order: number;
  manifest?: AddonManifest | null;
  errorMessage?: string | null;
}

export interface AddonCatalogExtra {
  name: string;
  isRequired?: boolean;
  options?: string[];
  optionsLimit?: number;
}

export interface AddonCatalogDefinition {
  type: string;
  id: string;
  name?: string;
  extra?: AddonCatalogExtra[];
  extraSupported?: string[];
}

export interface AddonResourceDescriptor {
  name: string;
  types?: string[];
  idPrefixes?: string[];
}

export interface AddonManifest {
  id: string;
  name: string;
  description?: string;
  version?: string;
  logo?: string;
  resources?: Array<string | AddonResourceDescriptor>;
  types?: string[];
  catalogs?: AddonCatalogDefinition[];
  behaviorHints?: Record<string, unknown>;
}

const LOCAL_KEY = "nuvio_addons";

const DEFAULT_ADDONS: ManagedAddon[] = [
  { url: "https://cinemeta-catalogs.strem.io/top/manifest.json", name: "Cinemeta Popular", enabled: true, sort_order: 0 },
  { url: "https://cinemeta-catalogs.strem.io/imdbRating/manifest.json", name: "Cinemeta Featured", enabled: true, sort_order: 1 },
  { url: "https://opensubtitles-v3.strem.io/manifest.json", name: "OpenSubtitles v3", enabled: true, sort_order: 2 },
];

/** Normalize a user-provided addon URL so it always points at manifest.json. */
export function normalizeManifestUrl(input: string): string {
  let url = input.trim();
  if (url.startsWith("stremio://")) url = "https://" + url.slice("stremio://".length);
  // Strip a trailing manifest.json variations, then re-append cleanly.
  const queryIndex = url.indexOf("?");
  const query = queryIndex >= 0 ? url.slice(queryIndex) : "";
  let base = queryIndex >= 0 ? url.slice(0, queryIndex) : url;
  base = base.replace(/\/+$/, "");
  if (!base.endsWith("/manifest.json")) {
    base = base.endsWith("manifest.json") ? base : `${base}/manifest.json`;
  }
  return base + query;
}

const manifestCache = new Map<string, AddonManifest | null>();
const manifestFetchPromises = new Map<string, Promise<AddonManifest | null>>();

/** Clear the cached manifest for a URL so the next fetch always hits the network. */
export function clearManifestCache(url?: string) {
  if (url) {
    manifestCache.delete(url);
    manifestFetchPromises.delete(url);
  } else {
    manifestCache.clear();
    manifestFetchPromises.clear();
  }
}

export function readCachedAddonManifest(url: string): AddonManifest | null {
  if (manifestCache.has(url)) return manifestCache.get(url) ?? null;
  const entry = readManifestCacheEntry<AddonManifest>(getLibraryScope(), url);
  if (entry) manifestCache.set(url, entry.manifest);
  return entry?.manifest ?? null;
}

function fetchManifestFromNetwork(url: string, scope: string | null): Promise<AddonManifest | null> {
  if (manifestFetchPromises.has(url)) return manifestFetchPromises.get(url)!;
  const promise = (async (): Promise<AddonManifest | null> => {
    try {
      const res = await fetchWith503Retry(url, { signal: AbortSignal.timeout(6000) });
      if (!res.ok) {
        if (res.status < 500 && res.status !== 429) manifestCache.set(url, null);
        return null;
      }
      const manifest = (await res.json()) as AddonManifest;

      // Minimal validity check: must have an id and name
      if (!manifest?.id || !manifest?.name) {
        manifestCache.set(url, null); return null;
      }

      manifestCache.set(url, manifest);
      writeCachedManifest(scope, url, manifest);
      return manifest;
    } catch {
      return null;
    } finally {
      manifestFetchPromises.delete(url);
    }
  })();

  manifestFetchPromises.set(url, promise);
  return promise;
}

export async function fetchAddonManifest(url: string, { refresh = false } = {}): Promise<AddonManifest | null> {
  const scope = getLibraryScope();
  if (!refresh) {
    if (manifestCache.has(url)) return manifestCache.get(url)!;
    const entry = readManifestCacheEntry<AddonManifest>(scope, url);
    if (entry) {
      manifestCache.set(url, entry.manifest);
      if (entry.stale) void fetchManifestFromNetwork(url, scope);
      return entry.manifest;
    }
  }
  return fetchManifestFromNetwork(url, scope);
}

export function readCachedAddons(profileId = getActiveProfileId(), { installedOnly = false } = {}): ManagedAddon[] | null {
  const scope = getLibraryScope();
  if (!scope) return null;
  const key = deviceStorageKey(LOCAL_KEY, scope, profileId);
  if (!key) return null;
  const cached = readLocal(key);
  if (cached) return cached;
  return installedOnly ? null : DEFAULT_ADDONS;
}

function readLocal(key: string): ManagedAddon[] | null {
  try {
    return readDeviceList<ManagedAddon>(localStorage, key);
  } catch {
    return null;
  }
}

function writeLocal(key: string, addons: ManagedAddon[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(addons));
  } catch { /* ignore */ }
}

const activeFetches = new Map<string, Promise<ManagedAddon[]>>();

/** Load addons for the active profile (Supabase first, then local cache, then defaults). */
export async function fetchAddons(profileId = getActiveProfileId(), { installedOnly = false } = {}): Promise<ManagedAddon[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const owner = session?.user.id ?? "guest";
  const key = deviceStorageKey(LOCAL_KEY, `${owner}:${profileId}`, profileId)!;
  const fetchKey = `${key}:${installedOnly}`;
  const defaults = installedOnly ? [] : DEFAULT_ADDONS;
  const current = () => {
    const scope = getLibraryScope();
    return scope === null || scope === `${owner}:${getActiveProfileId()}`;
  };
  if (!current()) return defaults;
  const activeFetch = activeFetches.get(fetchKey);
  if (activeFetch) return activeFetch;
  const request = (async () => {
    try {
      if (session) {
        const query = () => supabase.from("addons").select("url, name, enabled, sort_order")
          .eq("profile_id", profileId).order("sort_order", { ascending: true });
        const filtered = await query().eq("user_id", owner);
        const { data, error } = filtered.error?.code === "42703" && current() ? await query() : filtered;
        if (!current()) return defaults;
        if (!error && data) {
          if (!data.length && readLocal(key) === null) return defaults;
          interface RawAddonRow {
            url: string;
            name?: string | null;
            enabled?: boolean | null;
            sort_order?: number | null;
          }
          const addons = (data as RawAddonRow[]).map((a, i) => ({
            url: a.url,
            name: a.name || a.url,
            enabled: a.enabled !== false,
            sort_order: a.sort_order ?? i,
          }));
          writeLocal(key, addons);
          return addons;
        }
      }
    } catch (e) {
      console.error("fetchAddons supabase error", e);
    }
    return current() ? (readLocal(key) ?? defaults) : defaults;
  })();

  activeFetches.set(fetchKey, request);
  try {
    return await request;
  } finally {
    activeFetches.delete(fetchKey);
  }
}

export async function pushAddons(addons: ManagedAddon[], scope = getLibraryScope()): Promise<boolean> {
  const profileId = getActiveProfileId();
  const key = deviceStorageKey(LOCAL_KEY, scope, profileId);
  if (!key || getLibraryScope() !== scope) return false;
  writeLocal(key, addons);
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session || scope !== `${session.user.id}:${profileId}` || getLibraryScope() !== scope) return false;
    const payload = addons
      .filter((a, i, arr) => arr.findIndex((x) => x.url === a.url) === i)
      .map((a, index) => ({
        url: a.url,
        name: a.name || "",
        enabled: a.enabled !== false,
        sort_order: index,
      }));
    const { error } = await supabase.rpc("sync_push_addons", {
      p_profile_id: profileId,
      p_addons: payload,
    });
    if (error) {
      console.error("sync_push_addons failed", error);
      return false;
    }
    return true;
  } catch (e) {
    console.error("pushAddons failed", e);
    return false;
  }
}

export async function addAddon(rawUrl: string, existing: ManagedAddon[]): Promise<{ ok: boolean; addon?: ManagedAddon; error?: string }> {
  const scope = getLibraryScope();
  const url = normalizeManifestUrl(rawUrl);
  if (existing.some((a) => a.url === url)) {
    return { ok: false, error: "Addon already installed." };
  }
  // Always bust the cache on install so a previous failed attempt doesn't block
  clearManifestCache(url);
  const manifest = await fetchAddonManifest(url);
  if (getLibraryScope() !== scope) return { ok: false, error: "The active profile changed. Try again." };
  if (!manifest) {
    return { ok: false, error: "Could not load addon manifest. Check the URL." };
  }
  const addon: ManagedAddon = {
    url,
    name: manifest.name || url,
    enabled: true,
    sort_order: existing.length,
    manifest,
  };
  const next = [...existing, addon];
  await pushAddons(next, scope);
  return { ok: true, addon };
}

export async function removeAddon(url: string, existing: ManagedAddon[]): Promise<ManagedAddon[]> {
  const next = existing.filter((a) => a.url !== url).map((a, i) => ({ ...a, sort_order: i }));
  await pushAddons(next);
  return next;
}

export async function toggleAddon(url: string, existing: ManagedAddon[]): Promise<ManagedAddon[]> {
  const next = existing.map((a) => (a.url === url ? { ...a, enabled: !a.enabled } : a));
  await pushAddons(next);
  return next;
}

/** Re-fetch one addon's manifest (the per-addon refresh button). */
export async function refreshAddon(url: string, existing: ManagedAddon[]): Promise<ManagedAddon[]> {
  clearManifestCache(url);
  const manifest = await fetchAddonManifest(url, { refresh: true });
  return existing.map((a) =>
    a.url === url
      ? { ...a, manifest, name: manifest?.name || a.name, errorMessage: manifest ? null : "Failed to refresh manifest" }
      : a,
  );
}

/** Re-fetch every addon's manifest (the global Addon sync refresh button). */
export async function refreshAllAddons(existing: ManagedAddon[]): Promise<ManagedAddon[]> {
  const refreshed = await Promise.all(
    existing.map(async (a) => {
      clearManifestCache(a.url);
      const manifest = await fetchAddonManifest(a.url, { refresh: true });
      return { ...a, manifest, name: manifest?.name || a.name, errorMessage: manifest ? null : "Failed to refresh manifest" };
    }),
  );
  return refreshed;
}
