"use client";

import { useState } from "react";
import { getClientOS, isWindowsLoopbackHandoff, type ExternalPlayerId } from "@/lib/externalPlayer";

export default function ExternalPlaybackNotice({
  status,
  pending,
  onOpen,
  onBrowser,
  playerId,
  streamHref,
  mpvCommand,
  onDownloadPlaylist,
}: {
  status: string;
  pending: boolean;
  onOpen: () => void;
  onBrowser: () => void;
  playerId?: ExternalPlayerId;
  streamHref?: string;
  mpvCommand?: string;
  onDownloadPlaylist?: () => void;
}) {
  const [actionNotice, setActionNotice] = useState<{ context: string; message: string } | null>(null);
  const contextKey = `${status}|${streamHref ?? ""}`;
  const visibleStatus = actionNotice?.context === contextKey ? actionNotice.message : status;

  const isMpv = playerId === "mpv";
  const isVlc = playerId === "vlc";
  const useWindowsFallback = (isMpv || isVlc) && getClientOS() === "windows" && !isWindowsLoopbackHandoff();
  const copyMpvCommand = async () => {
    if (!mpvCommand) return;
    try {
      await navigator.clipboard.writeText(mpvCommand);
      setActionNotice({
        context: contextKey,
        message: getClientOS() === "windows" ? "mpv command copied. Paste it into PowerShell." : "mpv command copied. Paste it into your terminal.",
      });
    } catch {
      setActionNotice({ context: contextKey, message: "Couldn’t copy the mpv command. Use the stream link or download the playlist." });
    }
  };
  const downloadPlaylist = () => {
    onDownloadPlaylist?.();
    setActionNotice({ context: contextKey, message: isVlc ? "Playlist downloaded. Open it in VLC." : "Playlist downloaded. Open it in your media player." });
  };
  const copyAsPrimary = useWindowsFallback && isMpv && Boolean(mpvCommand);
  const downloadAsPrimary = useWindowsFallback && isVlc && Boolean(onDownloadPlaylist);
  const openLabel = copyAsPrimary ? "Copy mpv command" :
    downloadAsPrimary ? "Download VLC playlist" :
    useWindowsFallback ? "Prepare stream" :
    isMpv ? "Open in mpv" : isVlc ? "Open in VLC" : "Open in external player";
  const handleOpen = copyAsPrimary ? copyMpvCommand : downloadAsPrimary ? downloadPlaylist : onOpen;

  return (
    <div className="pointer-events-none absolute inset-0 z-30 grid place-items-center px-6">
      <section aria-label="External playback" className="pointer-events-auto w-full max-w-lg rounded-2xl border border-white/10 bg-[#161616] p-5 text-center sm:p-7">
        <h2 className="text-lg font-semibold text-white">External playback</h2>
        <p role="status" className="mt-2 text-sm leading-relaxed text-white/70">{visibleStatus}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button type="button" disabled={pending} onClick={handleOpen} className="nuvio-press min-h-11 rounded-xl bg-white px-4 text-sm font-semibold text-black disabled:opacity-50">
            <span>{openLabel}</span>
          </button>
          <button type="button" disabled={pending} onClick={onBrowser} className="nuvio-press min-h-11 rounded-xl border border-white/15 bg-white/5 px-4 text-sm font-semibold text-white disabled:opacity-50">
            <span>Play in browser</span>
          </button>
        </div>

        {(streamHref || (mpvCommand && !copyAsPrimary) || (onDownloadPlaylist && !downloadAsPrimary)) && (
          <div className="mt-4 pt-4 border-t border-white/10 flex flex-wrap items-center justify-center gap-2">
            {streamHref && (
              <a
                href={streamHref}
                rel="noreferrer"
                title="Left-click to copy link · Right-click to open Play in MPV"
                onClick={async (event) => {
                  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  try {
                    await navigator.clipboard.writeText(streamHref);
                    setActionNotice({
                      context: contextKey,
                      message: "Stream link copied. Right-click this link anytime to choose Play in MPV.",
                    });
                  } catch {
                    setActionNotice({
                      context: contextKey,
                      message: "Couldn’t copy the link. Right-click it to copy or use Play in MPV.",
                    });
                  }
                }}
                className="nuvio-press inline-flex min-h-9 items-center rounded-lg border border-white/10 bg-white/4 px-3 text-xs font-medium text-white/80 hover:bg-white/10 hover:text-white transition-colors"
              >
                {isMpv ? "Play in MPV link (right-click)" : "Stream link"}
              </a>
            )}
            {mpvCommand && !copyAsPrimary && (
              <button
                type="button"
                onClick={copyMpvCommand}
                className="nuvio-press inline-flex min-h-9 items-center rounded-lg border border-white/10 bg-white/4 px-3 text-xs font-medium text-white/80 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
              >
                Copy mpv command
              </button>
            )}
            {onDownloadPlaylist && !downloadAsPrimary && (
              <button
                type="button"
                onClick={downloadPlaylist}
                className="nuvio-press inline-flex min-h-9 items-center rounded-lg border border-white/10 bg-white/4 px-3 text-xs font-medium text-white/65 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
              >
                Download .m3u
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
