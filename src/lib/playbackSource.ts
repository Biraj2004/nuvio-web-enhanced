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
  const params = new URLSearchParams({ url });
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

export async function selectPlaybackSource(url: string, options: SourceOptions) {
  if (!/^https?:\/\//i.test(url)) return url;
  // Torrentio's resolver can return a small MP4 status message with HTTP 200/206.
  const direct = torrentioResolver.test(url)
    ? await probeDirectSource(url, options.signal, true)
    : undefined;
  options.signal.throwIfAborted();
  if (direct === "status-video") {
    throw new Error(PROVIDER_STATUS_MESSAGE);
  }
  if (!options.relayEnabled) return url;
  const isTorBoxTicket = torBoxTicket.test(url);
  if (!options.preferRelay && !isTorBoxTicket) {
    if ((direct ?? await probeDirectSource(url, options.signal)) === "readable" || canUseNativeUrl(url)) return url;
  }
  options.signal.throwIfAborted();
  try {
    const result = await fetch("/api/resolve?" + new URLSearchParams({ url }), { signal: options.signal });
    if (!result.ok) {
      if (!isTorBoxTicket || await probeDirectSource(url, options.signal) === "readable") return url;
      throw new Error(result.status === 404 || result.status === 410
        ? "This TorBox file is no longer available. Choose another stream."
        : `TorBox did not provide a playable link (HTTP ${result.status}). Choose another stream.`);
    }
    const resolved = (await result.json()).url;
    if (typeof resolved !== "string" || !resolved.startsWith("https://")) return url;
    if (!options.preferRelay && resolved !== url && await probeDirectSource(resolved, options.signal) === "readable") return resolved;
    return playbackRelayUrl(resolved, options.headers);
  } catch (error) {
    options.signal.throwIfAborted();
    if (isTorBoxTicket) throw error;
    return url;
  }
}

export async function resolveExternalTicket(url: string, signal: AbortSignal) {
  if (!torBoxTicket.test(url)) return url;
  const response = await fetch("/api/resolve?" + new URLSearchParams({ url }), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  if (!response.ok) throw new Error("TorBox did not provide a playable link. Retry or switch streams.");
  const resolved = (await response.json()).url;
  if (typeof resolved !== "string" || !resolved.startsWith("https://") || torBoxTicket.test(resolved)) {
    throw new Error("TorBox did not provide a playable link. Retry or switch streams.");
  }
  return resolved;
}
