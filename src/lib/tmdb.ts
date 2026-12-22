import axios from "axios";
import type { AddonTitleMetadata } from "./addonMetadata";
import type {
  EpisodeStillSupplementCandidate,
  TmdbEpisodeGroupDetail,
  TmdbEpisodeGroupSummary,
} from "./addonEpisodeState";
import type { TitleDetails } from "./titleDetails";

export const TMDB_IMAGE_BASE = "https://image.tmdb.org/t/p/original";
export const TMDB_IMAGE_W1280 = "https://image.tmdb.org/t/p/w1280";
export const TMDB_IMAGE_W500 = "https://image.tmdb.org/t/p/w500";

export const tmdb = axios.create();
tmdb.interceptors.request.use((request) => {
  const [path, query] = (request.url || "").split("?", 2);
  const params = new URLSearchParams(query);
  params.set("provider", "tmdb");
  params.set("path", path);
  request.url = "/api/metadata?" + params.toString();
  return request;
});

export const fetchTvDetails = async (id: number | string) => {
  const res = await tmdb.get(`/tv/${id}?language=en-US`);
  return res.data;
};

export async function fetchTmdbTitleDetails(id: number | string, type: "movie" | "tv", signal: AbortSignal) {
  const append = type === "movie" ? "credits,release_dates" : "credits,content_ratings";
  const response = await tmdb.get(`/${type}/${id}?language=en-US&append_to_response=${append}`, { signal });
  return response.data;
}

export const fetchTvSeason = async (tvId: number | string, seasonNumber: number) => {
  const res = await tmdb.get(`/tv/${tvId}/season/${seasonNumber}?language=en-US`);
  return res.data;
};

export const fetchTvEpisodeGroups = async (tvId: number | string, signal?: AbortSignal): Promise<TmdbEpisodeGroupSummary[]> => {
  const res = await tmdb.get(`/tv/${tvId}/episode_groups?language=en-US`, { signal });
  return Array.isArray(res.data?.results) ? res.data.results : [];
};

export const fetchTvEpisodeGroup = async (groupId: string, signal?: AbortSignal): Promise<TmdbEpisodeGroupDetail | null> => {
  const res = await tmdb.get(`/tv/episode_group/${encodeURIComponent(groupId)}?language=en-US`, { signal });
  return res.data && Array.isArray(res.data.groups) ? res.data : null;
};

export interface NextEpisodeMeta {
  id?: string;
  season: number;
  episode: number;
  title: string;
  thumbnail: string | null;
  overview: string | null;
  airDate: string | null;
  hasAired: boolean;
}

interface TMDBEpisodeRaw {
  episode_number: number;
  name?: string;
  still_path?: string | null;
  overview?: string | null;
  air_date?: string | null;
}

/**
 * Resolves the next episode after (season, episode). First tries the same season,
 * then falls back to season+1 episode 1. Returns null if there is no next episode.
 */
export const fetchNextEpisode = async (
  tvId: number | string,
  season: number,
  episode: number,
): Promise<NextEpisodeMeta | null> => {
  const buildMeta = (s: number, ep: TMDBEpisodeRaw): NextEpisodeMeta => {
    const airDate: string | null = ep.air_date || null;
    let hasAired = true;
    if (airDate) {
      const air = new Date(airDate).getTime();
      const today = new Date().setHours(0, 0, 0, 0);
      hasAired = !Number.isNaN(air) && air <= today;
    }
    return {
      season: s,
      episode: ep.episode_number,
      title: ep.name || `Episode ${ep.episode_number}`,
      thumbnail: ep.still_path ? `https://image.tmdb.org/t/p/w342${ep.still_path}` : null,
      overview: ep.overview || null,
      airDate,
      hasAired,
    };
  };

  try {
    const data = await fetchTvSeason(tvId, season);
    const eps: TMDBEpisodeRaw[] = data?.episodes || [];
    const nextInSameSeason = eps.find((e) => e.episode_number === episode + 1);
    if (nextInSameSeason) return buildMeta(season, nextInSameSeason);
  } catch {
    /* fall through */
  }

  try {
    const nextSeason = await fetchTvSeason(tvId, season + 1);
    const eps: TMDBEpisodeRaw[] = nextSeason?.episodes || [];
    const first = eps.find((e) => e.episode_number === 1) || eps[0];
    if (first) return buildMeta(season + 1, first);
  } catch {
    /* no next season */
  }

  return null;
};

export const fetchExternalIds = async (id: number | string, type: "movie" | "tv", timeout?: number) => {
  const res = await tmdb.get(`/${type}/${id}/external_ids`, { timeout });
  return res.data;
};

