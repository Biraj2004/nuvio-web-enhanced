"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ArrowDownToLine, ArrowUpRight, CirclePlay, MonitorDown, RefreshCw, Search, ShieldCheck } from "lucide-react";
import {
  configGuide, configZip, extensionIds, knownReleases,
  releasePages, type ExtensionId, type ExtensionReleases, type ToolRelease,
} from "@/lib/extensionCatalog";
import { canCheckMpvBridge, checkMpvBridge } from "@/lib/extensionDetection";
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

type BridgeStatus = "unavailable" | "checking" | "detected" | "not-detected";
const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--nuvio-focus)";
const downloadButton = `${button} bg-(--nuvio-text) text-black hover:bg-white/80`;
const secondaryButton = `${button} border border-white/15 text-(--nuvio-text) hover:border-white/25 hover:bg-white/8`;
const textLink = "inline-flex min-h-11 items-center gap-1.5 rounded-lg text-sm font-medium text-(--nuvio-text-muted) transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--nuvio-focus)";

function getStatus(id: ExtensionId, bridge: BridgeStatus) {
  if (bridge === "checking") return { label: "Checking…", connection: "Chromium bridge", dot: "bg-blue-400 motion-safe:animate-pulse" };
  if (bridge === "detected") return { label: "Installed", connection: "Bridge active · Chromium", dot: "bg-emerald-400" };
  if (bridge === "not-detected") return { label: "Not detected", connection: "No bridge response", dot: "bg-amber-400" };
  return { label: "Unverified", connection: id === "mpv" ? "Hosted Windows check" : "Check in browser", dot: "bg-zinc-400" };
}

function ToolCard({ id, release, bridge = "unavailable", installedVersion }: {
  id: ExtensionId; release: ToolRelease; bridge?: BridgeStatus; installedVersion?: string;
}) {
  const tool = tools[id];
  const status = installedVersion
    ? { label: `Installed · v${installedVersion}`, connection: "Direct · Chromium", dot: "bg-emerald-400" }
    : getStatus(id, bridge);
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
          <dd className="flex items-center justify-end gap-2 text-right text-white/75">
            <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${status.dot}`} />
            <span className="min-w-0 wrap-break-word tabular-nums">{status.label}</span>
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
function getMpvBrowserSnapshot() { return canCheckMpvBridge(window.location.origin, navigator.userAgent); }

export default function ExtensionTools() {
  const mpvCheckAvailable = useSyncExternalStore(subscribeNever, getMpvBrowserSnapshot, getUnsupportedSnapshot);
  const corsVersion = useCorsExtensionVersion();
  const [releases, setReleases] = useState(knownReleases);
  const [checkId, setCheckId] = useState(0);
  const [probe, setProbe] = useState<{ id: number; detected: boolean }>();
  const bridge: BridgeStatus = !mpvCheckAvailable ? "unavailable" : probe?.id !== checkId ? "checking"
    : probe.detected ? "detected" : "not-detected";

  useEffect(() => {
    const request = new AbortController();
    fetch("/api/extension-releases", { signal: request.signal })
      .then((response) => response.ok ? response.json() as Promise<ExtensionReleases> : undefined)
      .then((data) => { if (data && !request.signal.aborted) setReleases(data); })
      .catch(() => {});
    return () => request.abort();
  }, []);

  useEffect(() => {
    if (!mpvCheckAvailable) return;
    const request = new AbortController();
    const update = (detected: boolean) => {
      if (!request.signal.aborted) setProbe({ id: checkId, detected });
    };
    void checkMpvBridge(request.signal).then(update).catch(() => update(false));
    return () => request.abort();
  }, [checkId, mpvCheckAvailable]);

  return (
    <>
      <section id="browser-extensions" className="scroll-mt-6" aria-labelledby="browser-extensions-title">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="browser-extensions-title" className="text-2xl font-bold tracking-tight">Browser extensions</h2>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-(--nuvio-text-muted)">Start with CORS Unlocker for direct playback on supported desktop browsers. Add Play in MPV for external playback or the search extension for Watch on Nuvio shortcuts.</p>
          </div>
          {mpvCheckAvailable && (
            <button type="button" onClick={() => setCheckId((id) => id + 1)} disabled={bridge === "checking"} className={`${secondaryButton} disabled:opacity-60`}>
              <RefreshCw aria-hidden="true" className={`size-4 ${bridge === "checking" ? "motion-safe:animate-spin" : ""}`} />
              {bridge === "checking" ? "Checking MPV…" : "Recheck MPV extension"}
            </button>
          )}
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {extensionIds.map((id) => <ToolCard key={id} id={id} release={releases[id]} bridge={id === "mpv" ? bridge : undefined} installedVersion={id === "cors" ? corsVersion ?? undefined : undefined} />)}
        </div>
        <p className="mt-4 max-w-3xl text-xs leading-relaxed text-(--nuvio-text-muted)">
          Nuvio checks compatible CORS Unlocker versions and the hosted Play in MPV bridge. After installing or updating, reload this page. Use your browser’s extensions manager to confirm any installation shown as unverified.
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
