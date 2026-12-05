"use client";

import { useState, useSyncExternalStore } from "react";
import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { corsSetupPath } from "@/lib/extensionCatalog";
import { isDesktopChromium } from "@/lib/extensionDetection";
import { readBrowserPreference, writeBrowserPreference } from "@/lib/playbackSettings";
import { useCorsExtensionVersion } from "@/lib/useCorsExtensionVersion";

const dismissalKey = "nuvio_browser_playback_setup_dismissed";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function shouldShowReminder() {
  return isDesktopChromium(navigator.userAgent)
    && readBrowserPreference(dismissalKey) !== "1";
}

function getServerSnapshot() {
  return false;
}

export default function BrowserPlaybackSetup() {
  const showReminder = useSyncExternalStore(subscribe, shouldShowReminder, getServerSnapshot);
  const [dismissed, setDismissed] = useState(false);
  const corsVersion = useCorsExtensionVersion(showReminder && !dismissed);
  if (!showReminder || dismissed || corsVersion !== null) return null;

  return (
    <aside aria-labelledby="browser-playback-setup-title" className="mb-5 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 rounded-2xl border border-(--nuvio-focus)/25 bg-(--nuvio-bg-card) px-4 py-3 xl:grid-cols-[auto_minmax(0,1fr)_auto] xl:gap-x-4">
      <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 self-start text-(--nuvio-focus) xl:mt-0 xl:self-center" />
      <div className="min-w-0">
        <h2 id="browser-playback-setup-title" className="text-sm font-semibold">Set up direct browser playback</h2>
        <p className="mt-1 text-sm leading-relaxed text-(--nuvio-text-muted)">Install CORS Unlocker for direct playback and seeking. Without it, some streams may fail to start or use the relay.</p>
      </div>
      <div className="col-start-2 flex flex-wrap items-center gap-2 xl:col-auto">
        <Link href={corsSetupPath} className="inline-flex min-h-11 items-center rounded-xl bg-(--nuvio-focus) px-3 text-sm font-semibold text-(--nuvio-on-warm) transition-colors hover:bg-[#ffc69e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--nuvio-focus)">
          Set up CORS Unlocker
        </Link>
        <button type="button" onClick={() => {
          writeBrowserPreference(dismissalKey, "1");
          setDismissed(true);
        }} className="min-h-11 rounded-xl px-3 text-sm text-(--nuvio-text-muted) transition-colors hover:bg-white/8 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--nuvio-focus)">
          Dismiss
        </button>
      </div>
    </aside>
  );
}
