import { currentLocalDate, isFutureReleaseDate, runtimeMinutes } from "./addonEpisodeState";

interface CastMember {
  name: string;
  character?: string;
  portrait?: string;
}

export interface TitleDetails {
  runtime?: number;
  latestEpisodeRuntime?: boolean;
  certification?: string;
  certificationCountry?: string;
  status?: string;
  releaseInfo?: string;
  released?: string;
  inProduction?: boolean;
  hasNextEpisodeToAir?: boolean;
  nextEpisodeToAir?: {
    season?: number;
    episode?: number;
    airDate?: string;
  };
  cast: CastMember[];
}

export type TitleReleaseStatusKind = "released" | "completed" | "ongoing" | "not_released";

export interface TitleReleaseStatus {
  kind: TitleReleaseStatusKind;
  label: "Released" | "Completed" | "Ongoing" | "Not Released";
}

export interface ResolveTitleReleaseStatusInput {
  isSeries: boolean;
  date?: string;
  details?: TitleDetails;
  nextAiring?: string;
  episodes?: ReadonlyArray<{ season: number; episode: number; released?: string; unavailable?: boolean }>;
  awaitingTmdbDetails?: boolean;
  today?: string;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function label(value: unknown) {
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

function readRuntime(value: unknown) {
  const minutes = Math.round(runtimeMinutes(value) ?? 0);
  return Number.isSafeInteger(minutes) && minutes > 0 ? minutes : undefined;
}

export function certificationLabel(value: unknown) {
  const text = label(value);
  return text && text.length <= 24 && !/^(?:n\/?a|unknown|not available|none|-)$/i.test(text) ? text : undefined;
}

function normalizeCast(value: unknown): CastMember[] {
  const cast = new Map<string, CastMember>();
  for (const entry of list(value)) {
    const person = object(entry);
    const name = label(typeof entry === "string" ? entry : person.name);
    if (!name) continue;
    const key = name.toLowerCase();
    const previous = cast.get(key);
    const photo = label(person.photo) ?? label(person.profile_path);
    const portrait = photo && /^(?:https:\/\/|http:\/\/|\/(?!\/))/i.test(photo) ? photo : undefined;
    cast.set(key, {
      name: previous?.name ?? name,
      character: previous?.character ?? label(person.character),
      portrait: previous?.portrait ?? portrait,
    });
  }
  return [...cast.values()];
}

function leadingYear(value?: string): number | undefined {
  const match = value ? /^(\d{4})/.exec(value.trim()) : null;
  return match ? Number(match[1]) : undefined;
}

function booleanFlag(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

export function readAddonTitleDetails(value: unknown): TitleDetails {
  const meta = object(value);
  const extras = object(meta.app_extras);
  const people = list(meta.people).filter((person) => object(person).role === "actor");
  const actors = list(meta.links).filter((link) => object(link).category === "actor");
  const releaseInfo = label(meta.releaseInfo) ?? (typeof meta.year === "number" && Number.isFinite(meta.year)
    ? String(meta.year)
    : label(meta.year));
  return {
    runtime: readRuntime(meta.runtime),
    certification: [meta.certificationLocal, extras.certificationLocal, meta.certification, extras.certification, meta.contentRating]
      .map(certificationLabel).find(Boolean),
    status: label(meta.status),
    releaseInfo,
    released: label(meta.released),
    inProduction: booleanFlag(meta.in_production) ?? booleanFlag(meta.inProduction),
    cast: normalizeCast([...list(extras.cast), ...people, ...list(meta.cast), ...actors]),
  };
}

export function readTmdbTitleDetails(value: unknown, type: "movie" | "tv"): TitleDetails {
  const data = object(value);
  const ratings = object(type === "movie" ? data.release_dates : data.content_ratings);
  const us = list(ratings.results).map(object).find((entry) => entry.iso_3166_1 === "US");
  const releases = list(us?.release_dates).map(object);
  const certification = type === "movie"
    ? certificationLabel(releases.find((release) => release.type === 3 && certificationLabel(release.certification))?.certification)
      ?? releases.map((release) => certificationLabel(release.certification)).find(Boolean)
    : certificationLabel(us?.rating);
  const runtime = type === "movie" ? readRuntime(data.runtime) : list(data.episode_run_time).map(readRuntime).find(Boolean);
  const latestEpisodeRuntime = type === "tv" && !runtime ? readRuntime(object(data.last_episode_to_air).runtime) : undefined;
  const nextEpisode = type === "tv" ? object(data.next_episode_to_air) : {};
  const nextEpisodeAirDate = type === "tv" ? label(nextEpisode.air_date) : undefined;
  const nextEpisodeNumber = type === "tv" && typeof nextEpisode.episode_number === "number" && Number.isFinite(nextEpisode.episode_number)
    ? nextEpisode.episode_number
    : undefined;
  const nextEpisodeSeason = type === "tv" && typeof nextEpisode.season_number === "number" && Number.isFinite(nextEpisode.season_number)
    ? nextEpisode.season_number
    : undefined;
  const hasNextEpisodeToAir = type === "tv"
    ? Boolean(nextEpisodeAirDate || nextEpisodeNumber !== undefined)
    : undefined;
  const nextEpisodeToAir = hasNextEpisodeToAir
    ? {
        season: nextEpisodeSeason,
        episode: nextEpisodeNumber,
        airDate: nextEpisodeAirDate,
      }
    : undefined;
  return {
    runtime: runtime ?? latestEpisodeRuntime,
    latestEpisodeRuntime: Boolean(latestEpisodeRuntime),
    certification,
    certificationCountry: certification ? "US" : undefined,
    status: label(data.status),
    released: label(type === "movie" ? data.release_date : data.first_air_date),
    inProduction: booleanFlag(data.in_production),
    hasNextEpisodeToAir,
    nextEpisodeToAir,
    cast: normalizeCast(object(data.credits).cast),
  };
}

export function mergeTitleDetails(primary?: TitleDetails, fallback?: TitleDetails): TitleDetails {
  const fallbackCast = fallback?.cast ?? [];
  const cast = primary?.cast.length ? primary.cast.map((person) => {
    const match = fallbackCast.find(({ name }) => name.toLowerCase() === person.name.toLowerCase());
    return {
      name: person.name,
      character: person.character ?? match?.character,
      portrait: person.portrait ?? match?.portrait,
    };
  }) : fallbackCast;
  const primaryYear = leadingYear(primary?.released ?? primary?.releaseInfo);
  const fallbackYear = leadingYear(fallback?.released ?? fallback?.releaseInfo);
  const scopedFallback = !primaryYear || !fallbackYear || primaryYear === fallbackYear ? fallback : undefined;
  const primaryStatus = primary?.status;
  const status = primaryStatus?.trim().toLowerCase() === "released" && scopedFallback?.status
    ? scopedFallback.status
    : primaryStatus ?? scopedFallback?.status;
  return {
    runtime: primary?.runtime ?? fallback?.runtime,
    latestEpisodeRuntime: primary?.runtime ? primary.latestEpisodeRuntime : fallback?.latestEpisodeRuntime,
    certification: primary?.certification ?? fallback?.certification,
    certificationCountry: primary?.certification ? primary.certificationCountry : fallback?.certificationCountry,
    status,
    releaseInfo: primary?.releaseInfo ?? scopedFallback?.releaseInfo,
    released: primary?.released ?? scopedFallback?.released,
    inProduction: primary?.inProduction ?? scopedFallback?.inProduction,
    hasNextEpisodeToAir: primary?.hasNextEpisodeToAir ?? scopedFallback?.hasNextEpisodeToAir,
    nextEpisodeToAir: primary?.nextEpisodeToAir ?? scopedFallback?.nextEpisodeToAir,
    cast,
  };
}

const RELEASE_STATUS_ENTRIES: Record<TitleReleaseStatusKind, TitleReleaseStatus> = {
  released: { kind: "released", label: "Released" },
  completed: { kind: "completed", label: "Completed" },
  ongoing: { kind: "ongoing", label: "Ongoing" },
  not_released: { kind: "not_released", label: "Not Released" },
};

const UNRELEASED_STATUSES = new Set([
  "rumored",
  "planned",
  "post production",
  "post-production",
  "upcoming",
  "not yet released",
  "not released",
  "unreleased",
  "tba",
  "tbd",
  "announced",
]);

const ONGOING_STATUSES = new Set([
  "returning series",
  "continuing",
  "ongoing",
  "current",
  "airing",
  "currently airing",
  "releasing",
]);

const ENDED_STATUSES = new Set([
  "released",
  "ended",
  "finished",
  "finished airing",
  "completed",
]);

const CANCELED_STATUSES = new Set(["canceled", "cancelled"]);

function isYearOrRangeOnly(value: string): boolean {
  return /^\d{4}(?:\s*[–-]\s*(?:\d{4}|present|now|ongoing|\?)?)?$/i.test(value);
}

function isFutureDateOrYear(value: string | undefined, today: string, currentYear: number): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  const startYear = leadingYear(trimmed);
  if (startYear !== undefined && startYear > currentYear) return true;
  if (isYearOrRangeOnly(trimmed)) return false;
  if (isFutureReleaseDate(trimmed, today)) return true;
  if (startYear === undefined && !Number.isFinite(Date.parse(trimmed))) {
    const embeddedYear = /\b((?:19|20)\d{2})\b/.exec(trimmed);
    if (embeddedYear && Number(embeddedYear[1]) > currentYear) return true;
  }
  return false;
}

function isPastOrTodayDateOrYear(value: string | undefined, today: string, currentYear: number, allowCurrentYearOnly = true): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (isYearOrRangeOnly(trimmed)) {
    const startYear = leadingYear(trimmed);
    if (startYear === undefined) return false;
    return allowCurrentYearOnly ? startYear <= currentYear : startYear < currentYear;
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed) || Number.isFinite(Date.parse(trimmed))) {
    return !isFutureReleaseDate(trimmed, today);
  }
  return false;
}

