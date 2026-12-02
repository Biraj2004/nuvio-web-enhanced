import { db } from "./db";
import { getLibraryItem, getLibraryScope } from "./library";
import { getActiveProfileId } from "./profiles";
import { supabase } from "./supabase";
import {
  applyWatchedEdits, expandWatchedIdentity, findWatched, normalizedWatchId, shouldHideResume, watchedRowKey,
  type EpisodeNumber, type WatchedIdentity, type WatchedRow, type WatchedSnapshot,
} from "./watchedState";

export const watchedChangedEvent = "nuvio:watched-history-updated";
const snapshots = new Map<string, WatchedSnapshot>();
const syncTasks = new Map<string, Promise<void>>();
const emptyRows: WatchedRow[] = [];
const projected = new WeakMap<WatchedSnapshot, WatchedRow[]>();
const batchSize = 100;
const pageSize = 200;

export function subscribeWatched(listener: () => void) {
  window.addEventListener(watchedChangedEvent, listener);
  return () => window.removeEventListener(watchedChangedEvent, listener);
}

export function getWatchedSnapshot() {
  const scope = getLibraryScope();
  return scope ? snapshots.get(scope) : undefined;
}

function emptySnapshot(scope: string): WatchedSnapshot {
  return { scope, base: [], pending: [] };
}

export function observeWatchedSnapshot(snapshot: WatchedSnapshot | undefined, scope: string) {
  if (getLibraryScope() !== scope) return;
  snapshots.set(scope, snapshot ?? emptySnapshot(scope));
  window.dispatchEvent(new Event(watchedChangedEvent));
}

export function getWatchedRows(snapshot = getWatchedSnapshot()) {
  if (!snapshot) return emptyRows;
  let rows = projected.get(snapshot);
  if (!rows) {
    rows = applyWatchedEdits(snapshot.base, snapshot.pending);
    projected.set(snapshot, rows);
  }
  return rows;
}

async function changeSnapshot(scope: string, change: (snapshot: WatchedSnapshot) => void) {
  if (!db) throw new Error("Watched history storage is unavailable.");
  const { watchedSnapshots } = db;
  const snapshot = await db.transaction("rw", watchedSnapshots, async () => {
    const current = await watchedSnapshots.get(scope) ?? emptySnapshot(scope);
    change(current);
    await watchedSnapshots.put(current);
    return current;
  });
  observeWatchedSnapshot(snapshot, scope);
}

function parseRows(data: unknown): WatchedRow[] {
  if (!Array.isArray(data)) throw new Error("Invalid watched history response.");
  return data.flatMap((row) => {
    if (typeof row?.content_id !== "string" || !row.content_id.trim() ||
      !["movie", "series", "tv"].includes(row.content_type) || !Number.isFinite(Number(row.watched_at)) ||
      row.watched_at == null) return [];
    const type = row.content_type === "movie" ? "movie" : "series";
    const season = row.season ?? null;
    const episode = row.episode ?? null;
    // Preserve exact remote IDs and ignore legacy whole-show flags.
    if (type === "series" && (!Number.isInteger(season) || !Number.isInteger(episode))) return [];
    if (type === "movie" && (season !== null || episode !== null)) return [];
    return [{
      content_id: row.content_id, content_type: type, title: String(row.title ?? ""),
      season, episode, watched_at: Number(row.watched_at),
    }];
  });
}

