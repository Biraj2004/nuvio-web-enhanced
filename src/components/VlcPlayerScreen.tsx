"use client";

import { playerRoute, readPlayerSource } from "@/lib/playerRoute";
import { config } from "@/lib/config";
import {
  getAddonPlayerTmdbLookupId,
  getPlayerNextEpisodeKey,
  metadataImage,
  resolvePlayerNextEpisode,
  resolvePlayerSeasonEpisodes,
  resolvePlayerSeasons,
  shouldUseAddonEpisodes,
} from "@/lib/addonMetadata";

import { requestPlaybackResolution } from "@/lib/playbackSource";

import React, { useRef, useState, useEffect, useCallback, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";

import { fetchExternalIds, fetchNextEpisode, fetchTvDetails, fetchTvSeason, NextEpisodeMeta } from "@/lib/tmdb";
import { fetchSkipIntervals, SkipInterval } from "@/lib/introDb";
import { saveWatchProgress } from "@/lib/watchProgress";
import { isTraktConnected, traktScrobble } from "@/lib/trakt";
import { autoResolveFirstStream } from "@/lib/addonService";
import StreamPickerModal from "./StreamPickerModal";
import PlaybackSetupLink from "./PlaybackSetupLink";
import ExternalPlayerModal from "./ExternalPlayerModal";
import {
  ExternalPlayerMediaMeta,
  getDefaultExternalPlayer,
  openConfiguredExternalPlayer,
  extractDirectStreamUrl,
} from "@/lib/externalPlayer";
import {
  AddonSubtitleEntry,
  DocumentWithWebkitFullscreen,
  ElementWithWebkitFullscreen,
  MoviPlayerElement,
  NativeAudioTrackList,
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

// vlc-player's built-in color palette (matches VlcElement.SUBTITLE_COLOR_PALETTE)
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

// Push style onto the live vlc-player element via its native attribute API.
// vlc-player handles persistence to localStorage["movi.subtitleSettings"] internally.
//
// NOTE: Each setAttribute call triggers vlc-player's attributeChangedCallback which
// synchronously calls applySubtitleSettings(), resetting --movi-sub-bg-rgb to its
// auto-contrast value. We must set our override in a deferred microtask so it wins.
function applySubtitleStyleToPlayer(player: MoviPlayerElement | null, style: SubtitleStyle) {
  if (!player) return;
  player.setAttribute("subtitlecolor", style.color);
  player.setAttribute("subtitlesize", String(style.sizePct));
  player.setAttribute("subtitlebg", String(style.bgPct));
  player.setAttribute("subtitleedge", style.edge);
  // Defer so we run AFTER vlc-player's synchronous applySubtitleSettings() resets the var
  setTimeout(() => {
    if (!player.isConnected) return;
    if (style.bgColor !== "auto" && style.bgColor !== "transparent") {
      player.style.setProperty("--movi-sub-bg-rgb", hexToRgbStr(style.bgColor));
    } else {
      player.style.removeProperty("--movi-sub-bg-rgb");
    }

    // Force vlc-player to ALWAYS apply the background, even on non-VTT (SRT/embedded) tracks.
    // By default vlc-player only applies it to .movi-subtitle-format-vtt.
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
// vlc-player wraps Shaka Player internally. By default Shaka uses a software
// WASM/WebCodecs decoder that is single-threaded — it cannot keep up with high-
// resolution content like 1440p even on fast machines. This function reaches
// into the Shaka instance and reconfigures it for native, hardware-accelerated
// MSE decoding, and increases buffer goals for high-bitrate streams.
function configureShakaPerformance(moviElement: MoviPlayerElement | null) {
  try {
    // vlc-player exposes its internal Shaka instance as .player
    const shaka = moviElement?.player;
    if (!shaka || typeof shaka.configure !== 'function') return;

    shaka.configure({
      streaming: {
        // ── Decoder pipeline ──────────────────────────────────────────────
        preferNativeHls: true,
        useNativeHlsOnSafari: true,
        // ── Buffer sizing for high-bitrate content ───────────────────
        bufferingGoal: 60,
        rebufferingGoal: 2,
        bufferBehind: 30,
        // ── Stall recovery tweaks ───────────────────────────────────
        stallEnabled: true,
        stallThreshold: 1,
        stallSkip: 0.1,
        // ── Segment fetch ────────────────────────────────────────────
        retryParameters: {
          maxAttempts: 4,
          baseDelay: 100,
          backoffFactor: 1.5,
          fuzzFactor: 0.5,
        },
      },
      // ── Adaptive Bitrate ─────────────────────────────────────────────
      abr: {
        enabled: true,
        defaultBandwidthEstimate: 40_000_000,
        bandwidthUpgradeTarget: 0.85,
        bandwidthDowngradeTarget: 0.95,
        restrictions: {
          minHeight: 0,
          maxHeight: Infinity,
        },
      },
    });
  } catch {
    // Silently ignore — Shaka may not be initialised yet; we'll retry on 'ready'.
  }
}

let VlcPlayerLoadPromise: Promise<void> | null = null;
function ensureVlcPlayerLoaded(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (VlcPlayerLoadPromise) return VlcPlayerLoadPromise;
  if (customElements.get("vlc-player")) return Promise.resolve();

  VlcPlayerLoadPromise = new Promise<void>((resolve) => {
    class VlcPlayer extends HTMLElement {
      video: HTMLVideoElement;
      constructor() {
        super();
        this.attachShadow({ mode: "open" });
        this.video = document.createElement("video");
        this.video.style.width = "100%";
        this.video.style.height = "100%";
        this.video.style.backgroundColor = "black";
        this.video.controls = false;
        this.shadowRoot!.appendChild(this.video);

        // Forward native events
        ['timeupdate', 'loadedmetadata'].forEach(e => {
          this.video.addEventListener(e, () => this.dispatchEvent(new Event(e)));
        });

        // Translate state events
        this.video.addEventListener('play', () => this.dispatchState('playing'));
        this.video.addEventListener('playing', () => this.dispatchState('playing'));
        this.video.addEventListener('pause', () => this.dispatchState('paused'));
        this.video.addEventListener('waiting', () => this.dispatchState('buffering'));
        this.video.addEventListener('error', () => {
          console.error('[VlcPlayer] Native video error:', this.video.error);
          this.dispatchState('error');
        });

        this.video.addEventListener('loadeddata', () => {
          this.dispatchState('ready');

          const audioList: { id: number | string; language: string; label: string; active: boolean }[] = [];
          const videoWithTracks = this.video as HTMLVideoElement & { audioTracks?: NativeAudioTrackList };
          if (videoWithTracks.audioTracks) {
            for (let i = 0; i < videoWithTracks.audioTracks.length; i++) {
              const t = videoWithTracks.audioTracks[i];
              audioList.push({ id: t.id || String(i), language: t.language ?? "", label: t.label ?? "", active: t.enabled });
            }
          }
          if (audioList.length === 0) {
            audioList.push({ id: 0, language: 'unknown', label: 'Default/Unsupported', active: true });
          }

          const subList: { id: number | string; language: string; label: string; active: boolean }[] = [];
          if (this.video.textTracks) {
            for (let i = 0; i < this.video.textTracks.length; i++) {
              const t = this.video.textTracks[i];
              subList.push({ id: t.id || String(i), language: t.language, label: t.label, active: t.mode === 'showing' });
            }
          }

          console.log('[VlcPlayer] 🎵 Audio tracks detected:', audioList.length, audioList);
          console.log('[VlcPlayer] 📝 Subtitle tracks detected:', subList.length, subList);

          this.dispatchEvent(new CustomEvent('trackschange', {
            detail: { audio: audioList, subtitle: subList }
          }));
        });
      }
      dispatchState(s: string) {
        this.dispatchEvent(new CustomEvent('statechange', { detail: { state: s } }));
      }
      static get observedAttributes() { return ["src"]; }
      attributeChangedCallback(name: string, oldVal: string, newVal: string) {
        if (name === "src" && newVal) {
          this.video.src = newVal;
          this.video.play().catch(() => { });
        }
      }
      get player() { return null; }
      get currentTime() { return this.video.currentTime; }
      set currentTime(v) { this.video.currentTime = v; }
      get duration() { return this.video.duration; }
      get volume() { return this.video.volume; }
      set volume(v) { this.video.volume = v; }
      get playbackRate() { return this.video.playbackRate; }
      set playbackRate(v) { this.video.playbackRate = v; }
      set audioId(id: number | string) {
        console.log('[VlcPlayer] User requested audio change to ID:', id);
        const videoWithTracks = this.video as HTMLVideoElement & { audioTracks?: NativeAudioTrackList };
        if (videoWithTracks.audioTracks) {
          for (let i = 0; i < videoWithTracks.audioTracks.length; i++) {
            videoWithTracks.audioTracks[i].enabled = (videoWithTracks.audioTracks[i].id === id || String(i) === String(id));
          }
        }
      }
      set subtitleId(id: number | string) {
        console.log('[VlcPlayer] User requested subtitle change to ID:', id);
        if (this.video.textTracks) {
          for (let i = 0; i < this.video.textTracks.length; i++) {
            this.video.textTracks[i].mode = (this.video.textTracks[i].id === id || String(i) === String(id)) ? 'showing' : 'hidden';
          }
        }
      }
      play() { return this.video.play(); }
      pause() { this.video.pause(); }
      destroy() { this.video.src = ""; }
    }
    customElements.define("vlc-player", VlcPlayer);
    resolve();
  });
  return VlcPlayerLoadPromise;
}

const VlcPlayerWrapper = React.memo(({ resolvedSrc, onInit }: { resolvedSrc: string, onInit: (p: MoviPlayerElement) => void }) => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<MoviPlayerElement | null>(null);
  const [vlcReady, setMoviReady] = useState(false);

  // Phase 1: Create the element as a plain HTMLElement (before the custom
  // element class is registered), then import the module.
  useEffect(() => {
    if (!wrapperRef.current) return;
    let cancelled = false;

    // Create immediately as a plain, unregistered element
    let player = wrapperRef.current.querySelector("vlc-player") as MoviPlayerElement | null;
    if (!player) {
      wrapperRef.current.innerHTML = `<vlc-player class="w-full h-full object-contain" playsinline="true"></vlc-player>`;
      player = wrapperRef.current.querySelector("vlc-player") as MoviPlayerElement | null;
      if (player) {
        playerRef.current = player;
        onInit(player);
      }
    }

    ensureVlcPlayerLoaded().then(() => {
      if (!cancelled) setMoviReady(true);
    });

    return () => {
      cancelled = true;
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
          console.error("Error during vlc-player cleanup", e);
        }
      }
    };
  }, [onInit]);

  // Phase 2: Set/update src only AFTER the custom element is fully upgraded.
  useEffect(() => {
    const player = (playerRef.current ?? wrapperRef.current?.querySelector("vlc-player")) as MoviPlayerElement | null;
    if (!player || !vlcReady) return;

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
  }, [resolvedSrc, vlcReady]);

  return (
    <div
      ref={wrapperRef}
      className="w-full h-full object-contain absolute inset-0 z-0 bg-black"
    />
  );
}, (prev, next) => prev.resolvedSrc === next.resolvedSrc);
VlcPlayerWrapper.displayName = "VlcPlayerWrapper";

function subscribeNoop() {
  return () => {};
}

function getStoredReferrerSnapshot(): string {
  return getStoredPlayerReferrer();
}

export default function VlcPlayerScreen() {
  const searchParams = useSearchParams();
  const videoRef = useRef<MoviPlayerElement | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const rawMovieId = searchParams.get("id");
  const mediaType = searchParams.get("type");
  const { url: rawStreamUrl, metadata: playbackMetadata } = readPlayerSource(searchParams);
  const addon = playbackMetadata?.addon;
  const addonEpisodes = shouldUseAddonEpisodes(addon, config.addonEpisodeEnrichment) ? addon?.episodes : undefined;
  const baseAddonSeasons = addonEpisodes && [...new Set(addonEpisodes.map((item) => item.season))];
  const streamUrl = rawStreamUrl ?? "";
  const season = searchParams.get("s");
  const episode = searchParams.get("e");
  const streamHash = searchParams.get("hash");
  const streamUrlRef = useRef(streamUrl);
  useEffect(() => { streamUrlRef.current = streamUrl; }, [streamUrl]);

  const [resolvedSrcState, setResolvedSrcState] = useState<{ streamUrl: string; src: string }>({ streamUrl: "", src: "" });
  const resolvedSrc = streamUrl && resolvedSrcState.streamUrl === streamUrl ? resolvedSrcState.src : "";

  const [playbackMetrics, setPlaybackMetrics] = useState({
    streamUrl: "",
    currentTime: 0,
    duration: 0,
    isPlaying: false,
    userPaused: false,
    isBuffering: false,
  });
  const activeMetrics = playbackMetrics.streamUrl === streamUrl
    ? playbackMetrics
    : { streamUrl, currentTime: 0, duration: 0, isPlaying: false, userPaused: false, isBuffering: false };
  const { currentTime, duration, isPlaying, userPaused, isBuffering } = activeMetrics;

  const setCurrentTime = useCallback((value: number) => {
    const activeUrl = streamUrlRef.current;
    setPlaybackMetrics((prev) => ({ ...(prev.streamUrl === activeUrl ? prev : { streamUrl: activeUrl, currentTime: 0, duration: 0, isPlaying: false, userPaused: false, isBuffering: false }), currentTime: value }));
  }, []);
  const setDuration = useCallback((value: number) => {
    const activeUrl = streamUrlRef.current;
    setPlaybackMetrics((prev) => ({ ...(prev.streamUrl === activeUrl ? prev : { streamUrl: activeUrl, currentTime: 0, duration: 0, isPlaying: false, userPaused: false, isBuffering: false }), duration: value }));
  }, []);
  const setIsPlaying = useCallback((value: boolean) => {
    const activeUrl = streamUrlRef.current;
    setPlaybackMetrics((prev) => ({ ...(prev.streamUrl === activeUrl ? prev : { streamUrl: activeUrl, currentTime: 0, duration: 0, isPlaying: false, userPaused: false, isBuffering: false }), isPlaying: value }));
  }, []);
  const setUserPaused = useCallback((value: boolean) => {
    const activeUrl = streamUrlRef.current;
    setPlaybackMetrics((prev) => ({ ...(prev.streamUrl === activeUrl ? prev : { streamUrl: activeUrl, currentTime: 0, duration: 0, isPlaying: false, userPaused: false, isBuffering: false }), userPaused: value }));
  }, []);
  const setIsBuffering = useCallback((value: boolean) => {
    const activeUrl = streamUrlRef.current;
    setPlaybackMetrics((prev) => ({ ...(prev.streamUrl === activeUrl ? prev : { streamUrl: activeUrl, currentTime: 0, duration: 0, isPlaying: false, userPaused: false, isBuffering: false }), isBuffering: value }));
  }, []);

  const userPausedRef = useRef(false);
  const isPlayingRef = useRef(isPlaying);
  const currentTimeRef = useRef(currentTime);
  const durationRef = useRef(duration);
  useEffect(() => { userPausedRef.current = userPaused; }, [userPaused]);
  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
  useEffect(() => { currentTimeRef.current = currentTime; }, [currentTime]);
  useEffect(() => { durationRef.current = duration; }, [duration]);

  const [isMuted, setIsMuted] = useState(false);
  const [mutedByAutoplay, setMutedByAutoplay] = useState(false);

  const [playerErrorState, setPlayerErrorState] = useState<{ streamUrl: string; message: string | null }>({ streamUrl: "", message: null });
  const playerError = playerErrorState.streamUrl === streamUrl ? playerErrorState.message : null;
  const setPlayerError = useCallback((message: string | null) => {
    setPlayerErrorState({ streamUrl: streamUrlRef.current, message });
  }, []);

  const [volume, setVolume] = useState(1);
  const [rawShowControls, setRawShowControls] = useState(true);
  const showControls = !isPlaying || rawShowControls;
  const setShowControls = setRawShowControls;
  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Menus
  const [rawOpenMenu, setRawOpenMenu] = useState<"sub" | "audio" | "speed" | null>(null);
  const openMenu = showControls ? rawOpenMenu : null;
  const setOpenMenu = setRawOpenMenu;
  const [subActiveTab, setSubActiveTab] = useState<"tracks" | "style">("tracks");
  const [audios, setAudios] = useState<{ id: number; name: string }[]>([{ id: 0, name: "Default" }]);
  const [subtitles, setSubtitles] = useState<{ id: number; name: string }[]>([{ id: -1, name: "None" }]);
  const [selectedAudio, setSelectedAudio] = useState(0);
  const [selectedSub, setSelectedSub] = useState(-1);
  const [softwareDecState, setSoftwareDecState] = useState<{ src: string; value: boolean }>({ src: "", value: false });
  const isSoftwareDec = Boolean(resolvedSrc) && softwareDecState.src === resolvedSrc && softwareDecState.value;
  const setIsSoftwareDec = useCallback((value: boolean) => {
    setSoftwareDecState((prev) => ({ src: resolvedSrc || prev.src, value }));
  }, [resolvedSrc]);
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
        video.currentTime = targetTime;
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

  // Subtitle style — backed by vlc-player's native attribute API.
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

  const updateSubtitleStyle = (newStyle: SubtitleStyle) => {
    subtitleStyleRef.current = newStyle;
    setSubtitleStyle(newStyle);
    applySubtitleStyleToPlayer(videoRef.current, newStyle);
    // Persist bgColor separately — vlc-player's own save would overwrite our field
    try { localStorage.setItem("nuvio.subBgColor", newStyle.bgColor); } catch { /* ok */ }
  };

  const resetSubtitleStyle = () => updateSubtitleStyle(DEFAULT_SUBTITLE_STYLE);

  // External Subtitles
  const [addonSubtitles, setAddonSubtitles] = useState<AddonSubtitleEntry[]>([]);
  const [activeExternalSub, setActiveExternalSub] = useState<string | null>(null);
  // Subtitle timing offset in seconds. Positive = show subtitles LATER (mpv/VLC
  // convention), which fixes subtitles that appear ahead of the audio.
  const [subtitleDelayState, setSubtitleDelayState] = useState({ streamUrl: "", value: 0 });
  const subtitleDelay = subtitleDelayState.streamUrl === streamUrl ? subtitleDelayState.value : 0;
  const subtitleDelayRef = useRef(0);
  // Parsed cues for the custom overlay renderer
  const [externalSubCues, setExternalSubCues] = useState<SubtitleCue[]>([]);

  // Subtitle timing offset (seconds). Positive = subtitles appear later.
  const applySubtitleDelay = useCallback((value: number) => {
    const clamped = Math.round(Math.max(-60, Math.min(60, value)) * 10) / 10; // 0.1s grid
    subtitleDelayRef.current = clamped;
    setSubtitleDelayState({ streamUrl: streamUrlRef.current, value: clamped });
    const v = videoRef.current;
    if (v) {
      try { v.subtitleDelay = clamped; } catch { /* ok */ }
    }
  }, []);

  // Re-apply subtitle style whenever it changes or when the player is first initialised.
  useEffect(() => {
    subtitleStyleRef.current = subtitleStyle;
    applySubtitleStyleToPlayer(videoRef.current, subtitleStyle);
  }, [subtitleStyle]);

  // Modal & Overlays
  const [showStreamPicker, setShowStreamPicker] = useState(false);
  const [streamPickerSeason, setStreamPickerSeason] = useState<number | null>(null);
  const [streamPickerEpisode, setStreamPickerEpisode] = useState<number | null>(null);
  const [skipIntervals, setSkipIntervals] = useState<SkipInterval[]>([]);

  // Next-episode (series) + auto-play
  const [dismissedNextStreamUrl, setDismissedNextStreamUrl] = useState<string | null>(null);
  const [endedNextStreamUrl, setEndedNextStreamUrl] = useState<string | null>(null);
  const [autoNextEnabled, setAutoNextEnabled] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    const stored = localStorage.getItem("nuvio.autoNextEpisode");
    return stored == null ? true : stored === "true";
  });
  const [nextSearching, setNextSearching] = useState(false);
  const [nextCountdown, setNextCountdown] = useState<number | null>(null);
  const playNextRef = useRef<(() => void) | null>(null);

  // Playback speed
  const [playbackRate, setPlaybackRate] = useState(1);

  // External player picker
  const [showExternalPlayer, setShowExternalPlayer] = useState(false);

  // Fullscreen
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Episodes panel (TV shows only)
  const [showEpisodesPanel, setShowEpisodesPanel] = useState(false);
  const [totalSeasons, setTotalSeasons] = useState<number>(1);
  const [extraTmdbSeasonsState, setExtraTmdbSeasonsState] = useState<{ movieId: string; seasons: number[] }>({
    movieId: "",
    seasons: [],
  });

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

  // Cached TMDB metadata for watch-progress heartbeat (title, backdrop, IMDb ID)
  const tmdbMetaRef = useRef<TmdbPlaybackMeta | null>(null);
  const hasResumedRef = useRef(true);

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

        let imdbId = movieId.startsWith("tt") ? movieId : "";
        if (!imdbId && movie.id) {
          try {
            const extIds = await fetchExtIds(movie.id, type);
            if (extIds?.imdb_id) imdbId = extIds.imdb_id;
          } catch { /* ok */ }
        }

        if (!isMounted) return;
        const movieData = movie as { title?: string; name?: string; backdrop_path?: string | null; poster_path?: string | null };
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

  // --------------------------------------------------------------------------------
  // 1. STRICT API CALL LIMITERS (Exactly 1 call per stream)
  // --------------------------------------------------------------------------------
  const lastResolvedUrl = useRef<string | null>(null);
  useEffect(() => {
    if (!streamUrl) {
      lastResolvedUrl.current = null;
      return;
    }
    const decoded = decodeURIComponent(streamUrl);
    if (lastResolvedUrl.current === decoded) return;
    lastResolvedUrl.current = decoded;
    const activeStreamUrl = streamUrl;

    async function resolveUrl() {
      // Step 1: direct
      const controller = new AbortController();
      try {
        const res = await fetch(decoded, {
          method: "GET",
          headers: { Range: "bytes=0-0" },
          redirect: "follow",
          signal: controller.signal,
        });
        setResolvedSrcState({ streamUrl: activeStreamUrl, src: res.url || decoded });
        controller.abort();
        return;
      } catch {
        // CORS blocked — fall through to server-side resolver
      }

      // Step 2: server-side resolve
      try {
        const resolverRes = await requestPlaybackResolution(decoded, AbortSignal.timeout(20_000));
        if (resolverRes.ok) {
          const data = await resolverRes.json();
          if (typeof data.relayUrl === "string" && data.relayUrl.startsWith("/api/streamProxy?")) {
            setResolvedSrcState({ streamUrl: activeStreamUrl, src: window.location.origin + data.relayUrl });
            return;
          }
          if (data.url && typeof data.url === "string" && data.url.startsWith("http")) {
            setResolvedSrcState({ streamUrl: activeStreamUrl, src: data.url });
            return;
          }
        }
      } catch {
        // Resolver unavailable — fall through
      }

      // Step 3: last resort — hand raw URL to player
      setResolvedSrcState({ streamUrl: activeStreamUrl, src: decoded });
    }
    resolveUrl();
  }, [streamUrl]);

  const lastFetchedSubsId = useRef<string | null>(null);
  useEffect(() => {
    if (!movieId || !mediaType) return;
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
  }, [movieId, hasValidTmdbId, resolvedTmdbId, mediaType, season, episode, streamHash]);

  // Load skip intervals exactly once
  const lastFetchedSkipsId = useRef<string | null>(null);
  useEffect(() => {
    if (!movieId) return;
    const isSeries = mediaType === "series" || mediaType === "tv" || season;
    if (!isSeries || !season || !episode) return;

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
          const intervals = await fetchSkipIntervals(imdbId, parseInt(season!), parseInt(episode!));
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


  // --------------------------------------------------------------------------------
  // 2. STABLE EVENT LISTENERS (Prevents React Re-render Loop Crashes)
  // --------------------------------------------------------------------------------
  const onStateChangeRef = useRef<((e: Event) => void) | null>(null);
  const onTracksChangeRef = useRef<((e: Event) => void) | null>(null);
  const onTimeUpdateRef = useRef<(() => void) | null>(null);

  // Track state refs for deep comparison to prevent infinite loop re-renders
  const audiosCache = useRef(JSON.stringify([{ id: 0, name: "Default" }]));
  const subtitlesCache = useRef(JSON.stringify([{ id: -1, name: "None" }]));

  useEffect(() => {
    onStateChangeRef.current = (e: Event) => {
      const video = videoRef.current;
      if (!video || !resolvedSrc) return;
      if (video.getAttribute("src") !== resolvedSrc) return;

      const state = (e as CustomEvent<string>).detail;
      if (state === 'playing') {
        setIsBuffering(false);
        setIsPlaying(true);
        setPlayerError(null);
        try {
          const isSw = !!(video.player?.isSoftwareDecoding?.() || (typeof video.isSoftwareDecoding === 'function' && video.isSoftwareDecoding()));
          setIsSoftwareDec(isSw);
        } catch { /* ignore */ }
      }
      else if (state === 'paused') {
        setIsPlaying(false);
        setIsBuffering(false);
      }
      else if (state === 'buffering' || state === 'seeking' || state === 'loading') { setIsBuffering(true); }
      else if (state === 'ready') {
        setIsBuffering(false);
        setPlayerError(null);
        configureShakaPerformance(video);
        try {
          const isSw = !!(video.player?.isSoftwareDecoding?.() || (typeof video.isSoftwareDecoding === 'function' && video.isSoftwareDecoding()));
          setIsSoftwareDec(isSw);
        } catch { /* ignore */ }
      }
      else if (state === 'error') { setIsBuffering(false); setPlayerError("Failed to decode stream"); }
    };

    onTracksChangeRef.current = (e: Event) => {
      const video = videoRef.current;
      if (!video || !resolvedSrc) return;
      if (video.getAttribute("src") !== resolvedSrc) return;

      const { audio = [], subtitle = [] } = (e as CustomEvent<TracksChangeDetail>).detail ?? {};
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
        if (active && selectedAudio !== active.id) {
          setSelectedAudio(active.id);
        }
      }
      if (subtitle.length > 0) {
        const newSubs = [{ id: -1, name: 'None' }, ...subtitle.map((t: PlayerMediaTrack, i: number) => {
          const niceName = [t.language, t.label].filter(Boolean).join(' ') || `Subtitle ${i + 1}`;
          return { id: t.id, name: niceName };
        })];
        const strSubs = JSON.stringify(newSubs);
        if (subtitlesCache.current !== strSubs) {
          subtitlesCache.current = strSubs;
          setSubtitles(newSubs);
        }
        const active = subtitle.find((t: PlayerMediaTrack) => t.active);
        if (active && selectedSub !== active.id) {
          setSelectedSub(active.id);
        }
      }
    };

    onTimeUpdateRef.current = () => {
      const video = videoRef.current;
      if (!video || !resolvedSrc) return;
      if (video.getAttribute("src") !== resolvedSrc) return;

      const t = video.currentTime ?? 0;
      if (t < 60) awaitingFreshTimeRef.current = false;

      setCurrentTime(t);
      setDuration(video.duration || 0);

      try {
        const isSw = !!(video.player?.isSoftwareDecoding?.() || (typeof video.isSoftwareDecoding === 'function' && video.isSoftwareDecoding()));
        setIsSoftwareDec(isSw);
      } catch { /* ignore */ }
    };
  });

  const stableStateChange = useCallback((e: Event) => onStateChangeRef.current?.(e), []);
  const stableTracksChange = useCallback((e: Event) => onTracksChangeRef.current?.(e), []);
  const stableTimeUpdate = useCallback(() => onTimeUpdateRef.current?.(), []);

  // Attach strictly once to the player element
  const playerListenersAttached = useRef(false);
  useEffect(() => {
    const player = videoRef.current;
    if (!player || playerListenersAttached.current) return;
    playerListenersAttached.current = true;

    player.addEventListener("timeupdate", stableTimeUpdate);
    player.addEventListener("loadedmetadata", stableTimeUpdate);
    player.addEventListener("statechange", stableStateChange);
    player.addEventListener("trackschange", stableTracksChange);

    return () => {
      player.removeEventListener("timeupdate", stableTimeUpdate);
      player.removeEventListener("loadedmetadata", stableTimeUpdate);
      player.removeEventListener("statechange", stableStateChange);
      player.removeEventListener("trackschange", stableTracksChange);
      playerListenersAttached.current = false;
    };
  }, [resolvedSrc, stableTimeUpdate, stableStateChange, stableTracksChange]);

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

  // Trakt scrobbling — start when playback begins, stop on pause/unmount.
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

  const hasDismissedNextCard = dismissedNextStreamUrl === streamUrl;
  const endedOnCurrent = endedNextStreamUrl === streamUrl;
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

    if (autoNextEnabled && nextEpisode.hasAired && !hasValidOutro) {
      playNextRef.current?.();
    }
  }, [nextEpisode, duration, isPastNextThreshold, hasDismissedNextCard, autoNextEnabled, hasValidOutro]);

  // Fallback: Show card (and auto-play) if the video ends
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const onEnded = () => {
      if (autoNextLockRef.current) return;
      if (awaitingFreshTimeRef.current) return;
      if (!nextEpisode) return;
      if (nextSearching || nextCountdown != null) return;

      setEndedNextStreamUrl(streamUrl);
      if (autoNextEnabled && nextEpisode.hasAired) {
        setTimeout(() => { playNextRef.current?.(); }, 300);
      }
    };
    v.addEventListener("ended", onEnded);
    return () => v.removeEventListener("ended", onEnded);
  }, [nextEpisode, autoNextEnabled, nextSearching, nextCountdown, streamUrl]);

  // ─── SIMPLIFIED AUTOPLAY ────────────────────────────────────────────────
  useEffect(() => {
    // Reset on new stream
    userPausedRef.current = false;
  }, [resolvedSrc]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;

    let playTimeout: ReturnType<typeof setTimeout> | undefined;
    let autoplayTriggered = false;

    const triggerPlay = () => {
      if (autoplayTriggered || userPausedRef.current) return;
      autoplayTriggered = true;

      if (playTimeout !== undefined) clearTimeout(playTimeout);
      playTimeout = setTimeout(() => {
        if (userPausedRef.current) return;
        const p = typeof v.play === 'function' ? v.play() : null;
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            setIsMuted(true);
            setMutedByAutoplay(true);
            if (typeof v.muted !== 'undefined') v.muted = true;
            if (v.player && typeof v.player.setMuted === 'function') v.player.setMuted(true);
            setTimeout(() => {
              if (!userPausedRef.current && typeof v.play === 'function') {
                void v.play().catch(() => {});
              }
            }, 100);
          });
        }

        setTimeout(() => {
          if (userPausedRef.current) return;
          const isSuspended = v.player?.audioRenderer?.audioContext?.state === "suspended";
          if (isSuspended && !v.player?.muted) {
            setIsMuted(true);
            setMutedByAutoplay(true);
            if (typeof v.muted !== 'undefined') v.muted = true;
            if (v.player && typeof v.player.setMuted === 'function') v.player.setMuted(true);
            setTimeout(() => {
              if (!userPausedRef.current && typeof v.play === 'function') {
                void v.play().catch(() => {});
              }
            }, 100);
          }
        }, 150);
      }, 800);
    };

    const onStateChange = (e: Event) => {
      if ((e as CustomEvent<string>).detail === 'ready' && !userPausedRef.current) {
        triggerPlay();
      }
    };
    const onCanPlay = () => {
      if (!userPausedRef.current) {
        triggerPlay();
      }
    };
    const onError = (e: Event) => {
      const customEvent = e as CustomEvent<Record<string, unknown>> & { code?: unknown; message?: string };
      const errObj = v.error || (v.video && v.video.error);
      const detail = (customEvent.detail || {}) as Record<string, unknown>;

      const shakaCode = detail.code || customEvent.code;
      const shakaCategory = detail.category;
      const shakaSeverity = detail.severity;
      const shakaData = detail.data;
      const msg = (typeof detail.message === "string" ? detail.message : undefined) || customEvent.message || errObj?.message || 'none';

      const collected = getErrorDetailProperties(customEvent.detail ?? customEvent);

      const errMsg = `[Player Error]
NativeCode: ${errObj?.code || 'none'}
NativeMsg: ${errObj?.message || 'none'}
ShakaCode: ${String(shakaCode || 'none')} (Cat: ${String(shakaCategory || 'none')}, Sev: ${String(shakaSeverity || 'none')})
Msg: ${msg}
ShakaData: ${JSON.stringify(shakaData || [])}
EventDump: ${JSON.stringify(collected)}`;

      console.error(errMsg);
    };

    v.addEventListener('statechange', onStateChange);
    v.addEventListener('canplay', onCanPlay);
    v.addEventListener('error', onError);
    return () => {
      if (playTimeout !== undefined) clearTimeout(playTimeout);
      v.removeEventListener('statechange', onStateChange);
      v.removeEventListener('canplay', onCanPlay);
      v.removeEventListener('error', onError);
    };
  }, [resolvedSrc, setIsMuted, setMutedByAutoplay]);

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

  // Reset non-state refs when the requested stream URL changes.
  useEffect(() => {
    subtitleDelayRef.current = 0;
  }, [streamUrl]);

  // Track fullscreen state changes so the toggle button reflects the truth.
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
  }, [isPlaying, openMenu, setShowControls]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!userPaused) {
      if (typeof video.pause === 'function') video.pause();
      setUserPaused(true);
    } else {
      if (typeof video.play === 'function') video.play();
      setUserPaused(false);
    }
  }, [userPaused, setUserPaused]);

  const handleUnmute = useCallback(() => {
    setMutedByAutoplay(false);
    setIsMuted(false);
    const video = videoRef.current;
    if (video && typeof video.muted !== "undefined") video.muted = false;
    resetControlsTimeout();
  }, [resetControlsTimeout]);

  // Click/Touch middle screen handler
  const handleMiddleScreenClick = (e: React.PointerEvent<HTMLDivElement>) => {
    // If the video is muted due to autoplay block, unmute it on click instead of pausing/toggling controls
    if (mutedByAutoplay) {
      handleUnmute();
      return;
    }

    // Touch event: toggle control overlay visibility (iPad)
    if (e.pointerType === "touch") {
      const now = Date.now();
      const DOUBLE_TAP_DELAY = 300;
      const isDoubleTap = now - lastTapRef.current < DOUBLE_TAP_DELAY;
      lastTapRef.current = now;

      if (isDoubleTap) {
        togglePlay();
        resetControlsTimeout();
      } else {
        setShowControls((prev) => !prev);
        resetControlsTimeout();
      }
    } else {
      // Mouse click: toggle play/pause (Desktop)
      togglePlay();
      resetControlsTimeout();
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
  };

  // -- Next episode autoplay flow ---------------------------------------------
  const playNextEpisode = async () => {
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
      const preferredAddon = typeof window !== "undefined"
        ? sessionStorage.getItem("nuvio.currentAddonUrl")
        : null;
      const stream = await autoResolveFirstStream("series", videoId, 12000, preferredAddon);

      if (!stream || !stream.url) {
        autoNextLockRef.current = false;
        setNextSearching(false);
        setDismissedNextStreamUrl(streamUrlRef.current);
        setStreamPickerSeason(nextEpisode.season);
        setStreamPickerEpisode(nextEpisode.episode);
        setShowStreamPicker(true);
        return;
      }

      setNextSearching(false);

      if (typeof window !== "undefined" && stream.addonUrl) {
        try { sessionStorage.setItem("nuvio.currentAddonUrl", stream.addonUrl); } catch { /* ok */ }
      }

      for (let i = 3; i >= 1; i -= 1) {
        setNextCountdown(i);
        await new Promise((r) => setTimeout(r, 1000));
      }

      const u = encodeURIComponent(stream.url);
      window.location.replace(
        playerRoute(`/player?id=${encodeURIComponent(movieId)}&type=${mediaType}&url=${u}&s=${nextEpisode.season}&e=${nextEpisode.episode}`, playbackMetadata)
      );
    } catch (err) {
      console.error("playNextEpisode failed", err);
      autoNextLockRef.current = false;
      setNextSearching(false);
      setNextCountdown(null);
    }
  };

  // Play a specific episode from the episodes panel
  const playEpisode = (targetSeason: number, targetEpisode: number) => {
    if (!movieId || !mediaType) return;
    if (season && episode && parseInt(season) === targetSeason && parseInt(episode) === targetEpisode) return;

    setShowEpisodesPanel(false);
    setStreamPickerSeason(targetSeason);
    setStreamPickerEpisode(targetEpisode);
    setShowStreamPicker(true);
  };

  // Keep the ref used by the threshold/ended effects in sync.
  useEffect(() => {
    playNextRef.current = () => { void playNextEpisode(); };
  });

  const toggleFullscreen = useCallback(() => {
    try {
      const docWithWebkit = document as DocumentWithWebkitFullscreen;
      const isInFullscreen =
        !!document.fullscreenElement ||
        !!docWithWebkit.webkitFullscreenElement;

      if (isInFullscreen) {
        if (typeof document.exitFullscreen === 'function') {
          document.exitFullscreen().catch(() => { });
        } else if (typeof docWithWebkit.webkitExitFullscreen === 'function') {
          docWithWebkit.webkitExitFullscreen();
        } else if (typeof docWithWebkit.webkitCancelFullScreen === 'function') {
          docWithWebkit.webkitCancelFullScreen();
        }
      } else {
        const el = (containerRef.current ?? document.documentElement) as ElementWithWebkitFullscreen;

        if (typeof el.requestFullscreen === 'function') {
          el.requestFullscreen({ navigationUI: 'hide' }).catch(() => { });
        } else if (typeof el.webkitRequestFullscreen === 'function') {
          el.webkitRequestFullscreen();
        } else {
          const innerVideo = (videoRef.current?.shadowRoot?.querySelector('video')
            ?? videoRef.current) as ElementWithWebkitFullscreen | null;
          if (innerVideo && typeof innerVideo.webkitEnterFullscreen === 'function') {
            innerVideo.webkitEnterFullscreen();
          }
        }
      }
    } catch {
      // Swallow silently
    }
  }, []);

  // Keyboard shortcuts (YouTube-style)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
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
          resetControlsTimeout();
          break;
        case "f":
        case "F":
          e.preventDefault();
          toggleFullscreen();
          break;
        case "m":
        case "M": {
          e.preventDefault();
          const next = !isMuted;
          setIsMuted(next);
          setMutedByAutoplay(false);
          if (typeof video.muted !== "undefined") video.muted = next;
          resetControlsTimeout();
          break;
        }
        case "ArrowLeft": {
          e.preventDefault();
          if (typeof video.currentTime === "number") {
            video.currentTime = Math.max(0, video.currentTime - 10);
          }
          resetControlsTimeout();
          break;
        }
        case "ArrowRight": {
          e.preventDefault();
          if (typeof video.currentTime === "number" && duration > 0) {
            video.currentTime = Math.min(duration, video.currentTime + 10);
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
          resetControlsTimeout();
          break;
        }
        case "0": case "1": case "2": case "3": case "4":
        case "5": case "6": case "7": case "8": case "9": {
          e.preventDefault();
          if (duration > 0) {
            const fraction = parseInt(e.key, 10) / 10;
            video.currentTime = duration * fraction;
          }
          resetControlsTimeout();
          break;
        }
        case "n":
        case "N":
          if (nextEpisode && !nextSearching) {
            e.preventDefault();
            playNextRef.current?.();
          }
          break;
        default:
          break;
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [duration, isMuted, volume, togglePlay, toggleFullscreen, resetControlsTimeout, nextEpisode, nextSearching]);

  const externalMediaMeta: ExternalPlayerMediaMeta = (() => {
    let title = "Stream";
    if (resolvedTmdbId) {
      if (season && episode) {
        title = `Series - S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
      } else {
        title = `Movie (${resolvedTmdbId})`;
      }
    }
    let subUrl: string | undefined = undefined;
    if (activeExternalSub) {
      const match = addonSubtitles.find((s) => s.id === activeExternalSub);
      if (match?.url) subUrl = match.url;
    }

    let bestUrl = "";
    if (resolvedSrc && typeof resolvedSrc === "string") {
      bestUrl = extractDirectStreamUrl(resolvedSrc);
    }
    if (!bestUrl && streamUrl) {
      try {
        bestUrl = extractDirectStreamUrl(decodeURIComponent(streamUrl));
      } catch {
        bestUrl = extractDirectStreamUrl(streamUrl);
      }
    }

    return {
      url: bestUrl,
      title,
      currentTime: currentTime,
      duration: duration,
      subtitleUrl: subUrl,
    };
  })();

  const handleOpenExternally = (forceModal: boolean = false) => {
    if (!externalMediaMeta.url) return;
    const defaultPlayer = getDefaultExternalPlayer();

    if (forceModal || defaultPlayer === "chooser") {
      setShowExternalPlayer(true);
      return;
    }

    if (videoRef.current && typeof videoRef.current.pause === "function") {
      videoRef.current.pause();
      setUserPaused(true);
    }

    void openConfiguredExternalPlayer(defaultPlayer, externalMediaMeta).then((result) => {
      if (!result.success) setShowExternalPlayer(true);
    });
  };

  // Pause playback and halt active network buffering when tab is hidden
  const wasPlayingBeforeHiddenRef = useRef(false);
  useEffect(() => {
    const handleVisibilityChange = () => {
      const video = videoRef.current;
      if (!video) return;

      if (document.hidden) {
        if (isPlayingRef.current) {
          wasPlayingBeforeHiddenRef.current = true;
          if (typeof video.pause === "function") video.pause();
        }
      } else {
        if (wasPlayingBeforeHiddenRef.current) {
          wasPlayingBeforeHiddenRef.current = false;
          if (typeof video.play === "function") {
            video.play().catch(() => {});
          }
        }
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, []);

  // Complete teardown on unmount
  useEffect(() => {
    return () => {
      const video = videoRef.current;
      if (video) {
        try {
          if (typeof video.pause === "function") video.pause();
          if ("src" in video) video.src = "";
          if (typeof video.unload === "function") video.unload();
          else if (typeof video.destroy === "function") video.destroy();
          if (typeof video.load === "function") video.load();
        } catch { /* ignore */ }
      }
    };
  }, []);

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

        if (typeof video.currentTime === 'number') {
          const curr = video.currentTime;
          video.currentTime = curr;
        }
      } catch {
        // Silently fail track switch
      }
    }
    setOpenMenu(null);
  };

  const handleSubtitleChange = (id: number) => {
    setSelectedSub(id);
    setActiveExternalSub(null);
    setExternalSubCues([]);
    const moviEl = videoRef.current;
    if (moviEl) {
      const existing = moviEl.querySelectorAll('track.addon-sub');
      existing.forEach((t) => {
        const track = t as HTMLTrackElement;
        if (track.src && track.src.startsWith('blob:')) URL.revokeObjectURL(track.src);
        track.remove();
      });
      if (typeof moviEl.selectSubtitleLang === 'function') {
        moviEl.selectSubtitleLang(null).catch(() => { });
      }

      const numId = id === -1 ? null : Number(id);
      try {
        const internalPlayer = moviEl.player;
        if (numId === null) {
          if (internalPlayer && typeof internalPlayer.selectSubtitleTrack === 'function') {
            internalPlayer.selectSubtitleTrack(null);
          }
        } else {
          if (internalPlayer && typeof internalPlayer.selectSubtitleTrack === 'function') {
            internalPlayer.selectSubtitleTrack(numId);
          }
        }
        if (typeof moviEl.currentTime === 'number') {
          moviEl.currentTime = moviEl.currentTime;
        }
      } catch {
        // Silently fail track switch
      }
    }
    setOpenMenu(null);
  };

  const loadExternalSubtitle = async (id: string, url: string) => {
    try {
      setOpenMenu(null);
      const moviEl = videoRef.current;
      if (moviEl?.player && typeof moviEl.player.selectSubtitleTrack === 'function') {
        try { moviEl.player.selectSubtitleTrack(null); } catch { }
      }
      const res = await fetch(url);
      const text = await res.text();
      const cues = parseSubtitleText(text);
      if (lastAddonSubBlobUrl.current) {
        try { URL.revokeObjectURL(lastAddonSubBlobUrl.current); } catch { }
        lastAddonSubBlobUrl.current = null;
      }
      setSelectedSub(-1);
      setExternalSubCues(cues);
      setActiveExternalSub(id);
    } catch {
      // Silently fail external subtitle load
    }
  };


  const progress = duration > 0 ? (currentTime / duration) * 100 : 0;

  // Active cue for the external subtitle overlay. Apply the user's timing offset:
  // a positive delay shows each cue LATER (mpv/VLC convention), fixing subtitles
  // that run ahead of the audio.
  const adjustedSubTime = currentTime - subtitleDelay;
  const activeSubCue = externalSubCues.find(c => adjustedSubTime >= c.start && adjustedSubTime <= c.end) ?? null;

  return (
    <div
      ref={containerRef}
      className="relative w-full bg-black flex items-center justify-center overflow-hidden"
      onMouseMove={resetControlsTimeout}
      onMouseLeave={() => isPlaying && setShowControls(false)}
      style={{
        cursor: showControls ? "default" : "none",
        // Use 100dvh (dynamic viewport height) so the player always fills the
        // full visual viewport on iOS/iPadOS Safari and Chrome, where 100vh
        // does NOT account for the browser chrome (address bar, home indicator).
        // This prevents the bottom playback controls from being clipped.
        height: '100dvh',
      }}
    >
      <VlcPlayerWrapper
        key="movi-wrapper"
        resolvedSrc={resolvedSrc}
        onInit={useCallback((p: MoviPlayerElement) => {
          videoRef.current = p;
          // Apply persisted subtitle style immediately after player element is created
          applySubtitleStyleToPlayer(p, subtitleStyleRef.current);
        }, [])}
      />

      {/* Transparent Click Catcher for Middle of Screen (z-10) */}
      <div
        className="absolute inset-0 z-10"
        onPointerDown={handleMiddleScreenClick}
      />

      {/* External subtitle overlay — rendered by our own parser, works with any player */}
      {activeSubCue && (
        <div
          className="absolute bottom-22 left-0 right-0 flex justify-center z-30 pointer-events-none px-8"
          style={{ userSelect: 'none' }}
        >
          <div
            style={{
              backgroundColor: subtitleStyle.bgPct > 0
                ? `rgba(0,0,0,${subtitleStyle.bgPct / 100})`
                : 'transparent',
              color: subtitleStyle.color,
              fontSize: `${subtitleStyle.sizePct}%`,
              textShadow: subtitleStyle.edge === 'shadow' ? '1px 1px 4px #000, -1px -1px 4px #000' :
                subtitleStyle.edge === 'outline' ? '-1px -1px 0 #000, 1px -1px 0 #000, -1px 1px 0 #000, 1px 1px 0 #000' :
                  subtitleStyle.edge === 'raised' ? '1px 1px 0 #fff, 2px 2px 0 #888' : 'none',
              padding: subtitleStyle.bgPct > 0 ? '4px 10px' : '0',
              borderRadius: 4,
              fontFamily: 'Arial, sans-serif',
              fontWeight: 600,
              lineHeight: 1.4,
              maxWidth: '80vw',
              textAlign: 'center',
              whiteSpace: 'pre-line',
            }}
          >
            {activeSubCue.text}
          </div>
        </div>
      )}

      {/* States */}
      {!resolvedSrc && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-white/50 z-10 pointer-events-none">
          <div className="w-12 h-12 border-4 border-white/20 border-t-white rounded-full animate-spin mb-4" />
          <p>Resolving stream source...</p>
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
          <p className="text-white font-bold text-xl mb-2">Playback Failed</p>
          <p className="text-white/70 max-w-md">{playerError}</p>
          <button onClick={() => setShowStreamPicker(true)} className="mt-6 px-6 py-2.5 bg-white text-black font-semibold rounded-xl">Switch Stream</button>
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
              onClick={() => { setDismissedNextStreamUrl(streamUrl); }}
              className="text-white/50 hover:text-white text-xs px-1.5"
              title="Dismiss"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Overlay UI */}
      <div className={`absolute inset-0 transition-opacity duration-300 pointer-events-none z-20 flex flex-col justify-between ${showControls ? "opacity-100" : "opacity-0"}`}>

        {/* Top Bar */}
        <div className="bg-linear-to-b from-black/80 to-transparent p-6 flex items-center pointer-events-auto">
          <button onClick={() => { window.location.href = referrerUrl; }} className="w-10 h-10 rounded-full bg-black/50 hover:bg-black/80 border border-white/20 flex items-center justify-center text-white transition-all mr-4">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" /></svg>
          </button>
          <div>
            <p className="text-white font-bold text-lg drop-shadow">Now Playing</p>
            {movieId && <p className="text-[#aaa] text-sm">ID: {movieId} · {mediaType}</p>}
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="bg-linear-to-t from-black/90 via-black/50 to-transparent p-6 pointer-events-auto">
          {/* Progress / Seek */}
          {(() => {
            const displayProgress = isDraggingProgress ? dragProgress : progress;
            return (
              <div
                className="w-full py-4 -my-4 cursor-pointer mb-6 group relative select-none pointer-events-auto"
                style={{ touchAction: "none" }}
                onPointerDown={handleProgressPointerDown}
                onPointerMove={handleProgressPointerMove}
                onPointerUp={handleProgressPointerUp}
                onPointerCancel={handleProgressLostPointerCapture}
                onLostPointerCapture={handleProgressLostPointerCapture}
              >
                <div className="w-full h-2 bg-white/20 rounded-full overflow-hidden">
                  <div className="h-full bg-white rounded-full" style={{ width: `${displayProgress}%` }} />
                </div>
                <div
                  className="absolute left-0 top-1/2 -translate-y-1/2 w-4 h-4 bg-white rounded-full shadow-lg opacity-0 group-hover:opacity-100 group-active:opacity-100 transition-opacity pointer-events-none"
                  style={{ left: `calc(${displayProgress}% - 8px)` }}
                />
              </div>
            );
          })()}

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              {/* Play / Pause */}
              <button onClick={togglePlay} className="w-12 h-12 rounded-full bg-white text-black hover:bg-gray-200 flex items-center justify-center transition-colors shadow-lg">
                {!userPaused
                  ? <svg viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6"><path fillRule="evenodd" d="M6.75 5.25a.75.75 0 01.75-.75H9a.75.75 0 01.75.75v13.5a.75.75 0 01-.75.75H7.5a.75.75 0 01-.75-.75V5.25zm7.5 0A.75.75 0 0115 4.5h1.5a.75.75 0 01.75.75v13.5a.75.75 0 01-.75.75H15a.75.75 0 01-.75-.75V5.25z" clipRule="evenodd" /></svg>
                  : <svg viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6 ml-1"><path fillRule="evenodd" d="M4.5 5.653c0-1.426 1.529-2.33 2.779-1.643l11.54 6.348c1.295.712 1.295 2.573 0 3.285L7.28 19.991c-1.25.687-2.779-.217-2.779-1.643V5.653z" clipRule="evenodd" /></svg>}
              </button>

              {/* Volume */}
              <div className="flex items-center gap-2 group/vol w-32">
                <button 
                  onClick={() => setIsMuted(prev => !prev)} 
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
              <span className="text-white/80 text-sm tabular-nums ml-2">
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>
            </div>

            <div className="flex items-center gap-4">
              {/* Audio Menu */}
              <div className="relative">
                <button onClick={() => setOpenMenu(openMenu === "audio" ? null : "audio")} className={`px-4 py-2 rounded-lg font-semibold text-sm transition-colors ${openMenu === "audio" ? "bg-white text-black" : "bg-white/10 text-white hover:bg-white/20"}`}>
                  Audio
                </button>
                {openMenu === "audio" && (
                  <div className="absolute bottom-full right-0 mb-2 bg-[#1e1e1e] border border-white/10 rounded-xl overflow-hidden shadow-2xl min-w-48 max-h-64 overflow-y-auto z-50">
                    {audios.map(a => (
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
                          {subtitles.filter(s => s.id !== -1).length > 0 && (
                            <>
                              <div className="px-4 py-1.5 text-[10px] font-bold text-white/40 uppercase tracking-widest border-b border-white/5">Built-in</div>
                              {subtitles.filter(s => s.id !== -1).map(s => (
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
                          {addonSubtitles.length > 0 && (
                            <>
                              <div className="px-4 py-1.5 text-[10px] font-bold text-white/40 uppercase tracking-widest border-b border-white/5">Addons</div>
                              {addonSubtitles.map(s => (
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

                          {addonSubtitles.length === 0 && subtitles.filter(s => s.id !== -1).length === 0 && (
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
                onClick={() => handleOpenExternally()}
                onContextMenu={(e) => {
                  e.preventDefault();
                  handleOpenExternally(true);
                }}
                disabled={!externalMediaMeta.url}
                className="w-10 h-10 flex items-center justify-center text-white/80 hover:text-white transition-colors bg-white/10 hover:bg-white/20 rounded-lg disabled:opacity-50 cursor-pointer"
                title={`Open in external player (${getDefaultExternalPlayer() === "system" ? "System Default" : getDefaultExternalPlayer()}) — Right-click for options`}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 003 8.25v10.5A2.25 2.25 0 005.25 21h10.5A2.25 2.25 0 0018 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />
                </svg>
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
                      <span className={`text-xs font-bold mt-0.5 w-6 text-center shrink-0 ${isCurrent ? "text-white" : "text-white/50"}`}>
                        {ep.episode_number}
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className={`text-sm font-semibold truncate ${isCurrent ? "text-white" : "text-white/80"}`}>
                          {ep.name || `Episode ${ep.episode_number}`}
                        </p>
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

      {/* External Player Modal */}
      <ExternalPlayerModal
        isOpen={showExternalPlayer}
        onClose={() => setShowExternalPlayer(false)}
        meta={externalMediaMeta}
        onLaunch={() => {
          if (videoRef.current && typeof videoRef.current.pause === "function") {
            videoRef.current.pause();
            setUserPaused(true);
          }
        }}
      />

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
            if (activeSeason != null && activeEpisode != null) route += `&s=${activeSeason}&e=${activeEpisode}`;
            // Remember which addon this stream came from (in sessionStorage, NOT the
            // route) so the next episode resolves from the same source without
            // polluting the addon URL with query params.
            try {
              if (stream.addonUrl) sessionStorage.setItem("nuvio.currentAddonUrl", stream.addonUrl);
              else sessionStorage.removeItem("nuvio.currentAddonUrl");
            } catch { /* ok */ }
            window.location.replace(playerRoute(route, playbackMetadata));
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
    </div>
  );
}
