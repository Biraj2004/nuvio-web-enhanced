import { supabase } from "./supabase";
import { handleInvalidTokenError } from "./useAuth";
import { getActiveProfileId } from "./profiles";
import { getLocalPlaybackSettings } from "./playbackSettings";
import { getLibraryScope } from "./library";
import { editWatched, isResumeHidden } from "./watchedHistory";
import { deviceStorageKey, readDeviceList } from "./deviceStorage";
import { cloudProgressKey, isRemovedProgress, planProgressDeletion, progressId, progressType, type CloudProgressEntry, type ProgressRemoval } from "./progressRemoval";

export interface WatchProgress {
  id: string;        // IMDb ID (tt-prefixed) if available, otherwise TMDB ID
  tmdbId?: number | string;
  type: string;      // "movie" | "tv" | "series"
  title: string;     // Show/movie title from TMDB
  poster: string;    // Backdrop or poster URL from TMDB
  season?: number;
  episode?: number;
  videoId?: string;
  episodeTitle?: string;   // Episode title for TV (shown on mobile continue watching)
  episodeThumbnail?: string; // TMDB still image for the episode
  currentTime: number;
  duration: number;
  updatedAt: number;
}

const completedPlayback = new Set<string>();
const progressLocks = new Map<string, Promise<unknown>>();
type StoredRemoval = ProgressRemoval & { pending: boolean };
const removalKey = (scope: string) => `nuvio_progress_removals_${scope}`;
const cloudKey = (scope: string) => `nuvio_cloud_progress_${scope}`;

function readRemovals(scope: string) {
  return readDeviceList<StoredRemoval>(localStorage, removalKey(scope)) ?? [];
}

function withProgressLock<T>(scope: string, operation: () => Promise<T>) {
  if (navigator.locks) return navigator.locks.request(`nuvio-progress:${scope}`, operation);
  const task = (progressLocks.get(scope) ?? Promise.resolve()).catch(() => undefined).then(operation);
  progressLocks.set(scope, task);
  return task.finally(() => { if (progressLocks.get(scope) === task) progressLocks.delete(scope); });
}

export function hasPendingProgressRemoval(scope = getLibraryScope()) {
  if (typeof window === "undefined" || !scope) return false;
  return readRemovals(scope).some((removal) => removal.pending);
}

export function clearContinueWatching(scope: string, target: ProgressRemoval) {
  if (scope !== getLibraryScope()) return false;
  const ids = [...new Set(target.ids.map(progressId).filter(Boolean))].sort();
  if (!ids.length || !Number.isFinite(target.through)) return false;
  const type = progressType(target.type);
  const previous = readRemovals(scope);
  const sameTarget = (removal: StoredRemoval) => removal.type === type &&
    removal.ids.length === ids.length && ids.every((id, index) => id === removal.ids[index]);
  const through = Math.max(target.through, previous.find(sameTarget)?.through ?? target.through);
  const signInSync = !scope.startsWith("guest:") && ids.some((id) => !id.startsWith("local_"));
  localStorage.setItem(removalKey(scope), JSON.stringify([
    ...previous.filter((removal) => !sameTarget(removal)), { ids, type, through, pending: signInSync },
  ]));
  const key = deviceStorageKey("nuvio_watch_progress", scope, getActiveProfileId());
  try {
    if (key) localStorage.setItem(key, JSON.stringify(getWatchProgress()));
    localStorage.setItem(cloudKey(scope), JSON.stringify(getCloudWatchProgress()));
  } catch { /* The saved removal still suppresses stale cache entries. */ }
  window.dispatchEvent(new Event("nuvio:watch-progress-updated"));
  if (signInSync) void syncWatchProgressFromCloud();
  return true;
}

export function getCloudWatchProgress(): CloudProgressEntry[] {
  const scope = getLibraryScope();
  if (typeof window === "undefined" || !scope) return [];
  const removals = readRemovals(scope);
  return (readDeviceList<CloudProgressEntry>(localStorage, cloudKey(scope)) ?? []).filter((row) =>
    !isRemovedProgress(removals, row.content_id, row.content_type, row.last_watched));
}

