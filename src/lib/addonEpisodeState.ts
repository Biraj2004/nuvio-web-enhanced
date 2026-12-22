import type { NextEpisodeMeta, TMDBMovie } from "./tmdb";

export interface AddonEpisode {
  id: string;
  season: number;
  episode: number;
  title: string;
  overview?: string;
  runtime?: number;
  thumbnail?: string;
  released?: string;
  unavailable?: boolean;
}

export function isKitsuSeriesId(id: string) {
  return /^kitsu:[1-9]\d*$/.test(id);
}

export function readKitsuResumeMetadata(data: unknown, id: string) {
  if (!isKitsuSeriesId(id)) return null;
  const meta = readAddonMetaPayload(data, id);
  if (meta?.id !== id || (meta.type != null && !/^(?:series|tv|anime\.series)$/i.test(String(meta.type)))) return null;
  const title = typeof meta.name === "string" ? meta.name.trim() : "";
  if (!title) return null;
  return {
    title,
    year: typeof meta.releaseInfo === "string" ? /^\d{4}/.exec(meta.releaseInfo.trim())?.[0] : undefined,
    artwork: [meta.background, meta.poster].find((value): value is string => typeof value === "string" && Boolean(metadataImage(value, ""))),
    episodes: normalizeAddonEpisodes(meta.videos),
  };
}

export function selectKitsuResumeEpisode(episodes: readonly AddonEpisode[], videoId?: string, season?: number, episode?: number) {
  const exact = videoId && episodes.find((entry) => entry.id === videoId);
  if (exact) return (season == null || exact.season === season) && (episode == null || exact.episode === episode) ? exact : undefined;
  return episodes.find((entry) => entry.season === season && entry.episode === episode);
}

export function metadataImage(path: string | null | undefined, base: string) {
  if (!path) return undefined;
  if (/^https?:\/\//i.test(path)) return path;
  return /^\/(?!\/)/.test(path) ? base + path : undefined;
}

export function runtimeMinutes(value: unknown) {
  if (typeof value === "number" && value > 0 && Number.isFinite(value)) return value;
  const match = typeof value === "string" && /^(?:(\d+)\s*h(?:ours?)?\s*)?(?:(\d+)\s*(?:m(?:in(?:utes?)?)?)?)?$/i.exec(value.trim());
  if (!match) return undefined;
  return Number(match[1] || 0) * 60 + Number(match[2] || 0) || undefined;
}

const ISO_DATE_PREFIX = /^(\d{4}-\d{2}-\d{2})/;
const NON_MIDNIGHT_TZ_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T(?!00:00:00(?:\.0+)?(?:Z|[+-]00:00)?$)\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;
const GENERIC_EPISODE_TITLE = /^(?:episode|ep\.?)\s*#?\s*\d+$/i;
const TBA_EPISODE_TITLE = /^(?:tba|tbd|to be announced|unannounced|untitled)$/i;
const PLACEHOLDER_EPISODE_THUMBNAIL = /(?:^|\/)(?:missing(?:[-_]?thumbnail|[-_]?image)?|no[-_]?(?:thumbnail|image)|default[-_]?thumbnail|empty[-_]?thumbnail|placeholder[-_]?thumbnail|episode[-_]?placeholder)\.(?:png|jpe?g|webp|svg)$|\/missing\//i;

/** Reject empty or known add-on placeholder episode thumbnail URLs (e.g. AIOMetadata's missing_thumbnail.png). */
export function sanitizeEpisodeThumbnail(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return PLACEHOLDER_EPISODE_THUMBNAIL.test(parsed.pathname) ? undefined : trimmed;
    } catch {
      return undefined;
    }
  }
  return /^\/(?!\/)/.test(trimmed) && !PLACEHOLDER_EPISODE_THUMBNAIL.test(trimmed) ? trimmed : undefined;
}

export interface TmdbSeasonEpisodeSupplement {
  episode_number: number;
  name?: string;
  still_path?: string | null;
  overview?: string | null;
  air_date?: string | null;
  runtime?: number;
}

/** Verify add-on episodes align with a TMDB season before filling missing stills, titles, or overviews. */
export function buildAlignedTmdbEpisodeMap(
  addonEpisodes: readonly AddonEpisode[],
  tmdbEpisodes: readonly TmdbSeasonEpisodeSupplement[],
): Map<number, TmdbSeasonEpisodeSupplement> {
  const byEpisode = new Map<number, TmdbSeasonEpisodeSupplement>();
  for (const ep of tmdbEpisodes) {
    if (typeof ep?.episode_number === "number" && ep.episode_number >= 1) {
      byEpisode.set(ep.episode_number, ep);
    }
  }
  if (byEpisode.size === 0 || addonEpisodes.length === 0) return new Map();

  let overlapCount = 0;
  let datedComparisons = 0;
  let datedMatches = 0;
  for (const ep of addonEpisodes) {
    const tmdbEp = byEpisode.get(ep.episode);
    if (!tmdbEp) continue;
    overlapCount += 1;
    const addonDay = ep.released && ISO_DATE_PREFIX.exec(ep.released.trim())?.[1];
    const tmdbDay = tmdbEp.air_date && ISO_DATE_PREFIX.exec(tmdbEp.air_date.trim())?.[1];
    if (addonDay && tmdbDay) {
      datedComparisons += 1;
      const diff = Math.abs(Date.parse(`${addonDay}T00:00:00Z`) - Date.parse(`${tmdbDay}T00:00:00Z`));
      if (Number.isFinite(diff) && diff <= 7 * 24 * 3600_000) {
        datedMatches += 1;
      }
    }
  }

  if (overlapCount === 0) return new Map();
  if (datedComparisons > 0 && datedMatches === 0) return new Map();
  return byEpisode;
}

