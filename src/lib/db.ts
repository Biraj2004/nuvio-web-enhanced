"use client";

import Dexie, { Table } from "dexie";
import type { LibraryItem } from "./library";
import type { LibrarySnapshot } from "./libraryState";
import type { WatchedSnapshot } from "./watchedState";
import { deviceStorageKey, readDeviceList } from "./deviceStorage";
import { MAX_LOCAL_BACKUP_BYTES, mergeBackupProgress, parseLocalBackup, WEB_PLAYER_KEYS } from "./localBackup";
import type { WatchProgress } from "./watchProgress";
import type { ManagedAddon } from "./addons";
import type { PluginRepository } from "./plugins";
import { getActiveProfileId } from "./profiles";

export interface DexieLibraryItem {
  id: string; // content_id or TMDB id
  imdbId?: string;
  tmdbId?: number | string;
  profileId: number;
  contentType: string; // movie, series, anime
  title: string;
  posterPath?: string | null;
  backdropPath?: string | null;
  overview?: string;
  releaseDate?: string;
  rating?: number;
  genres?: string[];
  addedAt: number;
  source?: "account" | "web";
  syncedWithCloud?: boolean;
}

export interface DexieWatchRecord {
  progressKey: string;
  profileId: number;
  contentId: string;
  contentType: string;
  title: string;
  season?: number | null;
  episode?: number | null;
  currentTime: number;
  duration: number;
  lastWatched: number;
}

export interface DexieSetting {
  key: string;
  value: unknown;
  updatedAt: number;
}

/**
 * NuvioDatabase — Client-side offline IndexedDB storage powered by Dexie.js.
 * Stores local library snapshots, watch progress, and custom web preferences.
 */
class NuvioDatabase extends Dexie {
  library!: Table<DexieLibraryItem, string>;
  librarySnapshots!: Table<LibrarySnapshot, string>;
  watchedSnapshots!: Table<WatchedSnapshot, string>;
  watchHistory!: Table<DexieWatchRecord, string>;
  settings!: Table<DexieSetting, string>;

  constructor() {
    super("NuvioWebDB");
    this.version(1).stores({
      library: "&id, profileId, contentType, title, addedAt",
      watchHistory: "&progressKey, profileId, contentId, contentType, lastWatched",
      settings: "&key, updatedAt",
    });
    this.version(2).stores({ librarySnapshots: "&scope" });
    this.version(3).stores({ watchedSnapshots: "&scope" });
  }
}

export const db = typeof window !== "undefined" ? new NuvioDatabase() : null;

/**
 * Persists a list of LibraryItems to IndexedDB for the given profile.
 */
export async function saveLibraryToIndexedDB(
  items: LibraryItem[],
  profileId: number
): Promise<void> {
  if (!db) return;
  try {
    const records: DexieLibraryItem[] = items.map((i) => ({
      id: String(i.id),
      imdbId: i.imdbId,
      tmdbId: i.tmdbId,
      profileId,
      contentType: i.category,
      title: i.title,
      posterPath: i.posterPath,
      backdropPath: i.backdropPath,
      overview: i.overview,
      releaseDate: i.releaseDate,
      rating: i.rating,
      genres: i.genres,
      addedAt: i.addedAt,
      source: i.source || "account",
      syncedWithCloud: i.syncedWithCloud !== false,
    }));

    await db.transaction("rw", db.library, async () => {
      // Clear old records for this profile and bulk put the updated ones
      await db.library.where("profileId").equals(profileId).delete();
      await db.library.bulkPut(records);
    });
  } catch (err) {
    console.warn("Failed to persist library to IndexedDB:", err);
  }
}

/**
 * Retrieves all saved library items for a profile from IndexedDB.
 */
