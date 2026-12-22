import type { CatalogMeta } from "./catalogs";
import { fetchWith503Retry } from "./addonFetch";
import { fetchAddonManifest, fetchAddons } from "./addons";
import { config } from "./config";
import {
  isAddonDetailUnavailable,
  normalizeAddonEpisodes,
  readAddonMetaPayload,
  readKitsuResumeMetadata,
  shouldUseAddonEpisodes,
  supportsAddonMeta,
  type AddonEpisode,
} from "./addonEpisodeState";
export {
  buildAddonArcOptions,
  buildAlignedAddonEpisodeMap,
  buildStrictEpisodeStillSupplementMap,
  collectTrailingTmdbSeasonEpisodes,
  filterAiredEpisodeEntries,
  findReplaceableAddonThumbnailSet,
  formatOverviewForDisplay,
  getAddonPlayerTmdbLookupId,
  getPlayerNextEpisodeKey,
  metadataImage,
  nextAddonEpisode,
  parseDirectTmdbId,
  resolvePlayerNextEpisode,
  resolvePlayerSeasonEpisodes,
  resolvePlayerSeasons,
  sanitizeEpisodeThumbnail,
  selectPreferredEpisodeGroup,
  selectVerifiedArcTmdbCandidate,
  shouldUseAddonEpisodes,
  stripArcLookupTitle,
} from "./addonEpisodeState";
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
  metaSupported?: boolean;
  episodes: AddonEpisode[];
  seasonPosters: Record<number, string>;
  seasonNames?: Record<number, string>;
  detailUnavailable: boolean;
}

type AddonDetails = Partial<CatalogMeta> & { videos?: unknown; seasons?: unknown; imdbId?: unknown; imdb_id?: unknown; tmdbId?: unknown; ids?: { tmdb?: unknown; imdb?: unknown } };

async function awaitWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

function addonMetaUrl(url: URL, type: string, id: string) {
  const result = new URL(url);
  result.pathname = result.pathname.replace(/\/manifest\.json\/?$/, "") +
    `/meta/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json`;
  return result;
}

export async function fetchKitsuResumeMetadata(id: string, isActive: () => boolean) {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]);
  try {
    const addons = await awaitWithSignal(fetchAddons(undefined, { installedOnly: true }), signal);
    if (!isActive()) return null;
    const candidates = addons.filter((addon) => addon.enabled).map(async (addon) => {
      try {
        const url = new URL(addon.url);
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
        const manifest = await awaitWithSignal(fetchAddonManifest(url.toString()), signal);
        if (!manifest || !isActive()) return null;
        const type = ["series", "anime.series"].find((value) => supportsAddonMeta(manifest, value, id));
        if (!type) return null;
        const response = await fetchWith503Retry(addonMetaUrl(url, type, id), { signal, credentials: "omit" });
        if (!response.ok || !isActive()) return null;
        const payload: unknown = (await response.json())?.meta;
        const display = readKitsuResumeMetadata(payload, id);
        const details = readAddonMetaPayload<AddonDetails>(payload, id);
        if (!display || !details || !isActive()) return null;
        const source = { manifestUrl: addon.url, type, meta: { id, type, name: display.title } };
        const resumeDetails = { ...details, videos: display.episodes };
        return {
          ...display,
          resolveDetails: (signal: AbortSignal) => buildAddonTitle(source, resumeDetails, true,
            AbortSignal.any([signal, AbortSignal.timeout(6000)]), signal),
        };
      } catch {
        return null;
      }
    });
    let fallback: Awaited<(typeof candidates)[number]> = null;
    for (const candidate of candidates) {
      const metadata = await candidate;
      if (!isActive()) return null;
      if (metadata?.artwork || metadata?.episodes.length) return metadata;
      fallback ??= metadata;
    }
    return fallback;
  } catch {
    return null;
  } finally {
    controller.abort();
  }
}

export function resolveCatalogTitle(meta: CatalogMeta, fallback?: { name?: string; year?: string }) {
  return meta.manifestUrl
    ? resolveAddonTitle({ manifestUrl: meta.manifestUrl, type: meta.type, meta })
    : resolveStremioIdToMovie(meta.id, meta.type, fallback);
}

