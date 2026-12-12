/**
 * Stremio addon catalog fetching, used to resolve Collection folder sources into
 * rows of content on the home page. Mirrors the catalog endpoint shape used by
 * NuvioMobile's CollectionCatalogResolver.
 *
 *   {baseUrl}/catalog/{type}/{catalogId}.json
 *   {baseUrl}/catalog/{type}/{catalogId}/genre={genre}.json
 */

import { readAddonTitleDetails, type TitleDetails } from "./titleDetails";
import { getLibraryScope } from "./library";
import { fetchWith503Retry, readCachedCatalog, writeCachedCatalog } from "./addonFetch";

export interface CatalogMeta {
  id: string;            // Stremio id (often an imdb id like tt..., or tmdb:123)
  type: string;          // movie | series
  name: string;
  poster?: string;
  posterShape?: string;
  background?: string;
  logo?: string;
  description?: string;
  releaseInfo?: string;
  genres?: string[];
  titleDetails?: TitleDetails;
  manifestUrl?: string;
}

function baseFromManifest(manifestUrl: string): { base: string; query: string } {
  const base = manifestUrl.split("/manifest.json")[0];
  const query = manifestUrl.includes("?") ? "?" + manifestUrl.split("?")[1] : "";
  return { base, query };
}

interface RawCatalogMeta {
  id?: unknown;
  type?: unknown;
  name?: unknown;
  title?: unknown;
  poster?: string;
  posterShape?: string;
  background?: string;
  logo?: string;
  description?: string;
  releaseInfo?: unknown;
  year?: unknown;
  genres?: unknown;
}

function normalizeCatalogMetas(metas: unknown, fallbackType: string): CatalogMeta[] {
  if (!Array.isArray(metas)) return [];
  return metas
    .filter((entry): entry is RawCatalogMeta => {
      if (typeof entry !== "object" || entry === null) return false;
      const item = entry as RawCatalogMeta;
      return Boolean(item.id && (item.name || item.title));
    })
    .map((m) => {
      const rawYear = m.releaseInfo ?? m.year;
      return {
        id: String(m.id),
        type: String(m.type || fallbackType),
        name: String(m.name || m.title || ""),
        poster: m.poster,
        posterShape: m.posterShape,
        background: m.background,
        logo: m.logo,
        description: m.description,
        genres: Array.isArray(m.genres) ? m.genres.filter((genre): genre is string => typeof genre === "string" && Boolean(genre.trim())) : undefined,
        titleDetails: readAddonTitleDetails(m),
        releaseInfo: rawYear !== undefined && rawYear !== null && String(rawYear).trim()
          ? String(rawYear)
          : undefined,
      };
    });
}

export async function searchCollectionCatalog(
  manifestUrl: string,
  type: string,
  catalogId: string,
  searchQuery: string,
  signal?: AbortSignal,
  reportFailure = false,
): Promise<CatalogMeta[]> {
  try {
    const trimmed = searchQuery.trim();
    if (!trimmed) return [];
    const { base, query } = baseFromManifest(manifestUrl);
    const url = `${base}/catalog/${encodeURIComponent(type)}/${encodeURIComponent(catalogId)}/search=${encodeURIComponent(trimmed)}.json${query}`;
    const res = await fetchWith503Retry(url, { signal });
    if (!res.ok) {
      if (reportFailure && res.status !== 404) throw new Error("Catalog search failed");
      return [];
    }
    const data = await res.json();
    return normalizeCatalogMetas(data?.metas, type).map((item) => ({ ...item, manifestUrl }));
  } catch (error) {
    if (reportFailure) throw error;
    return [];
  }
}

export function readCachedCollectionCatalog(
  manifestUrl: string,
  type: string,
  catalogId: string,
  genre?: string,
): CatalogMeta[] | null {
  return readCachedCatalog<CatalogMeta>(getLibraryScope(), manifestUrl, type, catalogId, genre);
}

export async function fetchCollectionCatalog(
  manifestUrl: string,
  type: string,
  catalogId: string,
  genre?: string,
  skip?: number,
  signal?: AbortSignal,
): Promise<CatalogMeta[]> {
  try {
    const { base, query } = baseFromManifest(manifestUrl);
    
    const extraParts: string[] = [];
    if (genre && genre.trim() && genre.toLowerCase() !== "none") {
      extraParts.push(`genre=${encodeURIComponent(genre)}`);
    }
    if (skip && skip > 0) {
      extraParts.push(`skip=${skip}`);
    }

    const extraPart = extraParts.length > 0 ? `/${extraParts.join("&")}` : "";
    const url = `${base}/catalog/${encodeURIComponent(type)}/${encodeURIComponent(catalogId)}${extraPart}.json${query}`;
    const res = await fetchWith503Retry(url, signal ? { signal } : undefined);
    if (!res.ok) return [];
    const data = await res.json();
    const items = normalizeCatalogMetas(data?.metas, type).map((item) => ({ ...item, manifestUrl }));
    if (!skip && items.length > 0) {
      writeCachedCatalog(getLibraryScope(), manifestUrl, type, catalogId, genre, items);
    }
    return items;
  } catch {
    return [];
  }
}
