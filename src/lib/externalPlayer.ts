export type ExternalPlayerId = "chooser" | "system" | "mpv" | "vlc" | "potplayer" | "iina";

export interface ExternalPlayerMediaMeta {
  url: string;
  relayUrl?: string;
  relayOrigin?: string;
  title?: string;
  currentTime?: number;
  duration?: number;
  subtitleUrl?: string;
  subtitleLabel?: string;
  requestHeaders?: Record<string, string>;
}

export function prepareExternalPlayerHandoff(
  meta: ExternalPlayerMediaMeta,
  browserPlayer: { currentTime?: number; muted: boolean; pause?: () => void } | null,
) {
  if (!browserPlayer) return meta;
  const currentTime = browserPlayer.currentTime;
  browserPlayer.muted = true;
  browserPlayer.pause?.();
  return {
    ...meta,
    currentTime: typeof currentTime === "number" && Number.isFinite(currentTime) && currentTime >= 0
      ? currentTime
      : meta.currentTime,
  };
}

export interface ExternalPlayerOption {
  id: ExternalPlayerId;
  name: string;
  description: string;
  protocol: string;
  supportedOS: ("windows" | "mac" | "linux")[];
}

export const EXTERNAL_PLAYER_OPTIONS: ExternalPlayerOption[] = [
  {
    id: "mpv",
    name: "mpv",
    description: "Lightweight, ultra-fast, hardware accelerated video player",
    protocol: "mpv://",
    supportedOS: ["windows", "mac", "linux"],
  },
  {
    id: "system",
    name: "System Default Player",
    description: "Opens stream in your operating system's default media player via native playlist handoff",
    protocol: ".m3u",
    supportedOS: ["windows", "mac", "linux"],
  },
  {
    id: "vlc",
    name: "VLC media player",
    description: "Popular open-source media player with broad codec support",
    protocol: "vlc://",
    supportedOS: ["windows", "mac", "linux"],
  },
  {
    id: "potplayer",
    name: "PotPlayer",
    description: "Feature-rich multimedia player with advanced filter options",
    protocol: "potplayer://",
    supportedOS: ["windows"],
  },
  {
    id: "iina",
    name: "IINA",
    description: "Modern, beautiful media player designed specifically for macOS",
    protocol: "iina://",
    supportedOS: ["mac"],
  },
  {
    id: "chooser",
    name: "Always Ask (Chooser)",
    description: "Show the player selection menu each time you click open externally",
    protocol: "menu",
    supportedOS: ["windows", "mac", "linux"],
  },
];

export function getClientOS(): "windows" | "mac" | "linux" {
  if (typeof navigator === "undefined") return "windows";
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes("mac") || ua.includes("darwin")) return "mac";
  if (ua.includes("linux")) return "linux";
  return "windows";
}

export function getDefaultExternalPlayer(): ExternalPlayerId {
  if (typeof window === "undefined") return "system";
  const saved = localStorage.getItem("nuvio.default_external_player");
  if (saved && (saved === "mpv" || saved === "system" || saved === "vlc" || saved === "potplayer" || saved === "iina")) {
    return saved as ExternalPlayerId;
  }
  return "system"; // Default to System Default player
}

export function isWindowsLoopbackHandoff(): boolean {
  return typeof location !== "undefined" && location.protocol === "http:" && getClientOS() === "windows" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
}

const hostedMpvOrigin = "https://nuvio-web-enhanced-rho.vercel.app";
const hostedMpvFallback = "Update the Play in MPV extension and reload this page, or right-click the stream link and choose Play in MPV.";

function openHostedMpv(meta: ExternalPlayerMediaMeta, signal?: AbortSignal): Promise<{ success: boolean; message: string; delivery?: "native" }> {
  return new Promise((resolve) => {
    const id = crypto.randomUUID();
    const finish = (success: boolean, message: string) => {
      clearTimeout(timeout);
      window.removeEventListener("message", receive);
      signal?.removeEventListener("abort", cancel);
      resolve({ success, message, delivery: success ? "native" : undefined });
    };
    const receive = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== hostedMpvOrigin ||
          event.data?.type !== "nuvio:mpv-result" || event.data.id !== id) return;
      if (event.data.success === true) {
        finish(true, "Stream handed to MPV. Check the player for playback.");
      } else {
        finish(false, "Couldn’t open MPV. Check that MPV and the Play in MPV native host are installed.");
      }
    };
    const cancel = () => finish(false, "Opening the player was cancelled.");
    const timeout = setTimeout(() => finish(false, hostedMpvFallback), 4000);
    signal?.addEventListener("abort", cancel, { once: true });
    window.addEventListener("message", receive);
    window.postMessage({
      type: "nuvio:open-mpv", id, url: meta.url, time: resumeSeconds(meta), title: singleLine(meta.title),
    }, hostedMpvOrigin);
  });
}