/** Parse a positive numeric TMDB ID from raw numbers or prefixed Stremio IDs (e.g. tmdb:300523). */
export function parseDirectTmdbId(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  }
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  const match = /^(?:(?:tmdb|tv|series|movie):)?([1-9]\d*)$/i.exec(trimmed);
  if (!match) return undefined;
  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function normalizeArtworkFingerprint(value: string | null | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  let path = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      path = new URL(trimmed).pathname;
    } catch {
      return trimmed;
    }
  }
  const tmdbFile = /^\/t\/p\/[^/]+(\/[^?#]+)$/i.exec(path);
  return (tmdbFile ? tmdbFile[1] : path).toLowerCase();
}

/**
 * Identify season thumbnails that are repeated show backdrops/posters (common on AIOMetadata
 * Indian OTT catalogs) so aligned TMDB per-episode stills can replace them automatically.
 */
export function findReplaceableAddonThumbnailSet(
  episodes: readonly AddonEpisode[],
  artworkHints: readonly (string | null | undefined)[] = [],
): Set<string> {
  const hintFingerprints = new Set(
    artworkHints.map(normalizeArtworkFingerprint).filter((entry): entry is string => Boolean(entry)),
  );
  const urlCounts = new Map<string, number>();
  for (const ep of episodes) {
    if (!ep.thumbnail) continue;
    urlCounts.set(ep.thumbnail, (urlCounts.get(ep.thumbnail) ?? 0) + 1);
  }
  const replaceable = new Set<string>();
  for (const ep of episodes) {
    if (!ep.thumbnail) continue;
    const count = urlCounts.get(ep.thumbnail) ?? 0;
    const fingerprint = normalizeArtworkFingerprint(ep.thumbnail);
    const matchesShowArt = Boolean(fingerprint && hintFingerprints.has(fingerprint) && count >= 2);
    if (count >= 3 || matchesShowArt) {
      replaceable.add(ep.thumbnail);
    }
  }
  return replaceable;
}

/** Verify installed add-on episodes align with a TMDB season before filling missing stills/overviews. */
export function buildAlignedAddonEpisodeMap(
  tmdbEpisodes: readonly TmdbSeasonEpisodeSupplement[],
  addonEpisodes: readonly AddonEpisode[],
): Map<number, AddonEpisode> {
  const byEpisode = new Map<number, AddonEpisode>();
  for (const ep of addonEpisodes) {
    if (typeof ep?.episode === "number" && ep.episode >= 1) {
      byEpisode.set(ep.episode, ep);
    }
  }
  if (byEpisode.size === 0 || tmdbEpisodes.length === 0) return new Map();

  let overlapCount = 0;
  let datedComparisons = 0;
  let datedMatches = 0;
  for (const tmdbEp of tmdbEpisodes) {
    const addonEp = byEpisode.get(tmdbEp.episode_number);
    if (!addonEp) continue;
    overlapCount += 1;
    const tmdbDay = tmdbEp.air_date && ISO_DATE_PREFIX.exec(tmdbEp.air_date.trim())?.[1];
    const addonDay = addonEp.released && ISO_DATE_PREFIX.exec(addonEp.released.trim())?.[1];
    if (tmdbDay && addonDay) {
      datedComparisons += 1;
      const diff = Math.abs(Date.parse(`${tmdbDay}T00:00:00Z`) - Date.parse(`${addonDay}T00:00:00Z`));
      if (Number.isFinite(diff) && diff <= 7 * 24 * 3600_000) {
        datedMatches += 1;
      }
    }
  }

  if (overlapCount === 0) return new Map();
  if (datedComparisons > 0 && datedMatches === 0) return new Map();
  return byEpisode;
}

export interface EpisodeStillSupplementCandidate {
  episode: number;
  season?: number;
  airDate?: string;
  image: string;
}

/**
 * Strictly align external anime episode stills (e.g. AniZip / Kitsu) against displayed episodes.
 * Requires air-date alignment (<= 7 days) when dates exist, rejects misaligned seasons/sources,
 * and filters individual mismatched episodes so wrong screenshots are never attached.
 */
export function buildStrictEpisodeStillSupplementMap(
  targetEpisodes: ReadonlyArray<{
    episode_number: number;
    season_number?: number;
    air_date?: string | null;
  }>,
  candidates: readonly EpisodeStillSupplementCandidate[],
  targetSeason?: number,
): Map<number, string> {
  if (!targetEpisodes.length || !candidates.length) return new Map();

  const targetByEp = new Map<number, { airDay?: string }>();
  for (const ep of targetEpisodes) {
    if (typeof ep?.episode_number === "number" && ep.episode_number >= 1) {
      const airDay = ep.air_date && ISO_DATE_PREFIX.exec(ep.air_date.trim())?.[1];
      targetByEp.set(ep.episode_number, { airDay: airDay || undefined });
    }
  }
  if (!targetByEp.size) return new Map();

  const validCandidates: Array<{ episode: number; airDay?: string; url: string }> = [];
  let datedComparisons = 0;
  let datedMatches = 0;

  for (const cand of candidates) {
    if (typeof cand?.episode !== "number" || cand.episode < 1) continue;
    if (cand.season !== undefined && targetSeason !== undefined && cand.season !== targetSeason) continue;
    const sanitized = sanitizeEpisodeThumbnail(cand.image);
    if (!sanitized || !sanitized.startsWith("https://")) continue;

    const target = targetByEp.get(cand.episode);
    if (!target) continue;

    const candDay = cand.airDate && ISO_DATE_PREFIX.exec(cand.airDate.trim())?.[1];
    if (target.airDay && candDay) {
      datedComparisons += 1;
      const diff = Math.abs(Date.parse(`${target.airDay}T00:00:00Z`) - Date.parse(`${candDay}T00:00:00Z`));
      if (!Number.isFinite(diff) || diff > 7 * 24 * 3600_000) {
        continue;
      }
      datedMatches += 1;
    }
    validCandidates.push({ episode: cand.episode, airDay: candDay || undefined, url: sanitized });
  }

  if (!validCandidates.length || datedMatches === 0) return new Map();
  if (datedComparisons > 0 && datedMatches === 0) return new Map();

  const out = new Map<number, string>();
  for (const item of validCandidates) {
    if (!out.has(item.episode)) out.set(item.episode, item.url);
  }
  return out;
}

/** Return true when an add-on episode title is only a generic placeholder (e.g. "Episode 2"). */
export function isGenericEpisodeTitle(title: string | undefined): boolean {
  return !title?.trim() || GENERIC_EPISODE_TITLE.test(title.trim());
}

export function currentLocalDate(now = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE").format(now);
}

export function isTimezoneTimestamp(value: string | null | undefined): boolean {
  return typeof value === "string" && NON_MIDNIGHT_TZ_TIMESTAMP.test(value.trim());
}

/** True when an air/release date string is valid and strictly in the future relative to `today`. */
export function isFutureReleaseDate(
  released: string | null | undefined,
  today = currentLocalDate(),
  now = Date.now(),
): boolean {
  if (typeof released !== "string") return false;
  const trimmed = released.trim();
  if (!trimmed) return false;
  if (NON_MIDNIGHT_TZ_TIMESTAMP.test(trimmed)) {
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) {
      const releaseDay = currentLocalDate(new Date(parsed));
      if (releaseDay !== today) return releaseDay > today;
      return today === currentLocalDate(new Date(now)) && parsed > now;
    }
  }
  const iso = ISO_DATE_PREFIX.exec(trimmed);
  if (iso) return iso[1] > today;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) && parsed > Date.parse(`${today}T23:59:59.999Z`);
}

