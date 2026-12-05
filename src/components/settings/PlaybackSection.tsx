"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  getLocalPlaybackSettings, playbackCacheKey, pullPlaybackSettings, pushPlaybackSettings,
  readBrowserPreference, syncPendingPlaybackSettings, writeBrowserPreference, type PlaybackSettings,
} from "@/lib/playbackSettings";
import { AVAILABLE_LANGUAGES } from "@/lib/languageUtils";
import { useAuth } from "@/lib/useAuth";
import { useProfiles } from "@/lib/useProfiles";
import { corsSetupPath } from "@/lib/extensionCatalog";

const SUBTITLE_STARTUP_OPTIONS = ["Preferred only", "Always on", "Always off"];

export default function PlaybackSection() {
  const { user } = useAuth();
  const ownerId = user?.id ?? null;
  const { activeProfileId, loading: profilesLoading } = useProfiles();
  const [nativeLauncher, setNativeLauncher] = useState<{ enabled: boolean; mpv?: boolean; vlc?: boolean }>();

  useEffect(() => {
    let mounted = true;
    const controller = new AbortController();
    void fetch("/api/externalPlayer", { signal: controller.signal }).then((response) => response.json())
      .then((status) => { if (mounted) setNativeLauncher(status); })
      .catch(() => { if (mounted) setNativeLauncher({ enabled: false }); });
    return () => {
      mounted = false;
      controller.abort();
    };
  }, []);

  if (profilesLoading) {
    return <div className="mt-8 text-[#888]">Loading playback settings...</div>;
  }

  return (
    <PlaybackSectionContent
      key={`${activeProfileId}:${ownerId ?? "anon"}`}
      activeProfileId={activeProfileId}
      ownerId={ownerId}
      nativeLauncher={nativeLauncher}
    />
  );
}

