"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ArrowDownToLine, ArrowUpRight, CirclePlay, MonitorDown, RefreshCw, Search, ShieldCheck } from "lucide-react";
import {
  configGuide, configZip, extensionIds, knownReleases,
  releasePages, type ExtensionId, type ExtensionReleases, type ToolRelease,
} from "@/lib/extensionCatalog";
import {
  canCheckCorsExtension,
  canCheckMpvBridge,
  canCheckSearchExtension,
  checkMpvBridgeStatus,
  checkSearchExtension,
  isDesktopFirefox,
} from "@/lib/extensionDetection";
import { useCorsExtensionVersion } from "@/lib/useCorsExtensionVersion";
import ExternalLink from "./ExternalLink";

const tools = {
  mpv: {
    title: "Play in MPV",
    purpose: "Optional · Best external playback compatibility",
    description: "Send streams straight from Nuvio to MPV. Use it for demanding formats and when playback in your browser struggles.",
    platform: "Windows · Chrome, Brave, Edge",
    icon: CirclePlay,
    anchor: "play-in-mpv",
    guide: "#mpv-setup",
    guideLabel: "MPV setup",
  },
  cors: {
    title: "Nuvio CORS Unlocker",
    purpose: "Essential for direct browser playback",
    description: "Install on desktop Chrome, Edge, or Brave. Without it, some supported streams may use the relay, fail to start, or have limited seeking.",
    platform: "Desktop Chromium",
    icon: ShieldCheck,
    anchor: "cors-unlocker",
    guide: "https://github.com/Biraj2004/nuvio-web-enhanced/tree/main/NuvioCorsExtension#download--install-chromium",
    guideLabel: "Install guide",
  },
  search: {
    title: "Nuvio for Google Search",
    purpose: "Optional search shortcut",
    description: "Adds Watch on Nuvio to supported movie and TV results on Google, DuckDuckGo, and Brave Search.",
    platform: "Desktop Chromium and Firefox",
    icon: Search,
    anchor: "search-extension",
    guide: "https://github.com/Biraj2004/nuvio-google-search#quick-start--installation",
    guideLabel: "Install guide",
  },
};

type DetectionState = "unavailable" | "checking" | "detected" | "not-detected";
const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--nuvio-focus)";
const downloadButton = `${button} bg-(--nuvio-text) text-black hover:bg-white/80`;
const secondaryButton = `${button} border border-white/15 text-(--nuvio-text) hover:border-white/25 hover:bg-white/8`;
const textLink = "inline-flex min-h-11 items-center gap-1.5 rounded-lg text-sm font-medium text-(--nuvio-text-muted) transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--nuvio-focus)";

function getStatus(id: ExtensionId, state: DetectionState, installedVersion?: string, browserLabel = "Chromium") {
  if (state === "checking") {
    return {
      label: "Checking…",
      connection: id === "mpv" ? "Chromium bridge" : `${browserLabel} extension`,
      dot: "bg-sky-400 motion-safe:animate-pulse",
      pill: "border-sky-400/25 bg-sky-400/10 text-sky-300",
    };
  }
  if (state === "detected") {
    return {
      label: installedVersion ? `Installed · v${installedVersion}` : "Installed",
      connection: id === "mpv"
        ? (installedVersion ? `Bridge active · ${browserLabel}` : `Bridge active · ${browserLabel}`)
        : `Direct · ${browserLabel}`,
      dot: "bg-emerald-400",
      pill: "border-emerald-400/25 bg-emerald-400/10 text-emerald-300",
    };
  }
  if (state === "not-detected") {
    return {
      label: "Not installed",
      connection: id === "mpv" ? "No bridge response" : "No extension response",
      dot: "bg-red-400",
      pill: "border-red-400/25 bg-red-400/10 text-red-300",
    };
  }
  return {
    label: "Unverified",
    connection: id === "mpv" ? "Hosted Windows check" : id === "cors" ? "Desktop Chromium check" : "Hosted desktop check",
    dot: "bg-zinc-400",
    pill: "border-white/10 bg-white/5 text-white/75",
  };
}

