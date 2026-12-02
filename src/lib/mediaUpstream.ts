import axios from "axios";
import { createHash } from "node:crypto";
import { Agent as HttpAgent } from "node:http";
import { Agent as HttpsAgent } from "node:https";
import type { Readable } from "node:stream";
import { approvedMediaUrl, lookupMediaAddress, mediaRequestHeaders, mediaSizeFromContentRange, resolvableSourceUrl, torBoxDownloadEndpoint, torBoxLinkRequest } from "./mediaPolicy";

const httpAgent = new HttpAgent({ lookup: lookupMediaAddress });
const agent = new HttpsAgent({ lookup: lookupMediaAddress, minVersion: "TLSv1.2" });

export class MediaSourceError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function performPublicRequest(
  url: URL,
  method: "GET" | "HEAD",
  headers: Record<string, string>,
  signal?: AbortSignal,
) {
  return axios.request<Readable>({
    url: url.href,
    method,
    headers,
    signal,
    httpAgent,
    httpsAgent: agent,
    proxy: false,
    maxRedirects: 0,
    timeout: 10_000,
    validateStatus: () => true,
    responseType: "stream",
  });
}

export async function requestMedia(
  source: string,
  method: "GET" | "HEAD",
  options: { headers?: unknown; range?: string | null; signal?: AbortSignal; followRedirects?: boolean } = {},
) {
  let url = approvedMediaUrl(source);
  if (!url) throw new MediaSourceError("Media host is not configured for relay.", 403);

  for (let hop = 0; hop <= 5; hop++) {
    const headers = {
      accept: "*/*",
      ...mediaRequestHeaders(options.headers),
      "accept-encoding": "identity",
      ...(options.range && /^bytes=(?:\d+-\d*|-\d+)$/.test(options.range) ? { range: options.range } : {}),
    };
    const response = await performPublicRequest(url, method, headers, options.signal);
    const location = response.headers.location;
    if (options.followRedirects === false || ![301, 302, 303, 307, 308].includes(response.status) || !location) return { url, response };
    response.data.destroy();
    url = approvedMediaUrl(new URL(location, url).href);
    if (!url) throw new MediaSourceError("Media redirected to a host outside the relay configuration.", 403);
  }
  throw new MediaSourceError("Too many media redirects.", 502);
}

export async function resolveTorBoxMedia(url: URL, signal?: AbortSignal, redirect?: boolean) {
  const ticket = torBoxLinkRequest(url);
  if (redirect) ticket.searchParams.set("redirect", "true");
  const link = await requestMedia(ticket.href, "GET", { signal, followRedirects: redirect === undefined });
  const response = link.response;
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    response.data.destroy();
    const location = response.headers.location;
    if (typeof location !== "string") return null;
    const target = approvedMediaUrl(new URL(location, link.url).href);
    return target && target.hostname !== url.hostname ? target : null;
  }
  if (response.status >= 400) {
    response.data.destroy();
    return null;
  }
  if (link.url.hostname !== url.hostname) {
    response.data.destroy();
    return link.url;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response.data) {
    size += chunk.length;
    if (size > 64 * 1024) {
      response.data.destroy();
      throw new MediaSourceError("Invalid TorBox download response.", 502);
    }
    chunks.push(chunk);
  }
  const result: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const data = result && typeof result === "object" && "data" in result ? result.data : null;
  const target = approvedMediaUrl(data);
  return target && !torBoxDownloadEndpoint(target) ? target : null;
}

export async function readMediaMetadata(
  source: string,
  options: { headers?: unknown; signal?: AbortSignal } = {},
) {
  const target = approvedMediaUrl(source);
  if (!target) throw new MediaSourceError("Media host is not configured for relay.", 403);
  if (!torBoxDownloadEndpoint(target)) {
    const head = await requestMedia(source, "HEAD", options);
    if (head.response.status < 400 && (head.response.headers["content-length"] ||
        /mpegurl/i.test(String(head.response.headers["content-type"] ?? "")))) return head;
    if (head.response.status === 404 || head.response.status === 410) return head;
    head.response.data.destroy();
  }

  // Download ticket endpoints are GET APIs. A byte probe recovers their metadata
  // without reading the video body and also handles CDNs that reject HEAD.
  const ranged = await requestMedia(source, "GET", { ...options, range: "bytes=0-0" });
  const { response } = ranged;
  response.data.destroy();
  if (response.status === 206) {
    const total = mediaSizeFromContentRange(response.headers["content-range"]);
    delete response.headers["content-range"];
    if (total) response.headers["content-length"] = total;
    else delete response.headers["content-length"];
    response.status = 200;
  }
  return ranged;
}