export async function getLibraryFromIndexedDB(profileId: number): Promise<LibraryItem[]> {
  if (!db) return [];
  try {
    const records = await db.library.where("profileId").equals(profileId).toArray();
    return records.map((r: DexieLibraryItem) => ({
      id: r.id,
      imdbId: r.imdbId,
      tmdbId: r.tmdbId,
      title: r.title,
      type: r.contentType === "series" ? "series" : "movie",
      category: (r.contentType as LibraryItem["category"]) || "movie",
      posterPath: r.posterPath || null,
      backdropPath: r.backdropPath || null,
      overview: r.overview || "",
      releaseDate: r.releaseDate || "",
      rating: r.rating,
      genres: r.genres || [],
      addedAt: r.addedAt || Date.now(),
      source: r.source || "account",
      syncedWithCloud: r.syncedWithCloud !== false,
    }));
  } catch (err) {
    console.warn("Failed to read library from IndexedDB:", err);
    return [];
  }
}

/**
 * Saves a single setting into IndexedDB.
 */
export async function setIndexedDBSetting(key: string, value: unknown): Promise<void> {
  if (!db) return;
  try {
    await db.settings.put({
      key,
      value,
      updatedAt: Date.now(),
    });
  } catch (err) {
    console.warn(`Failed to set IndexedDB setting [${key}]:`, err);
  }
}

/**
 * Retrieves a single setting from IndexedDB.
 */
export async function getIndexedDBSetting<T = unknown>(key: string, fallback?: T): Promise<T | undefined> {
  if (!db) return fallback;
  try {
    const record = await db.settings.get(key);
    return record ? (record.value as T) : fallback;
  } catch (err) {
    console.warn(`Failed to get IndexedDB setting [${key}]:`, err);
    return fallback;
  }
}

export async function getDatabaseStats() {
  const { getLibraryScope, getLibraryItems } = await import("./library");
  const { getWatchProgress } = await import("./watchProgress");
  const scope = getLibraryScope();
  const profileId = getActiveProfileId();
  return {
    libraryCount: getLibraryItems().length,
    historyCount: getWatchProgress().length,
    addonsCount: readDeviceList(localStorage, deviceStorageKey("nuvio_addons", scope, profileId))?.length ?? 0,
    pluginsCount: readDeviceList(localStorage, deviceStorageKey("nuvio_plugin_repos", scope, profileId))?.length ?? 0,
  };
}

/** Exports local snapshots for this account and provider lists for the active profile. */
export async function exportLocalBackup(): Promise<string> {
  const { getLibraryScope } = await import("./library");
  const { applyLibraryEdits } = await import("./libraryState");
  const scope = getLibraryScope();
  const profileId = getActiveProfileId();
  if (!scope || !db) throw new Error("Wait for local storage and your profile to load.");
  const prefix = scope.slice(0, scope.lastIndexOf(":") + 1);
  const library: Record<string, LibraryItem[]> = {};
  const watchHistory: Record<string, WatchProgress[]> = {};
  for (let i = 1; i <= 6; i++) {
    const snapshot = await db.librarySnapshots.get(prefix + i);
    if (getLibraryScope() !== scope) throw new Error("The active profile changed. Export again from the intended profile.");
    if (snapshot) library[`profile_${i}`] = applyLibraryEdits(
      [...snapshot.base, ...snapshot.local], snapshot.pending, snapshot.categories,
    );
    const rows = readDeviceList<WatchProgress>(localStorage, deviceStorageKey("nuvio_watch_progress", scope, i));
    if (rows) watchHistory[`profile_${i}`] = rows;
  }
  const backup = JSON.stringify({
    app: "Nuvio Web Enhanced", version: "1.0.0", exportedAt: new Date().toISOString(),
    library, watchHistory,
    addons: readDeviceList<ManagedAddon>(localStorage, deviceStorageKey("nuvio_addons", scope, profileId)) ?? [],
    plugins: readDeviceList<PluginRepository>(localStorage, deviceStorageKey("nuvio_plugin_repos", scope, profileId)) ?? [],
    defaultExternalPlayer: localStorage.getItem(WEB_PLAYER_KEYS[0]) ?? "system",
    alwaysExternalPlayer: localStorage.getItem(WEB_PLAYER_KEYS[1]) === "true",
    elementJsSource: localStorage.getItem(WEB_PLAYER_KEYS[2]) ?? "cdn",
    playerEngine: localStorage.getItem(WEB_PLAYER_KEYS[3]) ?? "movi-player",
  }, null, 2);
  if (new TextEncoder().encode(backup).byteLength > MAX_LOCAL_BACKUP_BYTES) {
    throw new Error("This backup is larger than the 5 MB restore limit.");
  }
  return backup;
}

