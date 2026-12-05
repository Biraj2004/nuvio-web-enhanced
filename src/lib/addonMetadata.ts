import type { CatalogMeta } from "./catalogs";
import { config } from "./config";
import { normalizeAddonEpisodes, type AddonEpisode } from "./addonEpisodeState";
export { metadataImage, nextAddonEpisode } from "./addonEpisodeState";
import { resolveStremioIdToMovie, tmdb, type TMDBMovie } from "./tmdb";
import { mergeTitleDetails, readAddonTitleDetails } from "./titleDetails";

export interface AddonTitleSource {
  manifestUrl: string;
  type: string;
  meta: CatalogMeta;
}

export interface AddonTitleMetadata {
  source: AddonTitleSource;
  tmdbId?: number;
  imdbId?: string;
  episodes: AddonEpisode[];
  seasonPosters: Record<number, string>;
  detailUnavailable: boolean;
}

type AddonDetails = Partial<CatalogMeta> & { videos?: unknown; seasons?: unknown; imdbId?: unknown; tmdbId?: unknown; ids?: { tmdb?: unknown; imdb?: unknown } };

export function resolveCatalogTitle(meta: CatalogMeta, fallback?: { name?: string; year?: string }) {
  return meta.manifestUrl
    ? resolveAddonTitle({ manifestUrl: meta.manifestUrl, type: meta.type, meta })
    : resolveStremioIdToMovie(meta.id, meta.type, fallback);
}

export async function resolveAddonTitle(source: AddonTitleSource, signal?: AbortSignal): Promise<TMDBMovie> {
  const requestSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(6000)]);
  const preview = source.meta;
  let details: AddonDetails | null = null;
  try {
    const url = new URL(source.manifestUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Invalid add-on URL");
    url.pathname = url.pathname.replace(/\/manifest\.json\/?$/, "") +
      `/meta/${encodeURIComponent(source.type)}/${encodeURIComponent(preview.id)}.json`;
    const response = await fetch(url, { signal: requestSignal, credentials: "omit" });
    const data = response.ok ? (await response.json())?.meta : null;
    if (data && typeof data === "object" && !Array.isArray(data) && data.id === preview.id) details = data;
  } catch { /* The catalog preview remains available. */ }
  signal?.throwIfAborted();
  const media = { ...preview, ...Object.fromEntries(Object.entries(details ?? {}).filter(([, value]) => value != null && value !== "")) };
  const type = /^(?:tv|series|anime\.series)$/i.test(source.type) ? "tv" : "movie";
  const imdb = [/^tt\d+$/.test(preview.id) ? preview.id : undefined, details?.imdbId, details?.ids?.imdb]
    .find((value): value is string => typeof value === "string" && /^tt\d+$/.test(value));
  const namedTmdb = /^(?:tmdb|movie|series):(\d+)$/i.exec(preview.id)?.[1];
  const explicitTmdb = Number(namedTmdb ?? details?.tmdbId ?? details?.ids?.tmdb);
  const tmdbLookup = Number.isSafeInteger(explicitTmdb) && explicitTmdb > 0 ? `tmdb:${explicitTmdb}`
    : imdb ?? (/^tvdb:\d+$/i.test(preview.id) ? preview.id : undefined);
  const found = tmdbLookup ? await resolveStremioIdToMovie(tmdbLookup, type) : null;
  signal?.throwIfAborted();
  const official = found?.media_type === type ? found : null;
  const tmdbId = official ? Number(official.id) : Number.isSafeInteger(explicitTmdb) && explicitTmdb > 0 ? explicitTmdb : undefined;
  let logo: string | undefined;
  if (config.addonArtworkEnrichment && tmdbId) {
    const images = await tmdb.get(`/${type}/${tmdbId}/images?include_image_language=en,null`, { signal: requestSignal }).catch(() => null);
    const filePath = images?.data?.logos?.[0]?.file_path;
    if (typeof filePath === "string") logo = filePath;
  }
  signal?.throwIfAborted();
  const seasonPosters: Record<number, string> = {};
  if (Array.isArray(details?.seasons)) {
    for (const season of details.seasons) {
      const number = Number(season?.season ?? season?.season_number ?? season?.number);
      const poster = season?.poster ?? season?.poster_path;
      if (Number.isSafeInteger(number) && number >= 0 && typeof poster === "string") seasonPosters[number] = poster;
    }
  }
  const date = /^(\d{4}(?:-\d{2}-\d{2})?)/.exec(media.releaseInfo ?? "")?.[1] || "";
  return {
    ...official,
    id: preview.id, imdb_id: imdb,
    title: type === "movie" ? media.name : undefined, name: media.name, media_type: type,
    overview: media.description || official?.overview || "",
    poster_path: (config.addonArtworkEnrichment && official?.poster_path) || media.poster || "",
    backdrop_path: (config.addonArtworkEnrichment && official?.backdrop_path) || media.background || "",
    logo_path: logo ?? media.logo,
    release_date: type === "movie" ? date || official?.release_date : undefined,
    first_air_date: type === "tv" ? date || official?.first_air_date : undefined,
    vote_average: official?.vote_average ?? 0, genre_ids: official?.genre_ids ?? [], original_language: official?.original_language ?? "",
    genre_names: Array.isArray(media.genres) ? media.genres.filter((genre): genre is string => typeof genre === "string" && Boolean(genre.trim())).map((genre) => genre.trim()) : undefined,
    titleDetails: mergeTitleDetails(readAddonTitleDetails(details), preview.titleDetails),
    addon: { source, tmdbId, imdbId: imdb, episodes: normalizeAddonEpisodes(details?.videos), seasonPosters, detailUnavailable: !details },
  };
}
