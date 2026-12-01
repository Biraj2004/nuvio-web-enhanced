import { NextRequest, NextResponse } from "next/server";
import { Readable } from "node:stream";
import { approvedMediaUrl, mediaRequestHeaders } from "@/lib/mediaPolicy";
import { MediaSourceError, readMediaMetadata, requestMedia } from "@/lib/mediaUpstream";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const enabled = !["false", "0", "no", "off"].includes((process.env.NEXT_PUBLIC_STREAM_PROXY || "true").toLowerCase());
const playlistLimit = 2 * 1024 * 1024;
const mediaLimit = 8 * 1024 * 1024 * 1024;

function proxyUrl(resource: string, base: URL, customHeaders: Record<string, string>) {
  const target = approvedMediaUrl(new URL(resource, base).href);
  if (!target) throw new MediaSourceError("Playlist references an unapproved host.", 403);
  const params = new URLSearchParams({ url: target.href });
  if (Object.keys(customHeaders).length) params.set("headers", JSON.stringify(customHeaders));
  return "/api/streamProxy?" + params.toString();
}

async function* boundedBody(stream: Readable, limit: number) {
  let total = 0;
  for await (const chunk of stream) {
    total += chunk.length;
    if (total > limit) {
      stream.destroy();
      throw new MediaSourceError("Media response exceeded the relay limit.", 413);
    }
    yield chunk as Buffer;
  }
}

function rewritePlaylist(text: string, url: URL, customHeaders: Record<string, string>) {
  return text.split(/\r?\n/).map((line) => {
    const value = line.trim();
    if (!value) return line;
    if (!value.startsWith("#")) return proxyUrl(value, url, customHeaders);
    return line.replace(/URI="([^"]+)"/g, (_, uri: string) => "URI=\"" + proxyUrl(uri, url, customHeaders) + "\"");
  }).join("\n");
}

async function relay(req: NextRequest, method: "HEAD" | "GET") {
  if (!enabled) return new NextResponse("Stream proxy is disabled.", { status: 403 });
  const source = req.nextUrl.searchParams.get("url");
  if (!source) return new NextResponse("Missing url parameter.", { status: 400 });
  const encodedHeaders = req.nextUrl.searchParams.get("headers");
  let customHeaders: Record<string, string> = {};
  try {
    if (encodedHeaders && encodedHeaders.length <= 4096) customHeaders = mediaRequestHeaders(JSON.parse(encodedHeaders));
  } catch {
    return new NextResponse("Invalid media headers.", { status: 400 });
  }

  try {
    const options = {
      headers: customHeaders, range: req.headers.get("range"), signal: req.signal,
    };
    const { url, response } = method === "HEAD"
      ? await readMediaMetadata(source, options)
      : await requestMedia(source, "GET", options);
    const headers = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    const contentType = String(response.headers["content-type"] || "application/octet-stream").toLowerCase();
    const isPlaylist = contentType.includes("mpegurl") || url.pathname.toLowerCase().endsWith(".m3u8");
    if (response.status < 200 || response.status >= 300) {
      response.data.destroy();
      if (response.headers["content-range"]) headers.set("Content-Range", response.headers["content-range"]);
      return new NextResponse(null, { status: response.status, headers });
    }

    if (!isPlaylist && !/^(video\/|audio\/|image\/|application\/(octet-stream|mp4|dash\+xml|x-subrip|ttml\+xml)|text\/vtt)/.test(contentType)) {
      response.data.destroy();
      return new NextResponse("Unsupported upstream media type.", { status: 415, headers });
    }

    const limit = isPlaylist ? playlistLimit : mediaLimit;
    if (Number(response.headers["content-length"]) > limit) {
      response.data.destroy();
      return new NextResponse(null, { status: 413, headers });
    }
    headers.set("Content-Type", isPlaylist ? "application/vnd.apple.mpegurl" : contentType);
    if (!isPlaylist) {
      for (const name of ["content-length", "content-range", "accept-ranges", "last-modified", "etag"]) {
        const value = response.headers[name];
        if (value != null) headers.set(name, String(value));
      }
      if (response.headers["content-disposition"]) {
        headers.set("Content-Disposition", String(response.headers["content-disposition"]));
      }
    }
    if (method === "HEAD" || response.status === 204 || response.status === 205) {
      response.data.destroy();
      return new NextResponse(null, { status: response.status, headers });
    }
    if (isPlaylist) {
      const chunks: Buffer[] = [];
      for await (const chunk of boundedBody(response.data, limit)) chunks.push(chunk);
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text.trimStart().startsWith("#EXTM3U")) return new NextResponse(null, { status: 415, headers });
      return new NextResponse(rewritePlaylist(text, url, customHeaders), { headers });
    }

    return new NextResponse(Readable.toWeb(Readable.from(boundedBody(response.data, limit))) as ReadableStream, {
      status: response.status, headers,
    });
  } catch (error) {
    if (req.signal.aborted) return new NextResponse(null, { status: 499 });
    const status = error instanceof MediaSourceError ? error.status : 502;
    const message = error instanceof MediaSourceError ? error.message : "Media provider request failed.";
    return new NextResponse(message, { status });
  }
}

export function GET(req: NextRequest) { return relay(req, "GET"); }
export function HEAD(req: NextRequest) { return relay(req, "HEAD"); }
export function OPTIONS() {
  return new NextResponse(null, { status: enabled ? 204 : 403, headers: { Allow: "GET, HEAD, OPTIONS" } });
}