async function syncScope(scope: string, userId: string, profileId: number) {
  const { data: { session } } = await supabase.auth.getSession();
  const active = () => getLibraryScope() === scope;
  if (!active() || session?.user.id !== userId) return;
  try {
    const cursorResult = await supabase.rpc("sync_get_watched_items_delta_cursor", { p_profile_id: profileId });
    if (!active()) return;
    const cursorValue = cursorResult.data;
    const cursor = !cursorResult.error && (typeof cursorValue === "number" || typeof cursorValue === "string") &&
      /^\d+$/.test(String(cursorValue)) ? String(cursorValue) : undefined;
    const cached = await db?.watchedSnapshots.get(scope);
    if (cursor !== undefined && cached?.cursor === cursor && !cached.pending.length && !cached.failed) return;
    const rows = new Map<string, WatchedRow>();
    for (let page = 1; ; page++) {
      if (!active()) return;
      const { data, error } = await supabase.rpc("sync_pull_watched_items", {
        p_profile_id: profileId, p_page: page, p_page_size: pageSize,
      });
      if (error) throw error;
      const pageRows = parseRows(data);
      const previousSize = rows.size;
      for (const row of pageRows) rows.set(watchedRowKey(row), row);
      if (data.length < pageSize) break;
      if (rows.size === previousSize) throw new Error("Watched history pagination did not advance.");
    }
    if (!active()) return;
    await changeSnapshot(scope, (snapshot) => {
      snapshot.base = [...rows.values()];
      snapshot.checked = true;
      snapshot.cursor = cursor;
      snapshot.failed = false;
    });
    if (!db) return;
    while (active()) {
      const { data: { session: currentSession } } = await supabase.auth.getSession();
      if (!active() || currentSession?.user.id !== userId) return;
      const snapshot = await db.watchedSnapshots.get(scope);
      const edit = snapshot?.pending[0];
      if (!edit) return;
      // The legacy replacement API has no profile-scoped delta cursor.
      if (cursor === undefined) throw new Error("Watched history sync protocol is unavailable.");
      if (!active()) return;
      const batch = edit.rows.slice(0, batchSize);
      const outgoing = batch.filter((row) => {
        const current = rows.get(watchedRowKey(row));
        if (edit.kind === "remove") return current && current.watched_at <= row.watched_at;
        if (!edit.preserveExisting) return !current || current.watched_at < row.watched_at;
        const aliases = expandWatchedIdentity({
          content_type: row.content_type, ids: [row.content_id],
        }, snapshot.aliases).ids.map(normalizedWatchId);
        return ![...rows.values()].some((other) => other.content_type === row.content_type &&
          other.season === row.season && other.episode === row.episode && aliases.includes(normalizedWatchId(other.content_id)));
      });
      if (outgoing.length) {
        if (edit.kind === "remove" && outgoing.some((row) =>
          [...rows.values()].some((other) => other.content_id === row.content_id &&
            other.content_type !== row.content_type && other.season === row.season && other.episode === row.episode))) {
          throw new Error("An exact watched-history deletion could not be verified.");
        }
        const result = edit.kind === "add"
          ? await supabase.rpc("sync_push_watched_items", { p_profile_id: profileId, p_items: outgoing })
          : await supabase.rpc("sync_delete_watched_items", { p_profile_id: profileId, p_keys: outgoing.map((row) => ({
            content_id: row.content_id, season: row.season, episode: row.episode,
          })) });
        if (result.error) throw result.error;
        for (const row of outgoing) {
          if (edit.kind === "add") rows.set(watchedRowKey(row), row);
          else rows.delete(watchedRowKey(row));
        }
      }
      await changeSnapshot(scope, (current) => {
        current.base = [...rows.values()];
        const acknowledged = current.pending.find((queued) => queued.id === edit.id);
        if (!acknowledged) return;
        acknowledged.rows = acknowledged.rows.slice(batch.length);
        if (!acknowledged.rows.length) current.pending = current.pending.filter((queued) => queued.id !== edit.id);
      });
    }
  } catch {
    if (active()) await changeSnapshot(scope, (snapshot) => { snapshot.failed = true; });
  }
}

export async function syncWatchedHistory() {
  const scope = getLibraryScope();
  if (!scope || scope.startsWith("guest:") || !db) return;
  let task = syncTasks.get(scope);
  if (!task) {
    const profileId = getActiveProfileId();
    const userId = scope.slice(0, scope.lastIndexOf(":"));
    const sync = () => syncScope(scope, userId, profileId);
    const run = async () => {
      if (navigator.locks) await navigator.locks.request(`nuvio-watched:${scope}`, sync);
      else await sync();
    };
    task = run().finally(() => syncTasks.delete(scope));
    syncTasks.set(scope, task);
  }
  await task;
}