function hasValidAirDate(released: string | null | undefined, today: string, now: number): boolean {
  if (typeof released !== "string") return false;
  const trimmed = released.trim();
  if (!trimmed) return false;
  if (ISO_DATE_PREFIX.test(trimmed)) return !isFutureReleaseDate(trimmed, today, now);
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) && !isFutureReleaseDate(trimmed, today, now);
}

function isUnannouncedEpisodeTitle(title: string | undefined): boolean {
  const trimmed = (title ?? "").trim();
  return !trimmed || GENERIC_EPISODE_TITLE.test(trimmed) || TBA_EPISODE_TITLE.test(trimmed);
}

/**
 * Filter out future-dated episodes, undated TBA entries, and trailing undated
 * generic placeholder slots (e.g. Ep 1181-1410 after the latest aired episode).
 */
export function filterAiredEpisodeEntries<T extends { season: number; episode: number; title?: string; released?: string | null }>(
  episodes: readonly T[],
  today = currentLocalDate(),
  now = Date.now(),
): Array<T & { unavailable?: boolean }> {
  let latestAired: { season: number; episode: number; releasedMs: number | null } | null = null;
  for (const ep of episodes) {
    if (ep.season < 1 || !hasValidAirDate(ep.released, today, now)) continue;
    if (!latestAired || ep.season > latestAired.season || (ep.season === latestAired.season && ep.episode > latestAired.episode)) {
      const parsedMs = typeof ep.released === "string" ? Date.parse(ep.released.trim()) : NaN;
      latestAired = { season: ep.season, episode: ep.episode, releasedMs: Number.isFinite(parsedMs) ? parsedMs : null };
    }
  }
  const todayEndMs = /^\d{4}-\d{2}-\d{2}$/.test(today) ? Date.parse(`${today}T23:59:59Z`) : now;
  const referenceNowMs = Number.isFinite(todayEndMs) ? todayEndMs : now;
  const latestIsRecent = latestAired?.releasedMs != null && latestAired.releasedMs >= referenceNowMs - 365 * 86_400_000;
  let trailingUndatedGenericCount = 0;
  if (latestAired) {
    for (const ep of episodes) {
      const afterLatest =
        ep.season >= 1 &&
        (ep.season > latestAired.season || (ep.season === latestAired.season && ep.episode > latestAired.episode));
      if (!afterLatest) continue;
      if (isFutureReleaseDate(ep.released, today, now) || TBA_EPISODE_TITLE.test((ep.title ?? "").trim())) {
        trailingUndatedGenericCount = 2;
        break;
      }
      if (!hasValidAirDate(ep.released, today, now) && isUnannouncedEpisodeTitle(ep.title)) {
        trailingUndatedGenericCount++;
        if (trailingUndatedGenericCount >= 2) break;
      }
    }
  }
  const allowUndatedGenericAfterLatest = latestIsRecent || trailingUndatedGenericCount >= 2;

  let upcomingSlotTaken = false;
  const result: Array<T & { unavailable?: boolean }> = [];
  for (const ep of episodes) {
    const trimmedTitle = (ep.title ?? "").trim();
    const afterLatest = Boolean(
      latestAired &&
      ep.season >= 1 &&
      (ep.season > latestAired.season || (ep.season === latestAired.season && ep.episode > latestAired.episode)),
    );
    const futureDated = isFutureReleaseDate(ep.released, today, now);
    const isWithheld =
      futureDated ||
      (!hasValidAirDate(ep.released, today, now) &&
        (TBA_EPISODE_TITLE.test(trimmedTitle) ||
          (allowUndatedGenericAfterLatest && afterLatest && isUnannouncedEpisodeTitle(trimmedTitle))));

    if (isWithheld) {
      const canShowUpcomingSlot = ep.season >= 1 && (afterLatest || (latestAired === null && futureDated));
      if (canShowUpcomingSlot && !upcomingSlotTaken) {
        upcomingSlotTaken = true;
        result.push({ ...ep, unavailable: true });
      }
      continue;
    }
    result.push(ep);
  }
  return result;
}

export interface TmdbSeasonOption {
  season_number: number;
  episode_count?: number;
  air_date?: string | null;
}

/**
 * Append TMDB seasons beyond the add-on's highest season when Season 1 aligns cleanly
 * (e.g. add-on stopped at Season 6 while TMDB has aired Seasons 7-8 or announced Season 2).
 */
export function appendMissingTmdbSeasons(
  addonSeasonNumbers: readonly number[],
  tmdbSeasons: readonly TmdbSeasonOption[] | undefined,
  allowExtraSeasons: boolean,
): number[] {
  if (!allowExtraSeasons || !tmdbSeasons?.length) return [];
  const maxAddonRegular = Math.max(0, ...addonSeasonNumbers.filter((s) => s > 0));
  if (maxAddonRegular === 0) return [];
  const existing = new Set(addonSeasonNumbers);
  return tmdbSeasons
    .filter((s) =>
      s.season_number > maxAddonRegular &&
      !existing.has(s.season_number) &&
      ((s.episode_count ?? 0) > 0 || Boolean(s.air_date)),
    )
    .map((s) => s.season_number)
    .sort((a, b) => a - b);
}

