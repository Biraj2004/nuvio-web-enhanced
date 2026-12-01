import { NextRequest, NextResponse } from "next/server";
import { approvedMediaUrl, torBoxDownloadEndpoint } from "@/lib/mediaPolicy";
import { MediaSourceError, readMediaMetadata, resolveTorBoxMedia } from "@/lib/mediaUpstream";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const source = req.nextUrl.searchParams.get("url");
  if (!source) return NextResponse.json({ error: "Missing url parameter." }, { status: 400 });
  try {
    const requestUrl = approvedMediaUrl(source);
    if (requestUrl && torBoxDownloadEndpoint(requestUrl)) {
      const cdn = await resolveTorBoxMedia(requestUrl, req.signal);
      if (cdn) return NextResponse.json({ url: cdn.href }, { headers: { "Cache-Control": "no-store" } });
    }
    const { url, response } = await readMediaMetadata(source, { signal: req.signal });
    response.data.destroy();
    if (response.status >= 400) {
      return NextResponse.json({ error: "Media provider rejected the source." }, { status: response.status });
    }
    return NextResponse.json({ url: url.href }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: "Media source could not be resolved." }, {
      status: error instanceof MediaSourceError ? error.status : 502,
    });
  }
}
