import { runtimeMinutes } from "./addonEpisodeState";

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
  cast: CastMember[];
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

export function readAddonTitleDetails(value: unknown): TitleDetails {
  const meta = object(value);
  const extras = object(meta.app_extras);
  const people = list(meta.people).filter((person) => object(person).role === "actor");
  const actors = list(meta.links).filter((link) => object(link).category === "actor");
  return {
    runtime: readRuntime(meta.runtime),
    certification: [meta.certificationLocal, extras.certificationLocal, meta.certification, extras.certification, meta.contentRating]
      .map(certificationLabel).find(Boolean),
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
  return {
    runtime: runtime ?? latestEpisodeRuntime,
    latestEpisodeRuntime: Boolean(latestEpisodeRuntime),
    certification,
    certificationCountry: certification ? "US" : undefined,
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
  return {
    runtime: primary?.runtime ?? fallback?.runtime,
    latestEpisodeRuntime: primary?.runtime ? primary.latestEpisodeRuntime : fallback?.latestEpisodeRuntime,
    certification: primary?.certification ?? fallback?.certification,
    certificationCountry: primary?.certification ? primary.certificationCountry : fallback?.certificationCountry,
    cast,
  };
}

export function formatTitleRuntime(value?: number) {
  const runtime = Math.round(value ?? 0);
  if (!Number.isSafeInteger(runtime) || runtime < 1) return undefined;
  const hours = Math.floor(runtime / 60);
  const minutes = runtime % 60;
  return [hours && `${hours}h`, minutes && `${minutes}m`].filter(Boolean).join(" ");
}