function PlaybackSectionContent({
  activeProfileId,
  ownerId,
  nativeLauncher,
}: {
  activeProfileId: number;
  ownerId: string | null;
  nativeLauncher?: { enabled: boolean; mpv?: boolean; vlc?: boolean };
}) {
  const [settings, setSettings] = useState<PlaybackSettings>(() => getLocalPlaybackSettings(activeProfileId));
  const editVersion = useRef(0);
  const [status, setStatus] = useState("");
  const [playerEngine, setPlayerEngine] = useState(() => readBrowserPreference("nuvio.player_engine") || "movi-player");
  const [elementJsSource, setElementJsSource] = useState(() => readBrowserPreference("nuvio.element_js_source_v3.5") || "cdn");

  useEffect(() => {
    let mounted = true;
    const version = ++editVersion.current;
    void pullPlaybackSettings(activeProfileId).then((value) => {
      if (mounted && version === editVersion.current) setSettings(value);
    });
    const readPlayback = (event: StorageEvent) => {
      if (event.key === null || event.key === playbackCacheKey(activeProfileId)) {
        setSettings(getLocalPlaybackSettings(activeProfileId));
      }
      if (event.key === null || event.key === "nuvio.player_engine") {
        setPlayerEngine(readBrowserPreference("nuvio.player_engine") || "movi-player");
      }
      if (event.key === null || event.key === "nuvio.element_js_source_v3.5") {
        setElementJsSource(readBrowserPreference("nuvio.element_js_source_v3.5") || "cdn");
      }
    };
    const retryPending = () => {
      if (ownerId) void syncPendingPlaybackSettings(activeProfileId, ownerId);
    };
    window.addEventListener("storage", readPlayback);
    window.addEventListener("online", retryPending);
    return () => {
      mounted = false;
      window.removeEventListener("storage", readPlayback);
      window.removeEventListener("online", retryPending);
    };
  }, [activeProfileId, ownerId]);

  const updateSetting = <K extends keyof PlaybackSettings>(key: K, value: PlaybackSettings[K]) => {
    const version = ++editVersion.current;
    setSettings((previous) => ({ ...previous, [key]: value }));
    setStatus(ownerId ? "Saving to account…" : "");
    void pushPlaybackSettings({ [key]: value }, ownerId, activeProfileId).then((result) => {
      if (version !== editVersion.current) return;
      setStatus(result === "synced" ? "Saved to account" : result === "local" ? "Saved in this browser" : "Saved for this session");
    });
  };

  const saveBrowserChoice = (key: string, value: string, select: (value: string) => void) => {
    editVersion.current++;
    select(value);
    setStatus(writeBrowserPreference(key, value) ? "Saved in this browser" : "Saved for this session");
  };

  return (
    <div className="nuvio-playback-settings mt-2">
      <div className="mb-6 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-2xl font-bold text-white">Playback</h2>
        <span role="status" className="text-xs text-white/65">{status}</span>
      </div>

      {/* Engine Selection */}
      <div className="bg-[#1a1a1a] border border-white/5 rounded-2xl p-5 mb-8">
        <p className="text-white font-semibold text-sm">Player Engine</p>
        <p className="text-[#888] text-xs mt-1 mb-4">
          Select the media playback engine to use for streaming.
        </p>
        <div className="flex gap-4">
          <button
            aria-pressed={playerEngine === "movi-player"}
            onClick={() => saveBrowserChoice("nuvio.player_engine", "movi-player", setPlayerEngine)}
            className={`px-4 py-2.5 rounded-xl text-sm font-semibold border transition-all cursor-pointer ${playerEngine === "movi-player"
              ? "bg-white text-black border-white"
              : "bg-white/5 text-white border-white/10 hover:bg-white/10"
              }`}
          >
            movi-player (Default)
          </button>
        </div>

        {playerEngine === "movi-player" && (
          <div className="mt-5 pt-5 border-t border-white/5">
            <p className="text-white font-semibold text-sm">movi-player Core Source (element.js)</p>
            <p className="text-[#888] text-xs mt-1 mb-4">
              Switch between loading the player core from jsDelivr CDN or using the local element.js copy.
            </p>
            <div className="flex flex-wrap gap-3 sm:gap-4">
              <button
                aria-pressed={elementJsSource === "cdn"}
                onClick={() => saveBrowserChoice("nuvio.element_js_source_v3.5", "cdn", setElementJsSource)}
                className={`px-4 py-2.5 rounded-xl text-sm font-semibold border transition-all cursor-pointer ${elementJsSource === "cdn"
                  ? "bg-white text-black border-white"
                  : "bg-white/5 text-white border-white/10 hover:bg-white/10"
                  }`}
              >
                CDN (v0.4.0)
              </button>
              <button
                aria-pressed={elementJsSource === "local"}
                onClick={() => saveBrowserChoice("nuvio.element_js_source_v3.5", "local", setElementJsSource)}
                className={`px-4 py-2.5 rounded-xl text-sm font-semibold border transition-all cursor-pointer ${elementJsSource === "local"
                  ? "bg-white text-black border-white"
                  : "bg-white/5 text-white border-white/10 hover:bg-white/10"
                  }`}
              >
                Local element.js
              </button>
            </div>
          </div>
        )}
      </div>

      <p className="text-xs font-bold text-[#666] uppercase tracking-widest mb-3">Subtitle and Audio</p>
      <p className="text-[#888] text-xs mb-4">Preferred audio and subtitle language behavior</p>

      <div className="bg-[#1a1a1a] border border-white/5 rounded-2xl divide-y divide-white/5 mb-8">
        {/* Preferred Audio */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Preferred Audio Language</p>
          </div>
          <select
            className="bg-[#222] border border-white/10 text-white text-sm rounded-lg px-3 py-2 w-32 max-w-full focus-visible:outline-2 sm:w-48"
            aria-label="Preferred Audio Language" value={settings.preferredAudioLanguage}
            onChange={e => updateSetting("preferredAudioLanguage", e.target.value)}
          >
            <option value="none">None</option>
            {AVAILABLE_LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
          </select>
        </div>

        {/* Secondary Audio */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Secondary Audio Language</p>
          </div>
          <select
            className="bg-[#222] border border-white/10 text-white text-sm rounded-lg px-3 py-2 w-32 max-w-full focus-visible:outline-2 sm:w-48"
            aria-label="Secondary Audio Language" value={settings.secondaryAudioLanguage}
            onChange={e => updateSetting("secondaryAudioLanguage", e.target.value)}
          >
            <option value="none">None</option>
            {AVAILABLE_LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
          </select>
        </div>

        {/* Preferred Subtitle */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Preferred subtitle language</p>
          </div>
          <select
            className="bg-[#222] border border-white/10 text-white text-sm rounded-lg px-3 py-2 w-32 max-w-full focus-visible:outline-2 sm:w-48"
            aria-label="Preferred subtitle language" value={settings.preferredSubtitleLanguage}
            onChange={e => updateSetting("preferredSubtitleLanguage", e.target.value)}
          >
            <option value="none">None</option>
            {AVAILABLE_LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
          </select>
        </div>

        {/* Secondary Subtitle */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Secondary Preferred Language</p>
          </div>
          <select
            className="bg-[#222] border border-white/10 text-white text-sm rounded-lg px-3 py-2 w-32 max-w-full focus-visible:outline-2 sm:w-48"
            aria-label="Secondary Preferred Language" value={settings.secondarySubtitleLanguage}
            onChange={e => updateSetting("secondarySubtitleLanguage", e.target.value)}
          >
            <option value="none">None</option>
            {AVAILABLE_LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
          </select>
        </div>


        {/* Show Only Preferred */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Show Only Preferred Languages</p>
          </div>
          <label className="relative inline-flex shrink-0 items-center cursor-pointer">
            <input type="checkbox" className="sr-only peer" checked={settings.showOnlyPreferredLanguages} onChange={e => updateSetting("showOnlyPreferredLanguages", e.target.checked)} />
            <div className="w-11 h-6 bg-white/10 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-white peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-white/30"></div>
          </label>
        </div>

        {/* Use Forced Subtitles */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Use Forced Subtitles</p>
            <p className="text-[#888] text-xs mt-0.5">Automatically enable matching forced subtitle tracks when available.</p>
          </div>
          <label className="relative inline-flex shrink-0 items-center cursor-pointer">
            <input type="checkbox" className="sr-only peer" aria-label="Use Forced Subtitles" checked={settings.useForcedSubtitles} onChange={e => updateSetting("useForcedSubtitles", e.target.checked)} />
            <div className="w-11 h-6 bg-white/10 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-white peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-white/30"></div>
          </label>
        </div>

        {/* Addon Subtitle Startup */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Addon Subtitle Startup</p>
          </div>
          <select
            className="bg-[#222] border border-white/10 text-white text-sm rounded-lg px-3 py-2 w-32 max-w-full focus-visible:outline-2 sm:w-48"
            aria-label="Addon Subtitle Startup" value={settings.addonSubtitleStartup}
            onChange={e => updateSetting("addonSubtitleStartup", e.target.value)}
          >
            {SUBTITLE_STARTUP_OPTIONS.map(l => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
      </div>

      <p className="text-xs font-bold text-[#666] uppercase tracking-widest mb-3">Subtitle Rendering</p>
      <p className="text-[#888] text-xs mb-4">Style subtitles while keeping app defaults intact</p>

      <div className="bg-[#1a1a1a] border border-white/5 rounded-2xl divide-y divide-white/5 mb-8">
        {/* Subtitle Size */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Subtitle Size</p>
          </div>
          <div className="flex items-center gap-4">
            <input
              type="range" min="8" max="48"
              aria-label="Subtitle Size" value={settings.subtitleSize}
              onChange={e => updateSetting("subtitleSize", Number(e.target.value))}
              className="w-28 accent-white sm:w-48 cursor-pointer"
            />
            <span className="text-white text-sm w-8 text-right">{settings.subtitleSize}sp</span>
          </div>
        </div>

        {/* Vertical Offset */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Vertical Offset</p>
          </div>
          <div className="flex items-center gap-4">
            <input
              type="range" min="0" max="100"
              aria-label="Vertical Offset" value={settings.verticalOffset}
              onChange={e => updateSetting("verticalOffset", Number(e.target.value))}
              className="w-28 accent-white sm:w-48 cursor-pointer"
            />
            <span className="text-white text-sm w-8 text-right">{settings.verticalOffset}</span>
          </div>
        </div>

        {/* Bold */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Bold</p>
          </div>
          <label className="relative inline-flex shrink-0 items-center cursor-pointer">
            <input type="checkbox" className="sr-only peer" aria-label="Bold subtitles" checked={settings.subtitleBold} onChange={e => updateSetting("subtitleBold", e.target.checked)} />
            <div className="w-11 h-6 bg-white/10 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-white peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-white/30"></div>
          </label>
        </div>

        {/* Text Color */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Text Color</p>
            <p className="text-[#888] text-xs mt-0.5">Use app color strings such as #FFFFFFFF.</p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Text Color value" value={settings.subtitleTextColor.length >= 7 ? settings.subtitleTextColor.slice(0, 7) : "#FFFFFF"}
              onChange={e => {
                const alpha = settings.subtitleTextColor.length === 9 ? settings.subtitleTextColor.slice(7) : "FF";
                updateSetting("subtitleTextColor", e.target.value.toUpperCase() + alpha);
              }}
              className="w-8 h-8 rounded cursor-pointer bg-transparent border-0 p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-md"
            />
            <input
              type="text"
              aria-label="Text Color value" value={settings.subtitleTextColor}
              onChange={e => updateSetting("subtitleTextColor", e.target.value)}
              className="bg-[#222] border border-white/10 text-white text-sm rounded-lg px-3 py-2 w-28 font-mono focus-visible:outline-2 sm:w-36"
            />
          </div>
        </div>

        {/* Background Color */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Background Color</p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Background Color value" value={settings.subtitleBackgroundColor.length >= 7 ? settings.subtitleBackgroundColor.slice(0, 7) : "#000000"}
              onChange={e => {
                const alpha = settings.subtitleBackgroundColor.length === 9 ? settings.subtitleBackgroundColor.slice(7) : "00";
                updateSetting("subtitleBackgroundColor", e.target.value.toUpperCase() + alpha);
              }}
              className="w-8 h-8 rounded cursor-pointer bg-transparent border-0 p-0 [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-md"
            />
            <input
              type="text"
              aria-label="Background Color value" value={settings.subtitleBackgroundColor}
              onChange={e => updateSetting("subtitleBackgroundColor", e.target.value)}
              className="bg-[#222] border border-white/10 text-white text-sm rounded-lg px-3 py-2 w-28 font-mono focus-visible:outline-2 sm:w-36"
            />
          </div>
        </div>

        {/* Outline */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Outline</p>
          </div>
          <label className="relative inline-flex shrink-0 items-center cursor-pointer">
            <input type="checkbox" className="sr-only peer" aria-label="Subtitle Outline" checked={settings.subtitleOutline} onChange={e => updateSetting("subtitleOutline", e.target.checked)} />
            <div className="w-11 h-6 bg-white/10 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-white peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-white/30"></div>
          </label>
        </div>
      </div>

      <p className="text-xs font-bold text-[#666] uppercase tracking-widest mb-3">Skip Segments</p>
      <p className="text-[#888] text-xs mb-4">Automatically detect intros, outros, and recaps</p>

      <div className="bg-[#1a1a1a] border border-white/5 rounded-2xl divide-y divide-white/5 mb-8">
        {/* Skip Intro */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Skip Intro, Outro, Recap</p>
            <p className="text-[#888] text-xs mt-0.5">Show skip buttons based on community-submitted IntroDB segments.</p>
          </div>
          <label className="relative inline-flex shrink-0 items-center cursor-pointer">
            <input type="checkbox" className="sr-only peer" aria-label="Skip Intro" checked={settings.skipIntroEnabled} onChange={e => updateSetting("skipIntroEnabled", e.target.checked)} />
            <div className="w-11 h-6 bg-white/10 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-white peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-white/30"></div>
          </label>
        </div>

        {/* Anime Skip */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Anime Skip</p>
            <p className="text-[#888] text-xs mt-0.5">Automatically map episodes to MyAnimeList and show skip buttons for Anime OPs and EDs.</p>
          </div>
          <label className="relative inline-flex shrink-0 items-center cursor-pointer">
            <input type="checkbox" className="sr-only peer" aria-label="Anime Skip" checked={settings.animeSkipEnabled} onChange={e => updateSetting("animeSkipEnabled", e.target.checked)} />
            <div className="w-11 h-6 bg-white/10 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-white peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-white/30"></div>
          </label>
        </div>
      </div>

      <p className="text-xs font-bold text-[#666] uppercase tracking-widest mb-3">Watch Progress</p>
      <div className="bg-[#1a1a1a] border border-white/5 rounded-2xl divide-y divide-white/5 mb-8">
        {/* Local Watch History */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <p className="text-white font-semibold text-sm">Local Watch History</p>
            <p className="text-[#888] text-xs mt-0.5">Show movies and series played from your local device files in Continue Watching.</p>
          </div>
          <label className="relative inline-flex shrink-0 items-center cursor-pointer">
            <input type="checkbox" className="sr-only peer" aria-label="Local Watch History" checked={settings.localWatchHistoryEnabled ?? false} onChange={e => updateSetting("localWatchHistoryEnabled", e.target.checked)} />
            <div className="w-11 h-6 bg-white/10 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-white peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-white/30"></div>
          </label>
        </div>
      </div>

      <p className="text-xs font-bold text-[#666] uppercase tracking-widest mb-3">Browser playback</p>
      <div className="mb-8 rounded-2xl border border-white/5 bg-[#1a1a1a] p-5">
        <p className="text-sm font-semibold text-white">Nuvio CORS Unlocker</p>
        <p className="mt-1 text-xs leading-relaxed text-[#aaa]">Essential for direct playback and seeking on supported streams in desktop Chrome, Edge, and Brave.</p>
        <a href={corsSetupPath} className="mt-1 inline-flex min-h-11 items-center rounded-lg text-sm font-medium text-(--nuvio-focus) underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-(--nuvio-focus)">Set up CORS Unlocker</a>
      </div>

      <p className="text-xs font-bold text-[#666] uppercase tracking-widest mb-3">External player</p>
      <div className="bg-[#1a1a1a] border border-white/5 rounded-2xl divide-y divide-white/5 mb-8">
        {/* Default External Player */}
        <div className="p-5">
          <div className="flex items-center justify-between mb-3">
            <div>
              <p className="text-white font-semibold text-sm">External player</p>
              <p className="text-[#888] text-xs mt-1">
                The external-player button in Now Playing opens the player selected here.
              </p>
            </div>
            <span className="text-xs font-semibold px-2.5 py-1 rounded-lg bg-orange-500/10 text-orange-400 border border-orange-500/20 shrink-0 ml-4">
              Win / Mac / Linux
            </span>
          </div>

          {nativeLauncher && (
            <p role="status" className="text-xs leading-relaxed text-[#aaa]">
              {nativeLauncher.enabled
                ? `Windows launcher ready. Detected: ${[nativeLauncher.mpv && "mpv", nativeLauncher.vlc && "VLC"].filter(Boolean).join(", ") || "system player only"}.`
                : "On Windows, the hosted site uses the Play in MPV extension for MPV. For VLC, download a playlist or use the local Windows launcher."}
            </p>
          )}

          <a href="/extensions#mpv-setup" className="mt-1 inline-flex min-h-11 items-center rounded-lg text-sm font-medium text-(--nuvio-focus) underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-(--nuvio-focus)">
            Set up MPV and its optional browser extension
          </a>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 mt-2">
            {[
              { id: "mpv", name: "mpv", badge: "Best for mpv", desc: "Local Windows launcher or Play in MPV extension on the hosted site" },
              { id: "system", name: "System Default", badge: ".m3u / OS", desc: "Downloads a .m3u playlist remotely or opens OS default player on local Windows" },
              { id: "vlc", name: "VLC media player", badge: "All OS", desc: "Direct launch where supported, with a .m3u playlist available" },
              { id: "potplayer", name: "PotPlayer", badge: "Windows", desc: "potplayer:// protocol with full seek" },
              { id: "iina", name: "IINA", badge: "macOS", desc: "iina:// protocol for native macOS playback" },
            ].map((p) => {
              const isSelected = (settings.defaultExternalPlayer === "chooser" ? "system" : settings.defaultExternalPlayer || "system") === p.id;
              return (
                <button
                  key={p.id}
                  onClick={() => updateSetting("defaultExternalPlayer", p.id)}
                  aria-pressed={isSelected}
                  className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer relative ${
                    isSelected
                      ? "bg-white/10 border-orange-500/60 shadow-lg shadow-orange-500/5 text-white"
                      : "bg-white/5 border-white/5 hover:bg-white/8 text-[#aaa] hover:text-white"
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-bold text-sm text-white">{p.name}</span>
                    <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                      isSelected ? "bg-orange-500 text-black" : "bg-white/10 text-[#888]"
                    }`}>
                      {p.badge}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#888] leading-tight mt-1">{p.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Always Open in External Player Toggle */}
        <div className="px-4 py-4 flex items-center justify-between gap-3 sm:px-5">
          <div>
            <div className="flex items-center gap-2">
              <p className="text-white font-semibold text-sm">Always Open in External Player</p>
              <span className="text-[10px] font-bold tracking-wide uppercase px-1.5 py-0.5 rounded bg-white/10 text-white/80">
                Native Default
              </span>
            </div>
            <p className="text-[#888] text-xs mt-0.5">
              Make external player your default: automatically hand off video streams to your selected desktop player instead of the web player.
            </p>
          </div>
          <label className="relative inline-flex shrink-0 items-center cursor-pointer">
            <input
              type="checkbox"
              className="sr-only peer"
              aria-label="Always Open in External Player" checked={settings.alwaysUseExternalPlayer ?? false}
              onChange={(e) => updateSetting("alwaysUseExternalPlayer", e.target.checked)}
            />
            <div className="w-11 h-6 bg-white/10 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-white peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-0.5 after:left-0.5 after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-linear-to-r peer-checked:from-orange-500 peer-checked:to-pink-500"></div>
          </label>
        </div>
      </div>
    </div>
  );
}
