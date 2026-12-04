import { MDBLIST_PROVIDERS, type MdbListProvider } from "./ratingPresentation";

export interface ExternalRating {
  source: string;
  value: string;
}

const cache = new Map<string, ExternalRating[]>();

export async function fetchMetadataConfiguration(signal?: AbortSignal) {
  const response = await fetch("/api/metadata", { signal, cache: "no-store" });
  if (!response.ok) throw new Error("Metadata settings unavailable");
  return await response.json() as { tmdb: boolean; mdblist: boolean };
}

export async function fetchExternalRatings(
  idOrImdb: string,
  type: string,
  providers: readonly MdbListProvider[] = MDBLIST_PROVIDERS,
): Promise<ExternalRating[]> {
  const namespaced = /^(tmdb|mal|tvdb):(\d+)$/.exec(idOrImdb);
  const id = namespaced?.[2] ?? (/^tt\d+$/.test(idOrImdb) ? idOrImdb : null);
  if (!id || !providers.length) return [];
  const params = new URLSearchParams({ provider: "mdblist", id, idProvider: namespaced?.[1] ?? "imdb",
    type: type === "movie" ? "movie" : "show", sources: providers.join(",") });
  const key = params.toString();
  const cached = cache.get(key);
  if (cached) return cached;
  try {
    const response = await fetch("/api/metadata?" + key);
    if (!response.ok) return [];
    const data = await response.json();
    const ratings: ExternalRating[] = Array.isArray(data.ratings) ? data.ratings : [];
    if (ratings.length) cache.set(key, ratings);
    return ratings;
  } catch { return []; }
}