export async function resolveAddonTitle(source: AddonTitleSource, signal?: AbortSignal): Promise<TMDBMovie> {
  const requestSignal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(12000)]);
  const preview = source.meta;
  const mediaType = /^(?:tv|series|anime\.series)$/i.test(source.type) ? "tv" : "movie";
  const initialLookup = /^(?:tt\d+|(?:tmdb|movie|series|tvdb):\d+)$/i.test(preview.id) ? preview.id : undefined;
  const initialLookupPromise = initialLookup ? resolveStremioIdToMovie(initialLookup, mediaType).catch(() => null) : undefined;
  let details: AddonDetails | null = null;
  let metaSupported = true;
  try {
    const url = new URL(source.manifestUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Invalid add-on URL");
    const manifest = await awaitWithSignal(fetchAddonManifest(url.toString()), requestSignal).catch(() => null);
    signal?.throwIfAborted();
    metaSupported = supportsAddonMeta(manifest, source.type, preview.id);
    if (metaSupported) {
      const response = await fetchWith503Retry(addonMetaUrl(url, source.type, preview.id), { signal: requestSignal, credentials: "omit" });
      const data = response.ok ? (await response.json())?.meta : null;
      details = readAddonMetaPayload<AddonDetails>(data, preview.id);
    }
  } catch { /* The catalog preview remains available. */ }
  return buildAddonTitle(source, details, metaSupported, requestSignal, signal, initialLookup, initialLookupPromise);
}

async function buildAddonTitle(
  source: AddonTitleSource, details: AddonDetails | null, metaSupported: boolean,
  requestSignal: AbortSignal, signal?: AbortSignal,
  initialLookup?: string, initialLookupPromise?: Promise<TMDBMovie | null>,
): Promise<TMDBMovie> {
  signal?.throwIfAborted();
  const preview = source.meta;
  const media = { ...preview, ...Object.fromEntries(Object.entries(details ?? {}).filter(([, value]) => value != null && value !== "")) };
  const type = /^(?:tv|series|anime\.series)$/i.test(source.type) ? "tv" : "movie";
  const imdb = [
    /^tt\d+$/.test(preview.id) ? preview.id : undefined,
    typeof details?.id === "string" && /^tt\d+$/.test(details.id) ? details.id : undefined,
    details?.imdbId,
    details?.imdb_id,
    details?.ids?.imdb,
  ].find((value): value is string => typeof value === "string" && /^tt\d+$/.test(value));
  const namedTmdb = (/^(?:tmdb|movie|series):(\d+)$/i.exec(preview.id)
    ?? (typeof details?.id === "string" ? /^(?:tmdb|movie|series):(\d+)$/i.exec(details.id) : null))?.[1];
  const explicitTmdb = Number(namedTmdb ?? details?.tmdbId ?? details?.ids?.tmdb);
  const tmdbLookup = Number.isSafeInteger(explicitTmdb) && explicitTmdb > 0 ? `tmdb:${explicitTmdb}`
    : imdb ?? (/^tvdb:\d+$/i.test(preview.id) ? preview.id : undefined);
  const found = tmdbLookup
    ? (tmdbLookup === initialLookup && initialLookupPromise ? await initialLookupPromise : await resolveStremioIdToMovie(tmdbLookup, type))
    : null;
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
  const seasonNames: Record<number, string> = {};
  if (Array.isArray(details?.seasons)) {
    for (const season of details.seasons) {
      const number = Number(season?.season ?? season?.season_number ?? season?.number);
      const poster = season?.poster ?? season?.poster_path;
      const seasonName = typeof season?.name === "string" ? season.name.trim() : "";
      if (Number.isSafeInteger(number) && number >= 0) {
        if (typeof poster === "string") seasonPosters[number] = poster;
        if (seasonName) seasonNames[number] = seasonName;
      }
    }
  }
  const date = /^(\d{4}(?:-\d{2}-\d{2})?)/.exec(media.releaseInfo ?? "")?.[1] || "";
  const detailUnavailable = isAddonDetailUnavailable({
    metaSupported,
    hasDetails: Boolean(details),
    hasOfficialTmdb: Boolean(official),
    isSeries: type === "tv",
    useAddonEpisodes: shouldUseAddonEpisodes({ tmdbId, metaSupported }, config.addonEpisodeEnrichment),
  });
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
    addon: { source, tmdbId, imdbId: imdb, metaSupported, episodes: normalizeAddonEpisodes(details?.videos), seasonPosters, seasonNames, detailUnavailable },
  };
}

