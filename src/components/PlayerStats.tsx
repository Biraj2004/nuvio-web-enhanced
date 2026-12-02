"use client";

import { Info, X } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { RefObject } from "react";

type Stats = Record<string, string | number>;
type StatsPlayer = HTMLElement & {
  src?: string | File;
  player?: {
    getStats?: () => Stats;
    getNetworkSpeed?: () => number;
    isFileSource?: () => boolean;
  } | null;
};

const groups = [
  { title: "Video", keys: ["Resolution", "Quality", "Video Codec", "Frame Rate", "HDR", "Video Decoder", "Video Bitrate", "Pixel Format", "Color Space", "Color Range", "Color Primaries", "Color Transfer", "Rotation"] },
  { title: "Audio", keys: ["Audio Codec", "Language", "Channels", "Sample Rate", "Audio Bitrate", "Audio Decoder", "Subtitle"] },
  { title: "Playback", keys: ["Playback State", "Playback Rate", "A/V Sync", "Audio Buffer", "Stable Volume", "Frames Rendered", "Video Queue", "Video Decoder Queue", "Audio Decoder Queue"] },
  { title: "Source", keys: ["Container", "File Size", "Total Bitrate", "Downloaded", "Network Speed", "Connection Time", "Disk Read", "Read Speed"] },
  { title: "Engine", keys: ["Player", "Memory Used", "Memory Limit"] },
];
const groupedKeys = new Set(groups.flatMap(({ keys }) => keys));

function displayValue(key: string, value: string | number) {
  if (key === "Frame Rate" && typeof value === "string") {
    const fps = Number(value.replace(/\s*fps$/i, ""));
    if (Number.isFinite(fps) && fps > 0) return `${Number(fps.toFixed(3))} fps`;
  }
  if (key === "Resolution" && typeof value === "string") {
    return value.replace(/^(\d+)x(\d+)$/, "$1 × $2");
  }
  return value;
}

export function usePlayerStats(root: RefObject<HTMLDivElement | null>, revealControls: () => void) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const close = useCallback(() => {
    revealControls();
    setOpen(false);
    const triggerBtn = document.getElementById(`${id}-trigger`);
    if (triggerBtn instanceof HTMLElement) {
      triggerBtn.focus({ preventScroll: true });
    }
  }, [id, revealControls]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const player = root.current;
      const target = event.target;
      if (!player || !(target instanceof HTMLElement) ||
        (target !== document.body && !player.contains(target)) ||
        target.isContentEditable || target.closest("input, textarea, select, [role=dialog]") ||
        player.querySelector('[aria-modal="true"]')) return;

      if (event.key.toLowerCase() === "i") {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        if (open) close();
        else {
          revealControls();
          setOpen(true);
        }
      } else if (open && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    };
    window.addEventListener("keydown", handleKey, true);
    return () => window.removeEventListener("keydown", handleKey, true);
  }, [close, open, revealControls, root]);

  return { open, id, close, toggle: () => open ? close() : setOpen(true) };
}

export function PlayerStatsButton({ controls }: { controls: ReturnType<typeof usePlayerStats> }) {
  return (
    <button
      id={`${controls.id}-trigger`}
      type="button"
      title="Stats for nerds (I)"
      aria-label="Stats for nerds"
      aria-expanded={controls.open}
      aria-controls={controls.open ? controls.id : undefined}
      aria-keyshortcuts="I"
      onClick={controls.toggle}
      onKeyDown={(event) => { if (event.key === " ") event.stopPropagation(); }}
      className={`nuvio-press grid size-11 shrink-0 place-items-center rounded-full border text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${controls.open ? "border-white/50 bg-white/20" : "border-white/20 bg-black/50 hover:bg-white/15"}`}
    >
      <span><Info size={20} aria-hidden="true" /></span>
    </button>
  );
}

