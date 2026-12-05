import { fetchAddons } from "./addons";
import { canRequestAddonStreams, type StreamAddonDescriptor } from "./streamPickerState";
import { supabase } from "./supabase";

export { canRequestAddonStreams };

export const createAddonClient = () => supabase;

export interface NuvioAddon {
  url: string;
  name: string;
  enabled: boolean;
  sort_order: number;
}

/**
 * Fetch the active profile's installed Stremio addons (single addons only).
 * Delegates to the addon management layer (addons.ts) which is profile-scoped
 * and kept separate from plugin repositories (plugins.ts). Disabled addons are
 * filtered out so stream/subtitle queries only hit active sources.
 */
export async function fetchUserAddons(profileId?: number): Promise<NuvioAddon[]> {
  const addons = await fetchAddons(profileId);
  return addons
    .filter((a) => a.enabled !== false)
    .map((a) => ({ url: a.url, name: a.name, enabled: a.enabled !== false, sort_order: a.sort_order }));
}

/**
 * Builds the URL to fetch streams from a Stremio addon
 */
export function buildStreamUrl(manifestUrl: string, type: string, videoId: string): string {
  // baseUrl is everything before /manifest.json
  const baseUrl = manifestUrl.split("/manifest.json")[0];
  const query = manifestUrl.includes("?") ? "?" + manifestUrl.split("?")[1] : "";
  return `${baseUrl}/stream/${encodeURIComponent(type)}/${encodeURIComponent(videoId)}.json${query}`;
}

export interface StreamItem {
  name?: string;
  title?: string;
  description?: string;
  url?: string;
  infoHash?: string;
  externalUrl?: string;
  addonName?: string;
  addonUrl?: string;
  headers?: Record<string, string>;
  subtitles?: SubtitleItem[];
  /** If true, always route the stream through /api/streamProxy (e.g. for Cloudflare-protected scraper sources) */
  proxy?: boolean;
}

// Streams the browser can't realistically play smoothly. REMUX files are huge
// (often 40-80GB) and AV1 falls back to software decode in most browsers, which
// can't sustain realtime 1080p/4K. We hide these from the web player entirely.
// We also hide AVI/XviD/DivX as they force inefficient software decoding over HTTP.
const UNSUPPORTED_STREAM_PATTERN = /\b(remux|av1|av01|avi|xvid|divx)\b/i;

/**
 * True when a stream is light enough for in-browser playback. Filters out
 * REMUX and AV1 sources, which are too heavy for the WASM/WebCodecs pipeline.
 */
export function isSupportedStream(s: StreamItem): boolean {
  const text = `${s.name || ""} ${s.title || ""} ${s.description || ""}`;
  return !UNSUPPORTED_STREAM_PATTERN.test(text);
}


function isLikelyMetaAddon(addon: StreamAddonDescriptor): boolean {
  return !canRequestAddonStreams(addon) && !/subtitle|opensubtitles/i.test(addon.name + " " + addon.url);
}

function isLikelyStreamAddon(addon: NuvioAddon): boolean {
  const str = (addon.name + " " + addon.url).toLowerCase();
  return str.includes("torrentio") || str.includes("comet") || str.includes("jacketio") || str.includes("mediafusion") || str.includes("aiostreams") || str.includes("annatar") || str.includes("knightcrawler") || str.includes("stremify") || str.includes("peerflix");
}

export async function fetchStreamsFromAddon(
  addon: NuvioAddon,
  type: string,
  videoId: string,
  signal?: AbortSignal,
  cache?: RequestCache,
): Promise<StreamItem[]> {
  try {
    if (!canRequestAddonStreams(addon)) {
      return []; // Skip meta/catalog and subtitle addons
    }

    const streamUrl = buildStreamUrl(addon.url, type, videoId);
    const res = await fetch(streamUrl, { signal, cache });
    if (!res.ok) {
      if (signal && res.status !== 404 && res.status !== 410) throw new Error("Addon stream request failed");
      return [];
    }

    const data = await res.json();
    if (!Array.isArray(data?.streams)) return [];

    interface RawAddonStream {
      name?: string;
      title?: string;
      description?: string;
      url?: string;
      infoHash?: string;
      externalUrl?: string;
    }
    return (data.streams as RawAddonStream[]).map((s) => {
      let prettyName = addon.name || addon.url;
      if (prettyName.startsWith("http")) {
        try {
          const urlObj = new URL(prettyName);
          prettyName = urlObj.hostname.replace("www.", "");
        } catch { }
      }
      return {
        name: s.name,
        title: s.title,
        description: s.description || s.title,
        url: s.url,
        infoHash: s.infoHash,
        externalUrl: s.externalUrl,
        addonName: prettyName,
        addonUrl: addon.url,
      };
    }).filter(isSupportedStream);
  } catch (err) {
    if (signal) throw err;
    console.error("Error fetching from addon", addon.url, err);
    return [];
  }
}

