export type WatchedType = "movie" | "series";

export interface EpisodeNumber {
  season: number;
  episode: number;
}

export interface WatchedRow {
  content_id: string;
  content_type: WatchedType;
  title: string;
  season: number | null;
  episode: number | null;
  watched_at: number;
}

export interface WatchedIdentity {
  content_type: WatchedType;
  ids: readonly (string | number | null | undefined)[];
}

export interface WatchedEdit {
  id: string;
  kind: "add" | "remove";
  rows: WatchedRow[];
  preserveExisting?: boolean;
}

export interface WatchedSnapshot {
  scope: string;
  base: WatchedRow[];
  pending: WatchedEdit[];
  aliases?: Record<string, string>;
  cursor?: string;
  failed?: boolean;
  checked?: boolean;
}

export function expandWatchedIdentity(identity: WatchedIdentity, aliases: WatchedSnapshot["aliases"]): WatchedIdentity {
  if (!aliases) return identity;
  const ids = new Set(identity.ids.map(normalizedWatchId).filter(Boolean));
  for (const id of ids) {
    const mapped = aliases[`${identity.content_type}:${id}`];
    if (mapped) ids.add(mapped);
  }
  return { ...identity, ids: [...ids] };
}

export function normalizedWatchId(id: string | number | null | undefined) {
  const value = String(id ?? "").trim().toLowerCase();
  return /^\d+$/.test(value) ? `tmdb:${value}` : value;
}

export function watchedRowKey(row: WatchedRow) {
  return JSON.stringify([row.content_type, row.content_id, row.season, row.episode]);
}

export function applyWatchedEdits(base: WatchedRow[], edits: WatchedEdit[]) {
  const rows = new Map(base.map((row) => [watchedRowKey(row), row]));
  for (const edit of edits) {
    for (const row of edit.rows) {
      const key = watchedRowKey(row);
      if (edit.kind === "remove") rows.delete(key);
      else if ((rows.get(key)?.watched_at ?? -1) <= row.watched_at) rows.set(key, row);
    }
  }
  return [...rows.values()];
}

export function findWatched(rows: WatchedRow[], identity: WatchedIdentity, episode?: EpisodeNumber) {
  const ids = new Set(identity.ids.map(normalizedWatchId).filter(Boolean));
  return rows.filter((row) => row.content_type === identity.content_type &&
    ids.has(normalizedWatchId(row.content_id)) &&
    (!episode || (row.season === episode.season && row.episode === episode.episode)));
}

export function watchedStatus(rows: WatchedRow[], identity: WatchedIdentity, roster?: EpisodeNumber[]) {
  const matches = findWatched(rows, identity);
  if (identity.content_type === "movie") return matches.length ? "watched" : "unwatched";
  const keys = new Set(matches.filter((row) => (row.season ?? 0) > 0 && row.episode != null)
    .map((row) => `${row.season}:${row.episode}`));
  if (!keys.size) return "unwatched";
  return roster?.length && roster.every(({ season, episode }) => keys.has(`${season}:${episode}`))
    ? "watched" : "partial";
}

export function shouldHideResume(rows: WatchedRow[], identity: WatchedIdentity, episode: EpisodeNumber | undefined, updatedAt: number) {
  if (identity.content_type === "series" && !episode) return false;
  return findWatched(rows, identity, episode).some((row) => row.watched_at >= updatedAt);
}

type Season = { season_number: number; episodes: { episode_number: number; air_date?: string | null }[] };

export function airedEpisodes(seasons: Season[], today: string): EpisodeNumber[] {
  const available = new Map<string, EpisodeNumber>();
  for (const season of seasons) {
    if (!Number.isInteger(season.season_number) || season.season_number < 1) continue;
    for (const item of season.episodes) {
      const date = item.air_date;
      if (!Number.isInteger(item.episode_number) || item.episode_number < 1 ||
        !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > today) continue;
      available.set(`${season.season_number}:${item.episode_number}`, {
        season: season.season_number,
        episode: item.episode_number,
      });
    }
  }
  return [...available.values()];
}
