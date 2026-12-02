import { NextRequest, NextResponse } from "next/server";
import { approvedMediaUrl, torBoxDownloadEndpoint } from "@/lib/mediaPolicy";
import { MediaSourceError, resolveStreamSourceWithMeta, resolveTorBoxMedia } from "@/lib/mediaUpstream";
import { createRelayKey, relayCookieName, relayCookiePath, relayTicketLifetime, sealRelaySource } from "@/lib/relayTicket";
import { readBoundedJson } from "@/lib/compatibilityUpstream";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
let activeResolutions = 0;

function isSafeResolvedTorboxUrl(source: URL, cdn: URL | null): cdn is URL {
  if (!cdn || cdn.hostname === "api.torbox.app") return false;
  const accountToken = source.searchParams.get("token");
  return !accountToken || !decodeURIComponent(cdn.href).includes(accountToken);
}

export async function POST(req: NextRequest) {
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json" ||
    Number(req.headers.get("content-length")) > 16_384) {
    return NextResponse.json({ error: "Invalid media request." }, { status: 400, headers });
  }

  let input: { url?: unknown; playback?: boolean };
  try {
    input = await readBoundedJson(req, 16_384) as typeof input;
  } catch {
    return NextResponse.json({ error: "Invalid media request." }, { status: 400, headers });
  }
  if (input?.playback === true && typeof input.url === "string") return resolve(req, input.url, "playback");
  const source = approvedMediaUrl(input?.url);
  if (!source || !torBoxDownloadEndpoint(source)) {
    return NextResponse.json({ error: "Invalid media request." }, { status: 400, headers });
  }

  return resolve(req, source.href, "external");
}

export async function GET(req: NextRequest) {
  const source = req.nextUrl.searchParams.get("url");
  if (!source) return NextResponse.json({ error: "Missing url parameter." }, { status: 400, headers });
  const direct = approvedMediaUrl(source);
  if (direct && torBoxDownloadEndpoint(direct)) {
    return NextResponse.json({ error: "Use POST for provider tickets." }, { status: 400, headers });
  }
  return resolve(req, source, "legacy");
}

async function resolve(req: NextRequest, source: string, mode: "playback" | "external" | "legacy") {
  if (activeResolutions >= 32) return NextResponse.json({ error: "Media resolver is busy. Retry shortly." }, {
    status: 429, headers: { ...headers, "Retry-After": "2" },
  });
  activeResolutions++;
  try {
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(20_000)]);
    if (mode === "external") {
      const ticket = new URL(source);
      const cdn = await resolveTorBoxMedia(ticket, signal, false) ?? await resolveTorBoxMedia(ticket, signal, true);
      if (isSafeResolvedTorboxUrl(ticket, cdn)) return NextResponse.json({ url: cdn.href }, { headers });
      return NextResponse.json({ error: "TorBox did not provide a playable link." }, { status: 502, headers });
    }
    const { url: resolved, sensitiveToken } = await resolveStreamSourceWithMeta(source, signal);
    if (sensitiveToken) {
      if (mode !== "playback" || !approvedMediaUrl(resolved.href)) {
        return NextResponse.json({ error: "Use POST for provider tickets." }, { status: 400, headers });
      }
      const { id, key } = createRelayKey();
      const params = new URLSearchParams({ id, ticket: sealRelaySource(resolved.href, key) });
      const response = NextResponse.json({ url: null, relayUrl: `${relayCookiePath}?${params}` }, { headers });
      response.cookies.set(relayCookieName(id)!, key, {
        httpOnly: true, secure: req.nextUrl.protocol === "https:", sameSite: "strict",
        path: relayCookiePath, maxAge: relayTicketLifetime,
      });
      return response;
    }
    return NextResponse.json({ url: resolved.href }, { headers });
  } catch (error) {
    return NextResponse.json({ error: "Media source could not be resolved." }, {
      status: error instanceof MediaSourceError ? error.status : 502,
      headers,
    });
  } finally {
    activeResolutions--;
  }
}