export function normalizeAddonEpisodes(videos: unknown, today = currentLocalDate()): AddonEpisode[] {
  if (!Array.isArray(videos)) return [];
  const result = new Map<string, AddonEpisode>();
  const ids = new Set<string>();
  for (const video of videos) {
    if (!video || typeof video.id !== "string" || !video.id || ids.has(video.id)) continue;
    const season = typeof video.season === "number" ? video.season : Number(video.season ?? 1);
    const episode = typeof video.episode === "number" ? video.episode : Number(video.episode);
    if (!Number.isSafeInteger(season) || season < 0 || !Number.isSafeInteger(episode) || episode < 1) continue;
    const key = `${season}:${episode}`;
    if (!result.has(key)) {
      ids.add(video.id);
      result.set(key, {
        id: video.id, season, episode,
        title: typeof video.title === "string" && video.title ? video.title : `Episode ${episode}`,
        overview: typeof video.overview === "string" ? video.overview : undefined,
        runtime: runtimeMinutes(video.runtime),
        thumbnail: sanitizeEpisodeThumbnail(video.thumbnail),
        released: typeof video.released === "string" ? video.released : undefined,
      });
    }
  }
  const sorted = [...result.values()].sort((a, b) => a.season - b.season || a.episode - b.episode);
  return filterAiredEpisodeEntries(sorted, today);
}

export interface TmdbEpisodeGroupSummary {
  id: string;
  name: string;
  type: number;
  group_count: number;
  episode_count: number;
}

export interface TmdbEpisodeGroupMember {
  season_number: number;
  episode_number: number;
  order?: number;
}

export interface TmdbEpisodeGroupBucket {
  id: string;
  name: string;
  order: number;
  episodes: TmdbEpisodeGroupMember[];
}

export interface TmdbEpisodeGroupDetail {
  id: string;
  name: string;
  type: number;
  groups: TmdbEpisodeGroupBucket[];
}

export interface EpisodeArcOption {
  key: string;
  label: string;
  season: number;
  episodes: AddonEpisode[];
}

const EXCLUDED_EPISODE_GROUP = /^(?:spanish|french|italian|german|chinese|japanese|portuguese|russian|korean)\b|\b(?:openings|rebuild|ka[iï]|dvd|blu-?ray|no[\s-]*filler|filler[\s-]*(?:free|less)|manga\s+(?:only|canon|based|story)|re[\s-]?cut|compilation|travel\s+arc|main\s+storyline)\b/i;
const NON_LATIN_SCRIPT = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0400-\u04ff]/;

/** Pick the best multi-part TMDB episode group (preferring full-coverage Story Arcs). */
export function selectPreferredEpisodeGroup(
  groups: readonly TmdbEpisodeGroupSummary[],
  regularEpisodeCount: number,
): TmdbEpisodeGroupSummary | null {
  const target = Math.max(regularEpisodeCount, 1);
  const minCoverage = Math.min(target, Math.max(10, Math.ceil(target * 0.5)));
  const candidates = groups.filter((group) =>
    group.group_count > 1 &&
    group.episode_count >= minCoverage &&
    !EXCLUDED_EPISODE_GROUP.test(group.name) &&
    !NON_LATIN_SCRIPT.test(group.name),
  );
  if (!candidates.length) return null;
  return [...candidates].sort((a, b) => {
    const aFull = a.episode_count >= target * 0.95 ? 1 : 0;
    const bFull = b.episode_count >= target * 0.95 ? 1 : 0;
    if (aFull !== bFull) return bFull - aFull;
    const aArc = a.type === 5 ? 1 : 0;
    const bArc = b.type === 5 ? 1 : 0;
    if (aArc !== bArc) return bArc - aArc;
    if (a.type === 5 && b.type === 5) {
      const aStory = /\barcs?\b/i.test(a.name) && !/\bofficial\b/i.test(a.name) ? 1 : 0;
      const bStory = /\barcs?\b/i.test(b.name) && !/\bofficial\b/i.test(b.name) ? 1 : 0;
      if (aStory !== bStory) return bStory - aStory;
    } else {
      const aStoryWord = /\bstory\s*arcs?\b/i.test(a.name) ? 1 : 0;
      const bStoryWord = /\bstory\s*arcs?\b/i.test(b.name) ? 1 : 0;
      if (aStoryWord !== bStoryWord) return bStoryWord - aStoryWord;
    }
    const aCoverage = Math.min(a.episode_count, target) / target;
    const bCoverage = Math.min(b.episode_count, target) / target;
    if (Math.abs(aCoverage - bCoverage) > 0.02) return bCoverage - aCoverage;
    return b.group_count - a.group_count;
  })[0] ?? null;
}

const ARC_YEAR_SUFFIX = /\s*\((?:19|20)\d{2}\)\s*$|\s+\b(?:tv)\b\s*$/i;

function normalizeArcLookupTitle(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(ARC_YEAR_SUFFIX, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function stripArcLookupTitle(title: string): string {
  return title.replace(ARC_YEAR_SUFFIX, "").replace(/\s*\([^)]*tv[^)]*\)\s*$/i, "").trim();
}

export interface ArcTmdbCandidate {
  id: number | string;
  name?: string;
  original_name?: string;
  first_air_date?: string;
}

/** Verify a TMDB TV candidate cleanly matches an unlinked single-season series before attaching Story Arcs. */
export function selectVerifiedArcTmdbCandidate(
  candidates: readonly ArcTmdbCandidate[],
  title: string,
  releaseInfo: string | undefined,
  episodes: readonly { season: number; episode: number; released?: string }[],
): number | undefined {
  const regular = episodes.filter((ep) => ep.season > 0);
  const regularSeasons = new Set(regular.map((ep) => ep.season));
  if (regularSeasons.size !== 1 || regular.length < 30) return undefined;

  const targetTitle = normalizeArcLookupTitle(title);
  if (!targetTitle) return undefined;

  const ep1 = regular.find((ep) => ep.episode === 1) ?? regular[0];
  const ep1Ms = ep1?.released && ISO_DATE_PREFIX.test(ep1.released.trim())
    ? Date.parse(`${ISO_DATE_PREFIX.exec(ep1.released.trim())![1]}T00:00:00Z`)
    : undefined;
  const startYearMatch = /^\s*(\d{4})/.exec(releaseInfo ?? "");
  const targetYear = ep1?.released && ISO_DATE_PREFIX.test(ep1.released.trim())
    ? Number(ep1.released.trim().slice(0, 4))
    : startYearMatch ? Number(startYearMatch[1]) : undefined;

  for (const candidate of candidates) {
    const id = Number(candidate.id);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const names = [candidate.name, candidate.original_name]
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .map(normalizeArcLookupTitle);
    if (!names.some((name) => name === targetTitle)) continue;

    const airDate = candidate.first_air_date?.trim();
    if (!airDate || !ISO_DATE_PREFIX.test(airDate)) continue;
    const airDay = ISO_DATE_PREFIX.exec(airDate)![1];
    if (ep1Ms !== undefined && Number.isFinite(ep1Ms)) {
      const candMs = Date.parse(`${airDay}T00:00:00Z`);
      if (Number.isFinite(candMs) && Math.abs(candMs - ep1Ms) <= 7 * 24 * 3600_000) return id;
      continue;
    }
    if (targetYear !== undefined && Number(airDay.slice(0, 4)) === targetYear) {
      return id;
    }
  }
  return undefined;
}