export function recoverLegacyWatchProgress() {
  const scope = getLibraryScope();
  const profileId = getActiveProfileId();
  const key = deviceStorageKey("nuvio_watch_progress", scope, profileId);
  if (!key) return false;
  const legacyKey = `nuvio_watch_progress_${profileId}`;
  const legacy: unknown = JSON.parse(localStorage.getItem(legacyKey) || "null");
  if (!Array.isArray(legacy) || !legacy.length) return false;
  const history = [...getWatchProgress(), ...legacy].filter((item): item is WatchProgress =>
    item && typeof item.id === "string" && typeof item.updatedAt === "number" && Number.isFinite(item.updatedAt));
  const unique = new Map<string, WatchProgress>();
  for (const item of history.sort((a, b) => b.updatedAt - a.updatedAt)) {
    const identity = JSON.stringify([item.type === "movie", item.id, item.season, item.episode]);
    if (!unique.has(identity)) unique.set(identity, item);
  }
  localStorage.setItem(key, JSON.stringify([...unique.values()].slice(0, 30)));
  localStorage.removeItem(legacyKey);
  window.dispatchEvent(new Event("nuvio:watch-progress-updated"));
  return true;
}

export async function saveWatchProgress(progress: WatchProgress) {
  if (typeof window === "undefined") return;

  const isLocal = String(progress.id).startsWith("local_");
  const settings = getLocalPlaybackSettings();

  if (isLocal && !settings.localWatchHistoryEnabled) {
    return;
  }
  
  const percent = progress.duration > 0 ? (progress.currentTime / progress.duration) : 0;
  const profileId = getActiveProfileId();
  const scope = getLibraryScope();
  const profileKey = deviceStorageKey("nuvio_watch_progress", scope, profileId);
  if (!profileKey || !scope) return;
  const isTv = progress.type === "tv" || progress.type === "series";
  const contentType = isTv ? "series" : "movie";
  const contentId = String(progress.id);
  if (isRemovedProgress(readRemovals(scope), contentId, contentType, progress.updatedAt)) return;
  const coordinates = progress.season != null && progress.episode != null
    ? [{ season: progress.season, episode: progress.episode }] : [];
  const complete = percent >= 0.95;
  const completionKey = JSON.stringify([scope, contentType, contentId, progress.season, progress.episode]);
  if (!complete) completedPlayback.delete(completionKey);
  else if (completedPlayback.has(completionKey)) return;

  // 1. Save locally for instantaneous UI updates
  try {
    const existingStr = localStorage.getItem(profileKey);
    let allProgress: WatchProgress[] = existingStr ? JSON.parse(existingStr) : [];
    
    allProgress = allProgress.filter(p => {
      if (String(p.id) !== contentId || (p.type !== "movie") !== isTv) return true;
      return complete && isTv && (p.season !== progress.season || p.episode !== progress.episode);
    });
    
    if (percent < 0.95 && progress.currentTime > 5) {
      allProgress.unshift(progress);
    }
    
    allProgress = allProgress.slice(0, 30);
    localStorage.setItem(profileKey, JSON.stringify(allProgress));
  } catch (e) {
    console.error("Failed to save watch progress locally", e);
  }

  // If local testing (indicated by "local_" prefix), skip cloud sync
  if (isLocal) {
    return;
  }

  // 2. Sync cross-platform via NuvioDesktop Supabase RPC Architecture
  try {
    if (complete && scope && (!isTv || coordinates.length)) {
      await editWatched(scope, { content_type: contentType, ids: [contentId, progress.tmdbId] },
        progress.title || "", "add", coordinates, progress.updatedAt, true);
      completedPlayback.add(completionKey);
    }
    await withProgressLock(scope, async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session || getLibraryScope() !== scope || scope !== `${session.user.id}:${profileId}` ||
        isRemovedProgress(readRemovals(scope), contentId, contentType, progress.updatedAt)) return;

      // video_id: mobile uses Stremio-style "{id}:{season}:{episode}" for TV.
      // This is what mobile keys its local metadata cache on for thumbnails.
      const videoId = progress.videoId || ((isTv && progress.season != null && progress.episode != null)
        ? `${contentId}:${progress.season}:${progress.episode}`
        : contentId);

      const progressKey = cloudProgressKey(contentId, progress.season, progress.episode);

      const entry = {
        content_id: contentId,
        content_type: contentType,
        video_id: videoId,
        season: progress.season ?? null,
        episode: progress.episode ?? null,
        position: Math.floor(progress.currentTime * 1000), // Mobile/Desktop expect ms
        duration: Math.floor(progress.duration * 1000),
        last_watched: progress.updatedAt,
        progress_key: progressKey
      };

      if (complete) {
        if (isTv && !coordinates.length) return;
        // Natural playback completion retains the existing resume cleanup.
        const { error: delErr } = await supabase.rpc("sync_delete_watch_progress", {
          p_profile_id: profileId,
          p_keys: [progressKey]
        });
        if (delErr) handleInvalidTokenError(delErr);

      } else {
        // Push in-progress entry.
        const { error: pushErr } = await supabase.rpc("sync_push_watch_progress", {
          p_profile_id: profileId,
          p_entries: [entry]
        });
        if (pushErr) handleInvalidTokenError(pushErr);
      }
    });
  } catch (e) {
    console.error("Failed to sync watch progress to cloud", e);
    handleInvalidTokenError(e);
  }
}

