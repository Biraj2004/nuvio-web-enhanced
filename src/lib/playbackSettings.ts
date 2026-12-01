import { supabase } from "./supabase";
import { getActiveProfileId } from "./profiles";
import { handleInvalidTokenError } from "./useAuth";
import {
  applyCloudPlaybackSettings, DEFAULT_PLAYBACK_SETTINGS, PLAYBACK_CLOUD_KEYS,
  readPlaybackChanges, remainingPlaybackChanges, type PlaybackSettings,
} from "./playbackPreferences";

export { DEFAULT_PLAYBACK_SETTINGS };
export type { PlaybackSettings };

const browserFallback = new Map<string, string>();
const inFlightSaves = new Map<string, Promise<boolean>>();

export function readBrowserPreference(key: string): string | null {
  if (typeof window === "undefined") return null;
  if (browserFallback.has(key)) return browserFallback.get(key) ?? null;
  try { return localStorage.getItem(key); } catch { return null; }
}

export function writeBrowserPreference(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    browserFallback.delete(key);
    return true;
  } catch {
    browserFallback.set(key, value);
    return false;
  }
}

export function playbackCacheKey(profileId: number) {
  return `nuvio_playback_settings_${profileId}`;
}

const pendingKey = (ownerId: string, profileId: number) => `nuvio_playback_pending_${ownerId}_${profileId}`;

function parseChanges(raw: string | null) {
  try { return readPlaybackChanges(raw ? JSON.parse(raw) : null); } catch { return {}; }
}

export function getLocalPlaybackSettings(profileId = getActiveProfileId()): PlaybackSettings {
  return {
    ...DEFAULT_PLAYBACK_SETTINGS,
    defaultExternalPlayer: readBrowserPreference("nuvio.default_external_player") || DEFAULT_PLAYBACK_SETTINGS.defaultExternalPlayer,
    alwaysUseExternalPlayer: readBrowserPreference("nuvio.always_external_player") === "true",
    ...parseChanges(readBrowserPreference(playbackCacheKey(profileId))),
  };
}

function cacheSettings(profileId: number, settings: PlaybackSettings) {
  const saved = writeBrowserPreference(playbackCacheKey(profileId), JSON.stringify(settings));
  if (getActiveProfileId() === profileId) {
    writeBrowserPreference("nuvio.default_external_player", settings.defaultExternalPlayer ?? "system");
    writeBrowserPreference("nuvio.always_external_player", String(settings.alwaysUseExternalPlayer ?? false));
  }
  return saved;
}

type SettingsBlob = {
  version?: number;
  features?: { player_settings?: Record<string, { type?: string; value?: unknown }> };
};

function playerSettingsBlob(data: unknown): SettingsBlob | undefined {
  const row = (Array.isArray(data) ? data[0] : data) as { settings_json?: unknown } | null;
  const blob = row?.settings_json;
  return blob && typeof blob === "object" && !Array.isArray(blob) ? blob as SettingsBlob : undefined;
}

const cloudParams = (profileId: number) => ({ p_platform: "mobile", p_profile_id: profileId });

export async function pullPlaybackSettings(profileId = getActiveProfileId()): Promise<PlaybackSettings> {
  if (typeof window === "undefined") return DEFAULT_PLAYBACK_SETTINGS;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return getLocalPlaybackSettings(profileId);

    const key = pendingKey(session.user.id, profileId);
    const cacheBefore = readBrowserPreference(playbackCacheKey(profileId));
    const pendingBefore = readBrowserPreference(key);
    const { data, error } = await supabase.rpc("sync_pull_profile_settings_blob", cloudParams(profileId));
    if (error) {
      handleInvalidTokenError(error);
      return getLocalPlaybackSettings(profileId);
    }

    const pending = parseChanges(readBrowserPreference(key));
    if (Object.keys(pending).length) void syncPendingPlaybackSettings(profileId, session.user.id);
    const local = getLocalPlaybackSettings(profileId);
    const cloud = playerSettingsBlob(data)?.features?.player_settings;
    if (!cloud || cacheBefore !== readBrowserPreference(playbackCacheKey(profileId)) ||
      pendingBefore !== readBrowserPreference(key)) return local;

    const settings = applyCloudPlaybackSettings(cloud, local, pending);
    cacheSettings(profileId, settings);
    return settings;
  } catch (error) {
    handleInvalidTokenError(error);
    return getLocalPlaybackSettings(profileId);
  }
}

export function syncPendingPlaybackSettings(profileId: number, ownerId: string): Promise<boolean> {
  const key = pendingKey(ownerId, profileId);
  const active = inFlightSaves.get(key);
  if (active) return active;

  const drain = async () => {
    for (;;) {
      if (!Object.keys(parseChanges(readBrowserPreference(key))).length) return true;
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user.id !== ownerId) return false;

      const { data, error: pullError } = await supabase.rpc("sync_pull_profile_settings_blob", cloudParams(profileId));
      if (pullError) {
        handleInvalidTokenError(pullError);
        return false;
      }
      const { data: { session: currentSession } } = await supabase.auth.getSession();
      if (currentSession?.user.id !== ownerId) return false;
      const pending = parseChanges(readBrowserPreference(key));
      if (!Object.keys(pending).length) return true;

      const blob = playerSettingsBlob(data) ?? { version: 3 };
      const player = { ...blob.features?.player_settings };
      for (const [field, value] of Object.entries(pending)) {
        const type = typeof value === "number" ? "int" : typeof value;
        player[PLAYBACK_CLOUD_KEYS[field as keyof PlaybackSettings]] = { type, value };
      }
      let clientId = readBrowserPreference("nuvio_sync_client_id");
      if (!clientId) {
        clientId = crypto.randomUUID();
        writeBrowserPreference("nuvio_sync_client_id", clientId);
      }
      const { error } = await supabase.rpc("sync_push_profile_settings_blob", {
        ...cloudParams(profileId),
        p_settings_json: { ...blob, features: { ...blob.features, player_settings: player } },
        p_origin_client_id: clientId,
      });
      if (error) {
        handleInvalidTokenError(error);
        return false;
      }

      const remaining = remainingPlaybackChanges(parseChanges(readBrowserPreference(key)), pending);
      writeBrowserPreference(key, JSON.stringify(remaining));
    }
  };

  const run = async (): Promise<boolean> => {
    if (typeof navigator !== "undefined" && navigator.locks) return await navigator.locks.request(key, drain);
    return drain();
  };
  const request = Promise.resolve().then(run)
    .catch((error) => { handleInvalidTokenError(error); return false; })
    .finally(() => inFlightSaves.delete(key));
  inFlightSaves.set(key, request);
  return request;
}
export async function pushPlaybackSettings(
  changes: Partial<PlaybackSettings>,
  ownerId: string | null,
  profileId = getActiveProfileId(),
): Promise<"synced" | "local" | "session"> {
  const saved = cacheSettings(profileId, { ...getLocalPlaybackSettings(profileId), ...changes });
  if (ownerId) {
    const key = pendingKey(ownerId, profileId);
    writeBrowserPreference(key, JSON.stringify({
      ...parseChanges(readBrowserPreference(key)),
      ...changes,
    }));
    if (await syncPendingPlaybackSettings(profileId, ownerId)) return "synced";
  }
  return saved ? "local" : "session";
}