function formatEpisodeRangeLabel(name: string, episodes: readonly AddonEpisode[]): string {
  const first = episodes[0]?.episode;
  const last = episodes[episodes.length - 1]?.episode;
  if (first == null || last == null) return name;
  return first === last ? `${name} (Ep ${first})` : `${name} (Ep ${first}–${last})`;
}

/** Group single-season add-on episodes into TMDB story arcs while keeping real episode IDs/numbers. */
export function buildAddonArcOptions(
  episodes: readonly AddonEpisode[],
  groupDetail: TmdbEpisodeGroupDetail,
): EpisodeArcOption[] {
  const specials = episodes.filter((ep) => ep.season === 0);
  const regular = episodes.filter((ep) => ep.season > 0);
  const regularSeasons = [...new Set(regular.map((ep) => ep.season))];
  if (regularSeasons.length !== 1 || regular.length === 0) return [];
  const mainSeason = regularSeasons[0];
  const byEpisodeNumber = new Map(regular.map((ep) => [ep.episode, ep]));

  const regularMembers = groupDetail.groups
    .flatMap((bucket) => bucket.episodes.filter((member) => member.season_number > 0));
  const uniqueMemberNumbers = new Set(regularMembers.map((member) => member.episode_number));
  const directHits = [...uniqueMemberNumbers].filter((num) => byEpisodeNumber.has(num)).length;
  const useDirectNumbers = uniqueMemberNumbers.size === regularMembers.length && directHits >= Math.min(regular.length, uniqueMemberNumbers.size) * 0.5;

  const sequentialMap = new Map<string, AddonEpisode>();
  if (!useDirectNumbers) {
    const orderedKeys = [...new Set(
      [...regularMembers]
        .sort((a, b) => a.season_number - b.season_number || a.episode_number - b.episode_number)
        .map((member) => `${member.season_number}:${member.episode_number}`),
    )];
    orderedKeys.forEach((key, index) => {
      const target = regular[index];
      if (target) sequentialMap.set(key, target);
    });
  }

  const assigned = new Set<number>();
  const arcOptions: EpisodeArcOption[] = [];
  const sortedBuckets = [...groupDetail.groups].sort((a, b) => a.order - b.order);
  for (const bucket of sortedBuckets) {
    const matched = new Map<number, AddonEpisode>();
    for (const member of bucket.episodes) {
      if (member.season_number < 1) continue;
      const ep = useDirectNumbers
        ? byEpisodeNumber.get(member.episode_number)
        : sequentialMap.get(`${member.season_number}:${member.episode_number}`);
      if (ep && !assigned.has(ep.episode)) {
        matched.set(ep.episode, ep);
        assigned.add(ep.episode);
      }
    }
    if (!matched.size) continue;
    const bucketEpisodes = [...matched.values()].sort((a, b) => a.episode - b.episode);
    const labelName = bucket.name.trim() || `Arc ${arcOptions.length + 1}`;
    arcOptions.push({
      key: `arc:${bucket.id || arcOptions.length}`,
      label: formatEpisodeRangeLabel(labelName, bucketEpisodes),
      season: mainSeason,
      episodes: bucketEpisodes,
    });
  }

  if (arcOptions.length < 2 || assigned.size < Math.min(regular.length, Math.ceil(regular.length * 0.5))) {
    return [];
  }

  const uncovered = regular.filter((ep) => !assigned.has(ep.episode));
  if (uncovered.length && uncovered.some((ep) => !ep.unavailable)) {
    const maxAssigned = Math.max(...assigned);
    const trailing = uncovered.every((ep) => ep.episode > maxAssigned);
    arcOptions.push({
      key: `arc:uncovered`,
      label: formatEpisodeRangeLabel(trailing ? "Latest Episodes" : "Other Episodes", uncovered),
      season: mainSeason,
      episodes: uncovered,
    });
  } else if (uncovered.length && arcOptions.length) {
    const lastBucket = arcOptions[arcOptions.length - 1];
    const combined = [...lastBucket.episodes, ...uncovered].sort((a, b) => a.episode - b.episode);
    arcOptions[arcOptions.length - 1] = {
      ...lastBucket,
      episodes: combined,
    };
  }

  const options: EpisodeArcOption[] = [
    {
      key: `season:${mainSeason}:all`,
      label: formatEpisodeRangeLabel("All Episodes", regular),
      season: mainSeason,
      episodes: regular,
    },
    ...arcOptions,
  ];
  if (specials.length) {
    options.push({
      key: "season:0",
      label: "Specials",
      season: 0,
      episodes: specials,
    });
  }
  return options;
}

export function nextAddonEpisode(episodes: AddonEpisode[], season: number, episode: number): NextEpisodeMeta | null {
  const current = episodes.findIndex((item) => item.season === season && item.episode === episode);
  const next = current < 0 ? null : episodes[current + 1];
  if (!next) return null;
  const airTime = next.released ? Date.parse(next.released) : null;
  return { ...next, thumbnail: metadataImage(next.thumbnail, "") ?? null, overview: next.overview ?? null,
    airDate: next.released ?? null, hasAired: !next.unavailable && (airTime === null || (Number.isFinite(airTime) && airTime <= Date.now())) };
}

export interface AddonMetaManifest {
  resources?: unknown[];
  types?: unknown[];
  idPrefixes?: unknown[];
}

function stringList(value: unknown, nonEmpty = false): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string" && (!nonEmpty || item.length > 0));
}