export function getWatchProgress(): WatchProgress[] {
  if (typeof window === "undefined") return [];
  try {
    const scope = getLibraryScope();
    if (!scope) return [];
    const key = deviceStorageKey("nuvio_watch_progress", scope, getActiveProfileId());
    const removals = readRemovals(scope);
    return (readDeviceList<WatchProgress>(localStorage, key) ?? []).filter((row) =>
      !isRemovedProgress(removals, row.id, row.type, row.updatedAt));
  } catch {
    return [];
  }
}

export async function syncWatchProgressFromCloud(): Promise<CloudProgressEntry[] | undefined> {
  if (typeof window === "undefined") return;
  const scope = getLibraryScope();
  const profileId = getActiveProfileId();
  if (!scope || scope.startsWith("guest:")) return;
  try {
    return await withProgressLock(scope, async () => {
      const { data: { session } } = await supabase.auth.getSession();
      const active = () => getLibraryScope() === scope && scope === `${session?.user.id}:${profileId}`;
      if (!active()) return;

      const { data, error } = await supabase.rpc("sync_pull_watch_progress", {
        p_profile_id: profileId,
        p_limit: 100,
      });
      if (error) {
        handleInvalidTokenError(error);
        return;
      }
      if (!active() || !Array.isArray(data)) return;

      const rows = data as CloudProgressEntry[];
      const removals = readRemovals(scope);
      const fingerprint = JSON.stringify(removals);
      const { keys, blocked } = planProgressDeletion(rows, removals);
      let synced = !blocked;
      if (keys.length) {
        const { error: deleteError } = await supabase.rpc("sync_delete_watch_progress", {
          p_profile_id: profileId,
          p_keys: keys,
        });
        if (deleteError) {
          synced = false;
          handleInvalidTokenError(deleteError);
        }
      }
      if (!active()) return;
      const current = readRemovals(scope);
      if (synced && JSON.stringify(current) === fingerprint && current.some((removal) => removal.pending)) {
        localStorage.setItem(removalKey(scope), JSON.stringify(current.map((removal) => ({ ...removal, pending: false }))));
      }
      const visible = rows.filter((row) => !isRemovedProgress(current, row.content_id, row.content_type, row.last_watched));
      localStorage.setItem(cloudKey(scope), JSON.stringify(visible));
      window.dispatchEvent(new Event("nuvio:watch-progress-updated"));
      return visible;
    });
  } catch (error) {
    handleInvalidTokenError(error);
  }
}

export function getResumeTime(id: string, type: string, season?: number, episode?: number, imdbId?: string): number {
  const ids = new Set([id, imdbId].filter((value): value is string => Boolean(value)).map(progressId));
  const match = (contentId: string | number, contentType: string, rowSeason?: number | null, rowEpisode?: number | null) =>
    ids.has(progressId(contentId)) && progressType(contentType) === progressType(type) &&
    (rowSeason ?? undefined) === season && (rowEpisode ?? undefined) === episode;
  const local = getWatchProgress().find((row) => match(row.id, row.type, row.season, row.episode));
  const cloud = getCloudWatchProgress().find((row) => match(row.content_id, row.content_type, row.season, row.episode));
  if (cloud && typeof cloud.position === "number" && (!local || cloud.last_watched > local.updatedAt)) {
    return isResumeHidden(id, type, cloud.last_watched, season, episode, imdbId) ? 0 : cloud.position / 1000;
  }
  return local && !isResumeHidden(id, type, local.updatedAt, season, episode, imdbId) ? local.currentTime : 0;
}
