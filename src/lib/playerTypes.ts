import type { SubtitleItem } from "./addonService";

export interface SubtitleCue {
  start: number;
  end: number;
  text: string;
}

export type SubtitleEdge = "none" | "shadow" | "outline" | "raised";

export interface SubtitleStyle {
  color: string;
  bgColor: string;
  sizePct: number;
  bgPct: number;
  edge: SubtitleEdge;
}

export interface PlayerMediaTrack {
  id: number;
  name?: string;
  language?: string;
  label?: string;
  forced?: boolean;
  active?: boolean;
  codec?: string;
  channels?: number;
}

export interface TracksChangeDetail {
  audio?: PlayerMediaTrack[];
  subtitle?: PlayerMediaTrack[];
}

export interface NativeAudioTrack {
  id?: string;
  language?: string;
  label?: string;
  enabled: boolean;
}

export type NavigatorWithUserActivation = Navigator & {
  userActivation?: { hasBeenActive: boolean };
};

export interface DocumentWithWebkitFullscreen extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  webkitCancelFullScreen?: () => Promise<void> | void;
}

export interface ElementWithWebkitFullscreen extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
  webkitEnterFullscreen?: () => void;
}

export interface MoviShakaCorePlayer {
  fileSize?: number;
  configure?: (cfg: Record<string, unknown>) => void;
  destroy?: () => void;
  unload?: () => void;
  getState?: () => string;
  getMediaElement?: () => HTMLVideoElement | null;
  getStats?: () => Record<string, string | number>;
  getNetworkSpeed?: () => number;
  isFileSource?: () => boolean;
  setMuted?: (muted: boolean) => void;
  muted?: boolean;
  stopPauseBuffering?: () => void;
  selectAudioTrack?: (id: number) => void;
  isNativeAudioActive?: () => boolean;
  useMuxedAudio?: () => void;
  selectSubtitleTrack?: (id: number | null) => void;
  isSoftwareDecoding?: () => boolean;
  audioDecoder?: { setDownmix?: (v: boolean) => void };
  audioRenderer?: {
    setOutputChannelCount?: (n: number) => void;
    audioContext?: { state?: string };
  };
}

export interface MoviPlayerElement extends HTMLElement {
  src?: string | File;
  player?: MoviShakaCorePlayer | null;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  paused?: boolean;
  playbackRate: number;
  playbackrate?: number;
  subtitleDelay?: number;
  audioId?: number | string;
  subtitleId?: number | string;
  __shakaConfigured?: boolean;
  error?: MediaError | null;
  video?: HTMLVideoElement & { audioTracks?: ArrayLike<NativeAudioTrack> };
  audioTracks?: ArrayLike<NativeAudioTrack>;
  play?: () => Promise<void>;
  pause?: () => void;
  load?: () => void;
  unload?: () => void;
  destroy?: () => void;
  selectAudioTrack?: (id: number) => void;
  selectSubtitleLang?: (lang: string | null) => Promise<void>;
  isSoftwareDecoding?: () => boolean;
  webkitEnterFullscreen?: () => void;
  setMuted?: (muted: boolean) => void;
  getStats?: () => Record<string, string | number>;
}

export interface PlaysVideoAudioTrackInfo {
  index: number;
  language: string;
  name?: string;
  codec?: string;
}

export interface PlaysVideoHlsTrack {
  name?: string;
  lang?: string;
}

export interface NativeAudioTrackList extends ArrayLike<NativeAudioTrack> {
  addEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
}

export interface PlaysVideoElement extends HTMLVideoElement {
  player?: MoviShakaCorePlayer | null;
  playbackrate?: number;
  subtitleDelay?: number;
  unload?: () => void;
  destroy?: () => void;
  video?: HTMLVideoElement;
  audioTracks?: NativeAudioTrackList;
}

export interface PlaysVideoEngineLike {
  audioTracks?: PlaysVideoAudioTrackInfo[];
  selectedAudioTrackIndex?: number;
  hls?: {
    audioTrack: number;
    audioTracks?: PlaysVideoHlsTrack[];
  };
  codecPath?: {
    sourceAudio?: { short?: string };
    outputAudio?: { short?: string };
  };
  _subtitleTracks?: PlaysVideoAudioTrackInfo[];
  selectAudioTrack?: (id: number) => void;
  selectSubtitleTrack?: (id: number | null) => void;
  setSubtitleDelay?: (sec: number) => void;
  loadUrl?: (url: string) => void;
  destroy?: () => void;
  addEventListener?: (type: string, listener: (e: Event) => void) => void;
}

export interface PlayerEpisodeItem {
  id?: number;
  name?: string;
  episode_number: number;
  still_path?: string | null;
  overview?: string;
}

export interface TmdbPlaybackMeta {
  title: string;
  backdrop: string;
  imdbId: string;
}

export type AddonSubtitleEntry = SubtitleItem;
export type PlayerSubtitleCue = SubtitleCue;

export function getErrorDetailProperties(detail: unknown): Record<string, string | number | boolean> {
  const collected: Record<string, string | number | boolean> = {};
  if (!detail || typeof detail !== "object") return collected;
  const obj = detail as Record<string, unknown>;
  for (const key of Object.getOwnPropertyNames(obj)) {
    try {
      const val = obj[key];
      if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
        collected[key] = val;
      }
    } catch {
      /* ignore inaccessible host getters */
    }
  }
  return collected;
}

export function assignMoviElementSource(player: MoviPlayerElement, source: string | File) {
  if (source instanceof File) {
    if (player.src !== source) {
      player.src = source;
      player.style.display = "block";
    }
  } else if (player.getAttribute("src") !== source) {
    player.setAttribute("src", source);
    player.style.display = "block";
  }
}

export function hideMoviElement(player: MoviPlayerElement) {
  player.style.display = "none";
}

export function sanitizePlayerReferrer(candidate?: string | null): string | null {
  if (typeof window === "undefined" || !candidate) return null;
  try {
    const parsed = new URL(candidate, window.location.origin);
    if (parsed.origin !== window.location.origin || parsed.pathname.startsWith("/player")) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function getStoredPlayerReferrer(): string {
  if (typeof window === "undefined") return "/dashboard";
  const fromReferrer = sanitizePlayerReferrer(document.referrer);
  if (fromReferrer) return fromReferrer;
  try {
    return sanitizePlayerReferrer(sessionStorage.getItem("nuvio_player_referrer")) || "/dashboard";
  } catch {
    return "/dashboard";
  }
}

export function sanitizeSubtitleCssColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (trimmed === "transparent" || /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}
