import type { NextEpisodeMeta } from "./tmdb";

export interface AddonEpisode {
  id: string;
  season: number;
  episode: number;
  title: string;
  overview?: string;
  runtime?: number;
  thumbnail?: string;
  released?: string;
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

export function normalizeAddonEpisodes(videos: unknown): AddonEpisode[] {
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
        thumbnail: typeof video.thumbnail === "string" ? video.thumbnail : undefined,
        released: typeof video.released === "string" ? video.released : undefined,
      });
    }
  }
  return [...result.values()].sort((a, b) => a.season - b.season || a.episode - b.episode);
}

export function nextAddonEpisode(episodes: AddonEpisode[], season: number, episode: number): NextEpisodeMeta | null {
  const current = episodes.findIndex((item) => item.season === season && item.episode === episode);
  const next = current < 0 ? null : episodes[current + 1];
  if (!next) return null;
  const airTime = next.released ? Date.parse(next.released) : null;
  return { ...next, thumbnail: metadataImage(next.thumbnail, "") ?? null, overview: next.overview ?? null,
    airDate: next.released ?? null, hasAired: airTime === null || (Number.isFinite(airTime) && airTime <= Date.now()) };
}