const STREAM_REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SAFE_DIRECT_CDN_MIME = /^(video\/|audio\/|application\/(?:octet-stream|x-mpegurl|vnd\.apple\.mpegurl|dash\+xml|mp4|x-matroska)|binary\/octet-stream|text\/vtt)/i;
const RELAY_CACHE_TTL_MS = 5 * 60_000;
const RELAY_CACHE_MAX = 200;
const relayTargetCache = new Map<string, { target: URL; expiresAt: number }>();

function relayCacheKey(source: string) {
  return createHash("sha256").update(source).digest("hex");
}

function getCachedRelayTarget(source: string): URL | null {
  const key = relayCacheKey(source);
  const entry = relayTargetCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    relayTargetCache.delete(key);
    return null;
  }
  return entry.target;
}

function setCachedRelayTarget(source: string, target: URL) {
  const key = relayCacheKey(source);
  if (relayTargetCache.size >= RELAY_CACHE_MAX) {
    const oldest = relayTargetCache.keys().next().value;
    if (oldest) relayTargetCache.delete(oldest);
  }
  relayTargetCache.set(key, { target, expiresAt: Date.now() + RELAY_CACHE_TTL_MS });
}

export function invalidateRelayTarget(source: string) {
  relayTargetCache.delete(relayCacheKey(source));
}

/**
 * Unwrap multi-hop stream addon redirects (including TorBox playback tickets)
 * to a direct HTTPS CDN URL without trusting private/loopback DNS targets.
 * Reports `sensitiveToken: true` when the resolved CDN URL still embeds an account token.
 */
export async function resolveStreamSourceWithMeta(
  source: string,
  signal?: AbortSignal,
): Promise<{ url: URL; sensitiveToken: boolean }> {
  let url = resolvableSourceUrl(source, { allowHttp: true });
  if (!url) throw new MediaSourceError("Media source URL is invalid.", 400);

  for (let hop = 0; hop <= 8; hop++) {
    if (torBoxDownloadEndpoint(url)) {
      const cdn = await resolveTorBoxMedia(url, signal, false) ?? await resolveTorBoxMedia(url, signal, true);
      if (cdn && cdn.hostname !== "api.torbox.app") {
        const accountToken = url.searchParams.get("token");
        const sensitiveToken = Boolean(accountToken && decodeURIComponent(cdn.href).includes(accountToken));
        return { url: cdn, sensitiveToken };
      }
      throw new MediaSourceError("TorBox did not provide a playable link.", 502);
    }

    const baseHeaders = { accept: "*/*", "accept-encoding": "identity" };
    let response = await performPublicRequest(url, "HEAD", baseHeaders, signal);
    if (!STREAM_REDIRECT_STATUSES.has(response.status) &&
      (response.status === 400 || response.status === 403 || response.status === 405 || response.status === 501)) {
      response.data.destroy();
      response = await performPublicRequest(url, "GET", { ...baseHeaders, range: "bytes=0-0" }, signal);
    }

    const location = response.headers.location;
    if (STREAM_REDIRECT_STATUSES.has(response.status) && typeof location === "string" && location) {
      response.data.destroy();
      const next = new URL(location, url);
      const validated = resolvableSourceUrl(next.href, { allowHttp: false });
      if (!validated) {
        throw new MediaSourceError("Stream redirected to an unsafe or non-HTTPS target.", 403);
      }
      url = validated;
      continue;
    }

    const contentType = String(response.headers["content-type"] || "");
    const status = response.status;
    response.data.destroy();

    if (url.protocol !== "https:") {
      throw new MediaSourceError("Stream did not redirect to a secure HTTPS source.", 403);
    }
    if (status >= 400) {
      throw new MediaSourceError("Media provider rejected the source.", status);
    }
    if (!approvedMediaUrl(url.href) && contentType && !SAFE_DIRECT_CDN_MIME.test(contentType)) {
      throw new MediaSourceError("Unsupported media content type.", 415);
    }
    return { url, sensitiveToken: false };
  }

  throw new MediaSourceError("Too many stream redirects.", 502);
}

export async function resolveStreamSource(source: string, signal?: AbortSignal): Promise<URL> {
  const { url } = await resolveStreamSourceWithMeta(source, signal);
  return url;
}

/**
 * Resolve and validate an approved CDN relay target for /api/streamProxy,
 * caching unwrapped addon redirects in server memory by URL hash so byte-range
 * requests stream directly without leaking tokens to the browser.
 */
export async function resolveRelayTarget(source: string, signal?: AbortSignal): Promise<URL> {
  const direct = approvedMediaUrl(source);
  if (direct && !torBoxDownloadEndpoint(direct)) return direct;

  const cached = getCachedRelayTarget(source);
  if (cached) return cached;

  const { url } = await resolveStreamSourceWithMeta(source, signal);
  const approved = approvedMediaUrl(url.href);
  if (!approved) {
    throw new MediaSourceError("Media host is not configured for relay.", 403);
  }
  setCachedRelayTarget(source, approved);
  return approved;
}