const resolvePromises = new Map<string, Promise<TMDBMovie | null>>();

export const resolveStremioIdToMovie = async (
  rawId: string,
  fallbackType?: string,
  fallbackMeta?: { name?: string; year?: string },
): Promise<TMDBMovie | null> => {
  const normalizedType =
    fallbackType === "series" || fallbackType === "tv" || fallbackType === "anime.series"
      ? "tv"
      : "movie";
  const cacheKey = `${rawId.trim()}_${normalizedType}`;
  if (resolvePromises.has(cacheKey)) {
    return resolvePromises.get(cacheKey)!;
  }

  const promise = (async (): Promise<TMDBMovie | null> => {
    try {
      const id = rawId.trim();
      // Direct TMDB id form: tmdb:12345 or movie:12345 / series:12345, or bare numeric
      const tmdbMatch = id.match(/(?:tmdb|movie|series):(\d+)/i);
      if (tmdbMatch || /^\d+$/.test(id)) {
        const tmdbId = parseInt(tmdbMatch ? tmdbMatch[1] : id, 10);
        return await fetchTmdbAsMovie(tmdbId, normalizedType);
      }

      // IMDb id form: ttXXXXX -> /find
      const imdbMatch = id.match(/tt\d+/);
      if (imdbMatch) {
        const res = await tmdb.get(`/find/${imdbMatch[0]}?external_source=imdb_id`);
        const movie = res.data?.movie_results?.[0];
        const tv = res.data?.tv_results?.[0];
        const chosen = normalizedType === "tv" ? (tv || movie) : (movie || tv);
        if (chosen) {
          return { ...chosen, media_type: chosen === tv ? "tv" : "movie" } as TMDBMovie;
        }
      }

      // TVDB id form: tvdb:12345 -> /find
      const tvdbMatch = id.match(/tvdb:(\d+)/i);
      if (tvdbMatch) {
        const res = await tmdb.get(`/find/${tvdbMatch[1]}?external_source=tvdb_id`);
        const tv = res.data?.tv_results?.[0];
        const movie = res.data?.movie_results?.[0];
        const chosen = normalizedType === "tv" ? (tv || movie) : (movie || tv);
        if (chosen) {
          return { ...chosen, media_type: chosen === tv ? "tv" : "movie" } as TMDBMovie;
        }
      }

      // Fallback by title/year for catalog IDs like mal:..., kitsu:..., anilist:...
      if (fallbackMeta?.name) {
        const byPreferredType = await searchTmdb(fallbackMeta.name, fallbackMeta.year, normalizedType);
        if (byPreferredType) return byPreferredType;
        const altType = normalizedType === "tv" ? "movie" : "tv";
        return await searchTmdb(fallbackMeta.name, fallbackMeta.year, altType);
      }

      return null;
    } catch {
      if (fallbackMeta?.name) {
        return await searchTmdb(fallbackMeta.name, fallbackMeta.year, normalizedType).catch(() => null);
      }
      return null;
    } finally {
      setTimeout(() => resolvePromises.delete(cacheKey), 5000);
    }
  })();

  resolvePromises.set(cacheKey, promise);
  return promise;
};

const fetchTmdbAsMovie = async (tmdbId: number, type: "movie" | "tv"): Promise<TMDBMovie | null> => {
  try {
    const res = await tmdb.get(`/${type}/${tmdbId}?language=en-US`);
    const d = res.data;
    return {
      id: d.id,
      title: d.title,
      name: d.name,
      overview: d.overview,
      backdrop_path: d.backdrop_path,
      poster_path: d.poster_path,
      vote_average: d.vote_average,
      release_date: d.release_date,
      first_air_date: d.first_air_date,
      genre_ids: (d.genres || []).map((g: { id: number }) => g.id),
      media_type: type,
      original_language: d.original_language,
    };
  } catch {
    return null;
  }
};

export interface TmdbTvSearchCandidate {
  id: number;
  name?: string;
  original_name?: string;
  first_air_date?: string;
}

export const searchTmdbTvCandidates = async (
  query: string,
  year?: string,
  signal?: AbortSignal,
): Promise<TmdbTvSearchCandidate[]> => {
  try {
    let url = `/search/tv?query=${encodeURIComponent(query)}&language=en-US`;
    if (year && /^\d{4}$/.test(year)) url += `&first_air_date_year=${year}`;
    const res = await tmdb.get(url, { signal });
    return Array.isArray(res.data?.results) ? res.data.results.slice(0, 10) : [];
  } catch {
    return [];
  }
};