export interface SubtitleItem {
  id: string;
  lang: string;
  name: string;
  url: string;
}

function buildSubtitleUrl(manifestUrl: string, type: string, videoId: string, hash?: string | null): string {
  const baseUrl = manifestUrl.split("/manifest.json")[0];
  const query = manifestUrl.includes("?") ? "?" + manifestUrl.split("?")[1] : "";
  let id = videoId;
  if (hash) {
    id += `|videoHash=${hash}|infoHash=${hash}`;
  }
  return `${baseUrl}/subtitles/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json${query}`;
}


export async function fetchAllSubtitles(type: string, videoId: string, streamHash?: string | null): Promise<SubtitleItem[]> {
  const addons = await fetchUserAddons();

  // Filter out stream and meta addons from subtitle queries
  const subtitleAddons = addons.filter((addon) => 
    !isLikelyMetaAddon(addon) && !isLikelyStreamAddon(addon)
  );

  const promises = subtitleAddons.map(async (addon, addonIndex) => {
    try {
      const subUrl = buildSubtitleUrl(addon.url, type, videoId, streamHash);
      const res = await fetch(subUrl);
      if (!res.ok) return [];
      const data = await res.json();
      if (!data || !data.subtitles) return [];

      interface RawAddonSubtitle {
        lang?: string;
        url: string;
      }
      return (data.subtitles as RawAddonSubtitle[]).map((sub, idx) => {
        let prettyName = addon.name || addon.url;
        if (prettyName.startsWith("http")) {
          try {
            const urlObj = new URL(prettyName);
            prettyName = urlObj.hostname.replace("www.", "");
          } catch { }
        }
        return {
          id: `${prettyName}-${addonIndex}-${idx}`,
          lang: sub.lang || 'Unknown',
          name: sub.lang ? `${sub.lang} (${prettyName})` : `Subtitle (${prettyName})`,
          url: sub.url
        }
      });
    } catch {
      return [];
    }
  });

  const results = await Promise.all(promises);
  const flattened = results.flat();
  return flattened.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
}

/**
 * Auto-resolve a playable stream URL for a video. Used for the auto-next-episode
 * flow where we want to start the next episode quickly without surfacing the
 * stream picker.
 *
 * When `preferredAddonUrl` is provided (the addon the user is currently watching
 * from), that addon is tried FIRST so the next episode comes from the same
 * source. If it yields nothing playable, we fall back to racing the remaining
 * enabled addons in parallel and return the first stream that comes back.
 */
export async function autoResolveFirstStream(
  type: string,
  videoId: string,
  timeoutMs: number = 10000,
  preferredAddonUrl?: string | null,
): Promise<StreamItem | null> {
  const addons = await fetchUserAddons();
  const enabled = addons.filter((a) => a.enabled !== false);
  if (enabled.length === 0) return null;

  // 1. Try the preferred addon first (same source as the current episode).
  if (preferredAddonUrl) {
    const preferred = enabled.find((a) => a.url === preferredAddonUrl);
    if (preferred) {
      try {
        const streams = await fetchStreamsFromAddon(preferred, type, videoId);
        const playable = streams.find((s) => s.url && s.url.startsWith("http"));
        if (playable) return playable;
      } catch { /* fall through to racing the rest */ }
    }
  }

  // 2. Race the remaining addons and take the first playable stream.
  const pool = preferredAddonUrl
    ? enabled.filter((a) => a.url !== preferredAddonUrl)
    : enabled;
  if (pool.length === 0) return null;

  return new Promise<StreamItem | null>((resolve) => {
    let settled = false;
    let pending = pool.length;

    const finish = (stream: StreamItem | null) => {
      if (settled) return;
      settled = true;
      resolve(stream);
    };

    const timeout = setTimeout(() => finish(null), timeoutMs);

    pool.forEach((addon) => {
      fetchStreamsFromAddon(addon, type, videoId)
        .then((streams) => {
          if (settled) return;
          const playable = streams.find((s) => s.url && s.url.startsWith("http"));
          if (playable) {
            clearTimeout(timeout);
            finish(playable);
          }
        })
        .catch(() => { /* ignore */ })
        .finally(() => {
          pending -= 1;
          if (pending <= 0 && !settled) {
            clearTimeout(timeout);
            finish(null);
          }
        });
    });
  });
}
