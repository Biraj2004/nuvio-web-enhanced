import type { LibraryItem } from "./library";
import type { WatchProgress } from "./watchProgress";
import type { ManagedAddon } from "./addons";
import type { PluginRepository } from "./plugins";

export const MAX_LOCAL_BACKUP_BYTES = 5 * 1024 * 1024;
export const WEB_PLAYER_KEYS = [
  "nuvio.default_external_player", "nuvio.always_external_player",
  "nuvio.element_js_source_v3.5", "nuvio.player_engine",
] as const;

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string";
const number = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const identity = (id: unknown): id is string | number => (text(id) && Boolean(id.trim())) || number(id);
const mediaType = (type: unknown): boolean => type === "movie" || type === "tv" || type === "series";

function list<T>(input: unknown, label: string, parse: (row: Record<string, unknown>) => T | undefined) {
  if (input === undefined) return [];
  if (!Array.isArray(input)) throw new Error(`Invalid ${label} in this backup.`);
  return input.map((row) => {
    const parsed = object(row) ? parse(row) : undefined;
    if (!parsed) throw new Error(`Invalid ${label} in this backup.`);
    return parsed;
  });
}

function profiles<T>(input: unknown, label: string, parse: (row: Record<string, unknown>) => T | undefined) {
  if (input === undefined) return [];
  if (!object(input)) throw new Error(`Invalid ${label} in this backup.`);
  return Object.entries(input).map(([key, value]) => {
    const profile = /^profile_([1-6])$/.exec(key);
    if (!profile || !Array.isArray(value)) throw new Error(`Invalid profile entry in ${label}.`);
    return { profileId: Number(profile[1]), rows: list(value, label, parse) };
  });
}

function libraryItem(row: Record<string, unknown>): LibraryItem | undefined {
  if (!identity(row.id) || !text(row.title) || !mediaType(row.type) || !number(row.addedAt)) return;
  const item: LibraryItem = {
    id: row.id, title: row.title, type: row.type as LibraryItem["type"], addedAt: row.addedAt,
    category: row.category === "anime" || row.category === "series" || row.category === "movie"
      ? row.category : row.type === "movie" ? "movie" : "series",
    source: "web", syncedWithCloud: false,
  };
  for (const key of ["imdbId", "posterPath", "backdropPath", "overview", "releaseDate", "originalLanguage"] as const) {
    if (text(row[key])) item[key] = row[key];
  }
  if (identity(row.tmdbId)) item.tmdbId = row.tmdbId;
  if (number(row.rating)) item.rating = row.rating;
  if (number(row.voteCount)) item.voteCount = row.voteCount;
  if (Array.isArray(row.genres)) item.genres = row.genres.filter(text);
  return item;
}

function progress(row: Record<string, unknown>): WatchProgress | undefined {
  if (!identity(row.id) || !mediaType(row.type) || !number(row.updatedAt) || !number(row.currentTime) || !number(row.duration) ||
    (row.season != null && !(number(row.season) && Number.isInteger(row.season))) ||
    (row.episode != null && !(number(row.episode) && Number.isInteger(row.episode)))) return;
  return {
    id: String(row.id), type: row.type as string, updatedAt: row.updatedAt, currentTime: row.currentTime, duration: row.duration,
    title: text(row.title) ? row.title : "Stream", poster: text(row.poster) ? row.poster : "",
    season: number(row.season) ? row.season : undefined, episode: number(row.episode) ? row.episode : undefined,
    tmdbId: identity(row.tmdbId) ? row.tmdbId : undefined, videoId: text(row.videoId) ? row.videoId : undefined,
    episodeTitle: text(row.episodeTitle) ? row.episodeTitle : undefined,
    episodeThumbnail: text(row.episodeThumbnail) ? row.episodeThumbnail : undefined,
  };
}

function provider(row: Record<string, unknown>): ManagedAddon | undefined {
  if (!text(row.url) || !text(row.name)) return;
  try {
    const url = new URL(row.url);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return;
    return { url: url.href, name: row.name, enabled: false, sort_order: number(row.sort_order) ? row.sort_order : 0 };
  } catch { return; }
}

export function parseLocalBackup(json: string) {
  if (new TextEncoder().encode(json).byteLength > MAX_LOCAL_BACKUP_BYTES) throw new Error("The backup exceeds the 5 MB limit.");
  let input: unknown;
  try { input = JSON.parse(json); } catch { throw new Error("The selected file is not valid JSON."); }
  if (!object(input) || input.app !== "Nuvio Web Enhanced" || input.version !== "1.0.0") {
    throw new Error("Choose a supported Nuvio Web Enhanced backup.");
  }
  return {
    library: profiles(input.library, "saved titles", libraryItem),
    progress: profiles(input.watchHistory, "resume positions", progress),
    addons: list(input.addons, "add-ons", provider),
    plugins: list<PluginRepository>(input.plugins, "plugin repositories", (row) => {
      const repo = provider(row);
      if (repo) return { ...repo, scraperCount: 0, scrapers: [] };
    }),
    preferences: new Map<string, string>([
      ...(["system", "chooser", "mpv", "vlc", "potplayer", "iina"].includes(String(input.defaultExternalPlayer))
        ? [[WEB_PLAYER_KEYS[0], String(input.defaultExternalPlayer)] as const] : []),
      ...(typeof input.alwaysExternalPlayer === "boolean" ? [[WEB_PLAYER_KEYS[1], String(input.alwaysExternalPlayer)] as const] : []),
      ...(input.elementJsSource === "local" || input.elementJsSource === "cdn" ? [[WEB_PLAYER_KEYS[2], input.elementJsSource] as const] : []),
      ...(input.playerEngine === "movi-player" ? [[WEB_PLAYER_KEYS[3], input.playerEngine] as const] : []),
    ]),
  };
}

export function mergeBackupProgress(current: WatchProgress[], imported: WatchProgress[]) {
  const merged = new Map<string, WatchProgress>();
  for (const entry of [...current, ...imported]) {
    const key = JSON.stringify([String(entry.id).replace(/^tmdb:(?=\d+$)/, ""), entry.type === "tv" ? "series" : entry.type,
      entry.season ?? null, entry.episode ?? null]);
    if ((merged.get(key)?.updatedAt ?? -1) < entry.updatedAt) merged.set(key, entry);
  }
  return [...merged.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}
