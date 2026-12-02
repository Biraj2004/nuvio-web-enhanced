import { NextRequest, NextResponse } from "next/server";
import { approvedMediaUrl, torBoxDownloadEndpoint } from "@/lib/mediaPolicy";
import { MediaSourceError, resolveStreamSourceWithMeta, resolveTorBoxMedia } from "@/lib/mediaUpstream";

export const runtime = "nodejs";

function isSafeResolvedTorboxUrl(source: URL, cdn: URL | null): cdn is URL {
  if (!cdn || cdn.hostname === "api.torbox.app") return false;
  const accountToken = source.searchParams.get("token");
  return !accountToken || !decodeURIComponent(cdn.href).includes(accountToken);
}

export async function POST(req: NextRequest) {
  const headers = { "Cache-Control": "no-store" };
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json" ||
    Number(req.headers.get("content-length")) > 16_384) {
    return NextResponse.json({ error: "Invalid media request." }, { status: 400, headers });
  }

  let source: URL | null;
  try {
    const body = await req.text();
    if (body.length > 16_384) return NextResponse.json({ error: "Invalid media request." }, { status: 400, headers });
    source = approvedMediaUrl(JSON.parse(body)?.url);
  } catch {
    return NextResponse.json({ error: "Invalid media request." }, { status: 400, headers });
  }
  if (!source || !torBoxDownloadEndpoint(source)) {
    return NextResponse.json({ error: "Invalid media request." }, { status: 400, headers });
  }

  try {
    const cdn = await resolveTorBoxMedia(source, req.signal, false) ?? await resolveTorBoxMedia(source, req.signal, true);
    if (isSafeResolvedTorboxUrl(source, cdn)) {
      return NextResponse.json({ url: cdn.href }, { headers });
    }
  } catch {
    // Provider errors can contain request URLs, so return a fixed message.
  }
  return NextResponse.json({ error: "TorBox did not provide a playable link." }, { status: 502, headers });
}

export async function GET(req: NextRequest) {
  const headers = { "Cache-Control": "no-store" };
  const source = req.nextUrl.searchParams.get("url");
  if (!source) return NextResponse.json({ error: "Missing url parameter." }, { status: 400, headers });
  try {
    const { url: resolved, sensitiveToken } = await resolveStreamSourceWithMeta(source, req.signal);
    if (sensitiveToken) {
      // Upstream TorBox CDN URL embedded the account token; keep it strictly server-side behind /api/streamProxy.
      return NextResponse.json({ url: null, relayRequired: true }, { headers });
    }
    return NextResponse.json({ url: resolved.href }, { headers });
  } catch (error) {
    return NextResponse.json({ error: "Media source could not be resolved." }, {
      status: error instanceof MediaSourceError ? error.status : 502,
      headers,
    });
  }
}