/** True when the add-on manifest supports the Stremio `meta` resource for this type and ID. */
export function supportsAddonMeta(
  manifest: AddonMetaManifest | null | undefined,
  type: string,
  id: string,
): boolean {
  if (!manifest || !Array.isArray(manifest.resources)) return true;
  const topTypes = stringList(manifest.types);
  const topPrefixes = stringList(manifest.idPrefixes, true);
  return manifest.resources.some((resource) => {
    if (resource === "meta") {
      return (!topTypes || topTypes.includes(type))
        && (!topPrefixes?.length || topPrefixes.some((prefix) => id.startsWith(prefix)));
    }
    if (typeof resource !== "object" || resource === null || (resource as { name?: unknown }).name !== "meta") {
      return false;
    }
    const descriptor = resource as { types?: unknown; idPrefixes?: unknown };
    const types = stringList(descriptor.types) ?? topTypes;
    const prefixes = stringList(descriptor.idPrefixes, true) ?? topPrefixes;
    return (!types || types.includes(type))
      && (!prefixes?.length || prefixes.some((prefix) => id.startsWith(prefix)));
  });
}

const STANDARD_ADDON_ID = /^(?:(?:imdb:)?tt\d+|(?:tmdb|movie|series|tvdb|kitsu|mal|anilist|trakt|simkl):\d+)$/i;

/** Validate an add-on `/meta/` object, allowing omitted IDs and cross-provider ID mappings. */
export function readAddonMetaPayload<T extends Record<string, unknown>>(data: unknown, previewId: string): T | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const meta = data as Record<string, unknown>;
  if (Object.keys(meta).length === 0) return null;
  const metaId = typeof meta.id === "string" ? meta.id.trim() : "";
  if (!metaId || metaId === previewId) return data as T;
  const ids = meta.ids && typeof meta.ids === "object" && !Array.isArray(meta.ids)
    ? meta.ids as Record<string, unknown>
    : undefined;
  if (meta.imdbId === previewId || meta.imdb_id === previewId || ids?.imdb === previewId) return data as T;
  const previewTmdb = /^(?:tmdb|movie|series):(\d+)$/i.exec(previewId)?.[1];
  if (previewTmdb && (String(meta.tmdbId ?? "") === previewTmdb || String(ids?.tmdb ?? "") === previewTmdb)) {
    return data as T;
  }
  return STANDARD_ADDON_ID.test(metaId) ? data as T : null;
}

/** True when series episode lists should come from the add-on rather than TMDB. */
export function shouldUseAddonEpisodes(
  addon: { tmdbId?: number; metaSupported?: boolean } | null | undefined,
  enrichAddonEpisodes: boolean,
): boolean {
  return Boolean(addon && ((addon.metaSupported !== false && !enrichAddonEpisodes) || !addon.tmdbId));
}

export function isAddonDetailUnavailable(options: {
  metaSupported: boolean;
  hasDetails: boolean;
  hasOfficialTmdb: boolean;
  isSeries: boolean;
  useAddonEpisodes: boolean;
}): boolean {
  if (options.hasDetails || !options.metaSupported) return false;
  if (!options.hasOfficialTmdb) return true;
  return options.isSeries && options.useAddonEpisodes;
}

export interface FormattedOverviewDisplay {
  subtitleCue?: string;
  nextAiring?: string;
  body: string;
}

/**
 * Normalizes leading Title / [Next Airing] add-on headers for Nuvio Web detail views:
 * strips bold or ASCII Title prefixes that duplicate the visible heading, lifts [Next Airing: ...]
 * into its own status badge string, and preserves remaining synopsis lines cleanly.
 */
export function formatOverviewForDisplay(overview: string, visibleTitle: string): FormattedOverviewDisplay {
  let remaining = overview.trimStart();
  if (!remaining) return { body: "" };

  const foldForCompare = (value: string) =>
    value.normalize("NFKD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

  let subtitleCue: string | undefined;
  const firstBreak = /\r?\n/.exec(remaining);
  const firstLine = firstBreak ? remaining.slice(0, firstBreak.index).trim() : remaining.trim();
  const unwrapped = firstLine.startsWith("[") && firstLine.endsWith("]")
    ? firstLine.slice(1, -1).trim()
    : firstLine;
  const normalizedTitleMatch = /^Title:\s*(.+)$/i.exec(unwrapped.normalize("NFKD"));
  if (normalizedTitleMatch) {
    const extracted = normalizedTitleMatch[1].trim().normalize("NFC");
    if (foldForCompare(extracted) !== foldForCompare(visibleTitle)) {
      subtitleCue = extracted;
    }
    remaining = firstBreak ? remaining.slice(firstBreak.index + firstBreak[0].length).replace(/^(?:[ \t]*\r?\n)+|^[ \t]+/, "") : "";
  }

  let nextAiring: string | undefined;
  const airingPattern = /\[Next Airing:\s*([^\r\n\]]+)\]/i;
  const airingMatch = airingPattern.exec(remaining);
  if (airingMatch) {
    nextAiring = airingMatch[1].trim();
    const lines = remaining.split(/\r?\n/);
    const kept: string[] = [];
    for (const line of lines) {
      const cleaned = line
        .replace(/([ \t]*)\[Next Airing:[^\r\n\]]*\]([ \t]*)/gi, (full, pre, post, offset, src) =>
          offset > 0 && offset + full.length < src.length && (pre || post) ? " " : "")
        .replace(/[ \t]+$/, "");
      if (!cleaned.trim() && (kept.length === 0 || !kept[kept.length - 1].trim())) {
        continue;
      }
      if (cleaned.trim() || kept.length > 0) {
        kept.push(cleaned);
      }
    }
    remaining = kept.join("\n").trim();
  }

  return {
    ...(subtitleCue ? { subtitleCue } : {}),
    ...(nextAiring ? { nextAiring } : {}),
    body: remaining,
  };
}

export interface PlayerSeasonEpisodeEntry {
  episode_number: number;
  name?: string;
  still_path?: string | null;
  overview?: string | null;
  air_date?: string | null;
}

export interface PlayerTvDetailsSummary {
  number_of_seasons?: number;
  seasons?: readonly TmdbSeasonOption[];
}

export function isAnimeSeriesMeta(metadata?: Partial<TMDBMovie> | null): boolean {
  if (!metadata) return false;
  const rawId = metadata.id != null ? String(metadata.id) : "";
  const isJapAnimation = Array.isArray(metadata.genre_ids) && metadata.genre_ids.includes(16) && metadata.original_language === "ja";
  return Boolean(
    /^(?:kitsu|mal|anilist):/i.test(rawId)
    || isJapAnimation
    || /^anime/i.test(metadata.addon?.source?.type ?? "")
    || metadata.genre_names?.some((genre) => /^anime$/i.test(genre)),
  );
}

