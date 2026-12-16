import type { StreamItem } from "./addonService";

export type StreamSource = {
  id: string;
  name: string;
  status: "loading" | "ready" | "empty" | "failed";
  streams: StreamItem[];
};

export function orderStreamAddons<T extends { sort_order: number }>(addons: T[]) {
  return [...addons].sort((a, b) => (a.sort_order ?? Infinity) - (b.sort_order ?? Infinity));
}

export function replaceStreamAddonSources(
  sources: StreamSource[],
  addons: Array<Pick<StreamSource, "id" | "name">>,
): StreamSource[] {
  const previous = new Map(sources.map((source) => [source.id, source]));
  const pending = addons.map((addon): StreamSource => ({
    ...addon,
    status: "loading",
    streams: previous.get(addon.id)?.streams ?? [],
  }));
  return [...pending, ...sources.filter((source) => !source.id.startsWith("addon:"))];
}

export function settleStreamSource(sources: StreamSource[], id: string, streams: StreamItem[] | null): StreamSource[] {
  return sources.map((source) => source.id === id
    ? { ...source, status: streams === null ? "failed" : streams.length ? "ready" : "empty", streams: streams ?? [] }
    : source);
}

/** Keep sources that are still searching or returned at least one stream. */
export function getVisibleStreamSources(sources: StreamSource[]): StreamSource[] {
  return sources.filter((source) => source.status === "loading" || source.streams.length > 0);
}

export interface StreamAddonDescriptor {
  url: string;
  name: string;
  manifest?: { resources?: unknown[] } | null;
}

function isLikelySubtitleAddon(addon: StreamAddonDescriptor): boolean {
  const str = (addon.name + " " + addon.url).toLowerCase();
  return str.includes("subtitle") || str.includes("opensubtitles");
}

function isLikelyMetaAddon(addon: StreamAddonDescriptor): boolean {
  const resources = addon.manifest?.resources;
  if (Array.isArray(resources) && resources.length > 0) {
    const hasStream = resources.some(
      (resource) =>
        resource === "stream" ||
        (typeof resource === "object" && resource !== null && (resource as { name?: unknown }).name === "stream"),
    );
    if (!hasStream) return true;
  }

  const str = (addon.name + " " + addon.url).toLowerCase();
  return (
    str.includes("cinemeta") ||
    str.includes("tmdb") ||
    str.includes("cyberflix") ||
    str.includes("seriesgraph") ||
    str.includes("rpdb") ||
    str.includes("mdblist") ||
    str.includes("aiometadata") ||
    str.includes("aio-metadata") ||
    /\baio[\s_-]?meta(data)?\b/.test(str) ||
    /\bmetadata\b/.test(str)
  );
}

export function canRequestAddonStreams(addon: StreamAddonDescriptor): boolean {
  return !isLikelySubtitleAddon(addon) && !isLikelyMetaAddon(addon);
}

export interface StreamEpisodeEntry {
  id: string;
  season: number;
  episode: number;
  unavailable?: boolean;
}

/**
 * Determine whether a series episode should be blocked from stream lookup.
 * Only block episodes explicitly marked unavailable (e.g., future air dates);
 * episodes absent from an incomplete add-on season list (such as TVDB-backed
 * catalogs lagging behind TMDB) must still query stream add-ons.
 */
export function resolveStreamEpisodeState<T extends StreamEpisodeEntry>(options: {
  isSeries: boolean;
  season?: number;
  episode?: number;
  addonEpisodes?: readonly T[];
  episodeUnavailable?: boolean;
}): { addonEpisode?: T; unavailableEpisode: boolean } {
  if (!options.isSeries) {
    return { addonEpisode: undefined, unavailableEpisode: Boolean(options.episodeUnavailable) };
  }
  const safeSeason = options.season ?? 1;
  const safeEpisode = options.episode ?? 1;
  const addonEpisode = options.addonEpisodes?.find(
    (item) => item.season === safeSeason && item.episode === safeEpisode,
  );
  return {
    addonEpisode,
    unavailableEpisode: Boolean(options.episodeUnavailable || addonEpisode?.unavailable),
  };
}