/**
 * Fetch normalized episodes from enabled installed meta-capable add-ons when a title
 * was opened from TMDB Search or Library without an attached add-on payload (e.g. TVDB stills
 * missing on TMDB, or TMDB lookup unavailable).
 * Continues scanning candidate IDs/add-ons when earlier results lack episode thumbnails, and
 * merges missing thumbnails across aligned results without overwriting existing valid stills.
 */
export async function fetchInstalledAddonEpisodes(
  candidateIds: ReadonlyArray<string | number | null | undefined>,
  mediaType: "movie" | "tv",
  signal?: AbortSignal,
): Promise<AddonEpisode[]> {
  const normalizedIds = [...new Set(
    candidateIds
      .map((value) => (value == null ? "" : String(value).trim()))
      .filter((value) => /^(?:tt\d+|(?:tmdb|tvdb|kitsu):\d+)$/i.test(value)),
  )];
  if (!normalizedIds.length) return [];
  const controller = new AbortController();
  const requestSignal = AbortSignal.any([...(signal ? [signal] : []), controller.signal, AbortSignal.timeout(5000)]);
  let bestEpisodes: AddonEpisode[] = [];
  let bestThumbCount = 0;

  const mergeMissingThumbnails = (base: AddonEpisode[], donor: AddonEpisode[]): AddonEpisode[] => {
    const donorByCoord = new Map<string, string>();
    for (const ep of donor) {
      if (ep.thumbnail) donorByCoord.set(`${ep.season}:${ep.episode}`, ep.thumbnail);
    }
    if (!donorByCoord.size) return base;
    return base.map((ep) => {
      if (ep.thumbnail) return ep;
      const thumb = donorByCoord.get(`${ep.season}:${ep.episode}`);
      return thumb ? { ...ep, thumbnail: thumb } : ep;
    });
  };

  try {
    const addons = await awaitWithSignal(fetchAddons(undefined, { installedOnly: true }), requestSignal);
    const addonType = mediaType === "tv" ? "series" : "movie";
    for (const addon of addons) {
      if (!addon.enabled) continue;
      try {
        const url = new URL(addon.url);
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) continue;
        const manifest = await awaitWithSignal(fetchAddonManifest(url.toString()), requestSignal).catch(() => null);
        for (const candidateId of normalizedIds) {
          if (!supportsAddonMeta(manifest, addonType, candidateId)) continue;
          const response = await fetchWith503Retry(addonMetaUrl(url, addonType, candidateId), {
            signal: requestSignal,
            credentials: "omit",
          });
          if (!response.ok) continue;
          const payload: unknown = (await response.json())?.meta;
          const details = readAddonMetaPayload<AddonDetails>(payload, candidateId);
          const episodes = normalizeAddonEpisodes(details?.videos);
          if (episodes.length === 0) continue;

          const thumbCount = episodes.filter((ep) => Boolean(ep.thumbnail)).length;
          if (!bestEpisodes.length) {
            bestEpisodes = episodes;
            bestThumbCount = thumbCount;
          } else if (thumbCount > bestThumbCount) {
            bestEpisodes = mergeMissingThumbnails(episodes, bestEpisodes);
            bestThumbCount = bestEpisodes.filter((ep) => Boolean(ep.thumbnail)).length;
          } else if (thumbCount > 0) {
            bestEpisodes = mergeMissingThumbnails(bestEpisodes, episodes);
            bestThumbCount = bestEpisodes.filter((ep) => Boolean(ep.thumbnail)).length;
          }
          if (bestThumbCount >= bestEpisodes.length && bestEpisodes.length > 0) {
            return bestEpisodes;
          }
        }
      } catch {
        /* Try next enabled meta-capable add-on. */
      }
    }
    return bestEpisodes;
  } catch {
    return bestEpisodes;
  } finally {
    controller.abort();
  }
}
