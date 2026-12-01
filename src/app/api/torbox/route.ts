import { NextRequest, NextResponse } from "next/server";
import { resolveTorboxUrl } from "@/lib/torboxPolicy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const path = req.nextUrl.searchParams.get("p");
  if (!path) {
    return NextResponse.json({ success: false, detail: "Missing path parameter 'p'" }, { status: 400 });
  }

  const apiKey = req.headers.get("x-torbox-key");
  if (!apiKey) {
    return NextResponse.json({ success: false, detail: "Missing x-torbox-key header" }, { status: 401 });
  }

  const targetUrl = resolveTorboxUrl(path, apiKey);
  if (!targetUrl) {
    return NextResponse.json({ success: false, detail: "Invalid TorBox API path" }, { status: 400 });
  }

  try {
    const response = await fetch(targetUrl, {
      method: "GET",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });

    const data = await response.json().catch(() => null);

    return NextResponse.json(data || { success: true }, {
      status: response.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "TorBox request failed";
    console.error("Torbox proxy error:", error);
    return NextResponse.json({ success: false, detail: message }, { status: 500 });
  }
}
