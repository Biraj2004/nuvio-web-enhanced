import type { ManagedAddon } from "./addons";
import type { TMDBMovie } from "./tmdb";
import type { AddonTitleSource } from "./addonMetadata";

export interface SearchSectionItem {
  key: string;
  id: string;
  title: string;
  year: string;
  posterUrl: string | null;
  mediaType: "movie" | "tv";
  tmdbMovie?: TMDBMovie;
  addon?: AddonTitleSource;
}

export interface SearchSection {
  id: string;
  title: string;
  kind: "movie" | "series" | "anime" | "addon";
  catalogType?: string;
  items: SearchSectionItem[];
}

export interface SearchableCatalog {
  addonName: string;
  manifestUrl: string;
  type: string;
  catalogId: string;
  catalogName: string;
}

const YEAR_REGEX = /\b(19\d\d|20\d\d)\b/;

export function extractYear(raw?: string | null): string {
  if (!raw) return "";
  const match = String(raw).match(YEAR_REGEX);
  return match ? match[1] : "";
}

export function isAnimeMovie(item: Partial<TMDBMovie>): boolean {
  return Array.isArray(item.genre_ids) && item.genre_ids.includes(16) && item.original_language === "ja";
}

function toSearchSectionItem(movie: TMDBMovie, mediaType: "movie" | "tv"): SearchSectionItem {
  const title = movie.title || movie.name || "Untitled";
  const rawPoster = movie.poster_path || movie.backdrop_path;
  const posterUrl = rawPoster ? `https://image.tmdb.org/t/p/w500${rawPoster}` : null;
  const year = extractYear(movie.release_date || movie.first_air_date);

  return {
    key: `tmdb:${mediaType}:${movie.id}`,
    id: `tmdb:${movie.id}`,
    title,
    year,
    posterUrl,
    mediaType,
    tmdbMovie: { ...movie, media_type: mediaType },
  };
}

/**
 * Split TMDB movie and TV search responses into separate Movies, Series, and Anime sections.
 */
export function categorizeTmdbSearchResults(
  movieResults: TMDBMovie[],
  tvResults: TMDBMovie[],
): { movies: SearchSectionItem[]; series: SearchSectionItem[]; anime: SearchSectionItem[] } {
  const movies: SearchSectionItem[] = [];
  const series: SearchSectionItem[] = [];
  const anime: SearchSectionItem[] = [];
  const seenMovies = new Set<TMDBMovie["id"]>();
  const seenTv = new Set<TMDBMovie["id"]>();

  for (const raw of movieResults) {
    if (!raw?.id || !(raw.title || raw.name) || seenMovies.has(raw.id)) continue;
    seenMovies.add(raw.id);
    const normalized: TMDBMovie = { ...raw, media_type: "movie" };
    const item = toSearchSectionItem(normalized, "movie");
    if (isAnimeMovie(normalized)) {
      anime.push(item);
    } else {
      movies.push(item);
    }
  }

  for (const raw of tvResults) {
    if (!raw?.id || !(raw.title || raw.name) || seenTv.has(raw.id)) continue;
    seenTv.add(raw.id);
    const normalized: TMDBMovie = { ...raw, media_type: "tv" };
    const item = toSearchSectionItem(normalized, "tv");
    if (isAnimeMovie(normalized)) {
      anime.push(item);
    } else {
      series.push(item);
    }
  }

  return { movies, series, anime };
}

/**
 * Generate lightweight deterministic spelling fallback queries (e.g. "solo levelling" -> "solo leveling").
 */
