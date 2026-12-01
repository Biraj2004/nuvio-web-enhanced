import { NextRequest, NextResponse } from "next/server";
import { approvedMediaUrl } from "@/lib/mediaPolicy";
import { MediaSourceError, readMediaMetadata } from "@/lib/mediaUpstream";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  let body: { url?: string; headers?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid media request." }, { status: 400 });
  }
  if (!body?.url) return NextResponse.json({ error: "Missing url." }, { status: 400 });
  if (!approvedMediaUrl(body.url)) return NextResponse.json({ error: "Media host is not configured." }, { status: 403 });

  try {
    const { url, response } = await readMediaMetadata(body.url, { headers: body.headers, signal: req.signal });
    response.data.destroy();
    const contentType = String(response.headers["content-type"] || "");
    const format = url.pathname.toLowerCase();
    const strategy = /mpegurl/i.test(contentType) || format.endsWith(".m3u8")
      ? "hls"
      : /^video\//i.test(contentType) || /\.(mp4|mkv|webm|mov)$/i.test(format) ? "direct" : "proxy";
    return NextResponse.json({ finalUrl: url.href, contentType, strategy, probeStatus: response.status }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return NextResponse.json({ error: "Media source could not be inspected." }, {
      status: error instanceof MediaSourceError ? error.status : 502,
    });
  }
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: { Allow: "POST, OPTIONS" } });
}