export function resolveTitleReleaseStatus({
  isSeries,
  date,
  details,
  nextAiring,
  episodes,
  awaitingTmdbDetails = false,
  today = currentLocalDate(),
}: ResolveTitleReleaseStatusInput): TitleReleaseStatus | undefined {
  const currentYear = Number(today.slice(0, 4));
  const releaseInfo = details?.releaseInfo?.trim();
  const dateCandidates = [details?.released, date, releaseInfo];

  if (dateCandidates.some((candidate) => isFutureDateOrYear(candidate, today, currentYear))) {
    return RELEASE_STATUS_ENTRIES.not_released;
  }

  const regularEpisodes = episodes?.filter((ep) => ep.season > 0) ?? [];
  const hasDatedPastEpisode = regularEpisodes.some((ep) => Boolean(ep.released) && !isFutureReleaseDate(ep.released, today));
  const hasAiredEpisode = regularEpisodes.some((ep) => !ep.unavailable && (!ep.released || !isFutureReleaseDate(ep.released, today)));
  const hasUpcomingEpisode = regularEpisodes.some((ep) => Boolean(ep.unavailable) || (Boolean(ep.released) && isFutureReleaseDate(ep.released, today)));

  if (nextAiring) {
    const isSeason2Plus = /\b(?:season\s*(?:[2-9]|\d{2,})|s0*(?:[2-9]|\d{2,}))\b/i.test(nextAiring);
    const isPremiereEpisode1 = !isSeason2Plus && /\b(?:episode|ep\.?)\s*0*1\b|\bS0*1\s*E0*1\b/i.test(nextAiring);
    if (isPremiereEpisode1 && !hasDatedPastEpisode) {
      return RELEASE_STATUS_ENTRIES.not_released;
    }
  }

  if (regularEpisodes.length > 0 && !hasAiredEpisode && hasUpcomingEpisode) {
    return RELEASE_STATUS_ENTRIES.not_released;
  }

  const finishedEntry = isSeries ? RELEASE_STATUS_ENTRIES.completed : RELEASE_STATUS_ENTRIES.released;
  const hasPastDate = dateCandidates.some((candidate) => isPastOrTodayDateOrYear(candidate, today, currentYear));
  const hasExplicitPastDate = dateCandidates.some((candidate) => isPastOrTodayDateOrYear(candidate, today, currentYear, false));
  const nextTmdbEpisode = details?.nextEpisodeToAir;
  if (
    isSeries
    && nextTmdbEpisode?.airDate
    && isFutureReleaseDate(nextTmdbEpisode.airDate, today)
    && nextTmdbEpisode.episode === 1
    && (nextTmdbEpisode.season === undefined || nextTmdbEpisode.season === 1)
    && !hasDatedPastEpisode
    && !hasExplicitPastDate
  ) {
    return RELEASE_STATUS_ENTRIES.not_released;
  }

  const closedRange = releaseInfo ? /^(\d{4})\s*[–-]\s*(\d{4})$/.exec(releaseInfo) : null;
  const openRange = releaseInfo ? /^\d{4}\s*[–-]\s*(?:present|now|ongoing|\?)?$/i.test(releaseInfo) : false;
  const hasSeriesOngoingSignal = isSeries && Boolean(
    details?.hasNextEpisodeToAir
    || details?.inProduction
    || nextAiring
    || (hasAiredEpisode && hasUpcomingEpisode)
    || openRange,
  );
  const rawStatus = details?.status?.trim().toLowerCase();

  if (rawStatus) {
    if (UNRELEASED_STATUSES.has(rawStatus)) {
      return RELEASE_STATUS_ENTRIES.not_released;
    }
    if (rawStatus === "in production") {
      if (isSeries && (hasDatedPastEpisode || hasExplicitPastDate)) {
        return RELEASE_STATUS_ENTRIES.ongoing;
      }
      return RELEASE_STATUS_ENTRIES.not_released;
    }
    if (rawStatus === "pilot") {
      return hasPastDate || hasAiredEpisode ? finishedEntry : RELEASE_STATUS_ENTRIES.not_released;
    }
    if (isSeries && ONGOING_STATUSES.has(rawStatus)) {
      return RELEASE_STATUS_ENTRIES.ongoing;
    }
    if (ENDED_STATUSES.has(rawStatus)) {
      if (isSeries && rawStatus === "released") {
        if (hasSeriesOngoingSignal) {
          return RELEASE_STATUS_ENTRIES.ongoing;
        }
        if (awaitingTmdbDetails) {
          return undefined;
        }
      }
      return finishedEntry;
    }
    if (CANCELED_STATUSES.has(rawStatus)) {
      return hasPastDate || hasAiredEpisode ? finishedEntry : RELEASE_STATUS_ENTRIES.not_released;
    }
  }

  if (isSeries) {
    if (hasSeriesOngoingSignal) {
      return RELEASE_STATUS_ENTRIES.ongoing;
    }
    if (closedRange) {
      const startYear = Number(closedRange[1]);
      const endYear = Number(closedRange[2]);
      if (startYear <= currentYear && endYear > currentYear) {
        return RELEASE_STATUS_ENTRIES.ongoing;
      }
      if (endYear <= currentYear) {
        return finishedEntry;
      }
    }
    if (awaitingTmdbDetails) {
      return undefined;
    }
  } else if (awaitingTmdbDetails && !rawStatus && !hasExplicitPastDate) {
    return undefined;
  }

  if (hasPastDate || hasAiredEpisode) {
    return finishedEntry;
  }

  return undefined;
}

export function formatTitleRuntime(value?: number) {
  const runtime = Math.round(value ?? 0);
  if (!Number.isSafeInteger(runtime) || runtime < 1) return undefined;
  const hours = Math.floor(runtime / 60);
  const minutes = runtime % 60;
  return [hours && `${hours}h`, minutes && `${minutes}m`].filter(Boolean).join(" ");
}
