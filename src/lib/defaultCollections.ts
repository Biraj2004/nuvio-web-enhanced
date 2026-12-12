import { Collection, CollectionFolder } from "./collections";
import { fetchAddons, fetchAddonManifest, readCachedAddonManifest, readCachedAddons, type AddonManifest, type ManagedAddon } from "./addons";

// In-memory cache so we only hit Supabase+manifests once per session
let dynamicCollectionsCache: Collection[] | null = null;
let dynamicCollectionsPromise: Promise<Collection[]> | null = null;

export const SYSTEM_COLLECTIONS: Collection[] = [
  {
    id: "system_browse",
    title: "Explore",
    viewMode: "ROWS",
    folders: [
      {
        id: "sys_popular_movies",
        title: "Popular Movies",
        coverEmoji: "🎬",
        tileShape: "poster",
        sources: [
          { provider: "addon", addonId: "cinemeta-top", type: "movie", catalogId: "top", title: "Popular Movies", url: "https://cinemeta-catalogs.strem.io/top/manifest.json" }
        ]
      },
      {
        id: "sys_popular_series",
        title: "Popular Series",
        coverEmoji: "📺",
        tileShape: "poster",
        sources: [
          { provider: "addon", addonId: "cinemeta-top", type: "series", catalogId: "top", title: "Popular Series", url: "https://cinemeta-catalogs.strem.io/top/manifest.json" }
        ]
      },
      {
        id: "sys_featured_movies",
        title: "Featured Movies",
        coverEmoji: "⭐",
        tileShape: "poster",
        sources: [
          { provider: "addon", addonId: "cinemeta-featured", type: "movie", catalogId: "imdbRating", title: "Featured Movies", url: "https://cinemeta-catalogs.strem.io/imdbRating/manifest.json" }
        ]
      },
      {
        id: "sys_featured_series",
        title: "Featured Series",
        coverEmoji: "🌟",
        tileShape: "poster",
        sources: [
          { provider: "addon", addonId: "cinemeta-featured", type: "series", catalogId: "imdbRating", title: "Featured Series", url: "https://cinemeta-catalogs.strem.io/imdbRating/manifest.json" }
        ]
      }
    ]
  }
];

function normalizeManifestUrlForFetch(url: string): string {
  if (!url.endsWith("/manifest.json") && !url.includes("manifest.json")) {
    return url.replace(/\/$/, "") + "/manifest.json";
  }
  return url;
}

function buildDynamicCollectionsFromAddons(
  addonsWithManifests: Array<ManagedAddon & { manifest?: AddonManifest | null }>,
): { collections: Collection[]; addonUrlById: Map<string, string> } {
  const dynamicFolders: CollectionFolder[] = [];
  const addonUrlById = new Map<string, string>();

  for (const addon of addonsWithManifests) {
    const manifest = addon.manifest;
    if (!manifest) continue;
    if (manifest.id) addonUrlById.set(manifest.id, addon.url);
    if (!manifest.catalogs) continue;

    for (const catalog of manifest.catalogs) {
      if (catalog.extra && catalog.extra.some((ex) => ex.isRequired)) {
        continue;
      }

      const folderId = `${manifest.id}:${catalog.type}:${catalog.id}`;

      let title = catalog.name || "";
      if (!title) {
        title = `${addon.name} ${catalog.type === "movie" ? "Movies" : "Series"}`;
      } else {
        const lowerTitle = title.toLowerCase();
        if (
          !lowerTitle.includes("movie") &&
          !lowerTitle.includes("movies") &&
          !lowerTitle.includes("show") &&
          !lowerTitle.includes("shows") &&
          !lowerTitle.includes("series") &&
          !lowerTitle.includes("tv")
        ) {
          title = `${title} ${catalog.type === "movie" ? "Movies" : "Series"}`;
        }
      }

      dynamicFolders.push({
        id: folderId,
        title: title,
        coverEmoji: catalog.type === "movie" ? "🎬" : "📺",
        tileShape: "poster",
        sources: [
          {
            provider: "addon" as const,
            addonId: manifest.id,
            type: catalog.type,
            catalogId: catalog.id,
            title: title,
            url: addon.url,
          },
        ],
      });
    }
  }

  return {
    collections:
      dynamicFolders.length === 0
        ? SYSTEM_COLLECTIONS
        : [{ id: "system_browse", title: "Explore", viewMode: "ROWS", folders: dynamicFolders }],
    addonUrlById,
  };
}

/** Synchronously derive initial dynamic collections + addon URL map from cached manifests if warm. */
export function readCachedDynamicSystemCollections(): { collections: Collection[]; addonUrlById: Map<string, string> } | null {
  if (dynamicCollectionsCache) {
    const cachedAddons = readCachedAddons();
    const idToUrl = new Map<string, string>();
    if (cachedAddons) {
      for (const a of cachedAddons) {
        if (a.enabled === false) continue;
        const m = a.manifest || readCachedAddonManifest(normalizeManifestUrlForFetch(a.url));
        if (m?.id) idToUrl.set(m.id, normalizeManifestUrlForFetch(a.url));
      }
    }
    return { collections: dynamicCollectionsCache, addonUrlById: idToUrl };
  }
  const cachedAddons = readCachedAddons();
  if (!cachedAddons) return null;
  const enabledAddons = cachedAddons.filter((a) => a.enabled !== false);
  const resolved = enabledAddons.map((a) => {
    const url = normalizeManifestUrlForFetch(a.url);
    return { ...a, url, manifest: a.manifest || readCachedAddonManifest(url) };
  });
  if (enabledAddons.length > 0 && resolved.every((a) => !a.manifest)) return null;
  return buildDynamicCollectionsFromAddons(resolved);
}

export async function getDynamicSystemCollectionsWithMap(): Promise<{ collections: Collection[]; addonUrlById: Map<string, string> }> {
  let addons: Awaited<ReturnType<typeof fetchAddons>> = [];
  try {
    addons = await fetchAddons();
  } catch (e) {
    console.error("Failed to fetch addons for dynamic collections", e);
  }

  const enabledAddons = addons.filter((a) => a.enabled !== false);
  const addonsWithManifests = await Promise.all(
    enabledAddons.map(async (a) => {
      try {
        if (a.manifest) return a;
        const url = normalizeManifestUrlForFetch(a.url);
        const manifest = await fetchAddonManifest(url);
        return { ...a, manifest, url };
      } catch {
        return a;
      }
    }),
  );

  const built = buildDynamicCollectionsFromAddons(addonsWithManifests);
  dynamicCollectionsCache = built.collections;
  return built;
}

export async function getDynamicSystemCollections(): Promise<Collection[]> {
  if (dynamicCollectionsCache) return dynamicCollectionsCache;
  if (dynamicCollectionsPromise) return dynamicCollectionsPromise;

  dynamicCollectionsPromise = getDynamicSystemCollectionsWithMap().then((r) => r.collections);
  dynamicCollectionsCache = await dynamicCollectionsPromise;
  return dynamicCollectionsCache;
}

export function clearDynamicCollectionsCache() {
  dynamicCollectionsCache = null;
  dynamicCollectionsPromise = null;
}