export function PlayerStatsPanel({ id, close, playerRef, source, failed }: {
  id: string;
  close: () => void;
  playerRef: RefObject<StatsPlayer | null>;
  source: string | File;
  failed: boolean;
}) {
  const dismiss = useRef<HTMLButtonElement>(null);
  const [reading, setReading] = useState<{ source: string | File; stats: Stats; speedHistory: number[] }>();
  const active = reading?.source === source ? reading : undefined;
  const stats = active?.stats;
  const speedHistory = active?.speedHistory ?? [];

  useEffect(() => { dismiss.current?.focus({ preventScroll: true }); }, []);

  useEffect(() => {
    if (!source || failed) return;
    const sample = () => {
      if (document.hidden) return;
      const element = playerRef.current;
      if (!element || (typeof source === "string" ? element.getAttribute("src") !== source : element.src !== source)) return;
      try {
        const engine = element.player;
        const stats = engine?.getStats?.();
        if (!stats) return;
        const speed = engine?.isFileSource?.() ? 0 : (engine?.getNetworkSpeed?.() ?? 0);
        setReading((previous) => ({
          source,
          stats,
          speedHistory: [...(previous?.source === source ? previous.speedHistory : []).slice(-23),
            Number.isFinite(speed) && speed > 0 ? speed : 0],
        }));
      } catch {
        // The media engine can be between sources while the panel stays open.
      }
    };
    sample();
    const timer = window.setInterval(sample, 1000);
    document.addEventListener("visibilitychange", sample);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sample);
    };
  }, [failed, playerRef, source]);

  const counts = stats && !failed && source ? stats : {};
  const hasStats = Object.keys(counts).length > 0;
  const peakSpeed = Math.max(0, ...speedHistory);
  const sections = groups.map(({ title, keys }) => ({
    title,
    keys: title === "Engine" ? [...keys, ...Object.keys(counts).filter((key) => !groupedKeys.has(key))] : keys,
  }));

  return (
    <div className="min-h-0 flex-1 px-3 pb-2 sm:px-6">
      <section
        id={id}
        aria-labelledby={`${id}-heading`}
        className="pointer-events-auto ml-auto flex max-h-full w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#151515] text-white"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-4 py-1">
          <h2 id={`${id}-heading`} className="text-sm font-semibold">Stats for nerds</h2>
          <button
            ref={dismiss}
            type="button"
            aria-label="Close stats"
            onClick={close}
            onKeyDown={(event) => { if (event.key === " ") event.stopPropagation(); }}
            className="nuvio-press -mr-1 grid size-11 shrink-0 place-items-center rounded-xl text-white/80 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white"
          >
            <span><X size={18} aria-hidden="true" /></span>
          </button>
        </div>
        <div
          tabIndex={hasStats ? 0 : undefined}
          onKeyDown={(event) => {
            if (event.target === event.currentTarget &&
              ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) {
              event.stopPropagation();
            }
          }}
          className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-3 [scrollbar-color:#616161_#151515] scrollbar-thin focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white/75"
        >
          {!hasStats && (
            <p className="py-4 text-sm text-white/70">
              {failed ? "Diagnostics are unavailable for this source." : source ? "Waiting for playback data…" : "Diagnostics appear when a source loads."}
            </p>
          )}
          {sections.map(({ title, keys }) => {
            const available = keys.filter((key) => counts[key] !== undefined);
            if (available.length === 0) return null;
            return (
              <section key={title} className="pt-3">
                <h3 className="mb-1 text-xs font-semibold text-white">{title}</h3>
                <dl className="divide-y divide-white/8 text-xs">
                  {available.map((key) => (
                    <div key={key} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-baseline gap-3 py-1.5">
                      <dt className="text-white/65">{key}</dt>
                      <dd className="wrap-break-word text-right font-mono tabular-nums text-white/95">{displayValue(key, counts[key])}</dd>
                    </div>
                  ))}
                </dl>
                {title === "Source" && peakSpeed > 0 && (
                  <div aria-hidden="true" className="mt-2 flex h-5 items-end gap-0.5 rounded-md bg-white/5 px-1 py-0.5">
                    {speedHistory.map((speed, index) => (
                      <span key={index} className="w-[calc(100%/24)] rounded-sm bg-white/55" style={{ height: `${Math.max(5, speed / peakSpeed * 100)}%` }} />
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </section>
    </div>
  );
}
