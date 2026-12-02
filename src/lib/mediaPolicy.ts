import { lookup } from "node:dns";
import { BlockList, isIP } from "node:net";
import type { LookupFunction } from "node:net";

const publicV6 = new BlockList();
publicV6.addSubnet("2000::", 3, "ipv6");
const restricted = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) restricted.addSubnet(address, prefix);
for (const [address, prefix] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16]] as const) {
  restricted.addSubnet(address, prefix, "ipv6");
}

export function isPublicMediaAddress(address: string) {
  const version = isIP(address);
  if (version === 4) return !restricted.check(address);
  return version === 6 && publicV6.check(address, "ipv6") && !restricted.check(address, "ipv6");
}

const providerHosts = [
  "torbox.app", "tb-cdn.cx", "tb-cdn.io", "tb-cdn.pw", "tb-cdn.sh", "tb-cdn.st", "tb-cdn.to", "tb-cdn.earth",
  "real-debrid.com", "real-debrid.net", "rdeb.io", "alldebrid.com", "debrid-link.com", "debrid-link.fr",
  "premiumize.me", "energycdn.com", "offcloud.com", "put.io", "easynews.com",
];
const configuredHosts = (process.env.NUVIO_MEDIA_HOSTS ?? "").split(",").map((host) => host.trim().toLowerCase()).filter(Boolean);

export function approvedMediaUrl(value: unknown, hosts = [...providerHosts, ...configuredHosts]) {
  if (typeof value !== "string" || value.length > 8192) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.port || url.username || url.password ||
      isIP(url.hostname.replace(/^\[|\]$/g, "")) ||
      !hosts.some((host) => url.hostname === host || url.hostname.endsWith("." + host))) return null;
    return url;
  } catch {
    return null;
  }
}

/**
 * Validate a public HTTP(S) URL for SSRF-safe server-side stream redirect unwrapping.
 * Rejects loopback, private host suffixes, IP literals, embedded credentials, and custom ports.
 */
export function resolvableSourceUrl(value: unknown, { allowHttp = false } = {}) {
  if (typeof value !== "string" || value.length > 8192) return null;
  try {
    const url = new URL(value);
    const protocolAllowed = url.protocol === "https:" || (allowHttp && url.protocol === "http:");
    const hostname = url.hostname.toLowerCase();
    if (!protocolAllowed || url.port || url.username || url.password || !hostname ||
      isIP(hostname.replace(/^\[|\]$/g, "")) ||
      hostname === "localhost" || hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") || hostname.endsWith(".internal")) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

export function torBoxDownloadEndpoint(url: URL) {
  return url.protocol === "https:" && url.hostname === "api.torbox.app" &&
    /^\/v1\/api\/(webdl|torrents|usenet)\/requestdl$/.test(url.pathname);
}

export function torBoxLinkRequest(url: URL) {
  const request = new URL(url.href);
  if (request.pathname.includes("/webdl/") && !request.searchParams.has("web_id")) {
    const legacyId = request.searchParams.get("webdl_id");
    if (legacyId) request.searchParams.set("web_id", legacyId);
  }
  request.searchParams.delete("webdl_id");
  request.searchParams.set("redirect", "false");
  return request;
}

export function mediaSizeFromContentRange(value: unknown) {
  if (typeof value !== "string") return null;
  return /^bytes \d+-\d+\/(\d+)$/.exec(value)?.[1] ?? null;
}

const relayMimeTypes = new Set([
  "image/jpeg", "image/png", "image/gif", "image/webp", "image/avif", "image/bmp", "image/x-icon",
  "application/octet-stream", "application/mp4", "application/x-matroska", "application/dash+xml",
  "application/x-subrip", "application/ttml+xml", "binary/octet-stream", "text/vtt",
]);

export function isRelayMediaType(contentType: string) {
  const mime = contentType.split(";", 1)[0].trim().toLowerCase();
  return /^(?:video|audio)\/[a-z0-9!#$&^_.+-]+$/.test(mime) || relayMimeTypes.has(mime);
}

export const lookupMediaAddress: LookupFunction = (host, options, callback) => {
  lookup(host, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 0);
    if (!addresses.length || !addresses.every(({ address }) => isPublicMediaAddress(address))) {
      return callback(new Error("Media host is unavailable"), "", 0);
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

export function mediaRequestHeaders(input: unknown) {
  const safe: Record<string, string> = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return safe;
  for (const [key, value] of Object.entries(input)) {
    const name = key.toLowerCase();
    if (name === "origin" && typeof value === "string" && /^https?:\/\/[a-z\d.-]+(?::\d{1,5})?$/i.test(value)) {
      safe.origin = value;
    }
    if (["accept", "accept-language", "referer", "user-agent"].includes(name) &&
      typeof value === "string" && value.length <= 2048 && !/[\r\n]/.test(value)) safe[name] = value;
  }
  return safe;
}
