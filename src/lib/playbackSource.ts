type SourceOptions = {
  headers?: string | null;
  preferRelay: boolean;
  relayEnabled: boolean;
  signal: AbortSignal;
};

const torrentioResolver = /^https:\/\/torrentio\.strem\.fun\/resolve\//i;
const torBoxTicket = /^https:\/\/api\.torbox\.app\/v1\/api\/(?:webdl|torrents|usenet)\/requestdl(?:\?|$)/i;
const statusClipMaxBytes = 256 * 1024;

export const PROVIDER_STATUS_MESSAGE =
  "The provider returned a status video instead of the title. Try another stream or retry when the file is ready.";

export function isProviderStatusMedia(url: string, bytes: number, duration: number) {
  return torrentioResolver.test(url) && bytes > 0 && bytes <= statusClipMaxBytes &&
    duration > 0 && duration <= 60;
}

function canUseNativeUrl(url: string) {
  if (typeof document === "undefined") return false;
  const mime = /\.m3u8(?:[?#]|$)/i.test(url) ? "application/vnd.apple.mpegurl"
    : /\.mp4(?:[?#]|$)/i.test(url) ? "video/mp4" : "";
  return mime && document.createElement("video").canPlayType(mime) !== "";
}

async function probeDirectSource(url: string, signal: AbortSignal, inspectStatus = false) {
  try {
    const response = await fetch(url, {
      credentials: "omit",
      cache: inspectStatus ? "no-store" : "default",
      headers: { Range: "bytes=0-0" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(inspectStatus ? 4500 : 2500)]),
    });
    void response.body?.cancel().catch(() => undefined);
    if (!response.ok) return "unavailable";
    if (inspectStatus && /^video\/mp4(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
      const size = response.status === 206
        ? /^bytes \d+-\d+\/(\d+)$/i.exec(response.headers.get("content-range") ?? "")?.[1]
        : response.headers.get("content-length");
      if (size && Number(size) > 0 && Number(size) <= statusClipMaxBytes) return "status-video";
    }
    return "readable";
  } catch {
    return "unavailable";
  }
}

export function playbackRelayUrl(url: string, headers?: string | null) {
  const params = url.startsWith("/api/streamProxy?")
    ? new URLSearchParams(url.slice("/api/streamProxy?".length)) : new URLSearchParams({ url });
  if (headers) {
    try {
      const safe: Record<string, string> = {};
      for (const [name, value] of Object.entries(JSON.parse(headers))) {
        if (["accept", "accept-language", "origin", "referer", "user-agent"].includes(name.toLowerCase()) &&
          typeof value === "string") safe[name] = value;
      }
      if (Object.keys(safe).length) params.set("headers", JSON.stringify(safe));
    } catch { /* malformed source headers are optional */ }
  }
  return "/api/streamProxy?" + params.toString();
}

export function requestPlaybackResolution(url: string, signal: AbortSignal) {
  return fetch("/api/resolve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({ url, playback: true }),
    signal,
  });
}

export async function selectPlaybackSource(url: string, options: SourceOptions) {
  if (!/^https?:\/\//i.test(url)) return url;
  const isHttpOnly = /^http:\/\//i.test(url);
  const isTorrentio = torrentioResolver.test(url);
  // Torrentio's resolver can return a small MP4 status message with HTTP 200/206.
  const direct = !isHttpOnly && isTorrentio
    ? await probeDirectSource(url, options.signal, true)
    : undefined;
  options.signal.throwIfAborted();
  if (direct === "status-video") {
    throw new Error(PROVIDER_STATUS_MESSAGE);
  }
  const isTorBoxTicket = torBoxTicket.test(url);
  if (!options.preferRelay && !isHttpOnly && !isTorBoxTicket) {
    if ((direct ?? await probeDirectSource(url, options.signal)) === "readable") return url;
  }
  options.signal.throwIfAborted();
  try {
    const result = await requestPlaybackResolution(url, options.signal);
    if (!result.ok) {
      if (!isTorBoxTicket && !isHttpOnly && await probeDirectSource(url, options.signal) === "readable") return url;
      if (result.status === 404 || result.status === 410) {
        throw new Error("This stream file is no longer available. Choose another stream.");
      }
      if (isTorBoxTicket || isHttpOnly || !canUseNativeUrl(url)) {
        throw new Error(`Stream provider did not provide a playable link (HTTP ${result.status}). Choose another stream.`);
      }
      return url;
    }
    const payload = (await result.json()) as { url?: unknown; relayUrl?: unknown };
    if (typeof payload.relayUrl === "string" && payload.relayUrl.startsWith("/api/streamProxy?")) {
      if (!options.relayEnabled) {
        throw new Error("This stream requires the same-origin media relay to protect your provider token.");
      }
      return playbackRelayUrl(payload.relayUrl, options.headers);
    }
    const resolved = payload.url;
    if (typeof resolved !== "string" || !resolved.startsWith("https://")) return url;
    if (isTorrentio) {
      const resolvedProbe = await probeDirectSource(resolved, options.signal, true);
      if (resolvedProbe === "status-video") throw new Error(PROVIDER_STATUS_MESSAGE);
      if (!options.preferRelay && resolvedProbe === "readable") return resolved;
    } else if (!options.preferRelay && resolved !== url && await probeDirectSource(resolved, options.signal) === "readable") {
      return resolved;
    }
    return options.relayEnabled ? playbackRelayUrl(resolved, options.headers) : resolved;
  } catch (error) {
    options.signal.throwIfAborted();
    if (isTorBoxTicket || isHttpOnly || (error instanceof Error && /no longer available|did not provide|media relay/i.test(error.message))) {
      throw error;
    }
    return url;
  }
}

export async function resolveExternalTicket(url: string, signal: AbortSignal) {
  if (!torBoxTicket.test(url)) return url;
  const response = await fetch("/api/resolve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({ url }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  if (!response.ok) throw new Error("TorBox did not provide a playable link. Retry or switch streams.");
  const resolved = (await response.json()).url;
  if (typeof resolved !== "string" || !resolved.startsWith("https://") || torBoxTicket.test(resolved)) {
    throw new Error("TorBox did not provide a playable link. Retry or switch streams.");
  }
  return resolved;
}