function ToolCard({ id, release, state, installedVersion, browserLabel }: {
  id: ExtensionId; release: ToolRelease; state: DetectionState; installedVersion?: string; browserLabel?: string;
}) {
  const tool = tools[id];
  const status = getStatus(id, state, installedVersion, browserLabel);
  const statusRow = "grid min-h-11 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 px-3 py-2";

  return (
    <article id={tool.anchor} className="flex min-w-0 scroll-mt-6 flex-col rounded-2xl border border-white/10 bg-(--nuvio-bg-card) p-5 md:row-span-8 md:grid md:grid-rows-subgrid md:gap-y-0">
      <div className="mb-3 grid size-10 place-items-center rounded-xl bg-(--nuvio-focus)/10 text-(--nuvio-focus)">
        <tool.icon aria-hidden="true" className="size-5" />
      </div>
      <p className="text-xs font-semibold text-(--nuvio-focus)">{tool.purpose}</p>
      <h3 className="mt-1 text-xl font-bold tracking-tight">{tool.title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-(--nuvio-text-muted)">{tool.description}</p>
      <p className="mt-3 text-xs font-medium text-white/75">{tool.platform}</p>
      <dl className="mt-5 divide-y divide-white/10 overflow-hidden rounded-xl bg-(--nuvio-bg-elevated) text-xs sm:text-sm md:grid md:auto-rows-fr" aria-live="polite">
        <div className={statusRow}>
          <dt className="font-medium">Status</dt>
          <dd className="flex items-center justify-end text-right">
            <span
              data-extension-status={state}
              className={`inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium ${status.pill}`}
            >
              <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${status.dot}`} />
              <span className="min-w-0 wrap-break-word tabular-nums">{status.label}</span>
            </span>
          </dd>
        </div>
        <div className={statusRow}>
          <dt className="font-medium">Latest</dt>
          <dd className="text-right tabular-nums text-white/75">
            v{release.version}{!release.verified && " · Last known"}
          </dd>
        </div>
        <div className={statusRow}>
          <dt className="font-medium">Connection</dt>
          <dd className="text-right text-white/75">{status.connection}</dd>
        </div>
      </dl>
      <div className="mt-4 flex flex-wrap items-start gap-2">
        <ExternalLink href={release.download} className={downloadButton}>
          <ArrowDownToLine aria-hidden="true" className="size-4 shrink-0" />
          {id === "cors" ? "Get CORS Unlocker" : id === "search" ? "Chromium ZIP" : "Download ZIP"}
        </ExternalLink>
        {id === "search" && release.alternate && <ExternalLink href={release.alternate} className={secondaryButton}>Firefox ZIP</ExternalLink>}
      </div>
      <div className="flex flex-wrap items-start gap-x-4">
        {id === "mpv" ? (
          <a href={tool.guide} className={textLink}>{tool.guideLabel}</a>
        ) : (
          <ExternalLink href={tool.guide} className={textLink}>{tool.guideLabel} <ArrowUpRight aria-hidden="true" className="size-3.5" /></ExternalLink>
        )}
        <ExternalLink href={releasePages[id]} className={textLink}>Releases <ArrowUpRight aria-hidden="true" className="size-3.5" /></ExternalLink>
      </div>
    </article>
  );
}

function subscribeNever() { return () => {}; }
function getUnsupportedSnapshot() { return false; }
function getCorsBrowserSnapshot() { return canCheckCorsExtension(window.location.origin, navigator.userAgent); }
function getMpvBrowserSnapshot() { return canCheckMpvBridge(window.location.origin, navigator.userAgent); }
function getSearchBrowserSnapshot() { return canCheckSearchExtension(window.location.origin, navigator.userAgent); }
function getSearchBrowserLabelSnapshot() { return isDesktopFirefox(navigator.userAgent) ? "Firefox" : "Chromium"; }
function getServerBrowserLabelSnapshot() { return "Chromium"; }

export default function ExtensionTools() {
  const corsCheckAvailable = useSyncExternalStore(subscribeNever, getCorsBrowserSnapshot, getUnsupportedSnapshot);
  const mpvCheckAvailable = useSyncExternalStore(subscribeNever, getMpvBrowserSnapshot, getUnsupportedSnapshot);
  const searchCheckAvailable = useSyncExternalStore(subscribeNever, getSearchBrowserSnapshot, getUnsupportedSnapshot);
  const searchBrowserLabel = useSyncExternalStore(subscribeNever, getSearchBrowserLabelSnapshot, getServerBrowserLabelSnapshot);
  const [releases, setReleases] = useState(knownReleases);
  const [checkId, setCheckId] = useState(0);
  const corsVersion = useCorsExtensionVersion(corsCheckAvailable, checkId);
  const [mpvProbe, setMpvProbe] = useState<{ id: number; detected: boolean; version?: string }>();
  const [searchProbe, setSearchProbe] = useState<{ id: number; version: string | null }>();

  const corsState: DetectionState = !corsCheckAvailable ? "unavailable"
    : corsVersion === undefined ? "checking"
    : corsVersion ? "detected" : "not-detected";
  const mpvState: DetectionState = !mpvCheckAvailable ? "unavailable"
    : mpvProbe?.id !== checkId ? "checking"
    : mpvProbe.detected ? "detected" : "not-detected";
  const searchState: DetectionState = !searchCheckAvailable ? "unavailable"
    : searchProbe?.id !== checkId ? "checking"
    : searchProbe.version ? "detected" : "not-detected";
  const anyCheckAvailable = corsCheckAvailable || mpvCheckAvailable || searchCheckAvailable;
  const anyChecking = corsState === "checking" || mpvState === "checking" || searchState === "checking";

  useEffect(() => {
    const request = new AbortController();
    fetch("/api/extension-releases", { signal: request.signal })
      .then((response) => response.ok ? response.json() as Promise<ExtensionReleases> : undefined)
      .then((data) => { if (data && !request.signal.aborted) setReleases(data); })
      .catch(() => {});
    return () => request.abort();
  }, []);

  useEffect(() => {
    if (!mpvCheckAvailable && !searchCheckAvailable) return;
    let request: AbortController | undefined;
    function runProbes() {
      request?.abort();
      const active = new AbortController();
      request = active;
      if (mpvCheckAvailable) {
        const updateMpv = (result: { detected: boolean; version?: string }) => {
          if (!active.signal.aborted) setMpvProbe({ id: checkId, ...result });
        };
        void checkMpvBridgeStatus(active.signal).then(updateMpv).catch(() => updateMpv({ detected: false }));
      }
      if (searchCheckAvailable) {
        const updateSearch = (version: string | null) => {
          if (!active.signal.aborted) setSearchProbe({ id: checkId, version });
        };
        void checkSearchExtension(active.signal).then(updateSearch).catch(() => updateSearch(null));
      }
    }
    runProbes();
    const onFocus = () => {
      if (document.visibilityState === "visible") runProbes();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      request?.abort();
      window.removeEventListener("focus", onFocus);
    };
  }, [checkId, mpvCheckAvailable, searchCheckAvailable]);

  const cardStatus: Record<ExtensionId, { state: DetectionState; version?: string; browserLabel?: string }> = {
    cors: { state: corsState, version: corsVersion ?? undefined, browserLabel: "Chromium" },
    mpv: { state: mpvState, version: mpvProbe?.version, browserLabel: "Chromium" },
    search: { state: searchState, version: searchProbe?.version ?? undefined, browserLabel: searchBrowserLabel },
  };

  return (
    <>
      <section id="browser-extensions" className="scroll-mt-6" aria-labelledby="browser-extensions-title">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="browser-extensions-title" className="text-2xl font-bold tracking-tight">Browser extensions</h2>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-(--nuvio-text-muted)">Start with CORS Unlocker for direct playback on supported desktop browsers. Add Play in MPV for external playback or the search extension for Watch on Nuvio shortcuts.</p>
          </div>
          {anyCheckAvailable && (
            <button type="button" onClick={() => setCheckId((id) => id + 1)} disabled={anyChecking} className={`${secondaryButton} disabled:opacity-60`}>
              <RefreshCw aria-hidden="true" className={`size-4 ${anyChecking ? "motion-safe:animate-spin" : ""}`} />
              {anyChecking ? "Checking extensions…" : "Recheck extensions"}
            </button>
          )}
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {extensionIds.map((id) => (
            <ToolCard
              key={id}
              id={id}
              release={releases[id]}
              state={cardStatus[id].state}
              installedVersion={cardStatus[id].version}
              browserLabel={cardStatus[id].browserLabel}
            />
          ))}
        </div>
        <p className="mt-4 max-w-3xl text-xs leading-relaxed text-(--nuvio-text-muted)">
          Nuvio checks compatible versions of CORS Unlocker, Play in MPV, and Nuvio for Google Search in supported desktop browsers. After installing or updating, reload this page or use Recheck extensions. Use your browser’s extensions manager to confirm any installation shown as unverified.
        </p>
      </section>

      <section id="mpv-setup" aria-labelledby="mpv-setup-title" className="mt-12 scroll-mt-6 border-t border-white/10 pt-8">
        <MonitorDown aria-hidden="true" className="mb-3 size-6 text-(--nuvio-focus)" />
        <h2 id="mpv-setup-title" className="text-2xl font-bold tracking-tight">Set up MPV on Windows</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-(--nuvio-text-muted)">MPV is our first choice for broad format support. Start with the zhongfly Windows build, then try Biraj’s configuration for HDR tone mapping, seek thumbnails, and subtitle styling.</p>
        <ol className="mt-5 grid list-decimal gap-x-8 gap-y-6 pl-5 marker:font-semibold marker:text-(--nuvio-focus) lg:grid-cols-3">
          <li className="pl-1">
            <h3 className="font-semibold">Install the player</h3>
            <p className="mt-1 text-sm leading-relaxed text-(--nuvio-text-muted)">Extract the zhongfly build and make <code className="text-white/85">mpv.exe</code> available on PATH or in <code className="break-all text-white/85">C:\Program Files\mpv</code>.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <ExternalLink href={releases.winbuild.download} className={downloadButton}><ArrowDownToLine aria-hidden="true" className="size-4" /> Windows x64</ExternalLink>
              {releases.winbuild.alternate && <ExternalLink href={releases.winbuild.alternate} className={secondaryButton}>ARM64</ExternalLink>}
            </div>
            <ExternalLink href={releasePages.winbuild} className={textLink}>All builds <ArrowUpRight aria-hidden="true" className="size-3.5" /></ExternalLink>
          </li>
          <li className="pl-1">
            <h3 className="font-semibold">Connect the browser</h3>
            <p className="mt-1 text-sm leading-relaxed text-(--nuvio-text-muted)">Load Play in MPV in Chromium, then install Python 3 and register the extension’s Windows native host.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <ExternalLink href={releases.mpv.download} className={downloadButton}><ArrowDownToLine aria-hidden="true" className="size-4" /> Extension ZIP</ExternalLink>
            </div>
            <ExternalLink href={`${configGuide}extension.html#setup`} className={textLink}>Native host guide <ArrowUpRight aria-hidden="true" className="size-3.5" /></ExternalLink>
          </li>
          <li className="pl-1">
            <h3 className="font-semibold">Apply the config and select MPV</h3>
            <p className="mt-1 text-sm leading-relaxed text-(--nuvio-text-muted)">Install Biraj’s optional config, select MPV in Playback settings, then use Open in MPV on the player.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <ExternalLink href={configZip} className={downloadButton}><ArrowDownToLine aria-hidden="true" className="size-4" /> Config ZIP</ExternalLink>
            </div>
            <div className="flex flex-wrap gap-x-4">
              <ExternalLink href={configGuide} className={textLink}>Config guide <ArrowUpRight aria-hidden="true" className="size-3.5" /></ExternalLink>
              <a href="/settings?section=playback" className={textLink}>Playback settings</a>
            </div>
          </li>
        </ol>
      </section>

      <details className="mt-8 rounded-xl border border-white/10 bg-(--nuvio-bg-card) px-4">
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold select-none focus-visible:outline-2 focus-visible:outline-(--nuvio-focus)">How to install extension ZIPs</summary>
        <p className="pb-4 text-sm leading-relaxed text-(--nuvio-text-muted)">
          On desktop Chromium, extract the ZIP and open <code className="text-white/85">chrome://extensions</code>, <code className="text-white/85">brave://extensions</code>, or <code className="text-white/85">edge://extensions</code>.
          Enable Developer mode, select Load unpacked, and choose the folder containing <code className="text-white/85">manifest.json</code>. To update, replace the extracted files and use Reload on the extension’s card.
          The Firefox search ZIP uses Firefox’s temporary add-on loader, as described in its install guide.
        </p>
      </details>
    </>
  );
}