export function buildFallbackQueries(query: string): string[] {
  const trimmed = query.trim().replace(/\s+/g, " ");
  if (!trimmed) return [];

  const candidates = new Set<string>();

  // Collapse repeated letters such as "levelling" -> "leveling" or "daredevill" -> "daredevil".
  const collapsedDoubles = trimmed.replace(/([a-zA-Z])\1+/g, "$1");
  if (collapsedDoubles.toLowerCase() !== trimmed.toLowerCase()) {
    candidates.add(collapsedDoubles);
  }

  // Collapse only 3+ repeated letters and common UK/US "ll" -> "l" endings.
  const ukToUs = trimmed.replace(/ll(?=ing\b|ed\b|er\b)/gi, "l");
  if (ukToUs.toLowerCase() !== trimmed.toLowerCase()) {
    candidates.add(ukToUs);
  }

  // Replace punctuation separators with spaces.
  const depunctuated = trimmed.replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();
  if (depunctuated && depunctuated.toLowerCase() !== trimmed.toLowerCase()) {
    candidates.add(depunctuated);
  }

  return Array.from(candidates);
}

export function adjacentFirstLetterQueries(query: string): string[] {
  const trimmed = query.trim();
  if (!/^[a-z]{4}/i.test(trimmed)) return [];
  const rows = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
  const first = trimmed[0].toLowerCase();
  const row = rows.find((letters) => letters.includes(first));
  if (!row) return [];
  const index = row.indexOf(first);
  return [row[index + 1], row[index - 1]].filter(Boolean).map((letter) => letter + trimmed.slice(1));
}

export function matchesCorrection(title: string, candidate: string) {
  const normalize = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const expected = normalize(candidate);
  const actual = normalize(title);
  return Boolean(expected) && (actual === expected || actual.startsWith(`${expected} `));
}

/**
 * Strip encyclopedia disambiguation suffixes like "(film)" or "(2024 TV series)".
 */
export function normalizeSuggestionTitle(raw: string): string {
  return raw
    .replace(/\s*\((?:[^)]*(?:film|movie|tv series|television series|miniseries|anime|manga|franchise)[^)]*|\d{4}[^)]*)\)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatCatalogTypeLabel(type: string): string {
  const normalized = type.trim().toLowerCase();
  if (normalized === "movie" || normalized === "movies") return "Movies";
  if (normalized === "series" || normalized === "tv") return "Series";
  if (normalized === "anime") return "Anime";
  if (normalized === "anime.series") return "Anime Series";
  if (normalized === "anime.movie" || normalized === "anime.movies") return "Anime Movies";
  return type
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function formatCatalogSectionTitle(catalogName: string, type: string): string {
  const typeLabel = formatCatalogTypeLabel(type);
  const cleanName = catalogName.trim();
  if (!cleanName) return typeLabel;
  if (cleanName.toLowerCase().includes(typeLabel.toLowerCase())) {
    return cleanName;
  }
  return `${cleanName} · ${typeLabel}`;
}

export function normalizeCatalogSearchManifestUrl(url: string): string {
  if (url.includes("cinemeta-catalogs.strem.io")) {
    return "https://v3-cinemeta.strem.io/manifest.json";
  }
  return url;
}

/**
 * Extract searchable catalog definitions from enabled installed Stremio add-ons.
 */
export function getSearchableCatalogs(addons: ManagedAddon[]): SearchableCatalog[] {
  const result: SearchableCatalog[] = [];
  const seen = new Set<string>();

  for (const addon of addons) {
    if (addon.enabled === false || !addon.manifest?.catalogs) continue;
    const manifestUrl = normalizeCatalogSearchManifestUrl(addon.url);

    for (const catalog of addon.manifest.catalogs) {
      if (!catalog?.id || !catalog?.type) continue;
      const extraList = Array.isArray(catalog.extra) ? catalog.extra : [];
      const extraSupported = Array.isArray(catalog.extraSupported) ? catalog.extraSupported : [];
      const supportsSearch =
        extraList.some((entry: { name?: string }) => entry?.name === "search") ||
        extraSupported.includes("search");

      if (!supportsSearch) continue;

      const dedupeKey = `${manifestUrl}|${catalog.type}|${catalog.id}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      result.push({
        addonName: addon.name,
        manifestUrl,
        type: String(catalog.type),
        catalogId: String(catalog.id),
        catalogName: String(catalog.name || addon.name || catalog.id),
      });
    }
  }

  return result;
}