export const searchTmdb = async (query: string, year?: string, type: "movie" | "tv" = "movie"): Promise<TMDBMovie | null> => {
  try {
    let url = `/search/${type}?query=${encodeURIComponent(query)}&language=en-US`;
    if (year) {
      if (type === "movie") url += `&primary_release_year=${year}`;
      if (type === "tv") url += `&first_air_date_year=${year}`;
    }
    const res = await tmdb.get(url);
    const results = res.data?.results || [];
    if (results.length > 0) {
      const d = results[0];
      return {
        id: d.id,
        title: d.title,
        name: d.name,
        overview: d.overview,
        backdrop_path: d.backdrop_path,
        poster_path: d.poster_path,
        vote_average: d.vote_average,
        release_date: d.release_date,
        first_air_date: d.first_air_date,
        genre_ids: d.genre_ids || [],
        media_type: type,
        original_language: d.original_language,
      };
    }
    return null;
  } catch {
    return null;
  }
};


export const TMDB_URLS = {
  trending: `/trending/all/week?language=en-US`,
};

export interface TMDBMovie {
  id: number | string;
  addon?: AddonTitleMetadata;
  logo_path?: string;
  imdb_id?: string;
  title?: string;
  name?: string;
  overview: string;
  backdrop_path: string;
  poster_path: string;
  vote_average: number;
  release_date?: string;
  first_air_date?: string;
  genre_ids: number[];
  genre_names?: string[];
  titleDetails?: TitleDetails;
  media_type?: string;
  original_language: string;
}

export const GENRE_MAP: Record<number, string> = {
  28: "Action", 12: "Adventure", 16: "Animation", 35: "Comedy",
  80: "Crime", 99: "Documentary", 18: "Drama", 10751: "Family",
  14: "Fantasy", 36: "History", 27: "Horror", 10402: "Music",
  9648: "Mystery", 10749: "Romance", 878: "Sci-Fi", 53: "Thriller",
  10752: "War", 37: "Western", 10759: "Action & Adventure",
  10762: "Kids", 10765: "Sci-Fi & Fantasy",
};

export function getGenreNames(ids: number[]): string[] {
  return ids.slice(0, 3).map((id) => GENRE_MAP[id]).filter(Boolean);
}

export interface TMDBCollectionSource {
  provider?: string;
  tmdbSourceType?: string;
  mediaType?: string;
  sortBy?: string;
  tmdbId?: string | number;
  title?: string;
  filters?: {
    withGenres?: string | number;
    voteCountGte?: number | string;
    withOriginalLanguage?: string;
    year?: string | number;
  };
}

export interface TMDBCatalogItem {
  id: string;
  type: string;
  name: string;
  poster?: string;
  posterShape: "poster";
  background?: string;
  description?: string;
  releaseInfo?: string;
}

interface TMDBRawMediaItem {
  id: number | string;
  media_type?: string;
  title?: string;
  name?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  overview?: string;
  release_date?: string;
  first_air_date?: string;
}

/** Build a TMDB url for a given source (without a page param). Returns the URL string + the resolved media type. */
export function buildTmdbSourceUrl(source: TMDBCollectionSource): { url: string; type: string; isPaginatable: boolean } | null {
  if (source.provider === "trakt") return null;

  const { tmdbSourceType, mediaType, sortBy, tmdbId, filters = {} } = source;
  const rawType = (mediaType || "MOVIE").toLowerCase();
  const type = rawType === "tv" ? "tv" : "movie";

  const filterParams: string[] = [];
  if (filters.withGenres) filterParams.push(`with_genres=${filters.withGenres}`);
  if (filters.voteCountGte) filterParams.push(`vote_count.gte=${filters.voteCountGte}`);
  if (filters.withOriginalLanguage) filterParams.push(`with_original_language=${filters.withOriginalLanguage}`);
  if (filters.year) {
    if (type === "tv") filterParams.push(`first_air_date_year=${filters.year}`);
    else filterParams.push(`primary_release_year=${filters.year}`);
  }
  const filterStr = filterParams.length > 0 ? `&${filterParams.join("&")}` : "";

  let url = "";
  // Some source types don't support pagination — mark them
  let isPaginatable = true;
  switch ((tmdbSourceType || "DISCOVER").toUpperCase()) {
    case "TRENDING":
      url = `/trending/${type}/week?language=en-US${filterStr}`;
      break;
    case "TOP_RATED":
    case "TOPRATED":
      url = `/${type}/top_rated?language=en-US${filterStr}`;
      break;
    case "POPULAR":
      url = `/${type}/popular?language=en-US${filterStr}`;
      break;
    case "UPCOMING":
      url = `/movie/upcoming?language=en-US${filterStr}`;
      break;
    case "NOW_PLAYING":
    case "NOWPLAYING":
      url = `/movie/now_playing?language=en-US${filterStr}`;
      break;
    case "LIST":
      if (!tmdbId) return null;
      url = `/list/${tmdbId}?language=en-US`;
      break;
    case "MOVIECOLLECTION":
      if (!tmdbId) return null;
      url = `/collection/${tmdbId}?language=en-US`;
      isPaginatable = false;
      break;
    case "COMPANY":
      url = `/discover/${type}?with_companies=${tmdbId}&sort_by=${sortBy || "popularity.desc"}${filterStr}`;
      break;
    case "NETWORK":
      url = `/discover/tv?with_networks=${tmdbId}&sort_by=${sortBy || "popularity.desc"}${filterStr}`;
      break;
    case "PERSON":
      url = `/discover/${type}?with_cast=${tmdbId}&sort_by=${sortBy || "popularity.desc"}${filterStr}`;
      break;
    case "DISCOVER":
    default:
      url = `/discover/${type}?language=en-US&sort_by=${sortBy || "popularity.desc"}${filterStr}`;
      break;
  }

  return { url, type, isPaginatable };
}