export function isSeriesYearAligned(
  metadata: Partial<TMDBMovie> | null | undefined,
  addonEpisodes: readonly AddonEpisode[] | undefined,
  tmdbSeasons: readonly TmdbSeasonOption[] | undefined,
): boolean {
  if (!addonEpisodes?.length || !tmdbSeasons?.length) return false;
  const tmdbS1 = tmdbSeasons.find((season) => season.season_number === 1);
  const addonS1Ep1 = addonEpisodes.find((ep) => ep.season === 1 && ep.episode === 1);
  const seriesDate = metadata?.first_air_date || metadata?.release_date || "";
  const addonS1Year = /^\d{4}/.exec(addonS1Ep1?.released ?? seriesDate)?.[0];
  const tmdbS1Year = /^\d{4}/.exec(tmdbS1?.air_date ?? "")?.[0];
  return !addonS1Year || !tmdbS1Year || Math.abs(Number(addonS1Year) - Number(tmdbS1Year)) <= 1;
}

/**
 * Resolve TMDB seasons strictly beyond the add-on's known seasons when an ongoing
 * non-anime series lags on TVDB/AIOMetadata (mirroring MovieModal alignment rules).
 */
export function getExtraPlayerTmdbSeasons(
  metadata: Partial<TMDBMovie> | null | undefined,
  addonEpisodes: readonly AddonEpisode[] | undefined,
  tmdbSeasons: readonly TmdbSeasonOption[] | undefined,
): number[] {
  if (!addonEpisodes?.length || !tmdbSeasons?.length || isAnimeSeriesMeta(metadata)) {
    return [];
  }
  const addonSeasons = [...new Set(addonEpisodes.map((item) => item.season))];
  const aligned = isSeriesYearAligned(metadata, addonEpisodes, tmdbSeasons);
  return appendMissingTmdbSeasons(addonSeasons, tmdbSeasons, aligned);
}

/**
 * Append newly aired/upcoming TMDB episodes strictly beyond the add-on's highest
 * episode in its final regular season when TVDB/add-on metadata lags mid-season.
 */
export function collectTrailingTmdbSeasonEpisodes<
  T extends { episode_number: number; name?: string; still_path?: string | null; overview?: string | null; air_date?: string | null },
>(
  addonSeasonEpisodes: readonly AddonEpisode[],
  tmdbSeasonEpisodes: readonly T[] | undefined,
  seasonNumber: number,
  aligned: boolean,
  isMaxAddonRegularSeason: boolean,
): Array<T & { season: number; episode: number; title: string; released?: string | null; unavailable?: boolean }> {
  if (!aligned || !isMaxAddonRegularSeason || !addonSeasonEpisodes.length || !tmdbSeasonEpisodes?.length) {
    return [];
  }
  if (tmdbSeasonEpisodes.length <= addonSeasonEpisodes.length) return [];
  const alignedMap = buildAlignedTmdbEpisodeMap(addonSeasonEpisodes, tmdbSeasonEpisodes);
  if (alignedMap.size === 0) return [];
  const maxAddonEp = Math.max(0, ...addonSeasonEpisodes.map((ep) => ep.episode));
  const trailing = tmdbSeasonEpisodes.filter((ep) => ep.episode_number > maxAddonEp);
  if (!trailing.length) return [];
  return filterAiredEpisodeEntries(
    trailing.map((ep) => ({
      ...ep,
      season: seasonNumber,
      episode: ep.episode_number,
      title: ep.name?.trim() || `Episode ${ep.episode_number}`,
      released: ep.air_date,
    })),
  );
}

/**
 * Resolve the next episode for any video player, falling back cleanly to TMDB when
 * an aligned non-anime series continues on TMDB past the add-on's last episode or season.
 */
export async function resolvePlayerNextEpisode(options: {
  metadata?: Partial<TMDBMovie> | null;
  addonEpisodes?: readonly AddonEpisode[];
  resolvedTmdbId: number | null;
  season: number;
  episode: number;
  fetchTvDetails: (tmdbId: number) => Promise<PlayerTvDetailsSummary | null | undefined>;
  fetchNextEpisode: (tmdbId: number, season: number, episode: number) => Promise<NextEpisodeMeta | null>;
}): Promise<NextEpisodeMeta | null> {
  const { metadata, addonEpisodes, resolvedTmdbId, season, episode, fetchTvDetails, fetchNextEpisode } = options;
  if (!addonEpisodes) {
    return resolvedTmdbId != null ? await fetchNextEpisode(resolvedTmdbId, season, episode) : null;
  }

  const addonNext = nextAddonEpisode([...addonEpisodes], season, episode);
  if (addonNext) return addonNext;
  if (resolvedTmdbId == null || isAnimeSeriesMeta(metadata)) return null;

  const tvDetails = await fetchTvDetails(resolvedTmdbId).catch(() => null);
  const aligned = isSeriesYearAligned(metadata, addonEpisodes, tvDetails?.seasons);
  if (!aligned) return null;

  const extraSeasons = getExtraPlayerTmdbSeasons(metadata, addonEpisodes, tvDetails?.seasons);
  const maxAddonRegular = Math.max(0, ...addonEpisodes.filter((ep) => ep.season > 0).map((ep) => ep.season));
  const maxAddonEpInSeason = Math.max(0, ...addonEpisodes.filter((ep) => ep.season === season).map((ep) => ep.episode));
  const tmdbSeasonCount = tvDetails?.seasons?.find((item) => item.season_number === season)?.episode_count ?? 0;
  const hasTrailingInCurrentSeason =
    season > 0 && season === maxAddonRegular && episode >= maxAddonEpInSeason && tmdbSeasonCount > maxAddonEpInSeason;

  if (!extraSeasons.includes(season) && !extraSeasons.includes(season + 1) && !hasTrailingInCurrentSeason) {
    return null;
  }
  return await fetchNextEpisode(resolvedTmdbId, season, episode);
}

