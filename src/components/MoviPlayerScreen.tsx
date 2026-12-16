"use client";

import { playerRoute, readPlayerSource } from "@/lib/playerRoute";
import {
  getAddonPlayerTmdbLookupId,
  getPlayerNextEpisodeKey,
  metadataImage,
  resolvePlayerNextEpisode,
  resolvePlayerSeasonEpisodes,
  resolvePlayerSeasons,
  shouldUseAddonEpisodes,
} from "@/lib/addonMetadata";

import { isProviderStatusMedia, playbackRelayUrl, PROVIDER_STATUS_MESSAGE, resolveExternalTicket, selectPlaybackSource } from "@/lib/playbackSource";
import { observeBrowserPlayerFailure, readPlaybackEntry, releaseBrowserMedia, writePlaybackEntry, type PlaybackEntry } from "@/lib/playbackLifecycle";
import { usePlaybackPageActivity } from "@/lib/usePlaybackPageActivity";
import ExternalPlaybackNotice from "./ExternalPlaybackNotice";
import PlaybackSetupLink from "./PlaybackSetupLink";
import { PlayerStatsButton, PlayerStatsPanel, usePlayerStats } from "./PlayerStats";

import React, { useRef, useState, useEffect, useCallback, useMemo, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { fetchExternalIds, fetchNextEpisode, fetchTvDetails, fetchTvSeason, NextEpisodeMeta } from "@/lib/tmdb";
import { fetchSkipIntervals, fetchAnimeSkipIntervals, SkipInterval } from "@/lib/introDb";
import { saveWatchProgress, getResumeTime, syncWatchProgressFromCloud } from "@/lib/watchProgress";
import { isTraktConnected, traktScrobble } from "@/lib/trakt";
import { autoResolveFirstStream } from "@/lib/addonService";
import { PlaybackSettings, pullPlaybackSettings, pushPlaybackSettings, getLocalPlaybackSettings } from "@/lib/playbackSettings";
import { useAuth } from "@/lib/useAuth";
import { ensureMoviPlayerLoaded } from "@/lib/moviPlayer";
import { languageMatchesPreference } from "@/lib/languageUtils";
import { config } from "@/lib/config";
import StreamPickerModal from "./StreamPickerModal";
import {
  AddonSubtitleEntry,
  DocumentWithWebkitFullscreen,
  ElementWithWebkitFullscreen,
  MoviPlayerElement,
  NavigatorWithUserActivation,
  PlayerEpisodeItem,
  PlayerMediaTrack,
  SubtitleCue,
  SubtitleEdge,
  SubtitleStyle,
  TmdbPlaybackMeta,
  TracksChangeDetail,
  assignMoviElementSource,
  getErrorDetailProperties,
  getStoredPlayerReferrer,
  hideMoviElement,
  sanitizePlayerReferrer,
} from "@/lib/playerTypes";
import {
  ExternalPlayerMediaMeta,
  downloadM3UPlaylist,
  getDefaultExternalPlayer,
  getAlwaysExternalPlayer,
  openConfiguredExternalPlayer,
  extractDirectStreamUrl,
  getExternalRequestHeaders,
} from "@/lib/externalPlayer";

function formatTime(sec: number): string {
  if (!isFinite(sec)) return "0:00";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) return `${h}:${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

// --- Custom subtitle parser & renderer (player-agnostic) ---

function parseTimeToSec(t: string): number {
  // Handles HH:MM:SS,mmm or HH:MM:SS.mmm or MM:SS.mmm
  const clean = t.trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 3) {
    return parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2]);
  }
  return parseFloat(parts[0]) * 60 + parseFloat(parts[1]);
}

function parseSubtitleText(raw: string): SubtitleCue[] {
  const text = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const cues: SubtitleCue[] = [];
  const isVtt = text.startsWith('WEBVTT');
  // Split on double-newline blocks
  const blocks = text.split(/\n\n+/);
  for (const block of blocks) {
    const lines = block.trim().split('\n');
    if (lines.length < 2) continue;
    // Find the timing line (contains '-->')
    const timingIdx = lines.findIndex(l => l.includes('-->'));
    if (timingIdx === -1) continue;
    const timingLine = lines[timingIdx];
    const match = timingLine.match(/([\d:,.]+)\s+-->\s+([\d:,.]+)/);
    if (!match) continue;
    const start = parseTimeToSec(match[1]);
    const end = parseTimeToSec(match[2]);
    // Everything after timing line is cue text
    const cueLines = lines.slice(timingIdx + 1)
      .filter(l => isVtt ? !l.startsWith('NOTE') && !l.startsWith('REGION') : true)
      // Strip basic HTML/VTT tags like <i>, <b>, <c.white>
      .map(l => l.replace(/<[^>]*>/g, ''));
    const cueText = cueLines.join('\n').trim();
    if (cueText) cues.push({ start, end, text: cueText });
  }
  return cues;
}

// movi-player's built-in color palette (matches MoviElement.SUBTITLE_COLOR_PALETTE)
const SUBTITLE_COLOR_SWATCHES = [
  { label: "White", value: "#FFFFFF" },
  { label: "Yellow", value: "#FFEB3B" },
  { label: "Green", value: "#69F0AE" },
  { label: "Cyan", value: "#80DEEA" },
  { label: "Blue", value: "#82B1FF" },
  { label: "Magenta", value: "#FF80AB" },
  { label: "Red", value: "#FF5252" },
  { label: "Black", value: "#000000" },
];

const SUBTITLE_EDGE_OPTIONS = [
  { label: "None", value: "none" },
  { label: "Shadow", value: "shadow" },
  { label: "Outline", value: "outline" },
  { label: "Raised", value: "raised" },
] as const;

const SUBTITLE_BG_COLOR_SWATCHES = [
  { label: "Transparent", value: "transparent" },
  { label: "Black", value: "#000000" },
  { label: "Dark", value: "#1a1a2e" },
  { label: "Navy", value: "#0d1b2a" },
  { label: "Maroon", value: "#4a0000" },
  { label: "White", value: "#FFFFFF" },
];

const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  color: "#FFFFFF",
  bgColor: "transparent",
  sizePct: 100,
  bgPct: 0,
  edge: "outline",
};

// Hex color string to "r, g, b" format for --movi-sub-bg-rgb
function hexToRgbStr(hex: string): string {
  let c = hex.replace("#", "");
  if (c.length === 3) c = c[0] + c[0] + c[1] + c[1] + c[2] + c[2];
  const r = parseInt(c.slice(0, 2), 16);
  const g = parseInt(c.slice(2, 4), 16);
  const b = parseInt(c.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

// Push style onto the live movi-player element via its native attribute API.
// movi-player handles persistence to localStorage["movi.subtitleSettings"] internally.
//
// NOTE: Each setAttribute call triggers movi-player's attributeChangedCallback which
// synchronously calls applySubtitleSettings(), resetting --movi-sub-bg-rgb to its
// auto-contrast value. We must set our override in a deferred microtask so it wins.
function applySubtitleStyleToPlayer(player: MoviPlayerElement | null, style: SubtitleStyle) {
  if (!player) return;
  player.setAttribute("subtitlecolor", style.color);
  player.setAttribute("subtitlesize", String(style.sizePct));
  player.setAttribute("subtitlebg", String(style.bgPct));
  player.setAttribute("subtitleedge", style.edge);
  // Defer so we run AFTER movi-player's synchronous applySubtitleSettings() resets the var
  setTimeout(() => {
    if (!player.isConnected) return;
    if (style.bgColor !== "auto" && style.bgColor !== "transparent") {
      player.style.setProperty("--movi-sub-bg-rgb", hexToRgbStr(style.bgColor));
    } else {
      player.style.removeProperty("--movi-sub-bg-rgb");
    }

    // Force movi-player to ALWAYS apply the background, even on non-VTT (SRT/embedded) tracks.
    // By default movi-player only applies it to .movi-subtitle-format-vtt.
    const shadow = player.shadowRoot;
    if (shadow) {
      let override = shadow.querySelector("style.nuvio-bg-override");
      if (!override) {
        override = document.createElement("style");
        override.className = "nuvio-bg-override";
        shadow.appendChild(override);
      }
      if (style.bgPct > 0) {
        override.textContent = `
          .movi-subtitle-block, video::cue {
            background-color: rgba(var(--movi-sub-bg-rgb, 8,8,8), var(--movi-sub-bg-alpha, 0.75)) !important;
          }
        `;
      } else {
        override.textContent = "";
      }
    }
  }, 0);
}

// ---------------------------------------------------------------------------
// Shaka Performance Configuration
// ---------------------------------------------------------------------------
// movi-player wraps Shaka Player internally. By default Shaka uses a software
// WASM/WebCodecs decoder that is single-threaded — it cannot keep up with high-
// resolution content like 1440p even on fast machines. This function reaches
// into the Shaka instance and reconfigures it for native, hardware-accelerated
// MSE decoding, and increases buffer goals for high-bitrate streams.
function configureShakaPerformance(moviElement: MoviPlayerElement | null) {
  try {
    // movi-player exposes its internal Shaka instance as .player
    const shaka = moviElement?.player;
    if (!shaka || typeof shaka.configure !== 'function') return;

    shaka.configure({
      streaming: {
        // ── Decoder pipeline ──────────────────────────────────────────────
        // Prefer the browser's native MSE pipeline over Shaka's WASM decoder.
        // This offloads decoding to the GPU/hardware codec, which is orders
        // of magnitude faster than the JS thread for 1440p/4K content.
        preferNativeHls: true,
        // Use native HLS on Safari instead of Shaka's MSE pipeline.
        useNativeHlsOnSafari: true,
        // ── Buffer sizing for high-bitrate content ───────────────────
        // Larger buffers prevent mid-stream stalls when the network
        // briefly delivers data slower than the decoder consumes it.
        bufferingGoal: 60,          // seconds ahead to buffer (default: 10)
        rebufferingGoal: 2,         // seconds needed before resuming play
        bufferBehind: 30,           // seconds to keep behind playhead
        // ── Stall recovery tweaks ───────────────────────────────────
        stallEnabled: true,
        stallThreshold: 1,          // detect stall after 1s (default: 1)
        stallSkip: 0.1,             // skip 0.1s to recover stall
        // ── Segment fetch ────────────────────────────────────────────
        retryParameters: {
          maxAttempts: 4,
          baseDelay: 100,
          backoffFactor: 1.5,
          fuzzFactor: 0.5,
        },
      },
      // ── Adaptive Bitrate ─────────────────────────────────────────────
      // Tell Shaka to start with a high bandwidth estimate so it selects
      // the best quality immediately instead of ramping up from 360p.
      abr: {
        enabled: true,
        defaultBandwidthEstimate: 40_000_000, // 40 Mbps — high starting estimate
        bandwidthUpgradeTarget: 0.85,
        bandwidthDowngradeTarget: 0.95,
        restrictions: {
          minHeight: 0,
          maxHeight: Infinity, // never restrict resolution
        },
      },
    });
  } catch {
    // Silently ignore — Shaka may not be initialised yet; we'll retry on 'ready'.
  }
}

// ---------------------------------------------------------------------------
// Force a clean stereo downmix for the audio pipeline.
// ---------------------------------------------------------------------------
// movi-player decodes DTS / TrueHD / AC3 / EAC3 and any >2-channel audio with
// its FFmpeg-WASM software decoder (correct), but then decides its output
// channel layout from AudioContext.destination.maxChannelCount:
//
//   sourceCh > 2 && maxChannelCount >= sourceCh
//       ? emit discrete 5.1/7.1 (setDownmix(false), setOutputChannelCount(N))
//       : downmix to stereo       (setDownmix(true),  setOutputChannelCount(2))
//
// On Windows/HDMI (and some drivers) maxChannelCount is reported as 6/8 even
// when the real output is stereo. movi then emits discrete surround channels
// and copies the decoded planes channel-by-channel — on an actual stereo
// device this comes out as the "electronic noise / jitter" heard on TrueHD/DTS
// content. Stereo downmix is the correct, stable path for browser playback and
// is a no-op for content that is already stereo, so we force it unconditionally
// rather than trying to detect specific codecs.
function forceStereoDownmix(moviElement: MoviPlayerElement | null) {
  try {
    const core = moviElement?.player;
    if (!core) return;
    if (core.audioDecoder && typeof core.audioDecoder.setDownmix === "function") {
      core.audioDecoder.setDownmix(true);
    }
    if (core.audioRenderer && typeof core.audioRenderer.setOutputChannelCount === "function") {
      core.audioRenderer.setOutputChannelCount(2);
    }
  } catch { /* movi internals not ready yet — will be re-applied on next hook */ }
}

// Singleton promise that resolves once movi-player has been loaded into the
// page. We bypass Next.js's bundler for this dependency because the SWC
// minifier produces invalid JavaScript ("octal escape sequences are not
// allowed in template strings") when it processes movi-player's prebuilt
// bundle. Loading the upstream IIFE from jsdelivr keeps the original (valid)
// code intact; jsdelivr serves it with Cross-Origin-Resource-Policy:
// cross-origin so it's compatible with our COEP: require-corp headers.

function isLanguageMatch(trackLang: string, trackLabel: string, pref: string) {
  if (!pref || pref.toLowerCase() === "none") return false;
  return languageMatchesPreference(trackLang, pref) || languageMatchesPreference(trackLabel, pref);
}

const MoviPlayerWrapper = React.memo(({ resolvedSrc, onInit, onFailure }: { resolvedSrc: string, onInit: (player: HTMLElement) => () => void, onFailure: (message: string) => void }) => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<MoviPlayerElement | null>(null);
  const [moviReady, setMoviReady] = useState(false);

  // Phase 1: Create the element as a plain HTMLElement (before the custom
  // element class is registered), then import the module. The import triggers
  // customElements.define() which makes the browser "upgrade" our already-in-
  // DOM element — the upgrade path is allowed to set attributes in the
  // constructor, unlike document.createElement() after registration.
  useEffect(() => {
    if (!wrapperRef.current) return;
    let cancelled = false;

    // Create immediately as a plain, unregistered element
    let player = wrapperRef.current.querySelector("movi-player") as MoviPlayerElement | null;
    if (!player) {
      wrapperRef.current.innerHTML = `<movi-player class="w-full h-full object-contain" playsinline="true" fallback="native"></movi-player>`;
      player = wrapperRef.current.querySelector("movi-player") as MoviPlayerElement | null;
    }
    if (!player) return;
    playerRef.current = player;
    const disconnect = onInit(player);

    // Wait for movi-player definition to load
    ensureMoviPlayerLoaded().then(() => {
      if (!cancelled) {
        setMoviReady(true);
      }
    }).catch(() => {
      if (!cancelled) onFailure("Could not load the browser player.");
    });

    return () => {
      cancelled = true;
      disconnect();
      if (player) {
        try {
          if (player.player && typeof player.player.destroy === "function") {
            player.player.destroy();
          } else if (player.player && typeof player.player.unload === "function") {
            player.player.unload();
          }
          if (typeof player.destroy === "function") {
            player.destroy();
          }
          if (player.parentNode) {
            player.parentNode.removeChild(player);
          }
        } catch (e) {
          console.error("Error during movi-player cleanup", e);
        }
      }
    };
  }, [onInit, onFailure]);

  // Phase 2: Set/update src only AFTER the custom element is fully upgraded.
  // This guarantees movi-player's attributeChangedCallback processes the src
  // and starts its internal Shaka player.
  useEffect(() => {
    const player = (playerRef.current ?? wrapperRef.current?.querySelector("movi-player")) as MoviPlayerElement | null;
    if (!player || !moviReady) return;

    if (resolvedSrc && player.getAttribute("src") !== resolvedSrc) {
      // Aggressively clean up internal WebCodecs state before source switch
      if (player.player) {
        try {
          if (typeof player.player.unload === "function") {
            player.player.unload(); // Frees VideoFrames
          }
        } catch { /* ignore */ }
      }
      assignMoviElementSource(player, resolvedSrc);
    } else if (!resolvedSrc) {
      hideMoviElement(player);
    }
    return observeBrowserPlayerFailure(player, onFailure);
  }, [resolvedSrc, moviReady, onFailure]);

  return (
    <div
      ref={wrapperRef}
      className="w-full h-full object-contain absolute inset-0 z-0 bg-black"
    />
  );
}, (prev, next) => prev.resolvedSrc === next.resolvedSrc);
MoviPlayerWrapper.displayName = "MoviPlayerWrapper";

function subscribeNoop() {
  return () => {};
}

function getStoredReferrerSnapshot(): string {
  return getStoredPlayerReferrer();
}

function subscribePlaybackHistory(callback: () => void) {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("popstate", callback);
  return () => window.removeEventListener("popstate", callback);
}

let cachedPlaybackEntryKey = "";
let cachedPlaybackEntryValue: PlaybackEntry | null = null;
function getPlaybackHistorySnapshot(selection: string, externalDefault: boolean): PlaybackEntry {
  const next = readPlaybackEntry(selection, externalDefault);
  const key = JSON.stringify(next);
  if (key !== cachedPlaybackEntryKey) {
    cachedPlaybackEntryKey = key;
    cachedPlaybackEntryValue = next;
  }
  return cachedPlaybackEntryValue!;
}

export default function MoviPlayerScreen() {
  const { user } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const videoRef = useRef<MoviPlayerElement | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const rawMovieId = searchParams.get("id");
  const mediaType = searchParams.get("type");
  const { url: streamUrl, headers: streamHeadersStr, metadata: playbackMetadata } = readPlayerSource(searchParams);
  const addon = playbackMetadata?.addon;
  const addonEpisodes = shouldUseAddonEpisodes(addon, config.addonEpisodeEnrichment) ? addon?.episodes : undefined;
  const baseAddonSeasons = addonEpisodes && [...new Set(addonEpisodes.map((item) => item.season))];
  const forceProxy = searchParams.get("proxy") === "1";
  const streamProxyEnabled = config.streamProxyEnabled;
  const season = searchParams.get("s");
  const episode = searchParams.get("e");
  const streamHash = searchParams.get("hash");
  const selection = JSON.stringify([rawMovieId, season, episode, streamUrl]);

  // High-performance direct DOM refs
  const timeDisplayRef = useRef<HTMLSpanElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const progressDotRef = useRef<HTMLDivElement>(null);
  const bufferedBarRef = useRef<HTMLDivElement>(null);
  const externalSubRef = useRef<HTMLDivElement>(null);
  const externalSubInnerRef = useRef<HTMLDivElement>(null);
  const lastStateUpdateTimeRef = useRef<number>(0);
  const externalSubCuesRef = useRef<SubtitleCue[]>([]);
  const doubleClickTimerRef = useRef<NodeJS.Timeout | null>(null);
  const osdTimerRef = useRef<NodeJS.Timeout | null>(null);

  const [sourceRetry, setSourceRetry] = useState(0);
  const metricScope = JSON.stringify([streamUrl, sourceRetry]);
  const metricScopeRef = useRef(metricScope);
  const selectionRef = useRef(selection);
  useEffect(() => { metricScopeRef.current = metricScope; }, [metricScope]);
  useEffect(() => { selectionRef.current = selection; }, [selection]);

  const [playbackMetrics, setPlaybackMetrics] = useState({
    scope: metricScope,
    currentTime: 0,
    duration: 0,
    isPlaying: false,
    userPaused: false,
    isBuffering: false,
  });
  const activeMetrics = playbackMetrics.scope === metricScope
    ? playbackMetrics
    : { scope: metricScope, currentTime: 0, duration: 0, isPlaying: false, userPaused: false, isBuffering: false };
  const { currentTime, duration, isPlaying, userPaused, isBuffering } = activeMetrics;

  const setCurrentTime = useCallback((value: number) => {
    const scope = metricScopeRef.current;
    setPlaybackMetrics((prev) => ({ ...(prev.scope === scope ? prev : { scope, currentTime: 0, duration: 0, isPlaying: false, userPaused: false, isBuffering: false }), currentTime: value }));
  }, []);
  const setDuration = useCallback((value: number) => {
    const scope = metricScopeRef.current;
    setPlaybackMetrics((prev) => ({ ...(prev.scope === scope ? prev : { scope, currentTime: 0, duration: 0, isPlaying: false, userPaused: false, isBuffering: false }), duration: value }));
  }, []);
  const setIsPlaying = useCallback((value: boolean) => {
    const scope = metricScopeRef.current;
    setPlaybackMetrics((prev) => ({ ...(prev.scope === scope ? prev : { scope, currentTime: 0, duration: 0, isPlaying: false, userPaused: false, isBuffering: false }), isPlaying: value }));
  }, []);
  const setUserPaused = useCallback((value: boolean) => {
    const scope = metricScopeRef.current;
    setPlaybackMetrics((prev) => ({ ...(prev.scope === scope ? prev : { scope, currentTime: 0, duration: 0, isPlaying: false, userPaused: false, isBuffering: false }), userPaused: value }));
  }, []);
  const setIsBuffering = useCallback((value: boolean) => {
    const scope = metricScopeRef.current;
    setPlaybackMetrics((prev) => ({ ...(prev.scope === scope ? prev : { scope, currentTime: 0, duration: 0, isPlaying: false, userPaused: false, isBuffering: false }), isBuffering: value }));
  }, []);

  const userPausedRef = useRef(false);
  const isPlayingRef = useRef(isPlaying);
  const currentTimeRef = useRef(currentTime);
  const durationRef = useRef(duration);
  useEffect(() => { userPausedRef.current = userPaused; }, [userPaused]);
  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
  useEffect(() => { currentTimeRef.current = currentTime; }, [currentTime]);
  useEffect(() => { durationRef.current = duration; }, [duration]);

  const [isMuted, setIsMuted] = useState(() => {
    if (typeof navigator !== 'undefined' && (navigator as NavigatorWithUserActivation).userActivation) {
      return !(navigator as NavigatorWithUserActivation).userActivation!.hasBeenActive;
    }
    return false;
  });
  const [mutedByAutoplay, setMutedByAutoplay] = useState(() => {
    if (typeof navigator !== 'undefined' && (navigator as NavigatorWithUserActivation).userActivation) {
      return !(navigator as NavigatorWithUserActivation).userActivation!.hasBeenActive;
    }
    return false;
  });

  const [playerErrorState, setPlayerErrorState] = useState<{ selection: string; message: string | null }>({ selection: "", message: null });
  const playerError = playerErrorState.selection === selection ? playerErrorState.message : null;
  const setPlayerError = useCallback((message: string | null) => {
    setPlayerErrorState({ selection: selectionRef.current, message });
  }, []);

  const [volume, setVolume] = useState(() => {
    if (typeof window === 'undefined') return 1;
    const s = parseFloat(localStorage.getItem('nuvio.volume') ?? '');
    return isNaN(s) ? 1 : Math.max(0, Math.min(1, s));
  });
  const [showControls, setShowControls] = useState(true);
  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // OSD toast (on-screen display for keyboard/wheel actions)
  const [osdMessage, setOsdMessage] = useState<string | null>(null);
  // Picture-in-Picture
  const [isPip, setIsPip] = useState(false);
  // Keyboard shortcut help overlay
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  // Subtitle vertical offset (px from bottom)
  const [subtitleBottomOffset] = useState(88);
  // Scrubber hover time tooltip
  const [hoverTimeInfo, setHoverTimeInfo] = useState<{ time: number; xPct: number } | null>(null);

  // Show a brief on-screen toast message (auto-dismisses after 1.5s)
  const showOsd = useCallback((msg: string) => {
    setOsdMessage(msg);
    if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
    osdTimerRef.current = setTimeout(() => setOsdMessage(null), 1500);
  }, []);

  // Menus
  const [rawOpenMenu, setRawOpenMenu] = useState<"sub" | "audio" | "speed" | null>(null);
  const openMenu = showControls ? rawOpenMenu : null;
  const setOpenMenu = setRawOpenMenu;
  const [subActiveTab, setSubActiveTab] = useState<"tracks" | "style">("tracks");
  const [audios, setAudios] = useState<{ id: number; name: string }[]>([{ id: 0, name: "Default" }]);
  const [subtitles, setSubtitles] = useState<{ id: number; name: string; language?: string; label?: string }[]>([{ id: -1, name: "None" }]);
  const [selectedAudio, setSelectedAudio] = useState(0);
  const [selectedSub, setSelectedSub] = useState(-1);
  const [softwareDecState, setSoftwareDecState] = useState<{ src: string; value: boolean }>({ src: "", value: false });
  const [showHwWarningModal, setShowHwWarningModal] = useState(false);
  const referrerUrl = useSyncExternalStore(subscribeNoop, getStoredReferrerSnapshot, () => "/dashboard");
  const [isDraggingProgress, setIsDraggingProgress] = useState(false);
  const [dragProgress, setDragProgress] = useState(0);

  // Referrer tracking for absolute bulletproof Back button navigation
  useEffect(() => {
    const safeRef = sanitizePlayerReferrer(document.referrer);
    if (safeRef) {
      sessionStorage.setItem("nuvio_player_referrer", safeRef);
    }
  }, []);

  // Draggable Seek Progress (PointerEvent supports both touch/mouse)
  const handleProgressPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const video = videoRef.current;
    if (!video || !duration) return;
    e.preventDefault(); // Prevents native browser selection / drag session
    setIsDraggingProgress(true);
    e.currentTarget.setPointerCapture(e.pointerId);

    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setDragProgress(ratio * 100);
    setCurrentTime(ratio * duration);
  };

  const handleProgressPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingProgress || !duration) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setDragProgress(ratio * 100);
    setCurrentTime(ratio * duration);
  };

  const handleProgressPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingProgress) return;
    setIsDraggingProgress(false);
    e.currentTarget.releasePointerCapture(e.pointerId);

    const video = videoRef.current;
    if (video && duration) {
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const targetTime = ratio * duration;

      try {
        const wasPlaying = !video.paused;
        if (wasPlaying && typeof video.pause === 'function') video.pause();

        video.currentTime = targetTime;

        if (wasPlaying) {
          setTimeout(() => {
            if (!userPausedRef.current && typeof video.play === 'function') {
              video.play().catch(() => { });
            }
          }, 600); // Wait 600ms for buffer to stabilize
        }
      } catch { /* ignore */ }
      setCurrentTime(targetTime);
    }
  };

  const handleProgressLostPointerCapture = () => {
    setIsDraggingProgress(false);
  };

  const lastTapRef = useRef(0);

  // Tracks the last blob URL we created for an addon subtitle, so we can revoke it.
  const lastAddonSubBlobUrl = useRef<string | null>(null);

  // Subtitle style — backed by movi-player's native attribute API.
  // We read movi-player's own localStorage key on mount so the UI
  // reflects whatever the player last persisted.
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>(() => {
    try {
      const raw = localStorage.getItem("movi.subtitleSettings");
      const bgColorSaved = localStorage.getItem("nuvio.subBgColor") ?? DEFAULT_SUBTITLE_STYLE.bgColor;
      if (raw) {
        const p = JSON.parse(raw);
        return {
          color: typeof p.color === "string" ? p.color : DEFAULT_SUBTITLE_STYLE.color,
          bgColor: bgColorSaved,
          sizePct: typeof p.sizeMult === "number" ? Math.round(p.sizeMult * 100) : DEFAULT_SUBTITLE_STYLE.sizePct,
          bgPct: typeof p.bgAlpha === "number" ? Math.round(p.bgAlpha * 100) : DEFAULT_SUBTITLE_STYLE.bgPct,
          edge: (["none", "shadow", "outline", "raised"] as SubtitleEdge[]).includes(p.edge) ? p.edge : DEFAULT_SUBTITLE_STYLE.edge,
        };
      }
      return { ...DEFAULT_SUBTITLE_STYLE, bgColor: bgColorSaved };
    } catch { /* fall through */ }
    return DEFAULT_SUBTITLE_STYLE;
  });

  const subtitleStyleRef = useRef(subtitleStyle);
  // Pending colors while the picker is open — no DOM writes until the picker closes.
  const [pendingTextColor, setPendingTextColor] = useState<string | null>(null);
  const [pendingBgColor, setPendingBgColor] = useState<string | null>(null);

  const [playbackSettings, setPlaybackSettings] = useState<PlaybackSettings>(() => getLocalPlaybackSettings());
  const playbackSettingsRef = useRef<PlaybackSettings>(playbackSettings);
  useEffect(() => { playbackSettingsRef.current = playbackSettings; }, [playbackSettings]);

  const updateSubtitleStyle = (newStyle: SubtitleStyle) => {
    subtitleStyleRef.current = newStyle;
    setSubtitleStyle(newStyle);
    applySubtitleStyleToPlayer(videoRef.current, newStyle);
    // Persist bgColor separately — movi-player's own save would overwrite our field
    try { localStorage.setItem("nuvio.subBgColor", newStyle.bgColor); } catch { /* ok */ }

    // Sync to Nuvio backend
    const prefs = playbackSettingsRef.current;
    if (prefs) {
      const alphaHex = Math.round((newStyle.bgPct / 100) * 255).toString(16).padStart(2, '0').toUpperCase();
      const changes: Partial<PlaybackSettings> = {
        subtitleSize: newStyle.sizePct ? Math.round((newStyle.sizePct / 100) * 12) : 12,
        subtitleTextColor: newStyle.color,
        subtitleBackgroundColor: newStyle.bgColor === "transparent" ? "#00000000" : (newStyle.bgColor.length === 7 ? newStyle.bgColor + alphaHex : newStyle.bgColor),
        subtitleOutline: newStyle.edge === "outline"
      };
      const updated = { ...prefs, ...changes };
      playbackSettingsRef.current = updated;
      setPlaybackSettings(updated);
      void pushPlaybackSettings(changes, user?.id ?? null);
    }
  };

  const hasResumedRef = useRef(false);
  const autoplayTriggeredRef = useRef(false);
  const audioPrefAppliedRef = useRef(false);
  const [subPrefApplied, setSubPrefApplied] = useState(false);
  const subPrefAppliedRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    pullPlaybackSettings().then(db => {
      if (!mounted) return;
      playbackSettingsRef.current = db;
      setPlaybackSettings(db);
      const prev = subtitleStyleRef.current;
      let edge: SubtitleEdge = "shadow";
      let bgColor = db.subtitleBackgroundColor || "transparent";
      let bgPct = 0;

      if (db.subtitleOutline) {
        edge = "outline";
      } else if (bgColor && bgColor !== "transparent" && bgColor !== "#00000000") {
        bgPct = 75;
        edge = "none";
      } else {
        bgColor = "transparent";
      }

      const newStyle: SubtitleStyle = {
        ...prev,
        color: db.subtitleTextColor || prev.color,
        bgColor,
        bgPct: bgPct !== 0 ? bgPct : prev.bgPct,
        edge,
        sizePct: db.subtitleSize ? Math.round((db.subtitleSize / 12) * 100) : prev.sizePct,
      };
      subtitleStyleRef.current = newStyle;
      setSubtitleStyle(newStyle);
      applySubtitleStyleToPlayer(videoRef.current, newStyle);
      try { localStorage.setItem("nuvio.subBgColor", newStyle.bgColor); } catch { /* ok */ }
    });
    return () => { mounted = false; };
  }, []);

  const resetSubtitleStyle = () => updateSubtitleStyle(DEFAULT_SUBTITLE_STYLE);

  // Subtitle timing offset in seconds. Positive = show subtitles LATER (mpv/VLC
  // convention), which fixes subtitles that appear ahead of the audio.
  const [subtitleDelayState, setSubtitleDelayState] = useState({ scope: metricScope, value: 0 });
  const subtitleDelay = subtitleDelayState.scope === metricScope ? subtitleDelayState.value : 0;
  const subtitleDelayRef = useRef(0);

  // Subtitle timing offset (seconds). Positive = subtitles appear later.
  // Applies to BOTH the custom external-subtitle overlay and movi-player's own renderer for built-in/muxed
  // tracks (via its subtitleDelay setter).
  const applySubtitleDelay = useCallback((value: number) => {
    const clamped = Math.round(Math.max(-60, Math.min(60, value)) * 10) / 10; // 0.1s grid
    subtitleDelayRef.current = clamped;
    setSubtitleDelayState({ scope: metricScopeRef.current, value: clamped });
    const v = videoRef.current;
    if (v) {
      try { v.subtitleDelay = clamped; } catch { /* ok */ }
    }
  }, []);

  // Re-apply subtitle style whenever it changes or when the player is first initialised.
  // Uses movi-player's native setAttribute API — the element translates these into
  // CSS variables (--movi-sub-color, --movi-sub-size-mult, etc.) consumed by its
  // own shadow-DOM subtitle renderer.
  useEffect(() => {
    subtitleStyleRef.current = subtitleStyle;
    applySubtitleStyleToPlayer(videoRef.current, subtitleStyle);

    // Apply styles to custom external subtitle overlay directly in the DOM
    const inner = externalSubInnerRef.current;
    if (inner) {
      const bgIsTransparent = !subtitleStyle.bgColor || subtitleStyle.bgColor === 'transparent' || subtitleStyle.bgPct === 0;
      const bgRgb = bgIsTransparent ? null : (() => {
        const c = subtitleStyle.bgColor.replace('#', '');
        const full = c.length === 3 ? c[0] + c[0] + c[1] + c[1] + c[2] + c[2] : c;
        return `${parseInt(full.slice(0, 2), 16)}, ${parseInt(full.slice(2, 4), 16)}, ${parseInt(full.slice(4, 6), 16)}`;
      })();
      const addonFontSize = subtitleStyle.sizePct + 80;

      inner.style.backgroundColor = bgRgb ? `rgba(${bgRgb}, ${subtitleStyle.bgPct / 100})` : 'transparent';
      inner.style.color = subtitleStyle.color;
      inner.style.fontSize = `${addonFontSize}%`;
      inner.style.textShadow = subtitleStyle.edge === 'shadow' ? '1px 1px 4px #000, -1px -1px 4px #000' :
        subtitleStyle.edge === 'outline' ? '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000' :
          subtitleStyle.edge === 'raised' ? '1px 1px 0 #fff, 2px 2px 0 #888' : 'none';
      inner.style.padding = bgRgb ? '4px 10px' : '0';
    }
  }, [subtitleStyle]);

  // External Subtitles
  const [addonSubtitles, setAddonSubtitles] = useState<AddonSubtitleEntry[]>([]);
  const [activeExternalSub, setActiveExternalSub] = useState<string | null>(null);
  const activeExternalSubRef = useRef<string | null>(null);
  useEffect(() => { activeExternalSubRef.current = activeExternalSub; }, [activeExternalSub]);
  // Parsed cues for the custom overlay renderer
  const [externalSubCues, setExternalSubCues] = useState<SubtitleCue[]>([]);
  useEffect(() => {
    externalSubCuesRef.current = externalSubCues;
  }, [externalSubCues]);
  const autoSelectedAddonSubRef = useRef(false);
  // Stored as a ref so the early useEffect (before loadExternalSubtitle is defined) can call it
  const loadExternalSubtitleRef = useRef<((id: string, url: string) => void) | null>(null);

  useEffect(() => {
    if (addonSubtitles.length === 0) return;
    if (autoSelectedAddonSubRef.current) return;
    if (activeExternalSub) return;

    // Wait for built-in track selection logic to run first!
    if (!subPrefApplied) return;
    // If a built-in subtitle was already successfully selected, do not override with an addon subtitle.
    if (selectedSub !== -1) return;

    const prefs = playbackSettingsRef.current;
    if (prefs.addonSubtitleStartup === "Always off" || prefs.addonSubtitleStartup === "none" || prefs.addonSubtitleStartup === "None") return;

    const prefSub = prefs.preferredSubtitleLanguage;
    const secSub = prefs.secondarySubtitleLanguage;

    let targetMatch: AddonSubtitleEntry | null = null;
    const isForcedAddon = (t: AddonSubtitleEntry) => t.name?.toLowerCase().includes("forced") || t.id?.toLowerCase().includes("forced");

    if (prefSub && prefSub !== "None") {
      // SubtitleItem uses .lang (not .language)
      const match = addonSubtitles.find(t => !isForcedAddon(t) && isLanguageMatch(t.lang || t.id, t.name || t.id, prefSub));
      if (match) targetMatch = match;
    }
    if (!targetMatch && secSub && secSub !== "None") {
      const match = addonSubtitles.find(t => !isForcedAddon(t) && isLanguageMatch(t.lang || t.id, t.name || t.id, secSub));
      if (match) targetMatch = match;
    }
    if (!targetMatch && prefs.addonSubtitleStartup === "Always on") {
      targetMatch = addonSubtitles[0];
    }

    if (targetMatch && loadExternalSubtitleRef.current) {
      console.log(`[MoviPlayer] Auto-selecting addon subtitle: ${targetMatch.name}`);
      autoSelectedAddonSubRef.current = true;
      loadExternalSubtitleRef.current(targetMatch.id, targetMatch.url);
    }
  }, [addonSubtitles, activeExternalSub, selectedSub, subPrefApplied]);
  // Modal & Overlays
  const [showStreamPicker, setShowStreamPicker] = useState(false);
  const [streamPickerSeason, setStreamPickerSeason] = useState<number | null>(null);
  const [streamPickerEpisode, setStreamPickerEpisode] = useState<number | null>(null);
  const [skipIntervals, setSkipIntervals] = useState<SkipInterval[]>([]);

  // Next-episode (series) + auto-play
  const [autoNextEnabled, setAutoNextEnabled] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    const stored = localStorage.getItem("nuvio.autoNextEpisode");
    return stored == null ? true : stored === "true";
  });
  const [dismissedNextSelection, setDismissedNextSelection] = useState<string | null>(null);
  const [endedNextSelection, setEndedNextSelection] = useState<string | null>(null);
  const [nextSearching, setNextSearching] = useState(false);
  const [nextCountdown, setNextCountdown] = useState<number | null>(null);
  const playNextRef = useRef<(() => void) | null>(null);

  // Playback speed
  const [playbackRate, setPlaybackRate] = useState(1);

  // External player picker
  const externalLaunchPending = useRef(false);
  const handoffRequest = useRef<AbortController | null>(null);
  const browserRequest = useRef<AbortController | null>(null);
  const baseEntry = useSyncExternalStore(
    subscribePlaybackHistory,
    () => getPlaybackHistorySnapshot(selection, Boolean(streamUrl) && getAlwaysExternalPlayer()),
    () => null,
  );
  const [entryOverride, setEntryOverride] = useState<PlaybackEntry | null>(null);
  const [handoffState, setHandoffState] = useState<{
    selection: string;
    status: string | null;
    streamUrl: string | null;
    opening: boolean;
  }>({ selection: "", status: null, streamUrl: null, opening: false });
  const parkedPosition = useRef<{ selection: string; time: number } | null>(null);

  // Fullscreen
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Episodes panel (TV shows only)
  const [showEpisodesPanel, setShowEpisodesPanel] = useState(false);
  const [totalSeasons, setTotalSeasons] = useState<number>(1);
  const [extraTmdbSeasonsState, setExtraTmdbSeasonsState] = useState<{ movieId: string; seasons: number[] }>({
    movieId: "",
    seasons: [],
  });

  const currentEntry = entryOverride?.selection === selection ? entryOverride : baseEntry;
  const mode = currentEntry?.mode;
  const browserRequested = mode === "browser";
  const handoffStatus = handoffState.selection === selection ? handoffState.status : null;
  const externalStreamUrl = handoffState.selection === selection ? handoffState.streamUrl : null;
  const openingExternal = handoffState.selection === selection ? handoffState.opening : false;

  const setHandoffStatus = useCallback((status: string | null) => {
    const activeSelection = selectionRef.current;
    setHandoffState((prev) => ({
      selection: activeSelection,
      status,
      streamUrl: prev.selection === activeSelection ? prev.streamUrl : null,
      opening: prev.selection === activeSelection ? prev.opening : false,
    }));
  }, []);
  const setExternalStreamUrl = useCallback((nextUrl: string | null) => {
    const activeSelection = selectionRef.current;
    setHandoffState((prev) => ({
      selection: activeSelection,
      status: prev.selection === activeSelection ? prev.status : null,
      streamUrl: nextUrl,
      opening: prev.selection === activeSelection ? prev.opening : false,
    }));
  }, []);
  const setOpeningExternal = useCallback((opening: boolean) => {
    const activeSelection = selectionRef.current;
    setHandoffState((prev) => ({
      selection: activeSelection,
      status: prev.selection === activeSelection ? prev.status : null,
      streamUrl: prev.selection === activeSelection ? prev.streamUrl : null,
      opening,
    }));
  }, []);

  function updateEntry(next: PlaybackEntry) {
    if (next.mode !== "browser") writePlaybackEntry(next);
    setEntryOverride(next);
  }

  const playerReadyRef = useRef(false);
  const tracksSettledRef = useRef(false);
  const autoplayScheduledRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [resolvedSrcState, setResolvedSrcState] = useState<{ scope: string; src: string }>({ scope: "", src: "" });
  const browserSrcScope = streamUrl && browserRequested ? metricScope : "";
  const resolvedSrc = browserSrcScope && resolvedSrcState.scope === browserSrcScope ? resolvedSrcState.src : "";
  const isSoftwareDec = Boolean(resolvedSrc) && softwareDecState.src === resolvedSrc && softwareDecState.value;
  const setIsSoftwareDec = useCallback((value: boolean) => {
    setSoftwareDecState((prev) => ({ src: resolvedSrc || prev.src, value }));
  }, [resolvedSrc]);
  const resolvedSrcRef = useRef(resolvedSrc);
  useEffect(() => { resolvedSrcRef.current = resolvedSrc; }, [resolvedSrc]);
  const setResolvedSrc = useCallback((src: string) => {
    setResolvedSrcState({ scope: browserSrcScope, src });
  }, [browserSrcScope]);

  function parkBrowserPlayback() {
    browserRequest.current?.abort();
    const captured = releaseBrowserMedia(videoRef);
    if (captured !== undefined) parkedPosition.current = { selection, time: captured };
    if (autoplayScheduledRef.current !== null) clearTimeout(autoplayScheduledRef.current);
    autoplayScheduledRef.current = null;
    autoplayTriggeredRef.current = false;
    playerReadyRef.current = false;
    tracksSettledRef.current = false;
    hasResumedRef.current = false;
    setResolvedSrcState({ scope: "", src: "" });
    setIsPlaying(false);
    setIsBuffering(false);
    return parkedPosition.current?.selection === selection ? parkedPosition.current.time : currentEntry?.position;
  }

  const pageActive = usePlaybackPageActivity((leaving) => {
    if (browserRequested) {
      const position = parkBrowserPlayback();
      if (leaving || userPaused) updateEntry({ selection, mode: "paused", position });
    }
    if (leaving && externalLaunchPending.current) {
      handoffRequest.current?.abort();
      externalLaunchPending.current = false;
      setOpeningExternal(false);
      setHandoffStatus("External player request interrupted. You can try again.");
    }
  });

  useEffect(() => {
    return () => {
      handoffRequest.current?.abort();
      externalLaunchPending.current = false;
    };
  }, [selection, streamUrl]);

  useEffect(() => {
    // Browser playback belongs to this document. A restored history entry waits for Resume.
    if (currentEntry?.mode === "browser") writePlaybackEntry({ ...currentEntry, mode: "paused" });
  }, [currentEntry]);

  const [tmdbResolution, setTmdbResolution] = useState<{ key: string; id: number | null; meta: TmdbPlaybackMeta | null }>({
    key: "",
    id: null,
    meta: null,
  });
  // Strip any "tmdb:" prefix — e.g. "tmdb:12345" → "12345"
  const movieId = addon ? playbackMetadata!.id.toString() : rawMovieId ? rawMovieId.replace(/^tmdb:/, "") : null;
  const tmdbKey = movieId ? `${movieId}:${mediaType ?? ""}` : "";
  const resolvedTmdbId = tmdbKey && tmdbResolution.key === tmdbKey ? tmdbResolution.id : null;
  const hasValidTmdbId = resolvedTmdbId !== null;
  const addonSeasons = baseAddonSeasons
    ? [...baseAddonSeasons, ...(movieId && extraTmdbSeasonsState.movieId === movieId ? extraTmdbSeasonsState.seasons : [])]
    : undefined;

  // Cached TMDB metadata used for watch-progress heartbeat so mobile/desktop
  // continue-watching entries get a real title, backdrop image, and IMDb ID.
  const tmdbMeta = useMemo(
    () => (tmdbKey && tmdbResolution.key === tmdbKey ? tmdbResolution.meta : null),
    [tmdbKey, tmdbResolution],
  );
  const tmdbMetaRef = useRef<TmdbPlaybackMeta | null>(null);
  useEffect(() => { tmdbMetaRef.current = tmdbMeta; }, [tmdbMeta]);

  const nextEpisodeKey = getPlayerNextEpisodeKey({
    movieId,
    hasAddonEpisodes: Boolean(addonEpisodes),
    resolvedTmdbId,
    mediaType,
    season,
    episode,
  });
  const [nextEpisodeState, setNextEpisodeState] = useState<{ key: string; next: NextEpisodeMeta | null }>({ key: "", next: null });
  const nextEpisode = nextEpisodeKey && nextEpisodeState.key === nextEpisodeKey ? nextEpisodeState.next : null;

  const [episodesSeasonNum, setEpisodesSeasonNum] = useState<number>(() => {
    const s = searchParams.get("s");
    return s ? parseInt(s) : 1;
  });
  const episodesKey = showEpisodesPanel && movieId && (hasValidTmdbId || addonEpisodes) ? `${resolvedTmdbId}:${episodesSeasonNum}` : "";
  const [episodesState, setEpisodesState] = useState<{ key: string; items: PlayerEpisodeItem[]; loaded: boolean }>({
    key: "",
    items: [],
    loaded: false,
  });
  const episodesData = episodesKey && episodesState.key === episodesKey ? episodesState.items : [];
  const episodesLoading = Boolean(episodesKey) && (episodesState.key !== episodesKey || !episodesState.loaded);

  // Resolve IMDB ID to TMDB ID if needed + cache metadata for watch-progress
  useEffect(() => {
    if (!movieId) {
      tmdbMetaRef.current = null;
      return;
    }

    if (addon && playbackMetadata) {
      const meta = {
        title: playbackMetadata.title || playbackMetadata.name || "",
        backdrop: metadataImage(playbackMetadata.backdrop_path || playbackMetadata.poster_path, "") || "",
        imdbId: playbackMetadata.imdb_id || "",
      };
      tmdbMetaRef.current = meta;
      const lookupId = addon.tmdbId == null ? getAddonPlayerTmdbLookupId(playbackMetadata, movieId) : null;
      const resolvedType = mediaType === "series" || mediaType === "tv" ? "tv" : "movie";
      let active = true;
      if (lookupId) {
        import("@/lib/tmdb").then(({ resolveStremioIdToMovie }) =>
          resolveStremioIdToMovie(lookupId, resolvedType)
            .then((resolved) => {
              const id = resolved?.media_type === resolvedType ? (Number(resolved.id) || null) : null;
              if (active) setTmdbResolution({ key: tmdbKey, id, meta });
            })
            .catch(() => {
              if (active) setTmdbResolution({ key: tmdbKey, id: null, meta });
            }),
        );
      } else {
        void Promise.resolve().then(() => {
          if (active) setTmdbResolution({ key: tmdbKey, id: addon.tmdbId ?? null, meta });
        });
      }
      return () => { active = false; };
    }

    let isMounted = true;
    const type = mediaType === "series" || mediaType === "tv" ? "tv" : "movie";

    import("@/lib/tmdb").then(({ resolveStremioIdToMovie, TMDB_IMAGE_W500, fetchExternalIds: fetchExtIds }) => {
      const resolveId = movieId.startsWith("tt") ? movieId : `tmdb:${movieId}`;
      resolveStremioIdToMovie(resolveId, type).then(async (movie) => {
        if (!isMounted || !movie) return;

        // Resolve IMDb ID: if movieId is already tt-prefixed use it directly,
        // otherwise look it up from TMDB external IDs.
        let imdbId = movieId.startsWith("tt") ? movieId : "";
        if (!imdbId && movie.id) {
          try {
            const extIds = await fetchExtIds(movie.id, type);
            if (extIds?.imdb_id) imdbId = extIds.imdb_id;
          } catch { /* ok */ }
        }

        if (!isMounted) return;
        const movieData = movie as unknown as TmdbPlaybackMeta & { title?: string; name?: string; backdrop_path?: string | null; poster_path?: string | null };
        const meta: TmdbPlaybackMeta = {
          title: movieData.title || movieData.name || "",
          backdrop: movieData.backdrop_path
            ? `${TMDB_IMAGE_W500}${movieData.backdrop_path}`
            : movieData.poster_path
              ? `${TMDB_IMAGE_W500}${movieData.poster_path}`
              : "",
          imdbId: imdbId || movieId,
        };
        tmdbMetaRef.current = meta;
        setTmdbResolution({ key: tmdbKey, id: Number(movie.id) || null, meta });
      }).catch(() => { });
    });
    return () => { isMounted = false; };
  }, [movieId, mediaType, tmdbKey, addon, playbackMetadata]);

  // Gate to ignore stale currentTime/duration from the PREVIOUS episode until the
  // newly-loaded stream reports its own fresh time.
  const awaitingFreshTimeRef = useRef(false);
  useEffect(() => {
    awaitingFreshTimeRef.current = true;
  }, [streamUrl]);

  // movi-player module loading is now handled inside MoviPlayerWrapper
  // to guarantee custom-element registration before element creation.

  // --------------------------------------------------------------------------------
  // 1. STRICT API CALL LIMITERS (Exactly 1 call per stream)
  // --------------------------------------------------------------------------------
  const lastResolvedUrl = useRef<string | null>(null);
  useEffect(() => {
    if (!streamUrl || !pageActive || !browserRequested) {
      lastResolvedUrl.current = null;
      return;
    }
    lastResolvedUrl.current = streamUrl;
    const scope = metricScope;
    const controller = new AbortController();
    browserRequest.current = controller;
    void selectPlaybackSource(streamUrl, {
      headers: streamHeadersStr,
      preferRelay: forceProxy,
      relayEnabled: streamProxyEnabled,
      signal: controller.signal,
    }).then((source) => {
      if (controller.signal.aborted) return;
      if (source.startsWith("https://")) {
        lastResolvedUrl.current = source;
      }
      setResolvedSrcState({ scope, src: source });
    }).catch((error) => {
      if (!controller.signal.aborted) setPlayerError(error instanceof Error ? error.message : "This media source could not be opened.");
    });
    return () => {
      controller.abort();
      if (browserRequest.current === controller) browserRequest.current = null;
    };
  }, [streamUrl, streamHeadersStr, forceProxy, streamProxyEnabled, sourceRetry, browserRequested, pageActive, metricScope, setPlayerError]);

  const lastFetchedSubsId = useRef<string | null>(null);
  useEffect(() => {
    if (!movieId || !mediaType || !browserRequested || !pageActive) return;
    const isSeries = mediaType === "series" || mediaType === "tv" || season;
    const fetchId = isSeries ? `${movieId}:${season}:${episode}` : movieId;

    if (lastFetchedSubsId.current === fetchId) return;
    lastFetchedSubsId.current = fetchId;

    async function loadSubtitles() {
      try {
        const { fetchAllSubtitles } = await import("@/lib/addonService");
        const stremioType = isSeries ? "series" : "movie";
        let imdbId = null;
        if (movieId!.startsWith("tt")) {
          imdbId = movieId;
        } else if (hasValidTmdbId) {
          try {
            const tmdbType = isSeries ? "tv" : "movie";
            const externalIds = await fetchExternalIds(resolvedTmdbId!, tmdbType);
            if (externalIds?.imdb_id) imdbId = externalIds.imdb_id;
          } catch { /* ignore */ }
        }

        const baseId = imdbId || `tmdb:${movieId}`;
        const searchId = isSeries ? `${baseId}:${season}:${episode}` : baseId;

        const subs = await fetchAllSubtitles(stremioType, searchId, streamHash);
        setAddonSubtitles(subs);
      } catch (e) {
        console.error("Failed to fetch addon subtitles", e);
      }
    }
    loadSubtitles();
  }, [movieId, hasValidTmdbId, resolvedTmdbId, mediaType, season, episode, streamHash, browserRequested, pageActive]);

  // Load skip intervals exactly once per episode
  const lastFetchedSkipsId = useRef<string | null>(null);
  useEffect(() => {
    if (!movieId) return;
    const isSeries = mediaType === "series" || mediaType === "tv" || season;
    if (!isSeries || !season || !episode) return;

    // Do not attempt to fetch skips until TMDB ID is resolved (unless we already have an IMDb ID)
    if (!hasValidTmdbId && !movieId.startsWith("tt")) return;

    const fetchId = `${movieId}:${season}:${episode}`;
    if (lastFetchedSkipsId.current === fetchId) return;
    lastFetchedSkipsId.current = fetchId;

    async function loadSkips() {
      try {
        let imdbId = null;
        if (movieId!.startsWith("tt")) {
          imdbId = movieId;
        } else if (hasValidTmdbId) {
          const externalIds = await fetchExternalIds(resolvedTmdbId!, "tv");
          if (externalIds?.imdb_id) imdbId = externalIds.imdb_id;
        }
        if (imdbId) {
          const intervals: SkipInterval[] = [];

          if (playbackSettingsRef.current.skipIntroEnabled) {
            const introDbSkips = await fetchSkipIntervals(imdbId, parseInt(season!), parseInt(episode!));
            intervals.push(...introDbSkips);
          }

          if (playbackSettingsRef.current.animeSkipEnabled) {
            const animeSkips = await fetchAnimeSkipIntervals(imdbId, parseInt(episode!));
            intervals.push(...animeSkips);
          }

          // Sort by start time just in case there are overlapping or unsorted segments
          intervals.sort((a, b) => a.startTime - b.startTime);

          setSkipIntervals(intervals);
        }
      } catch (e) {
        console.error(e);
      }
    }
    loadSkips();
  }, [movieId, hasValidTmdbId, resolvedTmdbId, mediaType, season, episode]);

  // Load next-episode metadata from TMDB when on a TV show.
  const lastFetchedNextId = useRef<string | null>(null);
  // Synchronous lock held from the moment playNextEpisode starts until the
  // new episode's metadata loads. This strictly prevents chain-firing.
  const autoNextLockRef = useRef(false);

  useEffect(() => {
    if (!nextEpisodeKey) return;

    const fetchId = nextEpisodeKey;
    if (lastFetchedNextId.current === fetchId) return;
    lastFetchedNextId.current = fetchId;

    // Release the lock so this freshly loaded episode can fire its auto-next
    autoNextLockRef.current = false;

    const activeKey = nextEpisodeKey;
    (async () => {
      try {
        const next = await resolvePlayerNextEpisode({
          metadata: playbackMetadata,
          addonEpisodes,
          resolvedTmdbId,
          season: Number(season),
          episode: Number(episode),
          fetchTvDetails,
          fetchNextEpisode,
        });
        setNextEpisodeState({ key: activeKey, next });
      } catch (e) {
        console.error("fetchNextEpisode failed", e);
        setNextEpisodeState({ key: activeKey, next: null });
      }
    })();
  }, [nextEpisodeKey, movieId, resolvedTmdbId, season, episode, addonEpisodes, playbackMetadata]);

  // Fetch total seasons count for the episodes panel
  useEffect(() => {
    if (!movieId || (!hasValidTmdbId && !addonEpisodes)) return;
    const isSeries = mediaType === "series" || mediaType === "tv" || season;
    if (!isSeries) return;
    let active = true;
    (async () => {
      try {
        const { totalSeasons: count, extraSeasons } = await resolvePlayerSeasons({
          metadata: playbackMetadata,
          addonEpisodes,
          resolvedTmdbId,
          fetchTvDetails,
        });
        if (!active) return;
        if (count) setTotalSeasons(count);
        setExtraTmdbSeasonsState({ movieId, seasons: extraSeasons });
      } catch { /* ignore */ }
    })();
    return () => { active = false; };
  }, [movieId, hasValidTmdbId, resolvedTmdbId, mediaType, season, addonEpisodes, playbackMetadata]);

  // Fetch episodes when the episodes panel is opened or season changes
  useEffect(() => {
    if (!episodesKey || (!addonEpisodes && resolvedTmdbId === null)) return;
    const activeKey = episodesKey;
    (async () => {
      try {
        const data = await resolvePlayerSeasonEpisodes({
          metadata: playbackMetadata,
          addonEpisodes,
          resolvedTmdbId,
          seasonNum: episodesSeasonNum,
          fetchTvDetails,
          fetchTvSeason,
        });
        setEpisodesState({ key: activeKey, items: (data?.episodes as PlayerEpisodeItem[]) || [], loaded: true });
      } catch (e) {
        console.error("Failed to fetch season episodes", e);
        setEpisodesState({ key: activeKey, items: [], loaded: true });
      }
    })();
  }, [episodesKey, hasValidTmdbId, resolvedTmdbId, episodesSeasonNum, addonEpisodes, playbackMetadata]);

  const resumeTimeRef = useRef<number>(0);
  const resumeTimeResolvedRef = useRef<boolean>(false);

  // Fetch resume position (local + cloud) and cache it. doResumeAndPlay's
  // retry loop will apply it once the player reaches a stable state.
  useEffect(() => {
    if (!movieId || !resolvedSrc) {
      resumeTimeRef.current = 0;
      resumeTimeResolvedRef.current = false;
      return;
    }

    let isMounted = true;
    resumeTimeResolvedRef.current = false;

    const fetchResumeInfo = async () => {
      // Wait for TMDB metadata to resolve so we have the IMDb ID.
      const maxAttempts = 30;
      let attempts = 0;
      while (!tmdbMetaRef.current && !movieId.startsWith("tt") && attempts < maxAttempts) {
        if (!isMounted) return;
        await new Promise((r) => setTimeout(r, 100));
        attempts++;
      }

      if (!isMounted) return;

      const pId = movieId;
      const pType = mediaType || "movie";
      const pSeason = season ? parseInt(season, 10) : undefined;
      const pEpisode = episode ? parseInt(episode, 10) : undefined;
      const pImdbId = addonEpisodes ? undefined : tmdbMetaRef.current?.imdbId || (movieId.startsWith("tt") ? movieId : undefined);

      // Pull cloud progress so getResumeTime picks up the latest saved position.
      try { await syncWatchProgressFromCloud(); } catch { /* ignore */ }

      if (!isMounted) return;

      resumeTimeRef.current = getResumeTime(pId, pType, pSeason, pEpisode, pImdbId);
      resumeTimeResolvedRef.current = true;
    };

    fetchResumeInfo();

    return () => { isMounted = false; };
  }, [movieId, mediaType, season, episode, resolvedSrc, addonEpisodes]);

  // --------------------------------------------------------------------------------
  // 2. STABLE EVENT LISTENERS (Prevents React Re-render Loop Crashes)
  // --------------------------------------------------------------------------------
  const onStateChangeRef = useRef<((e: Event) => void) | null>(null);
  const onTracksChangeRef = useRef<((e: Event) => void) | null>(null);
  const onTimeUpdateRef = useRef<(() => void) | null>(null);
  const onPlayerErrorRef = useRef<((e: Event) => void) | null>(null);

  // Autoplay coordination: play only after BOTH the player is ready AND tracks
  // have been configured (or we've confirmed there are no tracks to configure).
  // This prevents the corrective-seek in trackschange from interrupting play().
  // Called from both 'ready' and 'trackschange'. Fires play() only when both
  // signals have arrived, OR as a 600ms fallback if trackschange never fires
  // (some streams have no tracks at all).
  const scheduleAutoplay = useCallback((video: MoviPlayerElement) => {
    const attemptAutoplay = (targetVideo: MoviPlayerElement) => {
      if (autoplayTriggeredRef.current || userPausedRef.current) return;
      if (!playerReadyRef.current) return;

      if (!tracksSettledRef.current) {
        // Tracks not yet confirmed — start a fallback timer so we don't wait forever
        if (!autoplayScheduledRef.current) {
          autoplayScheduledRef.current = setTimeout(() => {
            autoplayScheduledRef.current = null;
            // Mark tracks as settled via timeout path so the next call proceeds
            tracksSettledRef.current = true;
            attemptAutoplay(targetVideo);
          }, 600);
        }
        return;
      }

      // Both ready + tracks settled: cancel any pending fallback and play.
      if (autoplayScheduledRef.current !== null) clearTimeout(autoplayScheduledRef.current);
      autoplayScheduledRef.current = null;

      if (autoplayTriggeredRef.current || userPausedRef.current) return;
      autoplayTriggeredRef.current = true;

      // Apply resume seek and play.
      const doResumeAndPlay = () => {
        const handlePlayError = (err?: unknown) => {
          if (err && typeof err === "object" && "name" in err && err.name === 'AbortError') return; // Ignore intentional aborts via pause()
          setIsMuted(true);
          setMutedByAutoplay(true);
          if (typeof targetVideo.muted !== 'undefined') targetVideo.muted = true;
          if (targetVideo.player && typeof targetVideo.player.setMuted === 'function') targetVideo.player.setMuted(true);
          setTimeout(() => {
            if (videoRef.current === targetVideo && !userPausedRef.current && typeof targetVideo.play === 'function') {
              void targetVideo.play()?.catch(() => {});
            }
          }, 100);
        };

        // Determine the resume position (use cached value if cloud sync already resolved).
        let resumeTime = 0;
        if (parkedPosition.current?.selection === selection) {
          resumeTime = parkedPosition.current.time;
          parkedPosition.current = null;
          hasResumedRef.current = true;
        } else if (!hasResumedRef.current && rawMovieId) {
          if (resumeTimeResolvedRef.current) {
            resumeTime = resumeTimeRef.current;
          } else {
            const pId = rawMovieId.startsWith("tmdb:") ? rawMovieId.slice(5) : rawMovieId;
            const pType = mediaType || "movie";
            const pSeason = season ? parseInt(season, 10) : undefined;
            const pEpisode = episode ? parseInt(episode, 10) : undefined;
            const pImdbId = addonEpisodes ? undefined : tmdbMetaRef.current?.imdbId || (movieId && movieId.startsWith("tt") ? movieId : undefined);
            resumeTime = getResumeTime(pId, pType, pSeason, pEpisode, pImdbId);
            resumeTimeRef.current = resumeTime;
          }
          hasResumedRef.current = true;
        }

        // Start playback. The player runs its first-play pipeline asynchronously
        // after play() returns, so we apply the resume seek in a retry loop below.
        const p = typeof targetVideo.play === 'function' ? targetVideo.play() : null;
        if (p && typeof p.catch === 'function') p.catch((err: unknown) => handlePlayError(err));

        // Retry-seek loop: poll until the player reaches a stable state, then
        // apply the resume seek. The player's internal first-play seek(0) runs
        // async and would override a synchronous seek, so we wait for it to finish.
        if (resumeTime > 0) {
          // Pause immediately so we don't blast 0:00 audio while preparing to seek
          if (typeof targetVideo.pause === 'function') targetVideo.pause();

          const targetTime = resumeTime;
          let attempts = 0;
          const trySeek = () => {
            if (videoRef.current !== targetVideo) return;
            if (userPausedRef.current || attempts >= 30) {
              if (!userPausedRef.current && typeof targetVideo.play === 'function') targetVideo.play().catch(() => { });
              return;
            }
            attempts++;
            const state = targetVideo.player?.getState?.();
            if (Math.abs((targetVideo.currentTime ?? 0) - targetTime) < 2) {
              if (!userPausedRef.current && typeof targetVideo.play === 'function') targetVideo.play().catch(() => { });
              return; // already there
            }
            if (state === 'playing' || state === 'paused' || state === 'buffering') {
              try { targetVideo.currentTime = targetTime; } catch { /* ignore */ }
              // One verification pass: retry if the seek didn't take
              setTimeout(() => {
                if (Math.abs((targetVideo.currentTime ?? 0) - targetTime) > 5 && !userPausedRef.current) {
                  try { targetVideo.currentTime = targetTime; } catch { /* ignore */ }
                }
                // Wait 600ms for buffer to stabilize before resuming audio/video
                setTimeout(() => {
                  if (!userPausedRef.current && typeof targetVideo.play === 'function') {
                    targetVideo.play().catch(() => { });
                  }
                }, 600);
              }, 500);
              return;
            }
            setTimeout(trySeek, 100);
          };
          setTimeout(trySeek, 50);
        }

        // Pull the latest cloud progress in the background after playback starts.
        if (rawMovieId) syncWatchProgressFromCloud().catch(() => { });

        // Failsafe: if the player stays paused/suspended 1.5s after play(),
        // retry with muted audio (handles browser autoplay policy blocks).
        setTimeout(() => {
          if (!userPausedRef.current && (targetVideo.paused || (targetVideo.player?.audioRenderer?.audioContext?.state === "suspended" && !targetVideo.muted))) {
            handlePlayError();
          }
        }, 1500);
      };

      doResumeAndPlay();
    };
    attemptAutoplay(video);
  }, [episode, mediaType, movieId, rawMovieId, season, selection, addonEpisodes]);

  // Track state refs for deep comparison to prevent infinite loop re-renders
  const audiosCache = useRef(JSON.stringify([{ id: 0, name: "Default" }]));
  const subtitlesCache = useRef(JSON.stringify([{ id: -1, name: "None" }]));

  useEffect(() => {
    onStateChangeRef.current = (e: Event) => {
      const customEvent = e as CustomEvent<string>;
      const video = videoRef.current;
      if (!video || !resolvedSrc) return;
      if (video.getAttribute("src") !== resolvedSrc) return;

      const state = customEvent.detail;
      if ((state === "ready" || state === "playing") &&
          streamUrl && isProviderStatusMedia(streamUrl, video.player?.fileSize ?? 0, video.duration)) {
        setIsBuffering(false);
        setIsPlaying(false);
        setPlayerError(PROVIDER_STATUS_MESSAGE);
        setResolvedSrc("");
        video.pause?.();
        return;
      }
      if (state === 'playing') {
        setIsBuffering(false);
        setIsPlaying(true);
        setPlayerError(null);
        // NOTE: Do NOT sync volume/muted here — doing so on every buffering→playing
        // transition causes audio jitter. Volume is synced only on explicit user actions
        // (togglePlay, handleVolumeChange, keyboard shortcuts).
        // Safety net: ensure the audio pipeline stays on a stable stereo downmix
        // (guards against discrete multichannel noise on TrueHD/DTS sources).
        forceStereoDownmix(video);
        try {
          const isSw = !!(video.player?.isSoftwareDecoding?.() || (typeof video.isSoftwareDecoding === 'function' && video.isSoftwareDecoding()));
          setIsSoftwareDec(isSw);
        } catch { /* ignore */ }
      }
      else if (state === 'paused' || state === 'ended') {
        setIsPlaying(false);
        setIsBuffering(false);
        if (userPausedRef.current) queueMicrotask(() => video.player?.stopPauseBuffering?.());
      }
      else if (state === 'buffering' || state === 'seeking' || state === 'loading') { setIsBuffering(true); }
      else if (state === 'ready') {
        setIsBuffering(false);
        setPlayerError(null);

        // Configure Shaka for hardware-accelerated, high-res playback.
        if (!video.__shakaConfigured) {
          try {
            if (video.player && typeof video.player.configure === 'function') {
              configureShakaPerformance(video);
              video.__shakaConfigured = true;
            }
          } catch { /* ignore */ }
        }

        try {
          const isSw = !!(video.player?.isSoftwareDecoding?.() || (typeof video.isSoftwareDecoding === 'function' && video.isSoftwareDecoding()));
          setIsSoftwareDec(isSw);
        } catch { /* ignore */ }

        // Fallback: if trackschange never fired subtitle tracks, unlock subPrefApplied
        if (!subPrefAppliedRef.current) {
          console.log("[MoviPlayer] ready fired before any subtitle tracks — unlocking addon subtitle selection.");
          subPrefAppliedRef.current = true;
          setSubPrefApplied(true);
          setSelectedSub(-1);
        }

        // Signal that the player is ready. scheduleAutoplay will fire play() once
        // tracks have also been configured (or timed out).
        playerReadyRef.current = true;
        scheduleAutoplay(video);
      }
      else if (state === 'error') {
        setIsBuffering(false);
        if (resolvedSrc && !resolvedSrc.includes("/api/streamProxy") && streamProxyEnabled) {
          console.warn("[MoviPlayer] Stream state error on direct playback. Auto-recovering via /api/streamProxy...");
          const target = lastResolvedUrl.current || streamUrl;
          if (target) {
            setPlayerError(null);
            const proxied = playbackRelayUrl(target, streamHeadersStr);
            setResolvedSrc(proxied);
            return;
          }
        }
        setPlayerError("Failed to decode stream");
      }
    };

    onTracksChangeRef.current = (e: Event) => {
      const customEvent = e as CustomEvent<TracksChangeDetail>;
      const video = videoRef.current;
      if (!video || !resolvedSrc) return;
      if (video.getAttribute("src") !== resolvedSrc) return;

      const { audio = [], subtitle = [] } = customEvent.detail ?? {};
      let didUpdateAudioPrefs = false;
      let didUpdateSubPrefs = false;

      const prefs = playbackSettingsRef.current;

      if (!audioPrefAppliedRef.current && audio.length > 0) {
        const prefAudio = prefs.preferredAudioLanguage;
        const secAudio = prefs.secondaryAudioLanguage;

        console.log("[MoviPlayer] Evaluating Audio Preferences:", { prefAudio, secAudio });

        if (prefAudio && prefAudio.toLowerCase() !== "none") {
          let targetId = -1;
          const exactMatch = audio.find((t: PlayerMediaTrack) => {
            const match = isLanguageMatch(t.language ?? "", t.label ?? "", prefAudio);
            if (match) console.log(`[MoviPlayer] Found primary audio match: ${t.language} / ${t.label} (ID: ${t.id})`);
            return match;
          });

          if (exactMatch) targetId = exactMatch.id;
          else if (secAudio && secAudio.toLowerCase() !== "none") {
            const secMatch = audio.find((t: PlayerMediaTrack) => {
              const match = isLanguageMatch(t.language ?? "", t.label ?? "", secAudio);
              if (match) console.log(`[MoviPlayer] Found secondary audio match: ${t.language} / ${t.label} (ID: ${t.id})`);
              return match;
            });
            if (secMatch) targetId = secMatch.id;
          }

          if (targetId !== -1) {
            console.log(`[MoviPlayer] Selecting audio track ID: ${targetId}`);
            try {
              const player = video.player;
              if (player) {
                if (typeof player.isNativeAudioActive === 'function' && player.isNativeAudioActive()) player.useMuxedAudio?.();
                if (typeof player.selectAudioTrack === 'function') player.selectAudioTrack(targetId);
              } else if (typeof video.selectAudioTrack === 'function') {
                video.selectAudioTrack(targetId);
              }
              // NOTE: Do NOT do video.currentTime = video.currentTime here — that flushes the
              // decoder pipeline and re-emits 'ready', which races with autoplay.

              didUpdateAudioPrefs = true;
              setSelectedAudio(targetId);
            } catch { /* ok */ }
          } else {
            console.log("[MoviPlayer] No matching audio track found.");
          }
        }
        audioPrefAppliedRef.current = true;
      }

      if (!subPrefAppliedRef.current) {
        if (subtitle.length > 0) {
          const prefSub = prefs.preferredSubtitleLanguage;
          const secSub = prefs.secondarySubtitleLanguage;

          console.log("[MoviPlayer] Evaluating Subtitle Preferences:", { prefSub, secSub, addonStartup: prefs.addonSubtitleStartup });

          if (prefSub && prefSub.toLowerCase() !== "none") {
            let targetId = -1;
            const isForcedTrack = (t: PlayerMediaTrack) => t.forced === true || t.label?.toLowerCase().includes("forced") || t.language?.toLowerCase().includes("forced");

            let forcedMatch: PlayerMediaTrack | undefined;
            if (prefs.useForcedSubtitles) {
              forcedMatch = subtitle.find((t: PlayerMediaTrack) => {
                if (!isForcedTrack(t)) return false;
                const match = isLanguageMatch(t.language ?? "", t.label ?? "", prefSub);
                if (match) console.log(`[MoviPlayer] Found primary forced subtitle match: ${t.language} / ${t.label} (ID: ${t.id})`);
                return match;
              });
            }

            const exactMatch = forcedMatch || subtitle.find((t: PlayerMediaTrack) => {
              if (isForcedTrack(t)) return false;
              const match = isLanguageMatch(t.language ?? "", t.label ?? "", prefSub);
              if (match) console.log(`[MoviPlayer] Found primary subtitle match: ${t.language} / ${t.label} (ID: ${t.id})`);
              return match;
            });

            if (exactMatch) targetId = exactMatch.id;
            else if (secSub && secSub.toLowerCase() !== "none") {
              let forcedSecMatch: PlayerMediaTrack | undefined;
              if (prefs.useForcedSubtitles) {
                forcedSecMatch = subtitle.find((t: PlayerMediaTrack) => {
                  if (!isForcedTrack(t)) return false;
                  const match = isLanguageMatch(t.language ?? "", t.label ?? "", secSub);
                  if (match) console.log(`[MoviPlayer] Found secondary forced subtitle match: ${t.language} / ${t.label} (ID: ${t.id})`);
                  return match;
                });
              }

              const secMatch = forcedSecMatch || subtitle.find((t: PlayerMediaTrack) => {
                if (isForcedTrack(t)) return false;
                const match = isLanguageMatch(t.language ?? "", t.label ?? "", secSub);
                if (match) console.log(`[MoviPlayer] Found secondary subtitle match: ${t.language} / ${t.label} (ID: ${t.id})`);
                return match;
              });
              if (secMatch) targetId = secMatch.id;
            }

            if (targetId !== -1) {
              if (!activeExternalSubRef.current) {
                console.log(`[MoviPlayer] Selecting subtitle track ID: ${targetId}`);
                try {
                  const player = video.player;
                  if (player && typeof player.selectSubtitleTrack === 'function') {
                    player.selectSubtitleTrack(targetId);
                  }
                  // NOTE: Do NOT do video.currentTime = video.currentTime here — that flushes the
                  // decoder pipeline and re-emits 'ready', which races with autoplay.

                  didUpdateSubPrefs = true;
                  setSelectedSub(targetId);
                } catch { /* ok */ }
              } else {
                console.log(`[MoviPlayer] Skipping subtitle auto-selection because an external subtitle is active.`);
              }
            } else if (prefs.addonSubtitleStartup === "Always off") {
              console.log(`[MoviPlayer] No matching subtitle found, turning off subtitles (Always off setting).`);
              try {
                const player = video.player;
                if (player && typeof player.selectSubtitleTrack === 'function') {
                  player.selectSubtitleTrack(null);
                }
                // NOTE: Do NOT do video.currentTime = video.currentTime here — re-emits 'ready'

                didUpdateSubPrefs = true;
              } catch { /* ok */ }
            } else {
              console.log("[MoviPlayer] No built-in match found — will try addon subtitles.");
              didUpdateSubPrefs = true;
              setSelectedSub(-1);
            }
          } else if (prefs.useForcedSubtitles) {
            // prefSub is "none" but useForcedSubtitles is true: auto-select forced subtitle matching active audio language
            const activeAudioTrack = audio.find((t: PlayerMediaTrack) => t.active);
            const audioLang = activeAudioTrack?.language || prefs.preferredAudioLanguage || "en";
            const isForcedTrack = (t: PlayerMediaTrack) => t.forced === true || t.label?.toLowerCase().includes("forced") || t.language?.toLowerCase().includes("forced");

            const forcedMatch = subtitle.find((t: PlayerMediaTrack) => {
              if (!isForcedTrack(t)) return false;
              return isLanguageMatch(t.language ?? "", t.label ?? "", audioLang);
            });

            if (forcedMatch) {
              const targetId = forcedMatch.id;
              console.log(`[MoviPlayer] Found forced subtitle matching active audio language (${audioLang}): ID ${targetId}`);
              if (!activeExternalSubRef.current) {
                try {
                  const player = video.player;
                  if (player && typeof player.selectSubtitleTrack === 'function') {
                    player.selectSubtitleTrack(targetId);
                  }
                  didUpdateSubPrefs = true;
                  setSelectedSub(targetId);
                } catch { /* ok */ }
              }
            } else {
              console.log("[MoviPlayer] Subtitle preference is 'None' and no matching forced subtitle found.");
            }
          } else {
            console.log("[MoviPlayer] Subtitle preference is 'None', skipping auto-selection.");
          }
        } else {
          // No built-in tracks at all — unlock so addon subtitles can take over
          console.log("[MoviPlayer] No built-in subtitle tracks in stream — unlocking for addon subtitles.");
          didUpdateSubPrefs = true;
          setSelectedSub(-1);
        }
        subPrefAppliedRef.current = true;
        setSubPrefApplied(true);
      }

      // Signal tracks are settled; fire autoplay if player is already ready.
      tracksSettledRef.current = true;
      scheduleAutoplay(video);
      if (audio.length > 0) {
        const newAudios = audio.map((t: PlayerMediaTrack, i: number) => {
          const parts = [t.language, t.label, t.codec ? `[${t.codec}]` : '', t.channels ? `${t.channels}ch` : ''];
          const niceName = parts.filter(Boolean).join(' ') || `Audio ${i + 1}`;
          return { id: t.id, name: niceName };
        });
        const strAudios = JSON.stringify(newAudios);
        if (audiosCache.current !== strAudios) {
          audiosCache.current = strAudios;
          setAudios(newAudios);
        }
        const active = audio.find((t: PlayerMediaTrack) => t.active);
        if (!didUpdateAudioPrefs && active && selectedAudio !== active.id) {
          setSelectedAudio(active.id);
        }

        // Force stereo downmix once tracks are configured. Re-apply on short
        // delays so it lands AFTER movi-player's own async decoder configuration
        // (which otherwise re-enables discrete multichannel output → noise on
        // TrueHD/DTS with stereo output devices).
        forceStereoDownmix(video);
        setTimeout(() => forceStereoDownmix(video), 250);
        setTimeout(() => forceStereoDownmix(video), 1000);
      }
      if (subtitle.length > 0) {
        const newSubs = [{ id: -1, name: 'None' }, ...subtitle.map((t: PlayerMediaTrack, i: number) => {
          const niceName = [t.language, t.label].filter(Boolean).join(' ') || `Subtitle ${i + 1}`;
          return { id: t.id, name: niceName, language: t.language, label: t.label };
        })];
        const strSubs = JSON.stringify(newSubs);
        if (subtitlesCache.current !== strSubs) {
          subtitlesCache.current = strSubs;
          setSubtitles(newSubs);
        }
        const active = subtitle.find((t: PlayerMediaTrack) => t.active);
        if (!didUpdateSubPrefs && active && selectedSub !== active.id) {
          setSelectedSub(active.id);
        }
      }
    };

    onTimeUpdateRef.current = () => {
      const video = videoRef.current;
      if (!video || !resolvedSrc) return;
      if (video.getAttribute("src") !== resolvedSrc) return;

      const t = video.currentTime ?? 0;

      // Clear the "awaiting fresh time" gate only when the NEW stream reports an
      // early position. A navigated episode always starts near 0, so a low time
      // means the new stream is genuinely live. A stale tick lingering from the
      // previous episode (near its end, e.g. 21:37) must NOT clear the gate —
      // otherwise the next-episode threshold fires immediately and shows the
      // following episode's card while this one is still loading.
      if (t < 60) awaitingFreshTimeRef.current = false;

      // Direct DOM updates for timer and progress bar (runs at 60fps)
      if (timeDisplayRef.current) {
        timeDisplayRef.current.textContent = `${formatTime(t)} / ${formatTime(video.duration || 0)}`;
      }

      if (progressBarRef.current) {
        const dur = video.duration || 0;
        const pct = dur > 0 ? (t / dur) * 100 : 0;
        progressBarRef.current.style.width = `${pct}%`;
        if (progressDotRef.current) {
          progressDotRef.current.style.left = `calc(${pct}% - 8px)`;
        }
      }

      // Direct DOM updates for subtitle overlay (binary search lookup at 60fps)
      const adjustedSubTime = t - subtitleDelayRef.current;
      let foundCue: SubtitleCue | null = null;
      const cues = externalSubCuesRef.current;
      if (cues && cues.length > 0) {
        let low = 0;
        let high = cues.length - 1;
        while (low <= high) {
          const mid = (low + high) >> 1;
          const cue = cues[mid];
          if (adjustedSubTime >= cue.start && adjustedSubTime <= cue.end) {
            foundCue = cue;
            break;
          } else if (adjustedSubTime < cue.start) {
            high = mid - 1;
          } else {
            low = mid + 1;
          }
        }
      }

      const overlay = externalSubRef.current;
      const inner = externalSubInnerRef.current;
      if (overlay && inner) {
        if (foundCue) {
          if (inner.textContent !== foundCue.text) {
            inner.textContent = foundCue.text;
          }
          overlay.classList.remove("hidden");
        } else {
          overlay.classList.add("hidden");
        }
      }

      // Throttle React state updates to 250ms to prevent heavy component re-renders.
      // Also force an immediate update if a seek occurred (e.g. >1.5s time gap).
      const isSeek = Math.abs(t - currentTimeRef.current) > 1.5;
      const now = performance.now();
      if (isSeek || now - lastStateUpdateTimeRef.current >= 250) {
        setCurrentTime(t);
        setDuration(video.duration || 0);
        lastStateUpdateTimeRef.current = now;
      }

      // Periodically sync software decoding status
      try {
        const isSw = !!(video.player?.isSoftwareDecoding?.() || (typeof video.isSoftwareDecoding === 'function' && video.isSoftwareDecoding()));
        setIsSoftwareDec(isSw);
      } catch { /* ignore */ }
    };

    onPlayerErrorRef.current = (e: Event) => {
      const video = videoRef.current;
      if (!video) return;
      const customEvent = e as CustomEvent<Record<string, unknown>> & { code?: unknown; message?: string };
      const errObj = video.error || (video.video && video.video.error);
      const detail = (customEvent.detail || {}) as Record<string, unknown>;

      // Shaka Player error fields
      const shakaCode = detail.code || customEvent.code;
      const shakaCategory = detail.category;
      const shakaSeverity = detail.severity;
      const shakaData = detail.data;
      const msg = (typeof detail.message === "string" ? detail.message : undefined) || customEvent.message || errObj?.message || 'none';

      // Gather all top-level keys
      const collected = getErrorDetailProperties(customEvent.detail ?? customEvent);

      const errStr = `${msg} ${errObj?.message || ''} ${JSON.stringify(collected)}`.toLowerCase();
      const isCorsOrFetch =
        errStr.includes("cors") ||
        errStr.includes("failed to fetch video resource") ||
        errStr.includes("check your connection or cors") ||
        errStr.includes("failed to fetch");

      // Self-healing: If direct stream threw a CORS or fetch error, auto-recover seamlessly through /api/streamProxy
      if (isCorsOrFetch && resolvedSrc && !resolvedSrc.includes("/api/streamProxy") && streamProxyEnabled) {
        console.warn("[MoviPlayer] Detected runtime CORS error on direct stream. Auto-recovering via /api/streamProxy...");
        const target = lastResolvedUrl.current || streamUrl;
        if (target) {
          setPlayerError(null);
          const proxied = playbackRelayUrl(target, streamHeadersStr);
          setResolvedSrc(proxied);
          return;
        }
      }

      const errMsg = `[Player Error]
NativeCode: ${errObj?.code || 'none'}
NativeMsg: ${errObj?.message || 'none'}
ShakaCode: ${String(shakaCode || 'none')} (Cat: ${String(shakaCategory || 'none')}, Sev: ${String(shakaSeverity || 'none')})
Msg: ${msg}
ShakaData: ${JSON.stringify(shakaData || [])}
EventDump: ${JSON.stringify(collected)}`;

      // Avoid throwing fatal console.error overlays in development if it is an intercepted CORS/recovery issue
      if (isCorsOrFetch && resolvedSrc.includes("/api/streamProxy")) {
        console.warn(errMsg);
        setPlayerError("Video stream could not be loaded. Please try another stream or external player.");
      } else {
        console.warn(errMsg);
      }
    };
  });

  const stableStateChange = useCallback((e: Event) => onStateChangeRef.current?.(e), []);
  const stableTracksChange = useCallback((e: Event) => onTracksChangeRef.current?.(e), []);
  const stableTimeUpdate = useCallback(() => onTimeUpdateRef.current?.(), []);
  const stableError = useCallback((e: Event) => onPlayerErrorRef.current?.(e), []);

  const initBrowserPlayer = useCallback((player: HTMLElement) => {
    videoRef.current = player as MoviPlayerElement;
    applySubtitleStyleToPlayer(player as MoviPlayerElement, subtitleStyleRef.current);

    player.addEventListener("timeupdate", stableTimeUpdate);
    player.addEventListener("loadedmetadata", stableTimeUpdate);
    player.addEventListener("statechange", stableStateChange);
    player.addEventListener("trackschange", stableTracksChange);
    player.addEventListener("error", stableError);

    return () => {
      player.removeEventListener("timeupdate", stableTimeUpdate);
      player.removeEventListener("loadedmetadata", stableTimeUpdate);
      player.removeEventListener("statechange", stableStateChange);
      player.removeEventListener("trackschange", stableTracksChange);
      player.removeEventListener("error", stableError);
      if (videoRef.current === player) videoRef.current = null;
    };
  }, [stableTimeUpdate, stableStateChange, stableTracksChange, stableError]);


  // --------------------------------------------------------------------------------
  // 3. UI CONTROLS & HEARTBEAT
  // --------------------------------------------------------------------------------

  // Watch Progress Hearbeat
  useEffect(() => {
    if (!movieId) return;
    const interval = setInterval(() => {
      if (isPlayingRef.current && durationRef.current > 0 && movieId && mediaType && hasResumedRef.current) {
        const meta = tmdbMetaRef.current;
        saveWatchProgress({
          // Use the IMDb ID when available so mobile catalog lookups work
          id: addonEpisodes ? movieId : meta?.imdbId || movieId,
          videoId: addonEpisodes?.find((item) => item.season === Number(season) && item.episode === Number(episode))?.id,
          tmdbId: addonEpisodes ? undefined : resolvedTmdbId ?? movieId,
          type: mediaType,
          title: meta?.title || "Stream",
          poster: meta?.backdrop || "",
          season: season ? parseInt(season) : undefined,
          episode: episode ? parseInt(episode) : undefined,
          currentTime: currentTimeRef.current,
          duration: durationRef.current,
          updatedAt: Date.now()
        });
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [movieId, mediaType, season, episode, addonEpisodes, resolvedTmdbId]);

  // Trakt scrobbling — start when playback begins, stop on pause/unmount. Mirrors
  // NuvioMobile's scrobble flow. Uses the TMDB id (movieId) which Trakt accepts.
  const traktStartedRef = useRef(false);
  useEffect(() => {
    if (!movieId || !mediaType || !hasValidTmdbId) return;
    if (!isTraktConnected()) return;

    const buildPayload = (progress: number) => {
      const tmdbId = resolvedTmdbId;
      if (tmdbId === null) return null;
      const isSeries = mediaType === "tv" || mediaType === "series" || !!season;
      return {
        type: isSeries ? ("episode" as const) : ("movie" as const),
        ids: { tmdb: tmdbId },
        season: season ? parseInt(season) : undefined,
        episode: episode ? parseInt(episode) : undefined,
        progress,
      };
    };

    if (isPlaying && !traktStartedRef.current) {
      const pct = durationRef.current > 0 ? (currentTimeRef.current / durationRef.current) * 100 : 0;
      const payload = buildPayload(pct);
      if (payload) {
        traktStartedRef.current = true;
        traktScrobble("start", payload);
      }
    } else if (!isPlaying && traktStartedRef.current) {
      const pct = durationRef.current > 0 ? (currentTimeRef.current / durationRef.current) * 100 : 0;
      const payload = buildPayload(pct);
      if (payload) {
        traktStartedRef.current = false;
        traktScrobble("pause", payload);
      }
    }
  }, [isPlaying, movieId, mediaType, season, episode, hasValidTmdbId, resolvedTmdbId]);

  // Skip segment — derived value, no setState needed
  const activeSkip = skipIntervals.find(i => currentTime >= i.startTime && currentTime <= i.endTime) || null;

  const hasDismissedNextCard = dismissedNextSelection === selection;
  const endedOnCurrent = endedNextSelection === selection;
  const outroSegment = skipIntervals.find((i) => i.type === "outro");
  const hasValidOutro = Boolean(outroSegment && duration > 0 && outroSegment.startTime > duration * 0.5);
  const isPastNextThreshold = Boolean(
    nextEpisode &&
      duration > 0 &&
      currentTime >= 60 &&
      (hasValidOutro && outroSegment
        ? currentTime >= outroSegment.startTime
        : duration - currentTime <= 30 || currentTime / duration >= 0.95),
  );
  const showNextEpisodeCard = Boolean(
    nextEpisode && !hasDismissedNextCard && (isPastNextThreshold || endedOnCurrent),
  );

  // Auto-play next episode when we get near the end of the current episode.
  useEffect(() => {
    if (autoNextLockRef.current) return;
    if (!nextEpisode || duration <= 0) return;
    if (awaitingFreshTimeRef.current) return;
    if (!isPastNextThreshold || hasDismissedNextCard) return;

    // Only auto-play when there is NO outro data — if an outro is present the
    // user must manually click "Skip outro" or the next-episode card.
    if (autoNextEnabled && nextEpisode.hasAired && !hasValidOutro) {
      playNextRef.current?.();
    }
  }, [nextEpisode, duration, isPastNextThreshold, hasDismissedNextCard, autoNextEnabled, hasValidOutro]);

  // Fallback: Show card (and auto-play) if the video ends but the threshold
  // somehow didn't fire (e.g. user seeked past the threshold right to the end).
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onEnded = () => {
      if (autoNextLockRef.current) return;
      if (awaitingFreshTimeRef.current) return; // ignore until the new stream is live
      if (!nextEpisode) return;
      if (nextSearching || nextCountdown != null) return;

      setEndedNextSelection(selection);
      if (autoNextEnabled && nextEpisode.hasAired) {
        setTimeout(() => { playNextRef.current?.(); }, 300);
      }
    };
    v.addEventListener("ended", onEnded);
    return () => v.removeEventListener("ended", onEnded);
  }, [nextEpisode, autoNextEnabled, nextSearching, nextCountdown, selection]);

  // Redundant autoplay effect removed. Autoplay is now managed via the stable statechange listener for 100% reliability.

  // Reflect playback rate on the player.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    try {
      v.playbackRate = playbackRate;
      v.playbackrate = playbackRate;
      if (v.setAttribute) v.setAttribute('playbackrate', String(playbackRate));
    } catch { /* ignore */ }
  }, [playbackRate, resolvedSrc]);

  // Synchronize volume and muted state to the player on mount/src changes
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    try {
      if (typeof v.volume !== 'undefined') v.volume = volume;
      if (typeof v.muted !== 'undefined') v.muted = isMuted;
    } catch { /* ignore */ }
  }, [volume, isMuted, resolvedSrc]);

  // Reset non-state refs when the requested stream URL or retry attempt changes.
  useEffect(() => {
    hasResumedRef.current = false;
    autoplayTriggeredRef.current = false;
    resumeTimeRef.current = 0;
    resumeTimeResolvedRef.current = false;

    // Reset autoplay coordination gates for the new stream
    playerReadyRef.current = false;
    tracksSettledRef.current = false;
    if (autoplayScheduledRef.current !== null) clearTimeout(autoplayScheduledRef.current);
    autoplayScheduledRef.current = null;

    // Clear out refs so tracks change events trigger correctly for new streams
    audiosCache.current = JSON.stringify([{ id: 0, name: "Default" }]);
    subtitlesCache.current = JSON.stringify([{ id: -1, name: "None" }]);
    audioPrefAppliedRef.current = false;
    subPrefAppliedRef.current = false;

    // Reset subtitle timing offset — a new episode/file has its own sync.
    subtitleDelayRef.current = 0;
  }, [streamUrl, sourceRetry]);

  // Track fullscreen state changes so the toggle button reflects the truth.
  // We must listen to both the standard event and the webkit-prefixed event
  // because Safari/iPadOS only fires webkitfullscreenchange.
  useEffect(() => {
    const onFs = () =>
      setIsFullscreen(
        Boolean(document.fullscreenElement) ||
        Boolean((document as DocumentWithWebkitFullscreen).webkitFullscreenElement)
      );
    document.addEventListener("fullscreenchange", onFs);
    document.addEventListener("webkitfullscreenchange", onFs);
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      document.removeEventListener("webkitfullscreenchange", onFs);
    };
  }, []);

  // Persist auto-next-episode preference.
  useEffect(() => {
    try { localStorage.setItem("nuvio.autoNextEpisode", String(autoNextEnabled)); } catch { /* ignore */ }
  }, [autoNextEnabled]);

  // Controls UI visibility
  const resetControlsTimeout = useCallback(() => {
    setShowControls(true);
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    controlsTimeoutRef.current = setTimeout(() => {
      // Don't auto-hide while a menu (subtitle/audio/speed) is open
      if (isPlaying && !openMenu) setShowControls(false);
    }, 3000);
  }, [isPlaying, openMenu]);

  const statsControls = usePlayerStats(containerRef, resetControlsTimeout);
  const controlsVisible = !isPlaying || showControls || statsControls.open;

  const canPausePlayback = isPlaying || (isBuffering && !userPaused);
  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || !resolvedSrc) return;

    userPausedRef.current = canPausePlayback;
    setUserPaused(canPausePlayback);
    if (canPausePlayback) {
      if (typeof video.pause === 'function') video.pause();
    } else if (typeof video.play === 'function') {
      void video.play()?.catch(() => {});
    }
  }, [canPausePlayback, resolvedSrc, setUserPaused]);

  const handleUnmute = useCallback(() => {
    setMutedByAutoplay(false);
    setIsMuted(false);
    const video = videoRef.current;
    if (video && typeof video.muted !== "undefined") video.muted = false;
    resetControlsTimeout();
  }, [resetControlsTimeout]);

  // Toggle Picture-in-Picture mode
  const togglePip = useCallback(async () => {
    const movi = videoRef.current;
    if (!movi) return;

    // 1. Query active video element directly from Shaka player if available
    const shakaVideo = movi.player?.getMediaElement?.() as HTMLVideoElement | null;

    // 2. Gather all candidate <video> elements inside movi-player (shadow root or properties)
    const shadowVideos = Array.from(movi.shadowRoot?.querySelectorAll?.('video') ?? []) as HTMLVideoElement[];
    const directVideos = Array.from(movi.querySelectorAll?.('video') ?? []) as HTMLVideoElement[];
    const allVideos: HTMLVideoElement[] = [];

    if (shakaVideo) allVideos.push(shakaVideo);
    if (movi.video && movi.video instanceof HTMLVideoElement && !allVideos.includes(movi.video)) {
      allVideos.push(movi.video);
    }
    shadowVideos.forEach((v) => { if (!allVideos.includes(v)) allVideos.push(v); });
    directVideos.forEach((v) => { if (!allVideos.includes(v)) allVideos.push(v); });
    if (movi instanceof HTMLVideoElement && !allVideos.includes(movi)) {
      allVideos.push(movi);
    }

    // 3. Pick the best active candidate (readyState >= 1 or active videoWidth/currentTime)
    let innerVideo = allVideos.find((v) => v.readyState >= 1 && (v.videoWidth > 0 || v.currentTime > 0))
      || allVideos.find((v) => v.readyState >= 1)
      || allVideos.find((v) => v.src || v.srcObject || !v.paused)
      || allVideos[0]
      || null;

    if (!innerVideo) {
      showOsd("Video element not found");
      return;
    }

    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        setIsPip(false);
        showOsd("Exited Picture-in-Picture");
        return;
      }

      // Ensure disablePictureInPicture attribute/property is cleared across candidates
      allVideos.forEach((v) => {
        if (v.hasAttribute('disablepictureinpicture')) v.removeAttribute('disablepictureinpicture');
        v.disablePictureInPicture = false;
      });

      // Poll candidate video elements for up to 1.5s if readyState < 1
      if (innerVideo.readyState < 1) {
        showOsd("Waiting for video stream...");
        const startTime = Date.now();
        while (Date.now() - startTime < 1500) {
          const readyCandidate = allVideos.find((v) => v.readyState >= 1);
          if (readyCandidate) {
            innerVideo = readyCandidate;
            break;
          }
          await new Promise((r) => setTimeout(r, 150));
        }
      }

      if (innerVideo.readyState < 1) {
        showOsd("Stream metadata loading... Press Play first");
        return;
      }

      if (typeof innerVideo.requestPictureInPicture === 'function') {
        await innerVideo.requestPictureInPicture();
        setIsPip(true);
        showOsd("Picture-in-Picture Enabled");

        const onLeave = () => {
          setIsPip(false);
          showOsd("Exited Picture-in-Picture");
        };
        innerVideo.addEventListener('leavepictureinpicture', onLeave, { once: true });
      } else {
        showOsd("PiP not supported by browser");
      }
    } catch (err: unknown) {
      console.warn("[MoviPlayer] Native PiP error:", err);
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("Metadata") || msg.includes("loaded yet")) {
        showOsd("Stream metadata loading... Press Play first");
      } else {
        showOsd(`PiP Error: ${msg || "Not allowed"}`);
      }
    }
  }, [showOsd]);

  // Click/Touch middle screen handler (Double-click / double-tap seek ±10s)
  const handleMiddleScreenClick = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mutedByAutoplay) {
      handleUnmute();
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const isLeft = clickX < rect.width / 2;

    const now = Date.now();
    const DOUBLE_CLICK_DELAY = 300;
    const isDouble = now - lastTapRef.current < DOUBLE_CLICK_DELAY;
    lastTapRef.current = now;

    if (isDouble) {
      if (doubleClickTimerRef.current) {
        clearTimeout(doubleClickTimerRef.current);
        doubleClickTimerRef.current = null;
      }

      const video = videoRef.current;
      if (video && typeof video.currentTime === "number") {
        const wasPlaying = !video.paused;
        if (wasPlaying && typeof video.pause === 'function') video.pause();

        const targetTime = isLeft
          ? Math.max(0, video.currentTime - 10)
          : Math.min(duration || video.duration || Infinity, video.currentTime + 10);

        video.currentTime = targetTime;
        showOsd(isLeft ? "⏪ -10s" : "⏩ +10s");

        if (wasPlaying) {
          setTimeout(() => {
            if (!userPausedRef.current && typeof video.play === 'function') {
              video.play().catch(() => { });
            }
          }, 400);
        }
      }
      resetControlsTimeout();
    } else {
      if (e.pointerType === "touch") {
        setShowControls((prev) => !prev);
        resetControlsTimeout();
      } else {
        doubleClickTimerRef.current = setTimeout(() => {
          togglePlay();
          resetControlsTimeout();
        }, DOUBLE_CLICK_DELAY);
      }
    }
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    setVolume(val);
    setIsMuted(val === 0);
    setMutedByAutoplay(false);
    const video = videoRef.current;
    if (video && typeof video.volume !== 'undefined') video.volume = val;
    if (video && typeof video.muted !== 'undefined') video.muted = (val === 0);
    try { localStorage.setItem('nuvio.volume', String(val)); } catch { /* ok */ }
    showOsd(val === 0 ? "🔇 Muted" : `🔊 ${Math.round(val * 100)}%`);
  };

  // -- Next episode autoplay flow ---------------------------------------------
  const playNextEpisode = useCallback(async () => {
    if (autoNextLockRef.current) return;
    if (!nextEpisode || !movieId || !mediaType) return;
    if (!nextEpisode.hasAired) return;
    if (nextSearching || nextCountdown != null) return;

    // Take the lock synchronously so the threshold/ended effects can't
    // re-trigger us during the resolve + countdown + navigate window.
    autoNextLockRef.current = true;
    setNextSearching(true);
    setNextCountdown(null);
    try {
      // Resolve IMDb id (most addons want ttXXXXXX)
      let baseId = `tmdb:${movieId}`;
      try {
        if (movieId.startsWith("tt")) {
          baseId = movieId;
        } else if (hasValidTmdbId) {
          const ids = await fetchExternalIds(resolvedTmdbId!, "tv");
          if (ids?.imdb_id) baseId = ids.imdb_id;
        }
      } catch { /* fall back to tmdb id */ }

      const videoId = nextEpisode.id ?? `${baseId}:${nextEpisode.season}:${nextEpisode.episode}`;
      // Prefer the same addon the current episode is playing from. The addon
      // manifest URL is tracked in sessionStorage (not the route) so we never
      // pollute the addon URL with custom query params.
      const preferredAddon = typeof window !== "undefined"
        ? sessionStorage.getItem("nuvio.currentAddonUrl")
        : null;
      const stream = await autoResolveFirstStream("series", videoId, 12000, preferredAddon);

      if (!stream || !stream.url) {
        // Auto-resolve failed — surface the picker. Release the lock so the
        // user can still trigger manual playback later.
        autoNextLockRef.current = false;
        setNextSearching(false);
        setDismissedNextSelection(selectionRef.current);
        setStreamPickerSeason(nextEpisode.season);
        setStreamPickerEpisode(nextEpisode.episode);
        setShowStreamPicker(true);
        return;
      }

      setNextSearching(false);

      // Remember the addon the next episode resolved from for the episode after.
      if (typeof window !== "undefined" && stream.addonUrl) {
        try { sessionStorage.setItem("nuvio.currentAddonUrl", stream.addonUrl); } catch { /* ok */ }
      }

      // 3-second countdown then navigate.
      for (let i = 3; i >= 1; i -= 1) {
        setNextCountdown(i);
        await new Promise((r) => setTimeout(r, 1000));
      }

      const u = encodeURIComponent(stream.url);
      router.replace(
        playerRoute(`/player?id=${encodeURIComponent(movieId)}&type=${mediaType}&url=${u}&s=${nextEpisode.season}&e=${nextEpisode.episode}`, playbackMetadata)
      );
    } catch (err) {
      console.error("playNextEpisode failed", err);
      autoNextLockRef.current = false;
      setNextSearching(false);
      setNextCountdown(null);
    }
  }, [movieId, mediaType, nextEpisode, nextSearching, nextCountdown, router, hasValidTmdbId, resolvedTmdbId, playbackMetadata]);

  // Play a specific episode from the episodes panel
  const playEpisode = (targetSeason: number, targetEpisode: number) => {
    if (!movieId || !mediaType) return;
    // Don't replay the current episode
    if (season && episode && parseInt(season) === targetSeason && parseInt(episode) === targetEpisode) return;

    setShowEpisodesPanel(false);

    // Instead of resolving immediately or changing the URL params (which breaks highlights
    // if the user backs out), we set target season/episode in state and open the stream picker.
    setStreamPickerSeason(targetSeason);
    setStreamPickerEpisode(targetEpisode);
    setShowStreamPicker(true);
  };

  // Keep the ref used by the threshold/ended effects in sync.
  useEffect(() => {
    playNextRef.current = () => { void playNextEpisode(); };
  }, [playNextEpisode]);

  // Fullscreen toggle — comprehensive cross-browser implementation for desktop,
  // iPadOS Safari, and Brave/Chrome on iPad.
  //
  // Strategy:
  //   1. Standard Fullscreen API  — Chrome/Edge/Firefox desktop & some iPad browsers
  //   2. webkit-prefixed API on the container element — Safari/Chrome iPadOS
  //   3. webkitEnterFullscreen on the <video> element directly — last resort for
  //      older WebKit builds. This is the ONLY element webkitEnterFullscreen works
  //      on; calling it on documentElement throws in Brave (the bug in the screenshot).
  const toggleFullscreen = useCallback(() => {
    try {
      const docWithWebkit = document as DocumentWithWebkitFullscreen;
      const isInFullscreen =
        !!document.fullscreenElement ||
        !!docWithWebkit.webkitFullscreenElement;

      if (isInFullscreen) {
        // ── Exit fullscreen ────────────────────────────────────────────────
        if (typeof document.exitFullscreen === 'function') {
          document.exitFullscreen().catch(() => { });
        } else if (typeof docWithWebkit.webkitExitFullscreen === 'function') {
          docWithWebkit.webkitExitFullscreen();
        } else if (typeof docWithWebkit.webkitCancelFullScreen === 'function') {
          docWithWebkit.webkitCancelFullScreen();
        }
      } else {
        // ── Enter fullscreen ───────────────────────────────────────────────
        // Prefer our container element; fall back to documentElement; then video.
        const el = (containerRef.current ?? document.documentElement) as ElementWithWebkitFullscreen;

        if (typeof el.requestFullscreen === 'function') {
          // Standard API (Chrome, Firefox, Edge, Brave)
          el.requestFullscreen({ navigationUI: 'hide' }).catch(() => {
            // Brave sometimes rejects on first gesture — silently ignore
          });
        } else if (typeof el.webkitRequestFullscreen === 'function') {
          // WebKit-prefixed (Safari on macOS/iPadOS)
          el.webkitRequestFullscreen();
        } else {
          // Absolute last resort: use webkitEnterFullscreen on the raw <video>
          // element (works in some older WebKit). Only valid on HTMLVideoElement.
          const innerVideo = (videoRef.current?.shadowRoot?.querySelector('video')
            ?? videoRef.current) as ElementWithWebkitFullscreen | null;
          if (innerVideo && typeof innerVideo.webkitEnterFullscreen === 'function') {
            innerVideo.webkitEnterFullscreen();
          }
        }
      }
    } catch {
      // Swallow silently — errors here are almost always permission/gesture
      // timing issues that resolve on the next user interaction.
    }
  }, []);

  // Keyboard shortcuts (YouTube-style)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Ignore when the user is typing in an input
      const tgt = e.target as HTMLElement | null;
      if (tgt && (tgt.tagName === "INPUT" || tgt.tagName === "TEXTAREA" || tgt.isContentEditable)) return;

      const video = videoRef.current;
      if (!video) return;

      switch (e.key) {
        case " ":
        case "k":
        case "K":
          e.preventDefault();
          togglePlay();
          showOsd(userPausedRef.current ? "⏸ Pause" : "▶ Play");
          resetControlsTimeout();
          break;
        case "f":
        case "F":
          e.preventDefault();
          toggleFullscreen();
          break;
        case "p":
        case "P":
          e.preventDefault();
          togglePip();
          break;
        case "m":
        case "M": {
          e.preventDefault();
          const next = !isMuted;
          setIsMuted(next);
          setMutedByAutoplay(false);
          if (typeof video.muted !== "undefined") video.muted = next;
          showOsd(next ? "🔇 Muted" : "🔊 Unmuted");
          resetControlsTimeout();
          break;
        }
        case "ArrowLeft": {
          e.preventDefault();
          if (typeof video.currentTime === "number") {
            const wasPlaying = !video.paused;
            if (wasPlaying && typeof video.pause === 'function') video.pause();

            video.currentTime = Math.max(0, video.currentTime - 10);
            showOsd("⏪ -10s");

            if (wasPlaying) {
              setTimeout(() => {
                if (!userPausedRef.current && typeof video.play === 'function') video.play().catch(() => { });
              }, 400);
            }
          }
          resetControlsTimeout();
          break;
        }
        case "ArrowRight": {
          e.preventDefault();
          if (typeof video.currentTime === "number" && duration > 0) {
            const wasPlaying = !video.paused;
            if (wasPlaying && typeof video.pause === 'function') video.pause();

            video.currentTime = Math.min(duration, video.currentTime + 10);
            showOsd("⏩ +10s");

            if (wasPlaying) {
              setTimeout(() => {
                if (!userPausedRef.current && typeof video.play === 'function') video.play().catch(() => { });
              }, 400);
            }
          }
          resetControlsTimeout();
          break;
        }
        case "ArrowUp": {
          e.preventDefault();
          const nv = Math.min(1, volume + 0.05);
          setVolume(nv);
          setIsMuted(nv === 0);
          setMutedByAutoplay(false);
          if (typeof video.volume !== "undefined") video.volume = nv;
          if (typeof video.muted !== "undefined") video.muted = (nv === 0);
          try { localStorage.setItem('nuvio.volume', String(nv)); } catch { /* ok */ }
          showOsd(`🔊 ${Math.round(nv * 100)}%`);
          resetControlsTimeout();
          break;
        }
        case "ArrowDown": {
          e.preventDefault();
          const nv = Math.max(0, volume - 0.05);
          setVolume(nv);
          setIsMuted(nv === 0);
          setMutedByAutoplay(false);
          if (typeof video.volume !== "undefined") video.volume = nv;
          if (typeof video.muted !== "undefined") video.muted = (nv === 0);
          try { localStorage.setItem('nuvio.volume', String(nv)); } catch { /* ok */ }
          showOsd(nv === 0 ? "🔇 Muted" : `🔊 ${Math.round(nv * 100)}%`);
          resetControlsTimeout();
          break;
        }
        case ">":
        case ".":
          if (e.shiftKey || e.key === ">") {
            e.preventDefault();
            setPlaybackRate((prev) => {
              const rates = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
              const idx = rates.findIndex((r) => r > prev);
              const nr = idx !== -1 ? rates[idx] : 2;
              showOsd(`⚡ ${nr}×`);
              return nr;
            });
          }
          break;
        case "<":
        case ",":
          if (e.shiftKey || e.key === "<") {
            e.preventDefault();
            setPlaybackRate((prev) => {
              const rates = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
              const rev = [...rates].reverse();
              const idx = rev.findIndex((r) => r < prev);
              const nr = idx !== -1 ? rev[idx] : 0.5;
              showOsd(`⚡ ${nr}×`);
              return nr;
            });
          }
          break;
        case "?":
        case "/":
          if (e.key === "?" || (e.shiftKey && e.key === "/")) {
            e.preventDefault();
            setShowShortcutsHelp((prev) => !prev);
          }
          break;
        case "0": case "1": case "2": case "3": case "4":
        case "5": case "6": case "7": case "8": case "9": {
          e.preventDefault();
          if (duration > 0) {
            const wasPlaying = !video.paused;
            if (wasPlaying && typeof video.pause === 'function') video.pause();

            const fraction = parseInt(e.key, 10) / 10;
            video.currentTime = duration * fraction;
            showOsd(`Seek ${fraction * 100}%`);

            if (wasPlaying) {
              setTimeout(() => {
                if (!userPausedRef.current && typeof video.play === 'function') video.play().catch(() => { });
              }, 600);
            }
          }
          resetControlsTimeout();
          break;
        }
        case "n":
        case "N":
          if (nextEpisode && !nextSearching) {
            e.preventDefault();
            playNextEpisode();
          }
          break;
        default:
          break;
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [duration, isMuted, volume, togglePlay, toggleFullscreen, togglePip, showOsd, resetControlsTimeout, nextEpisode, nextSearching, playNextEpisode]);

  // External player metadata & launch logic
  function getExternalMediaMeta(): ExternalPlayerMediaMeta {
    const cleanTitle = tmdbMeta?.title
      ? `${tmdbMeta.title}${season && episode ? ` S${season}E${episode}` : ""}`
      : "Stream";
    const subUrl = activeExternalSub
      ? addonSubtitles.find((s) => s.id === activeExternalSub)?.url
      : undefined;

    // Direct streaming URL resolution for external players (MPV, VLC, PotPlayer, IINA)
    // Ensures real upstream streaming URL is passed directly without proxy wrapper or relative paths
    const bestUrl = extractDirectStreamUrl(typeof resolvedSrc === "string" ? resolvedSrc : undefined) ||
      extractDirectStreamUrl(streamUrl);
    return {
      url: bestUrl,
      relayUrl: typeof resolvedSrc === "string" && resolvedSrc.startsWith("/api/streamProxy?") ? resolvedSrc : undefined,
      title: cleanTitle,
      currentTime: currentTime,
      duration: duration,
      subtitleUrl: subUrl,
      requestHeaders: getExternalRequestHeaders(streamHeadersStr),
    };
  }

  async function handleOpenExternally() {
    if (!streamUrl || externalLaunchPending.current) return;
    const externalMediaMeta = getExternalMediaMeta();
    const previous = readPlaybackEntry(selection, getAlwaysExternalPlayer());
    const attempt = new AbortController();
    handoffRequest.current = attempt;
    externalLaunchPending.current = true;
    const id = previous.handoffId ?? crypto.randomUUID();
    const position = parkBrowserPlayback() ?? getResumeTime(
      movieId ?? "", mediaType || "movie", season ? Number(season) : undefined,
      episode ? Number(episode) : undefined, tmdbMetaRef.current?.imdbId,
    );
    updateEntry({ selection, mode: "external", handoffId: id, position });
    userPausedRef.current = true;
    setUserPaused(true);
    setIsMuted(true);
    setMutedByAutoplay(false);
    setPlayerError(null);
    setOpeningExternal(true);
    const player = getDefaultExternalPlayer();
    setHandoffStatus(player === "system" ? "Opening your default player…" : `Opening ${player}…`);

    try {
      const url = externalMediaMeta.url || await resolveExternalTicket(streamUrl, attempt.signal);
      const safeDirect = extractDirectStreamUrl(url);
      if (safeDirect && !attempt.signal.aborted) setExternalStreamUrl(safeDirect);
      const result = await openConfiguredExternalPlayer(player, {
        ...externalMediaMeta, url, currentTime: position,
      }, { id, retry: Boolean(previous.handoffId), signal: attempt.signal });
      if (!attempt.signal.aborted) setHandoffStatus(result.message);
    } catch (error) {
      if (!attempt.signal.aborted) setHandoffStatus(error instanceof Error ? error.message : "Could not open the external player.");
    } finally {
      if (handoffRequest.current === attempt) {
        externalLaunchPending.current = false;
        if (!attempt.signal.aborted) setOpeningExternal(false);
      }
    }
  }

  const openExternallyRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    openExternallyRef.current = handleOpenExternally;
  });
  useEffect(() => {
    if (pageActive && mode === "automatic" && readPlaybackEntry(selection, true).mode === "automatic") {
      void openExternallyRef.current();
    }
  }, [mode, pageActive, selection]);

  function playInBrowser() {
    handoffRequest.current?.abort();
    setOpeningExternal(false);
    setExternalStreamUrl(null);
    if (currentEntry?.position !== undefined) parkedPosition.current = { selection, time: currentEntry.position };
    updateEntry({ ...currentEntry, selection, mode: "browser" });
    setUserPaused(false);
    setPlayerError(null);
    setSourceRetry((attempt) => attempt + 1);
  }

  const handleBrowserPlayerFailure = useCallback((message: string) => {
    setIsBuffering(false);
    setIsPlaying(false);
    setPlayerError(message);
  }, [setIsBuffering, setIsPlaying, setPlayerError]);

  const handleAudioChange = (id: number) => {
    setSelectedAudio(id);
    const video = videoRef.current;
    if (video) {
      const numId = Number(id);
      try {
        const player = video.player;
        if (player) {
          if (typeof player.isNativeAudioActive === 'function' && player.isNativeAudioActive()) {
            player.useMuxedAudio?.();
          }
          if (typeof player.selectAudioTrack === 'function') {
            player.selectAudioTrack(numId);
          }
        } else if (typeof video.selectAudioTrack === 'function') {
          video.selectAudioTrack(numId);
        }

        // Corrective seek/flush to apply track changes immediately in WASM mode
        if (typeof video.currentTime === 'number') {
          const curr = video.currentTime;
          video.currentTime = curr;
        }

        // Switching tracks reconfigures the audio decoder, which resets the
        // channel layout — re-force stereo downmix after it settles.
        forceStereoDownmix(video);
        setTimeout(() => forceStereoDownmix(video), 250);
        setTimeout(() => forceStereoDownmix(video), 800);
      } catch {
        // Silently fail track switch
      }
    }
    setOpenMenu(null);
  };

  const handleSubtitleChange = (id: number) => {
    setSelectedSub(id);
    setActiveExternalSub(null); // Clear external subtitle selection
    setExternalSubCues([]);     // Clear custom overlay cues
    const moviEl = videoRef.current;
    if (moviEl) {
      // Clean any previously injected sidecar <track> children from <movi-player>
      const existing = moviEl.querySelectorAll('track.addon-sub');
      existing.forEach((t) => {
        const track = t as HTMLTrackElement;
        if (track.src && track.src.startsWith('blob:')) URL.revokeObjectURL(track.src);
        track.remove();
      });
      // Deactivate external subtitle lang on the element
      if (typeof moviEl.selectSubtitleLang === 'function') {
        moviEl.selectSubtitleLang(null).catch(() => { });
      }

      const numId = id === -1 ? null : Number(id);
      try {
        const internalPlayer = moviEl.player;
        if (numId === null) {
          // Turn off built-in subs
          if (internalPlayer && typeof internalPlayer.selectSubtitleTrack === 'function') {
            internalPlayer.selectSubtitleTrack(null);
          }
        } else {
          // Select built-in sub by numeric track id
          if (internalPlayer && typeof internalPlayer.selectSubtitleTrack === 'function') {
            internalPlayer.selectSubtitleTrack(numId);
          }
        }
        // Corrective seek/flush to apply track changes immediately
        if (typeof moviEl.currentTime === 'number') {
          moviEl.currentTime = moviEl.currentTime;
        }
      } catch {
        // Silently fail track switch
      }
    }
    setOpenMenu(null);
  };

  const loadExternalSubtitle = useCallback(async (id: string, url: string) => {
    try {
      setOpenMenu(null);
      // Disable any active built-in subtitle first
      const moviEl = videoRef.current;
      if (moviEl?.player && typeof moviEl.player.selectSubtitleTrack === 'function') {
        try { moviEl.player.selectSubtitleTrack(null); } catch { }
      }
      const res = await fetch(url);
      const text = await res.text();
      const cues = parseSubtitleText(text);
      // Revoke previous blob if any
      if (lastAddonSubBlobUrl.current) {
        try { URL.revokeObjectURL(lastAddonSubBlobUrl.current); } catch { }
        lastAddonSubBlobUrl.current = null;
      }
      setSelectedSub(-1);       // Reset built-in selection to "Off"
      setExternalSubCues(cues);
      setActiveExternalSub(id);
    } catch {
      // Silently fail external subtitle load
    }
  }, [setOpenMenu]);

  useEffect(() => {
    loadExternalSubtitleRef.current = (id: string, url: string) => {
      void loadExternalSubtitle(id, url);
    };
  }, [loadExternalSubtitle]);

  const progress = duration > 0 ? (currentTime / duration) * 100 : 0;

  const showOnlyPref = playbackSettings.showOnlyPreferredLanguages;
  const prefAudio = playbackSettings.preferredAudioLanguage;
  const secAudio = playbackSettings.secondaryAudioLanguage;
  const prefSub = playbackSettings.preferredSubtitleLanguage;
  const secSub = playbackSettings.secondarySubtitleLanguage;

  const filteredAudios = audios.filter(a => {
    if (!showOnlyPref) return true;
    if (a.id === selectedAudio) return true;
    return isLanguageMatch(a.name, a.name, prefAudio) || isLanguageMatch(a.name, a.name, secAudio);
  });

  const filteredSubtitles = subtitles.filter(s => {
    if (!showOnlyPref) return true;
    if (s.id === -1 || s.id === selectedSub) return true;
    return isLanguageMatch(s.language || s.name, s.label || s.name, prefSub) || isLanguageMatch(s.language || s.name, s.label || s.name, secSub);
  });

  const filteredAddonSubtitles = addonSubtitles.filter(s => {
    if (!showOnlyPref) return true;
    if (s.id === activeExternalSub) return true;
    return isLanguageMatch(s.lang || s.id, s.name || s.id, prefSub) || isLanguageMatch(s.lang || s.id, s.name || s.id, secSub);
  });

  return (
    <div
      ref={containerRef}
      className="relative w-full bg-black flex items-center justify-center overflow-hidden"
      onMouseMove={resetControlsTimeout}
      onMouseLeave={() => isPlaying && setShowControls(false)}
      style={{
        cursor: controlsVisible ? "default" : "none",
        // Use 100dvh (dynamic viewport height) so the player always fills the
        // full visual viewport on iOS/iPadOS Safari and Chrome, where 100vh
        // does NOT account for the browser chrome (address bar, home indicator).
        // This prevents the bottom playback controls from being clipped.
        height: '100dvh',
      }}
    >
      {pageActive && browserRequested && resolvedSrc && !playerError && (
        <MoviPlayerWrapper resolvedSrc={resolvedSrc} onInit={initBrowserPlayer} onFailure={handleBrowserPlayerFailure} />
      )}

      {/* Transparent Click Catcher for Middle of Screen (z-10) */}
      <div
        className="absolute inset-0 z-10"
        onPointerDown={handleMiddleScreenClick}
      />

      {/* External subtitle overlay — rendered by our own parser, works with any player */}
      <div
        ref={externalSubRef}
        className="absolute left-0 right-0 z-30 pointer-events-none px-8 hidden"
        style={{ userSelect: 'none', bottom: `${subtitleBottomOffset}px` }}
      >
        <div className="flex justify-center">
          <div
            ref={externalSubInnerRef}
            style={{
              borderRadius: 4,
              fontFamily: 'Arial, sans-serif',
              fontWeight: 600,
              lineHeight: 1.4,
              maxWidth: '80vw',
              textAlign: 'center',
              whiteSpace: 'pre-line',
            }}
          />
        </div>
      </div>

      {/* OSD Toast Notification */}
      {osdMessage && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 bg-black/80 backdrop-blur-md border border-white/20 px-4 py-2 rounded-full text-white text-sm font-semibold z-50 pointer-events-none shadow-xl flex items-center gap-2">
          <span>{osdMessage}</span>
        </div>
      )}

      {/* States */}
      {browserRequested && pageActive && !resolvedSrc && !playerError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-white/50 z-10 pointer-events-none">
          <div className="w-12 h-12 border-4 border-white/20 border-t-white rounded-full animate-spin mb-4" />
          <p>Resolving stream source...</p>
        </div>
      )}

      {(mode === "external" || mode === "automatic") && (() => {
        const activePlayer = getDefaultExternalPlayer();
        const directMeta = getExternalMediaMeta();
        const streamHref = extractDirectStreamUrl(externalStreamUrl) || directMeta.url;
        const handoffMeta = streamHref ? { ...directMeta, url: streamHref } : null;
        return (
          <ExternalPlaybackNotice
            status={handoffStatus ?? "Open this stream in your selected desktop player, or play it in this browser."}
            pending={openingExternal || mode === "automatic"}
            playerId={activePlayer}
            streamHref={streamHref || undefined}
            onDownloadPlaylist={handoffMeta ? () => downloadM3UPlaylist(handoffMeta) : undefined}
            onOpen={() => { void handleOpenExternally(); }}
            onBrowser={playInBrowser}
          />
        );
      })()}

      {mode === "paused" && pageActive && (
        <div className="absolute inset-0 z-30 grid place-items-center pointer-events-none">
          <button type="button" onClick={playInBrowser} className="pointer-events-auto nuvio-press rounded-xl bg-white px-5 py-3 text-sm font-semibold text-black">
            <span>Resume in browser</span>
          </button>
        </div>
      )}

      {isBuffering && resolvedSrc && !playerError && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-10">
          <div className="w-12 h-12 border-4 border-white/20 border-t-white rounded-full animate-spin" />
        </div>
      )}

      {mutedByAutoplay && !isBuffering && resolvedSrc && (
        <button
          onClick={handleUnmute}
          className="absolute top-24 left-1/2 -translate-x-1/2 bg-black/80 hover:bg-black/95 border border-white/20 px-5 py-2.5 rounded-full text-white text-sm font-semibold flex items-center gap-2 z-50 transition-all shadow-lg backdrop-blur-md animate-[bounce_1.5s_infinite]"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
          </svg>
          Tap to Unmute
        </button>
      )}

      {playerError && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/80 z-40 p-8 text-center backdrop-blur-sm">
          <div role="alert">
            <p className="text-white font-bold text-xl mb-2">Playback failed</p>
            <p className="text-white/70 max-w-md">{playerError}</p>
          </div>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            {movieId && (
              <button onClick={() => setShowStreamPicker(true)} className="nuvio-press px-5 py-2.5 bg-white text-black font-semibold rounded-xl">Switch stream</button>
            )}
            <button onClick={() => { parkBrowserPlayback(); playInBrowser(); }} className="nuvio-press px-5 py-2.5 border border-white/20 bg-white/10 text-white font-semibold rounded-xl">Retry source</button>
            {streamUrl && <button onClick={() => { void handleOpenExternally(); }} className="nuvio-press rounded-xl border border-white/20 bg-white/10 px-5 py-2.5 font-semibold text-white">Open in external player</button>}
          </div>
          <PlaybackSetupLink browserPlayback />
        </div>
      )}

      {/* Skip Button (left) */}
      {activeSkip && isPlaying && (
        <button
          onClick={() => { if (videoRef.current) videoRef.current.currentTime = activeSkip.endTime; }}
          className="absolute bottom-28 left-8 bg-black/80 hover:bg-black/95 border border-white/40 text-white font-semibold px-5 py-2.5 rounded-xl z-50 pointer-events-auto transition-all"
        >
          Skip {activeSkip.type} →
        </button>
      )}

      {/* Next Episode card (right) */}
      {nextEpisode && showNextEpisodeCard && (
        <div className="absolute bottom-28 right-8 z-50 pointer-events-auto animate-[slide-in_260ms_ease-out] w-73 max-w-[80vw]">
          <div className="bg-[#191919]/90 backdrop-blur-md border border-white/10 rounded-2xl p-2.5 flex items-center gap-2 shadow-2xl">
            <button
              onClick={() => nextEpisode.hasAired && playNextEpisode()}
              disabled={!nextEpisode.hasAired || nextSearching}
              className="w-19.5 h-11 rounded-lg overflow-hidden bg-black/60 shrink-0 relative disabled:opacity-60"
              title="Play next episode"
            >
              {nextEpisode.thumbnail ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={nextEpisode.thumbnail} alt="" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full bg-white/5" />
              )}
              <div className="absolute inset-0 bg-linear-to-t from-black/40 to-transparent" />
            </button>
            <div className="flex-1 min-w-0">
              <p className="text-white/80 text-[10px] font-medium uppercase tracking-wide leading-tight">Next Episode</p>
              <p className="text-white text-xs font-semibold mt-0.5 truncate">
                S{nextEpisode.season}E{nextEpisode.episode} {nextEpisode.title}
              </p>
              <p className="text-white/70 text-[10px] mt-0.5 truncate">
                {!nextEpisode.hasAired
                  ? `Airs ${nextEpisode.airDate ?? "TBA"}`
                  : nextSearching
                    ? "Finding source…"
                    : nextCountdown != null
                      ? `Playing in ${nextCountdown}s`
                      : "Click to play"}
              </p>
            </div>
            <button
              onClick={() => { setDismissedNextSelection(selection); }}
              className="text-white/50 hover:text-white text-xs px-1.5"
              title="Dismiss"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Overlay UI */}
      <div className={`absolute inset-0 transition-opacity duration-300 pointer-events-none z-20 flex flex-col justify-between ${controlsVisible ? "opacity-100" : "opacity-0"}`}>

        {/* Top Bar */}
        <div className="bg-linear-to-b from-black/80 to-transparent shrink-0 px-3 py-3 sm:p-6 flex items-center gap-3 pointer-events-auto">
          <button aria-label="Back" onClick={() => { window.location.href = referrerUrl; }} className="size-11 shrink-0 rounded-full bg-black/50 hover:bg-black/80 border border-white/20 flex items-center justify-center text-white transition-all">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" /></svg>
          </button>
          <div className="min-w-0 flex-1">
            <p className="text-white font-bold text-base sm:text-lg drop-shadow sm:flex sm:items-center sm:gap-2">
              <span className="block shrink-0 text-xs font-medium text-white/75 sm:inline sm:text-lg sm:font-bold sm:text-white">Now Playing</span>
              {tmdbMeta?.title && (
                <>
                  <span aria-hidden="true" className="hidden shrink-0 text-white/40 font-normal sm:inline">|</span>
                  <span className="block truncate text-white/90">
                    {tmdbMeta.title}
                    {season && episode ? ` S${season}E${episode}` : ''}
                  </span>
                </>
              )}
            </p>
            {movieId && (
              <p className="text-[#aaa] text-xs sm:text-sm flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span>ID: {movieId} · {mediaType}</span>
                <span className="text-[10px] bg-white/10 text-white/70 px-2 py-0.5 rounded-full font-semibold">
                  movi-player: {typeof window !== "undefined" && localStorage.getItem("nuvio.element_js_source_v3.5") === "local" ? "Local" : "CDN (v0.4.0)"}
                </span>
              </p>
            )}
          </div>
          <PlayerStatsButton controls={statsControls} />
        </div>

        {statsControls.open && (
          <PlayerStatsPanel
            id={statsControls.id}
            close={statsControls.close}
            playerRef={videoRef}
            source={resolvedSrc}
            failed={Boolean(playerError)}
          />
        )}

        {/* Bottom Bar */}
        <div className="bg-linear-to-t from-black/90 via-black/50 to-transparent shrink-0 p-3 sm:p-6 pointer-events-auto">
          {/* Progress / Seek */}
          {(() => {
            const displayProgress = isDraggingProgress ? dragProgress : progress;
            return (
              <div
                className="w-full py-4 -my-4 cursor-pointer mb-6 group relative select-none pointer-events-auto"
                style={{ touchAction: "none" }}
                onPointerDown={handleProgressPointerDown}
                onPointerMove={(e) => {
                  handleProgressPointerMove(e);
                  if (duration > 0) {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    setHoverTimeInfo({ time: ratio * duration, xPct: ratio * 100 });
                  }
                }}
                onPointerLeave={() => setHoverTimeInfo(null)}
                onPointerUp={handleProgressPointerUp}
                onPointerCancel={() => { handleProgressLostPointerCapture(); setHoverTimeInfo(null); }}
                onLostPointerCapture={() => { handleProgressLostPointerCapture(); setHoverTimeInfo(null); }}
              >
                {/* Hover time tooltip */}
                {hoverTimeInfo && (
                  <div
                    className="absolute -top-7 -translate-x-1/2 bg-black/90 text-white text-[11px] font-semibold px-2 py-0.5 rounded border border-white/20 pointer-events-none shadow-lg z-30 tabular-nums"
                    style={{ left: `${hoverTimeInfo.xPct}%` }}
                  >
                    {formatTime(hoverTimeInfo.time)}
                  </div>
                )}
                <div className="w-full h-2 group-hover:h-3 transition-all duration-150 bg-white/20 rounded-full overflow-hidden relative">
                  <div ref={bufferedBarRef} className="absolute left-0 top-0 h-full bg-white/40 rounded-full transition-all duration-300" style={{ width: '0%' }} />
                  <div ref={progressBarRef} className="absolute left-0 top-0 h-full bg-white rounded-full" style={{ width: `${displayProgress}%` }} />
                  {duration > 0 && skipIntervals.map((interval, i) => {
                    const leftPct = (interval.startTime / duration) * 100;
                    const widthPct = ((interval.endTime - interval.startTime) / duration) * 100;
                    const isIntro = interval.type === "intro";
                    return (
                      <div
                        key={i}
                        className={`absolute top-0 h-full opacity-80 ${isIntro ? "bg-amber-400" : "bg-indigo-400"}`}
                        style={{ left: `${leftPct}%`, width: `${Math.max(0.5, widthPct)}%` }}
                        title={`${interval.type.toUpperCase()} (${formatTime(interval.startTime)} - ${formatTime(interval.endTime)})`}
                      />
                    );
                  })}
                </div>
                <div
                  ref={progressDotRef}
                  className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 bg-white rounded-full shadow-lg opacity-0 group-hover:opacity-100 group-active:opacity-100 transition-opacity pointer-events-none"
                  style={{ left: `calc(${displayProgress}% - 8px)` }}
                />
              </div>
            );
          })()}

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div className="flex items-center gap-2 sm:gap-4">
              {/* Play / Pause */}
              <button onClick={togglePlay} aria-label={canPausePlayback ? "Pause" : "Play"} className="w-12 h-12 rounded-full bg-white text-black hover:bg-gray-200 flex items-center justify-center transition-colors shadow-lg">
                {canPausePlayback
                  ? <svg viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6"><path fillRule="evenodd" d="M6.75 5.25a.75.75 0 01.75-.75H9a.75.75 0 01.75.75v13.5a.75.75 0 01-.75.75H7.5a.75.75 0 01-.75-.75V5.25zm7.5 0A.75.75 0 0115 4.5h1.5a.75.75 0 01.75.75v13.5a.75.75 0 01-.75.75H15a.75.75 0 01-.75-.75V5.25z" clipRule="evenodd" /></svg>
                  : <svg viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6 ml-1"><path fillRule="evenodd" d="M4.5 5.653c0-1.426 1.529-2.33 2.779-1.643l11.54 6.348c1.295.712 1.295 2.573 0 3.285L7.28 19.991c-1.25.687-2.779-.217-2.779-1.643V5.653z" clipRule="evenodd" /></svg>}
              </button>

              {/* Volume */}
              <div className="flex items-center gap-2 group/vol w-20 sm:w-32">
                <button
                  onClick={() => {
                    const next = !isMuted;
                    setIsMuted(next);
                    if (!next) setMutedByAutoplay(false);
                    const video = videoRef.current;
                    if (video && typeof video.muted !== 'undefined') video.muted = next;
                  }}
                  className="outline-none hover:text-white transition-colors"
                  title={isMuted ? "Unmute" : "Mute"}
                >
                  {isMuted || volume === 0 ? (
                    <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 text-white/80"><path d="M13.5 4.06c0-1.336-1.616-2.005-2.56-1.06l-4.5 4.5H4.508c-1.141 0-2.318.664-2.66 1.905A9.76 9.76 0 001.5 12c0 .898.121 1.768.35 2.595.341 1.24 1.518 1.905 2.659 1.905H6.44l4.5 4.5c.945.945 2.561.276 2.561-1.06V4.06zM17.78 9.22a.75.75 0 10-1.06 1.06L18.44 12l-1.72 1.72a.75.75 0 001.06 1.06l1.72-1.72 1.72 1.72a.75.75 0 101.06-1.06L20.56 12l1.72-1.72a.75.75 0 00-1.06-1.06L19.5 10.94l-1.72-1.72z" /></svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 text-white/80"><path d="M13.5 4.06c0-1.336-1.616-2.005-2.56-1.06l-4.5 4.5H4.508c-1.141 0-2.318.664-2.66 1.905A9.76 9.76 0 001.5 12c0 .898.121 1.768.35 2.595.341 1.24 1.518 1.905 2.659 1.905H6.44l4.5 4.5c.945.945 2.561.276 2.561-1.06V4.06zM18.584 5.106a.75.75 0 011.06 0c3.808 3.807 3.808 9.98 0 13.788a.75.75 0 01-1.06-1.06 8.25 8.25 0 000-11.668.75.75 0 010-1.06z" /></svg>
                  )}
                </button>
                <input type="range" min={0} max={1} step={0.05} value={isMuted ? 0 : volume} onChange={handleVolumeChange} className="w-full h-1 accent-white cursor-pointer" />
              </div>

              {/* Time */}
              <span ref={timeDisplayRef} className="whitespace-nowrap text-white/80 text-sm tabular-nums">
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-4">
              {/* Audio Menu */}
              <div className="relative">
                <button onClick={() => setOpenMenu(openMenu === "audio" ? null : "audio")} className={`px-4 py-2 rounded-lg font-semibold text-sm transition-colors ${openMenu === "audio" ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/20"}`}>
                  Audio
                </button>
                {openMenu === "audio" && (
                  <div className="absolute bottom-full right-0 mb-2 bg-[#1e1e1e] border border-white/10 rounded-xl overflow-hidden shadow-2xl min-w-48 max-h-64 overflow-y-auto z-50">
                    {filteredAudios.map(a => (
                      <button key={a.id} onClick={() => handleAudioChange(a.id)} className={`block w-full text-left px-4 py-3 text-sm transition-colors ${selectedAudio === a.id ? "bg-white/10 text-white font-bold" : "text-[#bbb] hover:bg-white/5 hover:text-white"}`}>
                        {a.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Subtitle Menu */}
              <div className="relative">
                <button onClick={() => setOpenMenu(openMenu === "sub" ? null : "sub")} className={`px-4 py-2 rounded-lg font-semibold text-sm transition-colors ${openMenu === "sub" ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/20"}`}>
                  Subtitles
                </button>
                {openMenu === "sub" && (
                  <div className="absolute bottom-full right-0 mb-2 bg-[#1e1e1e] border border-white/10 rounded-xl overflow-hidden shadow-2xl min-w-70 max-h-105 flex flex-col z-50">
                    {/* Tab Selector */}
                    <div className="flex border-b border-white/10 bg-black/20">
                      <button
                        onClick={() => setSubActiveTab("tracks")}
                        className={`flex-1 py-2.5 text-xs font-bold uppercase tracking-wider transition-colors ${subActiveTab === "tracks" ? "text-white bg-white/5 border-b-2 border-white" : "text-white/60 hover:text-white"}`}
                      >
                        Tracks
                      </button>
                      <button
                        onClick={() => setSubActiveTab("style")}
                        className={`flex-1 py-2.5 text-xs font-bold uppercase tracking-wider transition-colors ${subActiveTab === "style" ? "text-white bg-white/5 border-b-2 border-white" : "text-white/60 hover:text-white"}`}
                      >
                        Style
                      </button>
                    </div>

                    {subActiveTab === "style" ? (
                      <div className="p-4 flex flex-col gap-4 overflow-y-auto max-h-95 text-white text-xs select-none">

                        {/* Text Color */}
                        <div className="flex flex-col gap-2">
                          <span className="text-white/80 font-medium">Text Color</span>
                          <div className="flex flex-wrap gap-2">
                            {SUBTITLE_COLOR_SWATCHES.map(({ label, value }) => (
                              <button
                                key={value}
                                title={label}
                                onClick={() => updateSubtitleStyle({ ...subtitleStyle, color: value })}
                                className={`w-6 h-6 rounded-full border-2 transition-all ${subtitleStyle.color === value
                                  ? "border-white scale-110 shadow-lg"
                                  : "border-transparent opacity-75 hover:opacity-100 hover:scale-105"
                                  }`}
                                style={{ backgroundColor: value }}
                              />
                            ))}
                            <div className="flex items-center gap-1.5 ml-1">
                              <input
                                type="color"
                                value={pendingTextColor ?? (subtitleStyle.color.length >= 7 ? subtitleStyle.color.slice(0, 7) : "#FFFFFF")}
                                onChange={e => setPendingTextColor(e.target.value.toUpperCase())}
                                onBlur={() => {
                                  if (pendingTextColor) {
                                    updateSubtitleStyle({ ...subtitleStyle, color: pendingTextColor });
                                  }
                                  setPendingTextColor(null);
                                }}
                                className="w-6 h-6 p-0 border-0 rounded cursor-pointer bg-transparent [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-full"
                              />
                            </div>
                          </div>
                        </div>

                        {/* Font Size */}
                        <div className="flex items-center justify-between">
                          <span className="text-white/80 font-medium">Font Size</span>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => updateSubtitleStyle({ ...subtitleStyle, sizePct: Math.max(50, subtitleStyle.sizePct - 25) })}
                              className="w-6 h-6 rounded bg-white/10 text-white hover:bg-white/20 active:scale-95 flex items-center justify-center font-bold"
                            >-</button>
                            <span className="font-bold w-10 text-center">{subtitleStyle.sizePct}%</span>
                            <button
                              onClick={() => updateSubtitleStyle({ ...subtitleStyle, sizePct: Math.min(200, subtitleStyle.sizePct + 25) })}
                              className="w-6 h-6 rounded bg-white/10 text-white hover:bg-white/20 active:scale-95 flex items-center justify-center font-bold"
                            >+</button>
                          </div>
                        </div>

                        {/* Edge Style */}
                        <div className="flex flex-col gap-2">
                          <span className="text-white/80 font-medium">Edge Style</span>
                          <div className="grid grid-cols-2 gap-1.5">
                            {SUBTITLE_EDGE_OPTIONS.map(({ label, value }) => (
                              <button
                                key={value}
                                onClick={() => updateSubtitleStyle({
                                  ...subtitleStyle,
                                  edge: value,
                                  // selecting an edge style clears background
                                  ...(value !== "none" ? { bgColor: "transparent", bgPct: 0 } : {}),
                                })}
                                className={`py-1.5 px-2 rounded text-xs font-bold transition-colors ${subtitleStyle.edge === value
                                  ? "bg-white text-black"
                                  : "bg-white/10 text-white hover:bg-white/20"
                                  }`}
                              >
                                {label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Background Color */}
                        <div className="flex flex-col gap-2">
                          <span className="text-white/80 font-medium">Background Color</span>
                          <div className="flex flex-wrap gap-2">
                            {SUBTITLE_BG_COLOR_SWATCHES.map(({ label, value }) => (
                              <button
                                key={value}
                                title={label}
                                onClick={() => {
                                  if (value === "transparent") {
                                    updateSubtitleStyle({
                                      ...subtitleStyle,
                                      bgColor: value,
                                      bgPct: 0,
                                      ...(subtitleStyle.edge === "none" ? { edge: "shadow" } : {})
                                    });
                                  } else {
                                    updateSubtitleStyle({
                                      ...subtitleStyle,
                                      bgColor: value,
                                      bgPct: subtitleStyle.bgPct === 0 ? 75 : subtitleStyle.bgPct,
                                      edge: "none",
                                    });
                                  }
                                }}
                                className={`w-6 h-6 rounded-full border-2 transition-all ${subtitleStyle.bgColor === value || (value === "transparent" && subtitleStyle.bgPct === 0)
                                  ? "border-white scale-110 shadow-lg"
                                  : "border-white/30 opacity-75 hover:opacity-100 hover:scale-105"
                                  }`}
                                style={{
                                  backgroundColor: value === "transparent" ? "transparent" : value,
                                  backgroundImage: value === "transparent" ? "linear-gradient(135deg, #555 25%, transparent 25%, transparent 75%, #555 75%), linear-gradient(135deg, #555 25%, transparent 25%, transparent 75%, #555 75%)" : undefined,
                                  backgroundSize: value === "transparent" ? "6px 6px" : undefined,
                                  backgroundPosition: value === "transparent" ? "0 0, 3px 3px" : undefined,
                                }}
                              />
                            ))}
                            <div className="flex items-center gap-1.5 ml-1">
                              <input
                                type="color"
                                value={pendingBgColor ?? (subtitleStyle.bgColor.length >= 7 && subtitleStyle.bgColor !== "transparent" ? subtitleStyle.bgColor.slice(0, 7) : "#000000")}
                                onChange={e => setPendingBgColor(e.target.value.toUpperCase())}
                                onBlur={() => {
                                  if (pendingBgColor) {
                                    updateSubtitleStyle({
                                      ...subtitleStyle,
                                      bgColor: pendingBgColor,
                                      bgPct: subtitleStyle.bgPct === 0 ? 75 : subtitleStyle.bgPct,
                                      edge: "none",
                                    });
                                  }
                                  setPendingBgColor(null);
                                }}
                                className="w-6 h-6 p-0 border-0 rounded cursor-pointer bg-transparent [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-full"
                              />
                            </div>
                          </div>
                        </div>

                        {/* Background Opacity */}
                        <div className="flex items-center justify-between">
                          <span className="text-white/80 font-medium">Background Opacity</span>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => {
                                const newPct = Math.max(0, subtitleStyle.bgPct - 25);
                                updateSubtitleStyle({
                                  ...subtitleStyle,
                                  bgPct: newPct,
                                  ...(newPct > 0 ? { edge: "none" } : {})
                                });
                              }}
                              className="w-6 h-6 rounded bg-white/10 text-white hover:bg-white/20 active:scale-95 flex items-center justify-center font-bold"
                            >-</button>
                            <span className="font-bold w-10 text-center">{subtitleStyle.bgPct}%</span>
                            <button
                              onClick={() => {
                                const newPct = Math.min(100, subtitleStyle.bgPct + 25);
                                updateSubtitleStyle({
                                  ...subtitleStyle,
                                  bgPct: newPct,
                                  ...(newPct > 0 ? { edge: "none" } : {})
                                });
                              }}
                              className="w-6 h-6 rounded bg-white/10 text-white hover:bg-white/20 active:scale-95 flex items-center justify-center font-bold"
                            >+</button>
                          </div>
                        </div>

                        {/* Subtitle Delay / Timing Shift */}
                        <div className="flex items-center justify-between">
                          <div className="flex flex-col">
                            <span className="text-white/80 font-medium">Subtitle Delay</span>
                            <span className="text-white/40 text-[10px] mt-0.5">
                              {subtitleDelay === 0
                                ? "In sync"
                                : subtitleDelay > 0
                                  ? "Subtitles shown later"
                                  : "Subtitles shown earlier"}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => applySubtitleDelay(subtitleDelay - 0.1)}
                              className="w-6 h-6 rounded bg-white/10 text-white hover:bg-white/20 active:scale-95 flex items-center justify-center font-bold"
                              title="Subtitles earlier (-0.1s)"
                            >-</button>
                            <span className="font-bold w-14 text-center tabular-nums">
                              {subtitleDelay > 0 ? "+" : ""}{subtitleDelay.toFixed(1)}s
                            </span>
                            <button
                              onClick={() => applySubtitleDelay(subtitleDelay + 0.1)}
                              className="w-6 h-6 rounded bg-white/10 text-white hover:bg-white/20 active:scale-95 flex items-center justify-center font-bold"
                              title="Subtitles later (+0.1s)"
                            >+</button>
                            <button
                              onClick={() => applySubtitleDelay(0)}
                              className="ml-1 px-2 h-6 rounded bg-white/10 text-white/70 hover:bg-white/20 active:scale-95 flex items-center justify-center text-[10px] font-bold uppercase"
                              title="Reset subtitle delay"
                            >Reset</button>
                          </div>
                        </div>

                        {/* Reset */}
                        <button
                          onClick={resetSubtitleStyle}
                          className="mt-2 w-full py-2 bg-white/10 hover:bg-white/25 active:scale-[0.98] transition-all text-white font-bold rounded-lg"
                        >
                          Reset Defaults
                        </button>
                      </div>
                    ) : (
                      <div className="flex flex-col flex-1 overflow-hidden">
                        {/* Unified subtitle list: None → Built-in → Addon */}
                        <div className="overflow-y-auto flex-1">
                          {/* OFF */}
                          <button
                            onClick={() => handleSubtitleChange(-1)}
                            className={`flex items-center gap-3 w-full text-left px-4 py-3 text-sm transition-colors border-b border-white/5 ${selectedSub === -1 && !activeExternalSub ? "bg-white/10 text-white font-bold" : "text-[#bbb] hover:bg-white/5 hover:text-white"}`}
                          >
                            <span className={`w-2 h-2 rounded-full shrink-0 ${selectedSub === -1 && !activeExternalSub ? "bg-white" : "bg-white/20"}`} />
                            Off
                          </button>

                          {/* Built-in tracks */}
                          {filteredSubtitles.filter(s => s.id !== -1).length > 0 && (
                            <>
                              <div className="px-4 py-1.5 text-[10px] font-bold text-white/40 uppercase tracking-widest border-b border-white/5">Built-in</div>
                              {filteredSubtitles.filter(s => s.id !== -1).map(s => (
                                <button
                                  key={s.id}
                                  onClick={() => handleSubtitleChange(s.id)}
                                  className={`flex items-center gap-3 w-full text-left px-4 py-3 text-sm transition-colors border-b border-white/5 ${selectedSub === s.id && !activeExternalSub ? "bg-white/10 text-white font-bold" : "text-[#bbb] hover:bg-white/5 hover:text-white"}`}
                                >
                                  <span className={`w-2 h-2 rounded-full shrink-0 ${selectedSub === s.id && !activeExternalSub ? "bg-white" : "bg-white/20"}`} />
                                  {s.name}
                                </button>
                              ))}
                            </>
                          )}

                          {/* Addon tracks */}
                          {filteredAddonSubtitles.length > 0 && (
                            <>
                              <div className="px-4 py-1.5 text-[10px] font-bold text-white/40 uppercase tracking-widest border-b border-white/5">Addons</div>
                              {filteredAddonSubtitles.map(s => (
                                <button
                                  key={s.id}
                                  onClick={() => loadExternalSubtitle(s.id, s.url)}
                                  className={`flex items-center gap-3 w-full text-left px-4 py-3 text-sm truncate transition-colors border-b border-white/5 ${activeExternalSub === s.id ? "bg-white/10 text-white font-bold" : "text-[#bbb] hover:bg-white/5 hover:text-white"}`}
                                >
                                  <span className={`w-2 h-2 rounded-full shrink-0 ${activeExternalSub === s.id ? "bg-[#a78bfa]" : "bg-white/20"}`} />
                                  <span className="truncate">{s.name}</span>
                                </button>
                              ))}
                            </>
                          )}

                          {filteredAddonSubtitles.length === 0 && filteredSubtitles.filter(s => s.id !== -1).length === 0 && (
                            <div className="px-4 py-6 text-xs text-[#888] text-center">No subtitles available</div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Episodes (TV shows only) */}
              {(mediaType === "series" || mediaType === "tv" || season) && (
                <button
                  onClick={() => setShowEpisodesPanel(!showEpisodesPanel)}
                  className={`px-4 py-2 rounded-lg font-semibold text-sm transition-colors ${showEpisodesPanel ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/20"}`}
                  title="Episodes"
                >
                  Episodes
                </button>
              )}

              {/* Switch Stream */}
              <button onClick={() => setShowStreamPicker(true)} className="w-10 h-10 flex items-center justify-center text-white/80 hover:text-white transition-colors bg-white/10 hover:bg-white/20 rounded-lg ml-2" title="Switch Stream">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" d="M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" /></svg>
              </button>

              {/* Playback speed */}
              <div className="relative">
                <button
                  onClick={() => setOpenMenu(openMenu === "speed" ? null : "speed")}
                  className={`px-3 py-2 rounded-lg font-semibold text-sm transition-colors tabular-nums ${openMenu === "speed" ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/20"}`}
                  title="Playback speed"
                >
                  {playbackRate}×
                </button>
                {openMenu === "speed" && (
                  <div className="absolute bottom-full right-0 mb-2 bg-[#1e1e1e] border border-white/10 rounded-xl overflow-hidden shadow-2xl min-w-32 z-50">
                    {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((r) => (
                      <button
                        key={r}
                        onClick={() => { setPlaybackRate(r); setOpenMenu(null); }}
                        className={`block w-full text-left px-4 py-2.5 text-sm tabular-nums transition-colors ${playbackRate === r ? "bg-white/10 text-white font-bold" : "text-[#bbb] hover:bg-white/5 hover:text-white"}`}
                      >
                        {r}×{r === 1 ? "  (Normal)" : ""}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Next Episode (series only) */}
              {nextEpisode && (
                <button
                  onClick={playNextEpisode}
                  disabled={!nextEpisode.hasAired || nextSearching}
                  className="w-10 h-10 flex items-center justify-center text-white/80 hover:text-white transition-colors bg-white/10 hover:bg-white/20 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed"
                  title={nextEpisode.hasAired ? `Next: S${nextEpisode.season}E${nextEpisode.episode}` : `Airs ${nextEpisode.airDate ?? "TBA"}`}
                >
                  <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
                    <path d="M5.25 5.25a.75.75 0 011.166-.624l11.5 6.75a.75.75 0 010 1.248l-11.5 6.75A.75.75 0 015.25 18.75V5.25z" />
                    <path d="M19.5 5.25a.75.75 0 00-1.5 0v13.5a.75.75 0 001.5 0V5.25z" />
                  </svg>
                </button>
              )}

              {/* Auto-next toggle */}
              {nextEpisode && (
                <button
                  onClick={() => setAutoNextEnabled((v) => !v)}
                  className={`px-3 py-2 rounded-lg font-semibold text-[11px] transition-colors uppercase tracking-wider ${autoNextEnabled ? "bg-white/20 text-white" : "bg-white/5 text-white/50 hover:bg-white/10"}`}
                  title={autoNextEnabled ? "Auto-play next episode is ON" : "Auto-play next episode is OFF"}
                >
                  Auto
                </button>
              )}

              {/* Software Decoding indicator */}
              {isSoftwareDec && (
                <button
                  onClick={() => setShowHwWarningModal(true)}
                  className="flex items-center gap-1.5 px-3 h-10 bg-amber-500/15 hover:bg-amber-500/25 text-amber-400 border border-amber-500/25 rounded-lg text-xs font-semibold select-none cursor-pointer transition-all hover:scale-[1.02] active:scale-[0.98] animate-pulse"
                  title="Software fallback active. Playback may stutter. Click for details."
                >
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
                  </span>
                  <span>Software Dec</span>
                </button>
              )}

              {/* Open externally */}
              <button
                onClick={handleOpenExternally}
                disabled={!streamUrl || openingExternal}
                className="w-10 h-10 flex items-center justify-center text-white/80 hover:text-white transition-colors bg-white/10 hover:bg-white/20 rounded-lg disabled:opacity-50 cursor-pointer"
                title="Open in default external player"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />
                </svg>
              </button>


              {/* PiP button */}
              <button
                onClick={togglePip}
                className={`w-10 h-10 flex items-center justify-center transition-colors rounded-lg ${isPip ? 'bg-white text-black' : 'text-white/80 hover:text-white bg-white/10 hover:bg-white/20'}`}
                title="Picture-in-Picture (P)"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 17.25v1.007a3 3 0 01-.879 2.122L7.5 21h9l-.621-.621A3 3 0 0115 18.257V17.25m6-12V15a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V5.25A2.25 2.25 0 015.25 3h13.5A2.25 2.25 0 0121 5.25z" />
                </svg>
              </button>

              {/* Keyboard Shortcuts Help button */}
              <button
                onClick={() => setShowShortcutsHelp(true)}
                className="w-10 h-10 flex items-center justify-center text-white/80 hover:text-white transition-colors bg-white/10 hover:bg-white/20 rounded-lg font-bold text-sm"
                title="Keyboard Shortcuts (?)"
              >
                ?
              </button>

              {/* Fullscreen */}
              <button
                onClick={toggleFullscreen}
                className="w-10 h-10 flex items-center justify-center text-white/80 hover:text-white transition-colors bg-white/10 hover:bg-white/20 rounded-lg"
                title="Fullscreen (F)"
              >
                {isFullscreen ? (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" d="M9 9V4.5M9 9H4.5M9 9L3.75 3.75M9 15v4.5M9 15H4.5M9 15l-5.25 5.25M15 9h4.5M15 9V4.5M15 9l5.25-5.25M15 15h4.5M15 15v4.5m0-4.5l5.25 5.25" /></svg>
                ) : (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3.75v4.5m0-4.5h4.5m-4.5 0L9 9M3.75 20.25v-4.5m0 4.5h4.5m-4.5 0L9 15M20.25 3.75h-4.5m4.5 0v4.5m0-4.5L15 9m5.25 11.25h-4.5m4.5 0v-4.5m0 4.5L15 15" /></svg>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Episodes Panel */}
      {showEpisodesPanel && (
        <div className="absolute inset-0 z-60 flex items-center justify-end bg-black/50" onClick={() => setShowEpisodesPanel(false)}>
          <div className="h-full w-full max-w-sm bg-[#141414]/95 backdrop-blur-md border-l border-white/10 flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
            {/* Header */}
            <div className="flex items-center justify-between p-4 border-b border-white/10">
              <h2 className="text-white font-bold text-lg">Episodes</h2>
              <button onClick={() => setShowEpisodesPanel(false)} className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 text-white flex items-center justify-center">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            {/* Season Selector */}
            <div className="flex items-center gap-2 px-4 py-3 border-b border-white/5">
              <button
                disabled={addonSeasons ? addonSeasons.indexOf(episodesSeasonNum) <= 0 : episodesSeasonNum <= 1}
                onClick={() => setEpisodesSeasonNum((n) => addonSeasons ? addonSeasons[addonSeasons.indexOf(n) - 1] ?? n : Math.max(1, n - 1))}
                className="w-7 h-7 rounded bg-white/10 text-white hover:bg-white/20 disabled:opacity-30 flex items-center justify-center font-bold text-sm"
              >‹</button>
              <span className="text-white font-semibold text-sm flex-1 text-center">
                Season {episodesSeasonNum}{!addonSeasons && ` of ${totalSeasons}`}
              </span>
              <button
                disabled={addonSeasons ? addonSeasons.indexOf(episodesSeasonNum) >= addonSeasons.length - 1 : episodesSeasonNum >= totalSeasons}
                onClick={() => setEpisodesSeasonNum((n) => addonSeasons ? addonSeasons[addonSeasons.indexOf(n) + 1] ?? n : Math.min(totalSeasons, n + 1))}
                className="w-7 h-7 rounded bg-white/10 text-white hover:bg-white/20 disabled:opacity-30 flex items-center justify-center font-bold text-sm"
              >›</button>
            </div>
            {/* Episode List */}
            <div className="flex-1 overflow-y-auto">
              {episodesLoading ? (
                <div className="flex items-center justify-center py-12">
                  <div className="w-6 h-6 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                </div>
              ) : episodesData.length === 0 ? (
                <p className="text-white/50 text-sm text-center py-8">No episodes found</p>
              ) : (
                episodesData.map((ep: PlayerEpisodeItem) => {
                  const isCurrent = season && episode && parseInt(season) === episodesSeasonNum && parseInt(episode) === ep.episode_number;
                  return (
                    <button
                      key={ep.episode_number}
                      onClick={() => playEpisode(episodesSeasonNum, ep.episode_number)}
                      className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors border-b border-white/5 ${isCurrent ? "bg-white/10" : "hover:bg-white/5"}`}
                    >
                      {ep.still_path ? (
                        <div className="w-20 h-11 rounded-lg overflow-hidden bg-black/40 shrink-0 relative border border-white/10 mt-0.5">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={metadataImage(ep.still_path, "https://image.tmdb.org/t/p/w300")} alt="" className="w-full h-full object-cover" />
                        </div>
                      ) : (
                        <span className={`text-xs font-bold mt-0.5 w-6 text-center shrink-0 ${isCurrent ? "text-white" : "text-white/50"}`}>
                          {ep.episode_number}
                        </span>
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          {ep.still_path && (
                            <span className="text-[11px] font-bold text-white/50">E{ep.episode_number}.</span>
                          )}
                          <p className={`text-sm font-semibold truncate ${isCurrent ? "text-white" : "text-white/80"}`}>
                            {ep.name || `Episode ${ep.episode_number}`}
                          </p>
                        </div>
                        {ep.overview && (
                          <p className="text-white/40 text-xs mt-0.5 line-clamp-2">{ep.overview}</p>
                        )}
                      </div>
                      {isCurrent && (
                        <span className="text-[10px] bg-white/20 text-white px-1.5 py-0.5 rounded font-bold uppercase shrink-0 mt-0.5">Now</span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Click outside menus to close */}
      {openMenu && <div className="absolute inset-0 z-10" onClick={() => setOpenMenu(null)} />}

      {showStreamPicker && movieId && (
        <StreamPickerModal
          tmdbId={movieId} metadata={playbackMetadata} type={mediaType!}
          season={streamPickerSeason ?? (season ? parseInt(season) : undefined)}
          episode={streamPickerEpisode ?? (episode ? parseInt(episode) : undefined)}
          onClose={() => {
            setShowStreamPicker(false);
            setStreamPickerSeason(null);
            setStreamPickerEpisode(null);
          }}
          onPlayStream={(stream) => {
            const url = stream.url ? encodeURIComponent(stream.url) : "";
            const activeSeason = streamPickerSeason ?? (season ? parseInt(season) : undefined);
            const activeEpisode = streamPickerEpisode ?? (episode ? parseInt(episode) : undefined);
            let route = `/player?id=${encodeURIComponent(movieId)}&type=${mediaType}&url=${url}`;
            if (stream.proxy && streamProxyEnabled) {
              route += `&proxy=1`;
            }
            if (stream.headers) {
              route += `&headers=${encodeURIComponent(JSON.stringify(stream.headers))}`;
            }
            if (activeSeason != null && activeEpisode != null) route += `&s=${activeSeason}&e=${activeEpisode}`;
            // Remember which addon this stream came from (in sessionStorage, NOT the
            // route) so the next episode resolves from the same source without
            // polluting the addon URL with query params.
            try {
              if (stream.addonUrl) sessionStorage.setItem("nuvio.currentAddonUrl", stream.addonUrl);
              else sessionStorage.removeItem("nuvio.currentAddonUrl");
            } catch { /* ok */ }
            router.replace(playerRoute(route, playbackMetadata));
            setShowStreamPicker(false);
            setStreamPickerSeason(null);
            setStreamPickerEpisode(null);
          }}
        />
      )}
      {/* Hardware Acceleration Warning Modal */}
      {showHwWarningModal && (
        <div className="absolute inset-0 z-70 flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm" onClick={() => setShowHwWarningModal(false)}>
          <div className="bg-[#181818] border border-white/10 rounded-2xl shadow-2xl w-full max-w-md p-6 text-left" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3 mb-4 text-amber-400">
              <svg viewBox="0 0 24 24" fill="currentColor" className="w-8 h-8 shrink-0">
                <path fillRule="evenodd" d="M9.401 3.003c1.155-2 4.043-2 5.197 0l7.355 12.748c1.154 2-.29 4.5-2.599 4.5H4.645c-2.309 0-3.752-2.5-2.598-4.5L9.4 3.003zM12 8.25a.75.75 0 01.75.75v3.75a.75.75 0 01-1.5 0V9a.75.75 0 01.75-.75zm0 8.25a.75.75 0 100-1.5.75.75 0 000 1.5z" clipRule="evenodd" />
              </svg>
              <h2 className="text-white font-bold text-lg">Software Decoding Active</h2>
            </div>

            <p className="text-white/80 text-sm mb-5 leading-relaxed">
              Your browser is using CPU-based software decoding for this stream. This will cause lag and stuttering, especially for high-resolution (1080p/4K) files.
            </p>

            <div className="space-y-3 mb-6">
              <div className="bg-white/5 border border-white/5 rounded-xl p-3.5">
                <h4 className="text-white font-semibold text-xs uppercase tracking-wider mb-1">1. Enable Hardware Acceleration</h4>
                <p className="text-white/60 text-xs leading-relaxed">
                  Go to your browser settings, search for <strong className="text-white/90">&quot;hardware acceleration&quot;</strong> or <strong className="text-white/90">&quot;graphics acceleration&quot;</strong>, and make sure it is turned ON. Restart your browser.
                </p>
              </div>

              <div className="bg-white/5 border border-white/5 rounded-xl p-3.5">
                <h4 className="text-white font-semibold text-xs uppercase tracking-wider mb-1">2. Install HEVC Video Extensions (Windows)</h4>
                <p className="text-white/60 text-xs leading-relaxed">
                  Chromium-based browsers (Chrome/Edge) on Windows require the system codec to decode HEVC hardware. Search the Microsoft Store for <strong className="text-white/90">&quot;HEVC Video Extensions&quot;</strong> to install it.
                </p>
              </div>
            </div>

            <button
              onClick={() => setShowHwWarningModal(false)}
              className="w-full py-3 bg-white/10 hover:bg-white/20 border border-white/5 rounded-xl text-white font-semibold text-sm transition-all cursor-pointer text-center"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
      {/* Keyboard Shortcuts Modal */}
      {showShortcutsHelp && (
        <div className="absolute inset-0 z-70 flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm" onClick={() => setShowShortcutsHelp(false)}>
          <div className="bg-[#181818] border border-white/10 rounded-2xl shadow-2xl w-full max-w-md p-6 text-left" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-white font-bold text-lg">Keyboard Shortcuts</h2>
              <button onClick={() => setShowShortcutsHelp(false)} className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 text-white flex items-center justify-center">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            <div className="space-y-2 text-sm text-white/80">
              <div className="flex justify-between py-1 border-b border-white/5"><span>Play / Pause</span><kbd className="bg-white/10 px-2 py-0.5 rounded text-xs text-white">Space / K</kbd></div>
              <div className="flex justify-between py-1 border-b border-white/5"><span>Seek ±10s</span><kbd className="bg-white/10 px-2 py-0.5 rounded text-xs text-white">← / → / Double-Click</kbd></div>
              <div className="flex justify-between py-1 border-b border-white/5"><span>Seek %</span><kbd className="bg-white/10 px-2 py-0.5 rounded text-xs text-white">0 - 9</kbd></div>
              <div className="flex justify-between py-1 border-b border-white/5"><span>Volume Up / Down</span><kbd className="bg-white/10 px-2 py-0.5 rounded text-xs text-white">↑ / ↓ / Mouse Scroll</kbd></div>
              <div className="flex justify-between py-1 border-b border-white/5"><span>Mute / Unmute</span><kbd className="bg-white/10 px-2 py-0.5 rounded text-xs text-white">M</kbd></div>
              <div className="flex justify-between py-1 border-b border-white/5"><span>Fullscreen</span><kbd className="bg-white/10 px-2 py-0.5 rounded text-xs text-white">F</kbd></div>
              <div className="flex justify-between py-1 border-b border-white/5"><span>Picture-in-Picture</span><kbd className="bg-white/10 px-2 py-0.5 rounded text-xs text-white">P</kbd></div>
              <div className="flex justify-between py-1 border-b border-white/5"><span>Speed Up / Down</span><kbd className="bg-white/10 px-2 py-0.5 rounded text-xs text-white">&gt; / &lt;</kbd></div>
              <div className="flex justify-between py-1 border-b border-white/5"><span>Next Episode</span><kbd className="bg-white/10 px-2 py-0.5 rounded text-xs text-white">N</kbd></div>
              <div className="flex justify-between py-1"><span>Shortcuts Help</span><kbd className="bg-white/10 px-2 py-0.5 rounded text-xs text-white">?</kbd></div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