function normalizeTmdbResults(results: TMDBRawMediaItem[], type: string): TMDBCatalogItem[] {
  return results.map((m) => {
    const rawDate = m.release_date || m.first_air_date || "";
    const yearMatch = String(rawDate).match(/\b(19\d\d|20\d\d)\b/);
    return {
      id: `tmdb:${m.id}`,
      type: m.media_type || type,
      name: m.title || m.name || "",
      poster: m.poster_path ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : undefined,
      posterShape: "poster",
      background: m.backdrop_path ? `https://image.tmdb.org/t/p/original${m.backdrop_path}` : undefined,
      description: m.overview,
      releaseInfo: yearMatch ? yearMatch[1] : undefined,
    };
  });
}

/** Fetch a single page of results for a TMDB source. Returns { items, totalPages }. */
export const fetchTmdbCollectionSourcePage = async (
  source: TMDBCollectionSource,
  page: number = 1,
): Promise<{ items: TMDBCatalogItem[]; totalPages: number }> => {
  try {
    const built = buildTmdbSourceUrl(source);
    if (!built) return { items: [], totalPages: 0 };
    const { url, type, isPaginatable } = built;

    const pageUrl = isPaginatable !== false ? `${url}&page=${page}` : url;
    const res = await tmdb.get(pageUrl);
    const results = (res.data?.results || res.data?.parts || res.data?.items || []) as TMDBRawMediaItem[];
    const totalPages = isPaginatable !== false ? (res.data?.total_pages ?? 1) : 1;

    return { items: normalizeTmdbResults(results, type), totalPages };
  } catch (err) {
    console.error("TMDB paginated fetch error for source", source?.title, err);
    return { items: [], totalPages: 0 };
  }
};

/** Legacy: fetch page 1 only (used by FolderDetailModal and other callers). */
export const fetchTmdbCollectionSource = async (source: TMDBCollectionSource): Promise<TMDBCatalogItem[]> => {
  const { items } = await fetchTmdbCollectionSourcePage(source, 1);
  return items;
};

/**
 * Fetch external anime episode still candidates (AniZip / Kitsu) via `/api/metadata`
 * when TMDB and installed add-ons lack per-episode stills.
 */
export async function fetchAnimeEpisodeStillsFallback(
  params: {
    tmdbId?: number;
    imdbId?: string;
    tvdbId?: number;
    kitsuId?: number;
    startEp?: number;
  },
  signal?: AbortSignal,
): Promise<EpisodeStillSupplementCandidate[]> {
  const query = new URLSearchParams({ provider: "episode_stills" });
  if (params.tmdbId) query.set("tmdb_id", String(params.tmdbId));
  if (params.imdbId) query.set("imdb_id", params.imdbId);
  if (params.tvdbId) query.set("tvdb_id", String(params.tvdbId));
  if (params.kitsuId) query.set("kitsu_id", String(params.kitsuId));
  if (params.startEp && params.startEp > 1) query.set("start_ep", String(params.startEp));
  if (!params.tmdbId && !params.imdbId && !params.tvdbId && !params.kitsuId) return [];

  try {
    const res = await fetch(`/api/metadata?${query.toString()}`, {
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(6_000)]) : AbortSignal.timeout(6_000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data?.episodes) ? (data.episodes as EpisodeStillSupplementCandidate[]) : [];
  } catch {
    return [];
  }
}