export async function restoreLocalBackup(json: string, expectedScope: string) {
  const backup = parseLocalBackup(json);
  const { getLibraryScope, deduplicateLibraryItems, observeLibrarySnapshot } = await import("./library");
  if (!db || getLibraryScope() !== expectedScope) throw new Error("The active profile changed. Reopen the backup to continue.");
  const scope = expectedScope;
  const profileId = getActiveProfileId();
  const prefix = scope.slice(0, scope.lastIndexOf(":") + 1);
  const database = db;
  const guest = scope.startsWith("guest:");
  const updated: LibrarySnapshot[] = [];
  const previous = new Map<string, string | null>();
  const write = (key: string, value: string) => {
    previous.set(key, localStorage.getItem(key));
    localStorage.setItem(key, value);
  };
  const mergeProviders = <T extends { url: string; sort_order: number }>(key: string, rows: T[]) => {
    if (!rows.length) return;
    const existing = readDeviceList<T>(localStorage, key) ?? [];
    const providers = new Map(existing.map((row) => [row.url, row]));
    let order = existing.reduce((largest, row) =>
      Number.isFinite(row.sort_order) ? Math.max(largest, row.sort_order) : largest, -1) + 1;
    for (const row of rows) {
      if (!providers.has(row.url)) providers.set(row.url, { ...row, sort_order: order++ });
    }
    write(key, JSON.stringify([...providers.values()]));
  };

  try {
    await database.transaction("rw", database.librarySnapshots, async () => {
      for (const { profileId: slot, rows } of backup.library) {
        if (!rows.length) continue;
        const target = prefix + slot;
        const snapshot = await database.librarySnapshots.get(target) ?? {
          scope: target, base: [], local: [], pending: [], categories: {},
        };
        const existing = deduplicateLibraryItems([...snapshot.base, ...snapshot.local]);
        snapshot.local = [...snapshot.local, ...deduplicateLibraryItems([...existing, ...rows]).slice(existing.length)];
        await database.librarySnapshots.put(snapshot);
        updated.push(snapshot);
      }

      if (getLibraryScope() !== scope) throw new Error("The active profile changed. Reopen the backup to continue.");
      for (const { profileId: slot, rows } of backup.progress) {
        if (!rows.length) continue;
        const key = deviceStorageKey("nuvio_watch_progress", scope, slot)!;
        write(key, JSON.stringify(mergeBackupProgress(readDeviceList<WatchProgress>(localStorage, key) ?? [], rows)));
      }
      if (guest) {
        mergeProviders(deviceStorageKey("nuvio_addons", scope, profileId)!, backup.addons);
        mergeProviders(deviceStorageKey("nuvio_plugin_repos", scope, profileId)!, backup.plugins);
      }
      for (const [key, value] of backup.preferences) write(key, value);
    });
  } catch (error) {
    for (const [key, value] of previous) {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
    throw error;
  }

  for (const snapshot of updated) observeLibrarySnapshot(snapshot, snapshot.scope);
  window.dispatchEvent(new Event("nuvio:watch-progress-updated"));
  return !guest && (backup.addons.length > 0 || backup.plugins.length > 0)
    ? "Backup merged on this device. Account-managed add-ons and plugins were skipped."
    : "Backup merged on this device.";
}

export function resetWebPlayerPreferences() {
  for (const key of WEB_PLAYER_KEYS) localStorage.removeItem(key);
}
