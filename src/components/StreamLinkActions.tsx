"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Link2 } from "lucide-react";
import type { StreamItem } from "@/lib/addonService";
import { getExternalStreamLink } from "@/lib/externalPlayer";
import { resolveExternalTicket } from "@/lib/playbackSource";

const actionClass = "flex-1 flex items-center justify-center text-white/55 hover:text-white hover:bg-white/10 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white disabled:opacity-50";

export default function StreamLinkActions({ stream, title, onStatus }: {
  stream: StreamItem;
  title?: string;
  onStatus: (message: string) => void;
}) {
  const link = getExternalStreamLink(stream.url);
  const ticket = link?.kind === "ticket" ? link.url : null;
  const [prepared, setPrepared] = useState<{ ticket: string; url: string } | null>(null);
  const [pendingTicket, setPendingTicket] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const url = link?.kind === "direct" ? link.url : prepared?.ticket === ticket ? prepared?.url : undefined;

  useEffect(() => () => {
    request.current?.abort();
    request.current = null;
  }, [ticket]);

  useEffect(() => {
    if (!prepared) return;
    const timer = window.setTimeout(() => setPrepared(null), 5 * 60_000);
    return () => window.clearTimeout(timer);
  }, [prepared]);

  async function prepare() {
    if (!ticket || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPendingTicket(ticket);
    onStatus("Preparing stream link…");
    try {
      const result = getExternalStreamLink(await resolveExternalTicket(ticket, controller.signal));
      if (controller.signal.aborted) return;
      if (result?.kind !== "direct") throw new Error("Invalid stream link");
      setPrepared({ ticket, url: result.url });
      onStatus("Link ready. Right-click Copy link to play in MPV.");
    } catch {
      if (!controller.signal.aborted) onStatus("Couldn’t prepare the link. Try again or choose another stream.");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPendingTicket(null);
      }
    }
  }

  if (!link) return null;

  return (
    <div className="flex w-12 shrink-0 flex-col border-l border-white/5">
      {url ? (
        <a
          href={url}
          rel="noreferrer"
          aria-label="Copy link"
          title="Copy link · Right-click to play in MPV"
          className={`${actionClass} border-b border-white/5`}
          onClick={async (event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            try {
              await navigator.clipboard.writeText(url);
              onStatus(Object.keys(stream.headers ?? {}).length
                ? "Link copied. This source may need Nuvio’s external player for its request headers."
                : "Link copied.");
            } catch {
              onStatus("Couldn’t copy the link. Use Copy link address from the browser menu.");
            }
          }}
        >
          <Link2 size={16} aria-hidden="true" />
        </a>
      ) : (
        <button
          type="button"
          disabled={pendingTicket === ticket}
          aria-label="Prepare link"
          title="Prepare link"
          onClick={prepare}
          className={`${actionClass} border-b border-white/5`}
        >
          <Link2 size={16} aria-hidden="true" />
        </button>
      )}
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          download={title ? `${title}.mp4` : "video.mp4"}
          aria-label="Download stream"
          title="Download stream"
          className={actionClass}
        >
          <Download size={20} aria-hidden="true" />
        </a>
      ) : (
        <span aria-hidden="true" className="flex-1" />
      )}
    </div>
  );
}