/** Resolve total season count and any supplemental TMDB season numbers for the player drawer. */
export async function resolvePlayerSeasons(options: {
  metadata?: Partial<TMDBMovie> | null;
  addonEpisodes?: readonly AddonEpisode[];
  resolvedTmdbId: number | null;
  fetchTvDetails: (tmdbId: number) => Promise<PlayerTvDetailsSummary | null | undefined>;
}): Promise<{ totalSeasons: number | undefined; extraSeasons: number[] }> {
  const { metadata, addonEpisodes, resolvedTmdbId, fetchTvDetails } = options;
  if (!addonEpisodes) {
    if (resolvedTmdbId == null) return { totalSeasons: undefined, extraSeasons: [] };
    const tvDetails = await fetchTvDetails(resolvedTmdbId).catch(() => null);
    return { totalSeasons: tvDetails?.number_of_seasons, extraSeasons: [] };
  }

  const addonSeasonCount = new Set(addonEpisodes.filter((item) => !item.unavailable).map((item) => item.season)).size;
  if (resolvedTmdbId == null || isAnimeSeriesMeta(metadata)) {
    return { totalSeasons: addonSeasonCount || undefined, extraSeasons: [] };
  }

  const tvDetails = await fetchTvDetails(resolvedTmdbId).catch(() => null);
  const extraSeasons = getExtraPlayerTmdbSeasons(metadata, addonEpisodes, tvDetails?.seasons);
  const combinedCount = new Set([
    ...addonEpisodes.filter((item) => !item.unavailable).map((item) => item.season),
    ...extraSeasons,
  ]).size;
  return {
    totalSeasons: combinedCount || undefined,
    extraSeasons,
  };
}

/** Resolve playable episodes for a player season drawer, seamlessly supporting TMDB-appended seasons. */
export async function resolvePlayerSeasonEpisodes(options: {
  metadata?: Partial<TMDBMovie> | null;
  addonEpisodes?: readonly AddonEpisode[];
  resolvedTmdbId: number | null;
  seasonNum: number;
  fetchTvDetails: (tmdbId: number) => Promise<PlayerTvDetailsSummary | null | undefined>;
  fetchTvSeason: (tmdbId: number, seasonNumber: number) => Promise<{ episodes?: PlayerSeasonEpisodeEntry[] } | null | undefined>;
}): Promise<{ episodes: PlayerSeasonEpisodeEntry[] }> {
  const { metadata, addonEpisodes, resolvedTmdbId, seasonNum, fetchTvDetails, fetchTvSeason } = options;
  if (!addonEpisodes) {
    if (resolvedTmdbId == null) return { episodes: [] };
    const seasonData = await fetchTvSeason(resolvedTmdbId, seasonNum);
    return { episodes: seasonData?.episodes ?? [] };
  }

  const allAddonMatches = addonEpisodes.filter((item) => item.season === seasonNum);
  const addonMatches = allAddonMatches
    .filter((item) => !item.unavailable)
    .map((item) => ({
      episode_number: item.episode,
      name: item.title,
      still_path: item.thumbnail,
      overview: item.overview,
    }));
  if (resolvedTmdbId == null || isAnimeSeriesMeta(metadata)) {
    return { episodes: addonMatches };
  }

  const tvDetails = await fetchTvDetails(resolvedTmdbId).catch(() => null);
  const aligned = isSeriesYearAligned(metadata, addonEpisodes, tvDetails?.seasons);
  if (!aligned) return { episodes: addonMatches };

  const maxAddonRegular = Math.max(0, ...addonEpisodes.filter((ep) => ep.season > 0).map((ep) => ep.season));
  const tmdbSeasonCount = tvDetails?.seasons?.find((item) => item.season_number === seasonNum)?.episode_count ?? 0;
  const hasTrailingInAddonSeason =
    addonMatches.length > 0 && seasonNum === maxAddonRegular && tmdbSeasonCount > allAddonMatches.length;

  const extraSeasons = getExtraPlayerTmdbSeasons(metadata, addonEpisodes, tvDetails?.seasons);
  if (!hasTrailingInAddonSeason && (addonMatches.length > 0 || !extraSeasons.includes(seasonNum))) {
    return { episodes: addonMatches };
  }

  const seasonData = await fetchTvSeason(resolvedTmdbId, seasonNum);
  const rawEpisodes = Array.isArray(seasonData?.episodes) ? seasonData.episodes : [];
  if (hasTrailingInAddonSeason) {
    const trailing = collectTrailingTmdbSeasonEpisodes(allAddonMatches, rawEpisodes, seasonNum, aligned, true);
    const trailingPlayable = trailing
      .filter((ep) => !ep.unavailable)
      .map((ep) => ({
        episode_number: ep.episode_number,
        name: ep.title,
        still_path: ep.still_path,
        overview: ep.overview,
      }));
    return { episodes: [...addonMatches, ...trailingPlayable] };
  }
  const filtered = filterAiredEpisodeEntries(
    rawEpisodes.map((ep) => ({
      ...ep,
      season: seasonNum,
      episode: ep.episode_number,
      title: ep.name,
      released: ep.air_date,
    })),
  );
  return { episodes: filtered.filter((ep) => !ep.unavailable) };
}

/**
 * Compute the effect key for player Next-Episode lookups so settling an async
 * TMDB ID re-evaluates boundary episodes instead of being skipped as a duplicate fetch.
 */
export function getPlayerNextEpisodeKey(options: {
  movieId?: string | null;
  hasAddonEpisodes: boolean;
  resolvedTmdbId: number | null;
  mediaType?: string | null;
  season?: string | null;
  episode?: string | null;
}): string {
  const { movieId, hasAddonEpisodes, resolvedTmdbId, mediaType, season, episode } = options;
  const hasIdentity = resolvedTmdbId !== null || hasAddonEpisodes;
  const isSeries = mediaType === "series" || mediaType === "tv" || Boolean(season);
  if (!movieId || !hasIdentity || !isSeries || !season || !episode) return "";
  const scope = hasAddonEpisodes ? `addon:${resolvedTmdbId ?? "pending"}` : String(resolvedTmdbId);
  return `${movieId}:${scope}:${season}:${episode}`;
}

/**
 * Resolve a safe non-anime external ID for in-player TMDB lookup when an add-on
 * title payload opened without a pre-attached `addon.tmdbId`.
 */
export function getAddonPlayerTmdbLookupId(
  metadata: Partial<TMDBMovie> | null | undefined,
  movieId: string | null | undefined,
): string | null {
  if (!metadata || isAnimeSeriesMeta(metadata)) return null;
  if (typeof metadata.imdb_id === "string" && /^tt\d+$/i.test(metadata.imdb_id.trim())) {
    return metadata.imdb_id.trim();
  }
  const raw = movieId?.trim() ?? "";
  if (/^(?:tt\d+|(?:tmdb|movie|series|tvdb):\d+)$/i.test(raw)) return raw;
  return /^\d+$/.test(raw) ? `tmdb:${raw}` : null;
}
