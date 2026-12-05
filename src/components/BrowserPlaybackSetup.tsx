"use client";

import { useState, useSyncExternalStore } from "react";
import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { corsSetupPath } from "@/lib/extensionCatalog";
import { readBrowserPreference, writeBrowserPreference } from "@/lib/playbackSettings";

const dismissalKey = "nuvio_browser_playback_setup_dismissed";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function shouldShowReminder() {
  const agent = navigator.userAgent;
  return /Chrom(?:e|ium)\//i.test(agent) && !/Android|Mobile/i.test(agent)
    && readBrowserPreference(dismissalKey) !== "1";
}

function getServerSnapshot() {
  return false;
}

export default function BrowserPlaybackSetup() {
  const showReminder = useSyncExternalStore(subscribe, shouldShowReminder, getServerSnapshot);
  const [dismissed, setDismissed] = useState(false);
  if (!showReminder || dismissed) return null;

  return (
    <aside aria-labelledby="browser-playback-setup-title" className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-(--nuvio-focus)/25 bg-(--nuvio-bg-card) px-4 py-3">
      <ShieldCheck aria-hidden="true" className="size-5 shrink-0 text-(--nuvio-focus)" />
      <div className="min-w-0 flex-1 basis-52">
        <h2 id="browser-playback-setup-title" className="text-sm font-semibold">Set up direct browser playback</h2>
        <p className="mt-1 text-sm text-(--nuvio-text-muted)">Install CORS Unlocker to play and seek supported streams directly. Some streams may fail or fall back to the relay without it.</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-3">
        <Link href={corsSetupPath} className="inline-flex min-h-11 items-center rounded-xl bg-(--nuvio-focus) px-3 text-sm font-semibold text-(--nuvio-on-warm) hover:bg-[#ffc69e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--nuvio-focus)">
          Set up CORS Unlocker
        </Link>
        <button type="button" onClick={() => {
          writeBrowserPreference(dismissalKey, "1");
          setDismissed(true);
        }} className="min-h-11 rounded-lg px-2 text-sm text-(--nuvio-text-muted) hover:text-white focus-visible:outline-2 focus-visible:outline-(--nuvio-focus)">
          Dismiss
        </button>
      </div>
    </aside>
  );
}