export async function openConfiguredExternalPlayer(
  player: ExternalPlayerId,
  meta: ExternalPlayerMediaMeta,
  attempt?: { id: string; retry: boolean; signal: AbortSignal },
): Promise<{ success: boolean; message: string; delivery?: "native" | "protocol" | "playlist" }> {
  const selected = player === "chooser" ? "system" : player;
  const url = extractDirectStreamUrl(meta.url);
  if (!url) return { success: false, message: "A playable stream URL is required." };
  if (isWindowsLoopbackHandoff() && (selected === "system" || selected === "mpv" || selected === "vlc")) {
    try {
      const response = await fetch("/api/externalPlayer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...meta, url, player: selected, handoffId: attempt?.id, retry: attempt?.retry,
          requestHeaders: getExternalRequestHeaders(meta.requestHeaders),
        }),
        signal: attempt ? AbortSignal.any([attempt.signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
      });
      if (response.ok) return {
        success: true, delivery: "native",
        message: selected === "system"
          ? "Windows received the playlist. Check your default player for playback."
          : `Stream handed to ${selected}. Check the player for playback.`,
      };
      if (response.status !== 403) {
        const { error } = await response.json();
        return { success: false, message: error || "Windows could not open the player." };
      }
    } catch {
      return { success: false, message: "The local player could not be reached. Try again." };
    }
  }

  if (attempt?.signal.aborted) return { success: false, message: "Opening the player was cancelled." };
  if (selected === "mpv" && getClientOS() === "windows" && typeof window !== "undefined" &&
      window.location.origin === hostedMpvOrigin) {
    return openHostedMpv({ ...meta, url }, attempt?.signal);
  }
  return launchExternalPlayer(selected, { ...meta, url });
}

export function setDefaultExternalPlayer(player: ExternalPlayerId): void {
  if (typeof window === "undefined") return;
  localStorage.setItem("nuvio.default_external_player", player);
}

export function getAlwaysExternalPlayer(): boolean {
  if (typeof window === "undefined") return false;
  return localStorage.getItem("nuvio.always_external_player") === "true";
}

export function setAlwaysExternalPlayer(val: boolean): void {
  if (typeof window === "undefined") return;
  localStorage.setItem("nuvio.always_external_player", val ? "true" : "false");
}


function singleLine(value?: string) {
  return (value ?? "").replace(/[\x00-\x1f\x7f]/g, " ").trim();
}

function resumeSeconds(meta: ExternalPlayerMediaMeta) {
  const position = Number(meta.currentTime);
  if (!(position > 0) || !Number.isFinite(position)) return 0;
  if (meta.duration && position >= meta.duration - 0.25) return 0;
  return Math.floor(position);
}