export async function editWatched(
  scope: string, identity: WatchedIdentity, title: string, kind: "add" | "remove",
  episodes: EpisodeNumber[] = [], watchedAt = Date.now(), fromPlayback = false, expectedRows?: WatchedRow[],
) {
  if (getLibraryScope() !== scope) throw new Error("The active profile changed. Try again.");
  const ids = identity.ids.map(normalizedWatchId).filter(Boolean);
  const contentId = ids.find((id) => /^tt\d+$/.test(id)) ?? ids[0];
  if (!contentId || (identity.content_type === "series" && !episodes.length)) {
    throw new Error("This title has no verified playback identity.");
  }
  await changeSnapshot(scope, (snapshot) => {
    const imdb = ids.find((id) => /^tt\d+$/.test(id));
    const tmdb = ids.find((id) => /^tmdb:\d+$/.test(id));
    if (imdb && tmdb) {
      snapshot.aliases ??= {};
      snapshot.aliases[`${identity.content_type}:${tmdb}`] = imdb;
      snapshot.aliases[`${identity.content_type}:${imdb}`] = tmdb;
    }
    const current = applyWatchedEdits(snapshot.base, snapshot.pending);
    const matches = findWatched(current, expandWatchedIdentity(identity, snapshot.aliases));
    const targets = identity.content_type === "movie" ? [{ season: null, episode: null }] : episodes;
    const targetKeys = new Set(targets.map((target) => `${target.season}:${target.episode}`));
    const matched = matches.filter((row) => targetKeys.has(`${row.season}:${row.episode}`));
    let rows: WatchedRow[];
    if (kind === "remove") {
      const expected = new Map(expectedRows?.map((row) => [watchedRowKey(row), row.watched_at]));
      rows = matched.filter((row) => expected.get(watchedRowKey(row)) === row.watched_at);
      if (rows.length !== expected.size || rows.length !== matched.length) {
        throw new Error("Watched status changed. Review it and try again.");
      }
    } else {
      const markTimes = new Map(matched.map((row) => [`${row.season}:${row.episode}`, row.watched_at]));
      rows = targets.filter((target) => {
        const previous = markTimes.get(`${target.season}:${target.episode}`);
        return previous === undefined || (fromPlayback && previous < watchedAt);
      }).map((target) => {
        const existing = fromPlayback && matched.find((row) => row.season === target.season && row.episode === target.episode);
        return { ...target, content_id: existing ? existing.content_id : contentId,
          content_type: identity.content_type, title, watched_at: watchedAt };
      });
    }
    if (!rows.length) return;
    const edit = { id: crypto.randomUUID(), kind, rows, preserveExisting: !fromPlayback };
    if (scope.startsWith("guest:")) snapshot.base = applyWatchedEdits(snapshot.base, [edit]);
    else snapshot.pending.push(edit);
  });
  const pending = syncTasks.get(scope);
  void (pending ?? Promise.resolve()).then(() => {
    if (getLibraryScope() === scope) return syncWatchedHistory();
  }).catch(() => { /* The persisted edit can be retried on reconnect. */ });
}

export function isResumeHidden(
  id: string, type: string, updatedAt: number, season?: number, episode?: number, alternateId?: string,
  rows = getWatchedRows(),
) {
  if (id.startsWith("local_") || id.startsWith("torbox_") || !rows.length) return false;
  const mediaType = type === "movie" ? "movie" : "series";
  const aliases = getWatchedSnapshot()?.aliases;
  const identity = expandWatchedIdentity({ content_type: mediaType, ids: [id, alternateId] }, aliases);
  const coordinate = season != null && episode != null ? { season, episode } : undefined;
  if (shouldHideResume(rows, identity, coordinate, updatedAt)) return true;
  const item = getLibraryItem(id, undefined, mediaType) ??
    getLibraryItem(normalizedWatchId(id).replace(/^tmdb:/, ""), undefined, mediaType);
  return item ? shouldHideResume(rows, expandWatchedIdentity({
    content_type: mediaType, ids: [...identity.ids, item.id, item.imdbId, item.tmdbId, item.remoteContentId],
  }, aliases), coordinate, updatedAt) : false;
}
