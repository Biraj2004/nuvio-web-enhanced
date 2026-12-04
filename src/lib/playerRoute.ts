import type { TMDBMovie } from "./tmdb";
import { getLibraryScope } from "./library";

const sourcePrefix = "nuvio:playback:";
const sourceLifetime = 12 * 60 * 60 * 1000;
const recentTitlesKey = "nuvio:addon-titles:";
type PlayerRecord = { url?: string; headers?: string; titleRef?: string; expires?: number; scope?: string };
let lastRecord: { raw: string; data: PlayerRecord | null } | undefined;
let lastTitles: { raw: string; data: TMDBMovie[] } | undefined;

function addonTitleRef(movie: TMDBMovie) {
  return JSON.stringify([movie.media_type, movie.id, movie.addon?.source.manifestUrl]);
}

function readRecentTitles(scope: string) {
  const raw = sessionStorage.getItem(recentTitlesKey + scope) || "[]";
  if (lastTitles?.raw !== raw) lastTitles = { raw, data: JSON.parse(raw) };
  return lastTitles.data;
}

export function findRecentAddonPlayback(titleId: string, mediaType: TMDBMovie["media_type"]) {
  const scope = getLibraryScope();
  if (!scope) return undefined;
  try {
    return readRecentTitles(scope).find((entry) => entry.media_type === mediaType && (String(entry.id) === titleId || entry.imdb_id === titleId));
  } catch { /* Continue without tab-scoped metadata. */ }
}

export function rememberAddonTitle(movie: TMDBMovie) {
  const scope = getLibraryScope();
  if (!scope || !movie.addon) return;
  try {
    const key = recentTitlesKey + scope;
    const titles = readRecentTitles(scope);
    const ref = addonTitleRef(movie);
    sessionStorage.setItem(key, JSON.stringify([movie, ...titles.filter((entry) => addonTitleRef(entry) !== ref)].slice(0, 8)));
  } catch { /* Browser storage is optional. */ }
}

export function playerRoute(path: string, metadata?: TMDBMovie) {
  const route = new URL(path, window.location.origin);
  const url = route.searchParams.get("url");
  if (!url) return path;
  if (metadata) rememberAddonTitle(metadata);
  const headers = route.searchParams.get("headers");
  route.searchParams.delete("url");
  route.searchParams.delete("headers");
  const expires = Date.now() + sourceLifetime;
  try {
    const id = crypto.randomUUID();
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(sourcePrefix) && JSON.parse(sessionStorage.getItem(key) || "null")?.expires <= Date.now()) {
        sessionStorage.removeItem(key);
      }
    }
    sessionStorage.setItem(sourcePrefix + id, JSON.stringify({ url, headers, expires,
      titleRef: metadata?.addon ? addonTitleRef(metadata) : undefined, scope: getLibraryScope() }));
    route.searchParams.set("source", id);
  } catch {
    // Storage-restricted browsers still keep the source out of server request URLs.
    route.hash = new URLSearchParams(headers ? { url, headers } : { url }).toString();
  }
  return `${route.pathname}${route.search}${route.hash}`;
}

export function readPlayerSource(params: { get(name: string): string | null }): {
  url: string | null; headers: string | null; metadata?: TMDBMovie;
} {
  const source = params.get("source");
  if (typeof window !== "undefined") {
    try {
      if (source) {
        const raw = sessionStorage.getItem(sourcePrefix + source) || "null";
        if (lastRecord?.raw !== raw) lastRecord = { raw, data: JSON.parse(raw) };
        const record = lastRecord.data;
        if (record?.expires && record.expires > Date.now() && typeof record.url === "string") {
          const metadata = record.titleRef && record.scope && record.scope === getLibraryScope()
            ? readRecentTitles(record.scope).find((movie) => addonTitleRef(movie) === record.titleRef) : undefined;
          return { url: record.url, headers: typeof record.headers === "string" ? record.headers : null, metadata };
        }
      }
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      const url = fragment.get("url");
      if (url) return { url, headers: fragment.get("headers") };
    } catch { /* Support direct links when browser storage is unavailable. */ }
  }
  return { url: params.get("url"), headers: params.get("headers") };
}
