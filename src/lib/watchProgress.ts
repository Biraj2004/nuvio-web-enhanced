import { supabase } from "./supabase";
import { handleInvalidTokenError } from "./useAuth";
import { getActiveProfileId } from "./profiles";
import { getLocalPlaybackSettings } from "./playbackSettings";
import { getLibraryScope } from "./library";
import { editWatched, isResumeHidden } from "./watchedHistory";
import { deviceStorageKey } from "./deviceStorage";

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
  if (!profileKey) return;
  const isTv = progress.type === "tv" || progress.type === "series";
  const contentType = isTv ? "series" : "movie";
  const contentId = String(progress.id);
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
    const { data: { session } } = await supabase.auth.getSession();
    if (!session || !scope || getLibraryScope() !== scope ||
      scope !== `${session.user.id}:${profileId}`) return;

    // video_id: mobile uses Stremio-style "{id}:{season}:{episode}" for TV.
    // This is what mobile keys its local metadata cache on for thumbnails.
    const videoId = progress.videoId || ((isTv && progress.season != null && progress.episode != null)
      ? `${contentId}:${progress.season}:${progress.episode}`
      : contentId);

    const progressKey = (progress.season !== undefined && progress.episode !== undefined)
      ? `${contentId}_s${progress.season}e${progress.episode}`
      : contentId;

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
  } catch (e) {
    console.error("Failed to sync watch progress to cloud", e);
    handleInvalidTokenError(e);
  }
}

export function getWatchProgress(): WatchProgress[] {
  if (typeof window === "undefined") return [];
  try {
    const key = deviceStorageKey("nuvio_watch_progress", getLibraryScope(), getActiveProfileId());
    const existingStr = key ? localStorage.getItem(key) : null;
    return existingStr ? JSON.parse(existingStr) : [];
  } catch {
    return [];
  }
}

export async function syncWatchProgressFromCloud() {
  if (typeof window === "undefined") return;
  const scope = getLibraryScope();
  const profileId = getActiveProfileId();
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session || scope !== `${session.user.id}:${profileId}`) return;

    const { data, error } = await supabase.rpc("sync_pull_watch_progress", {
      p_profile_id: profileId,
      p_limit: 100
    });

    if (error) {
      handleInvalidTokenError(error);
      return;
    }
    if (getLibraryScope() !== scope) return;
    if (!data) return [];

    // Cache the raw desktop RPC records so we can check them instantly on playback
    localStorage.setItem(`nuvio_cloud_progress_${scope}`, JSON.stringify(data));
    window.dispatchEvent(new Event("nuvio:watch-progress-updated"));
    return data;
  } catch (e) {
    console.error("Error pulling cloud progress", e);
    handleInvalidTokenError(e);
    return [];
  }
}

export function getResumeTime(id: string, type: string, season?: number, episode?: number, imdbId?: string): number {
  const local = getWatchProgress();
  const matchesType = (a?: string, b?: string) =>
    a === b || ((a === "series" || a === "tv") && (b === "series" || b === "tv"));
  const localFound = local.find(p =>
    (String(p.id) === String(id) || (imdbId && String(p.id) === String(imdbId))) &&
    matchesType(p.type, type) &&
    p.season === season &&
    p.episode === episode
  );
  
  console.log("[getResumeTime] Input:", { id, type, season, episode, imdbId });
  console.log("[getResumeTime] Local found:", localFound);

  try {
    const cloudStr = localStorage.getItem(`nuvio_cloud_progress_${getLibraryScope()}`);
    console.log("[getResumeTime] Cloud string from localStorage exists:", !!cloudStr);
    if (cloudStr) {
      interface CloudProgressRow {
        content_id?: string | number;
        content_type?: string;
        season?: number | null;
        episode?: number | null;
        position?: number;
        duration?: number;
        last_watched?: number;
      }
      const cloudData = JSON.parse(cloudStr) as CloudProgressRow[];
      console.log("[getResumeTime] Cloud data length:", cloudData?.length);
      const cloudFound = cloudData.find((p) => {
        const idMatch = (String(p.content_id) === String(id) || (imdbId && String(p.content_id) === String(imdbId)));
        const typeMatch = (p.content_type === type || (p.content_type === "series" && type === "tv") || (p.content_type === "tv" && type === "series"));
        const seasonMatch = p.season === (season || null);
        const episodeMatch = p.episode === (episode || null);
        
        // Log individual item check if it matches content_id
        if (String(p.content_id) === String(id) || (imdbId && String(p.content_id) === String(imdbId))) {
          console.log("[getResumeTime] Content ID match details:", {
            p_content_id: p.content_id,
            idMatch,
            typeMatch,
            seasonMatch,
            episodeMatch,
            p_season: p.season,
            p_episode: p.episode
          });
        }
        return idMatch && typeMatch && seasonMatch && episodeMatch;
      });
      
      console.log("[getResumeTime] Cloud found:", cloudFound);

      if (cloudFound && typeof cloudFound.position === "number") {
        const cloudTimeSecs = cloudFound.position / 1000;
        const lastWatched = cloudFound.last_watched ?? 0;
        console.log("[getResumeTime] Cloud time (s):", cloudTimeSecs);
        // Use cloud time if it's more recent than local time
        if (!localFound || lastWatched > localFound.updatedAt) {
          console.log("[getResumeTime] Returning cloud time");
          return isResumeHidden(id, type, lastWatched, season, episode, imdbId) ? 0 : cloudTimeSecs;
        }
      }
    }
  } catch (e) {
    console.error("[getResumeTime] Error parsing/matching cloud progress", e);
  }

  return localFound && !isResumeHidden(id, type, localFound.updatedAt, season, episode, imdbId)
    ? localFound.currentTime : 0;
}
