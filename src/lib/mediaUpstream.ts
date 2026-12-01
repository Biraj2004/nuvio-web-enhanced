import axios from "axios";
import { Agent } from "node:https";
import type { Readable } from "node:stream";
import { approvedMediaUrl, lookupMediaAddress, mediaRequestHeaders, mediaSizeFromContentRange, torBoxDownloadEndpoint, torBoxLinkRequest } from "./mediaPolicy";

const agent = new Agent({ lookup: lookupMediaAddress, minVersion: "TLSv1.2" });

export class MediaSourceError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function requestMedia(
  source: string,
  method: "GET" | "HEAD",
  options: { headers?: unknown; range?: string | null; signal?: AbortSignal } = {},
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
    const response = await axios.request<Readable>({
      url: url.href,
      method,
      headers,
      signal: options.signal,
      httpsAgent: agent,
      proxy: false,
      maxRedirects: 0,
      timeout: 10_000,
      validateStatus: () => true,
      responseType: "stream",
    });
    const location = response.headers.location;
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) return { url, response };
    response.data.destroy();
    url = approvedMediaUrl(new URL(location, url).href);
    if (!url) throw new MediaSourceError("Media redirected to a host outside the relay configuration.", 403);
  }
  throw new MediaSourceError("Too many media redirects.", 502);
}

export async function resolveTorBoxMedia(url: URL, signal?: AbortSignal) {
  const link = await requestMedia(torBoxLinkRequest(url).href, "GET", { signal });
  const response = link.response;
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
