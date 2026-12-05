"use client";

import { useState } from "react";
import type { ExternalPlayerId } from "@/lib/externalPlayer";
import PlaybackSetupLink from "./PlaybackSetupLink";
import ExternalLink from "./ExternalLink";

const openLabels: Record<ExternalPlayerId, string> = {
  mpv: "Open in MPV",
  vlc: "Open in VLC",
  potplayer: "Open in PotPlayer",
  iina: "Open in IINA",
  system: "Open in default player",
  chooser: "Open in default player",
};

const hoverAction = "transition-colors hover:bg-white/10 hover:text-white";
const secondaryAction = `nuvio-press flex min-h-9 items-center justify-center rounded-lg border border-white/10 bg-white/4 px-2 py-1 text-xs font-medium text-white/80 ${hoverAction} disabled:opacity-50`;

export default function ExternalPlaybackNotice({
  status,
  pending,
  onOpen,
  onBrowser,
  playerId,
  streamHref,
  onDownloadPlaylist,
}: {
  status: string;
  pending: boolean;
  onOpen: () => void;
  onBrowser: () => void;
  playerId: ExternalPlayerId;
  streamHref?: string;
  onDownloadPlaylist?: () => void;
}) {
  const [actionNotice, setActionNotice] = useState("");
  const isMpv = playerId === "mpv";
  const linkLabel = isMpv ? "Play in MPV link (right-click)" : "Copy stream link";

  return (
    <div className="pointer-events-none absolute inset-0 z-30 grid place-items-center px-4 sm:px-6">
      <section aria-label="External playback" className="pointer-events-auto w-full max-w-lg rounded-2xl border border-white/10 bg-[#161616] p-4 text-center sm:p-7">
        <h2 className="text-lg font-semibold text-white">External playback</h2>
        <p role="status" className="mt-2 text-sm leading-relaxed text-white/70">{actionNotice || status}</p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setActionNotice("");
              onOpen();
            }}
            className="nuvio-press min-h-11 rounded-xl bg-white px-2 py-2 text-sm font-semibold text-black transition-colors enabled:hover:bg-white/85 disabled:opacity-50"
          >
            {openLabels[playerId]}
          </button>
          <button type="button" disabled={pending} onClick={onBrowser} className={`nuvio-press min-h-11 rounded-xl border border-white/15 bg-white/5 px-2 py-2 text-sm font-semibold text-white ${hoverAction} disabled:opacity-50`}>
            Play in browser
          </button>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 border-t border-white/10 pt-4">
          {streamHref && !pending ? (
            <ExternalLink
              href={streamHref}
              title={isMpv ? "Left-click to copy the stream link. Right-click to choose Play in MPV." : "Copy stream link"}
              onClick={async (event) => {
                if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                try {
                  await navigator.clipboard.writeText(streamHref);
                  setActionNotice(isMpv ? "Stream link copied. Right-click it to choose Play in MPV." : "Stream link copied.");
                } catch {
                  setActionNotice("Couldn’t copy the link. Use your browser’s right-click menu to copy it.");
                }
              }}
              className={secondaryAction}
            >
              {linkLabel}
            </ExternalLink>
          ) : (
            <button type="button" disabled className={secondaryAction}>{linkLabel}</button>
          )}
          <button
            type="button"
            disabled={pending || !onDownloadPlaylist}
            onClick={() => {
              onDownloadPlaylist?.();
              setActionNotice(playerId === "vlc" ? "Playlist downloaded. Open it in VLC." : "Playlist downloaded. Open it in your media player.");
            }}
            className={secondaryAction}
          >
            Download .m3u
          </button>
        </div>
        <PlaybackSetupLink />
      </section>
    </div>
  );
}