export function getExternalStreamLink(inputUrl?: string | null): { kind: "direct" | "ticket"; url: string } | null {
  if (!inputUrl || /[\x00-\x1f\x7f]/.test(inputUrl)) return null;
  let raw = inputUrl.trim();
  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  try {
    if (/^https?%3a%2f%2f/i.test(raw)) raw = decodeURIComponent(raw);
    const parsed = new URL(raw, origin);
    if (parsed.origin === origin && parsed.pathname === "/api/streamProxy") {
      // searchParams already removed the wrapper encoding. Preserve escapes inside the signed URL.
      raw = parsed.searchParams.get("url") ?? "";
    } else if (raw.startsWith("/") && !raw.startsWith("//")) {
      raw = parsed.href;
    }
    if (!/^https?:\/\//i.test(raw) || /[\x00-\x20\x7f]/.test(raw)) return null;
    const target = new URL(raw);
    if (target.username || target.password) return null;
    if (target.hostname === "api.torbox.app") {
      if (target.protocol !== "https:" || target.port ||
        !/^\/v1\/api\/(webdl|torrents|usenet)\/requestdl$/.test(target.pathname)) return null;
      return { kind: "ticket", url: target.href };
    }
    return { kind: "direct", url: raw };
  } catch {
    return null;
  }
}

export function extractDirectStreamUrl(inputUrl?: string | null): string {
  const link = getExternalStreamLink(inputUrl);
  return link?.kind === "direct" ? link.url : "";
}

export function getExternalRequestHeaders(input: unknown) {
  const allowed = ["user-agent", "referer", "origin", "accept", "accept-language"];
  const result: Record<string, string> = {};
  try {
    if (typeof input === "string") input = JSON.parse(/^%7b/i.test(input) ? decodeURIComponent(input) : input);
    if (!input || typeof input !== "object") return result;
    for (const [name, value] of Object.entries(input)) {
      const key = name.toLowerCase();
      if (allowed.includes(key) && typeof value === "string" && value.length <= 2048 && !/[\x00-\x1f\x7f]/.test(value)) {
        result[key] = value;
      }
    }
  } catch { /* optional malformed provider headers */ }
  return result;
}

export function buildM3UContent(meta: ExternalPlayerMediaMeta): string {
  const url = vlcSource(meta);
  if (!url) return "";
  const title = singleLine(meta.title) || "Stream";
  const start = resumeSeconds(meta);
  const subtitle = extractDirectStreamUrl(meta.subtitleUrl);
  const headers = getExternalRequestHeaders(meta.requestHeaders);
  const lines = ["#EXTM3U", "#EXTINF:-1," + title];
  if (start) lines.push("#EXTVLCOPT:start-time=" + start);
  if (subtitle) lines.push("#EXTVLCOPT:input-slave=" + subtitle);
  if (headers.referer) lines.push("#EXTVLCOPT:http-referrer=" + headers.referer);
  if (headers["user-agent"]) lines.push("#EXTVLCOPT:http-user-agent=" + headers["user-agent"]);
  return [...lines, url].join("\n") + "\n";
}

function vlcSource(meta: ExternalPlayerMediaMeta) {
  const headers = getExternalRequestHeaders(meta.requestHeaders);
  if ((headers.origin || headers.accept || headers["accept-language"]) && meta.relayUrl) {
    try {
      const origin = typeof window === "undefined" ? meta.relayOrigin || "http://localhost:3000" : window.location.origin;
      const relay = new URL(meta.relayUrl, origin);
      if (relay.origin === origin && relay.pathname === "/api/streamProxy") return relay.href;
    } catch { /* fall back to the provider URL */ }
  }
  return extractDirectStreamUrl(meta.url);
}

/**
 * Downloads a generated .m3u playlist file to hand off to the OS default video player.
 */
export function downloadM3UPlaylist(meta: ExternalPlayerMediaMeta): void {
  if (typeof document === "undefined") return;
  const content = buildM3UContent(meta);
  if (!content) return;
  const blob = new Blob([content], { type: "audio/x-mpegurl;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const cleanTitle = (meta.title || "stream").replace(/[^a-zA-Z0-9_\- ]/g, "").trim().replace(/\s+/g, "_");
  a.href = url;
  a.download = (cleanTitle || "stream") + ".m3u";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/**
 * Builds the URL protocol string for launching a specific player with all parameters.
 */
export function buildPlayerProtocolUrl(
  playerId: ExternalPlayerId,
  meta: ExternalPlayerMediaMeta
): string {
  const url = extractDirectStreamUrl(meta.url);
  if (!url) return "";
  const title = singleLine(meta.title) || "Stream";
  const startTime = resumeSeconds(meta);
  const subUrl = meta.subtitleUrl ? extractDirectStreamUrl(meta.subtitleUrl) : "";
  const os = getClientOS();

  switch (playerId) {
    case "mpv": {
      return os === "windows" ? "" : "mpv://" + url;
    }

    case "vlc": {
      if (os === "mac") {
        let vlcMac = `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(url)}`;
        if (subUrl) vlcMac += `&sub=${encodeURIComponent(subUrl)}`;
        return vlcMac;
      }
      return "";
    }

    case "potplayer": {
      let pot = `potplayer://${url}`;
      if (startTime > 0) pot += ` /seek=${startTime}`;
      if (subUrl) pot += ` /sub=${encodeURIComponent(subUrl)}`;
      if (title) pot += ` /title=${encodeURIComponent(title)}`;
      return pot;
    }

    case "iina": {
      let iina = `iina://weblink?url=${encodeURIComponent(url)}`;
      if (title) iina += `&mpv_title=${encodeURIComponent(title)}`;
      if (startTime > 0) iina += `&mpv_time-pos=${startTime}`;
      if (subUrl) iina += `&mpv_sub-file=${encodeURIComponent(subUrl)}`;
      return iina;
    }

    default:
      return url;
  }
}


export function buildPlayerArguments(player: "mpv" | "vlc", meta: ExternalPlayerMediaMeta): string[] {
  const url = player === "vlc" ? vlcSource(meta) : extractDirectStreamUrl(meta.url);
  if (!url) return [];
  const flags: string[] = [];
  const headers = getExternalRequestHeaders(meta.requestHeaders);
  const title = singleLine(meta.title);
  const start = resumeSeconds(meta);
  const subtitle = extractDirectStreamUrl(meta.subtitleUrl);
  if (player === "mpv") {
    if (title) flags.push("--force-media-title=" + title);
    if (start) flags.push("--start=" + start);
    if (subtitle) flags.push("--sub-file=" + subtitle);
    if (headers.referer) flags.push("--referrer=" + headers.referer);
    if (headers["user-agent"]) flags.push("--user-agent=" + headers["user-agent"]);
    for (const [key, name] of [["origin", "Origin"], ["accept", "Accept"], ["accept-language", "Accept-Language"]]) {
      if (headers[key]) flags.push("--http-header-fields-append=" + name + ": " + headers[key]);
    }
  } else {
    if (title) flags.push(":meta-title=" + title);
    if (start) flags.push(":start-time=" + start);
    if (subtitle) flags.push(":input-slave=" + subtitle);
    if (headers.referer) flags.push(":http-referrer=" + headers.referer);
    if (headers["user-agent"]) flags.push(":http-user-agent=" + headers["user-agent"]);
    return [url, ...flags];
  }
  return [...flags, "--", url];
}

export function buildWindowedMpvArguments(meta: ExternalPlayerMediaMeta) {
  return ["--force-window=immediate", "--idle=yes", ...buildPlayerArguments("mpv", meta)];
}

export function buildPlayerCommandLine(player: "mpv" | "vlc", meta: ExternalPlayerMediaMeta) {
  const args = buildPlayerArguments(player, meta);
  if (!args.length) return "";
  const windows = getClientOS() === "windows";
  const quote = (value: string) => "'" + value.replaceAll("'", windows ? "''" : "'\\''") + "'";
  let executable: string = player;
  if (windows) {
    const relative = player === "mpv" ? "mpv\\mpv.exe" : "VideoLAN\\VLC\\vlc.exe";
    executable = "& $(if (Get-Command " + player + ".exe -ErrorAction SilentlyContinue) { (Get-Command " +
      player + ".exe).Source } else { Join-Path $env:ProgramFiles " + quote(relative) + " })";
  } else if (player === "vlc" && getClientOS() === "mac") {
    executable = quote("/Applications/VLC.app/Contents/MacOS/VLC");
  }
  return executable + " " + args.map(quote).join(" ");
}

export function buildMpvCommandLine(meta: ExternalPlayerMediaMeta) {
  return buildPlayerCommandLine("mpv", meta);
}

/**
 * Dispatches playback to the chosen external player with cross-platform protocol handling.
 */
export function launchExternalPlayer(
  playerId: ExternalPlayerId,
  meta: ExternalPlayerMediaMeta
): { success: boolean; message: string; delivery?: "protocol" | "playlist" } {
  const directUrl = extractDirectStreamUrl(meta.url);
  if (!directUrl) {
    return { success: false, message: "No stream URL available" };
  }

  const sanitizedMeta: ExternalPlayerMediaMeta = {
    ...meta,
    url: directUrl,
  };

  const headers = getExternalRequestHeaders(meta.requestHeaders);
  const needsContext = resumeSeconds(meta) > 0 || Boolean(meta.subtitleUrl) || Object.keys(headers).length > 0;
  if (playerId === "chooser") return { success: false, message: "Choose a player or copy a command." };
  if (getClientOS() === "windows" && (playerId === "mpv" || playerId === "vlc")) {
    return {
      success: false,
      message: playerId === "mpv"
        ? "Direct MPV playback needs the Windows local launcher. You can also right-click the stream link and choose Play in MPV."
        : "Direct VLC playback needs the Windows local launcher. Download the playlist and open it in VLC.",
    };
  }
  if (playerId === "mpv" && needsContext) {
    return { success: false, message: "This stream has playback options that the MPV protocol can’t carry. Use the playlist or play in your browser." };
  }
  if (playerId === "vlc" && (getClientOS() !== "mac" || needsContext)) {
    downloadM3UPlaylist(sanitizedMeta);
    return { success: true, delivery: "playlist", message: "VLC playlist downloaded. Open it with VLC, or copy the VLC command for all supported options." };
  }
  if (playerId === "system") {
    downloadM3UPlaylist(sanitizedMeta);
    return { success: true, delivery: "playlist", message: "Playlist downloaded. Open it in your default media player." };
  }

  const targetUrl = buildPlayerProtocolUrl(playerId, sanitizedMeta);
  if (!targetUrl) return { success: false, message: "This source cannot be opened with the selected player." };

  try {
    // Hidden anchor click avoids opening empty about:blank browser tabs
    const a = document.createElement("a");
    a.href = targetUrl;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    const playerName = EXTERNAL_PLAYER_OPTIONS.find((p) => p.id === playerId)?.name || playerId;
    return { success: true, delivery: "protocol", message: `Open request sent to ${playerName}.` };
  } catch {
    // Fallback: window.location.href
    try {
      window.location.href = targetUrl;
      return { success: true, delivery: "protocol", message: `Open request sent to ${playerId}.` };
    } catch {
      return { success: false, message: `Failed to invoke ${playerId}` };
    }
  }
}
