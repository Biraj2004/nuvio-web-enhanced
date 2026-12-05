export interface ProgressRemoval {
  ids: string[];
  type: string;
  through: number;
}

export interface CloudProgressEntry {
  content_id: string | number;
  content_type: string;
  video_id?: string | null;
  season?: number | null;
  episode?: number | null;
  progress_key?: string;
  position: number;
  duration: number;
  last_watched: number;
}

export function progressType(type: string) {
  return type === "tv" ? "series" : type;
}

export function progressId(id: string | number) {
  return String(id).replace(/^tmdb:(?=\d+$)/, "");
}

export function isRemovedProgress(removals: readonly ProgressRemoval[], id: string | number, type: string, timestamp: number) {
  return removals.some((removal) => progressType(removal.type) === progressType(type) &&
    timestamp <= removal.through && removal.ids.some((alias) => progressId(alias) === progressId(id)));
}

export function cloudProgressKey(id: string, season?: number | null, episode?: number | null) {
  return season != null && episode != null ? `${id}_s${season}e${episode}` : id;
}

export function planProgressDeletion(rows: readonly CloudProgressEntry[], removals: readonly ProgressRemoval[]) {
  const matching = new Set<string>();
  const retained = new Set<string>();
  for (const row of rows) {
    const key = row.progress_key || cloudProgressKey(String(row.content_id), row.season, row.episode);
    const removed = isRemovedProgress(removals, row.content_id, row.content_type, row.last_watched);
    (removed ? matching : retained).add(key);
  }
  const keys = [...matching].filter((key) => !retained.has(key));
  return { keys, blocked: keys.length !== matching.size };
}
