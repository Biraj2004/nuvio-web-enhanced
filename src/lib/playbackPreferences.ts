export interface PlaybackSettings {
  preferredAudioLanguage: string;
  secondaryAudioLanguage: string;
  preferredSubtitleLanguage: string;
  secondarySubtitleLanguage: string;
  useForcedSubtitles: boolean;
  showOnlyPreferredLanguages: boolean;
  addonSubtitleStartup: string;

  subtitleSize: number;
  verticalOffset: number;
  subtitleBold: boolean;
  subtitleTextColor: string;
  subtitleBackgroundColor: string;
  subtitleOutline: boolean;

  skipIntroEnabled: boolean;
  animeSkipEnabled: boolean;
  localWatchHistoryEnabled: boolean;
  defaultExternalPlayer?: string;
  alwaysUseExternalPlayer?: boolean;
}

export const DEFAULT_PLAYBACK_SETTINGS: PlaybackSettings = {
  preferredAudioLanguage: "en",
  secondaryAudioLanguage: "none",
  preferredSubtitleLanguage: "en",
  secondarySubtitleLanguage: "none",
  useForcedSubtitles: false,
  showOnlyPreferredLanguages: false,
  addonSubtitleStartup: "Preferred only",

  subtitleSize: 12,
  verticalOffset: 20,
  subtitleBold: false,
  subtitleTextColor: "#FFFFFFFF",
  subtitleBackgroundColor: "#00000000",
  subtitleOutline: false,

  skipIntroEnabled: true,
  animeSkipEnabled: false,
  localWatchHistoryEnabled: false,
  defaultExternalPlayer: "system",
  alwaysUseExternalPlayer: false,
};

export const PLAYBACK_CLOUD_KEYS = {
  preferredAudioLanguage: "preferred_audio_language",
  secondaryAudioLanguage: "secondary_preferred_audio_language",
  preferredSubtitleLanguage: "preferred_subtitle_language",
  secondarySubtitleLanguage: "secondary_preferred_subtitle_language",
  useForcedSubtitles: "subtitle_use_forced_subtitles",
  showOnlyPreferredLanguages: "subtitle_show_only_preferred_languages",
  addonSubtitleStartup: "addon_subtitle_startup_mode",
  subtitleSize: "subtitle_font_size_sp",
  verticalOffset: "subtitle_bottom_offset",
  subtitleBold: "subtitle_bold",
  subtitleTextColor: "subtitle_text_color",
  subtitleBackgroundColor: "subtitle_background_color",
  subtitleOutline: "subtitle_outline_enabled",
  skipIntroEnabled: "skip_intro_enabled",
  animeSkipEnabled: "anime_skip_enabled",
  localWatchHistoryEnabled: "local_watch_history_enabled",
  defaultExternalPlayer: "default_external_player",
  alwaysUseExternalPlayer: "always_use_external_player",
} satisfies Record<keyof PlaybackSettings, string>;

const preferenceKeys = Object.keys(PLAYBACK_CLOUD_KEYS) as (keyof PlaybackSettings)[];

export function readPlaybackChanges(input: unknown): Partial<PlaybackSettings> {
  if (!input || typeof input !== "object") return {};
  const record = input as Record<string, unknown>;
  return Object.fromEntries(preferenceKeys.flatMap((key) => {
    const value = record[key];
    return typeof value === typeof DEFAULT_PLAYBACK_SETTINGS[key] &&
      (typeof value !== "number" || Number.isFinite(value)) ? [[key, value]] : [];
  }));
}

export function applyCloudPlaybackSettings(
  cloud: Record<string, { value?: unknown }>,
  local: Partial<PlaybackSettings>,
  pending: Partial<PlaybackSettings>,
): PlaybackSettings {
  const fields = Object.fromEntries(preferenceKeys.map((key) => [key, cloud[PLAYBACK_CLOUD_KEYS[key]]?.value]));
  return { ...DEFAULT_PLAYBACK_SETTINGS, ...local, ...readPlaybackChanges(fields), ...pending };
}

export function remainingPlaybackChanges(current: Partial<PlaybackSettings>, sent: Partial<PlaybackSettings>) {
  return Object.fromEntries(Object.entries(current).filter(([key, value]) => sent[key as keyof PlaybackSettings] !== value));
}
