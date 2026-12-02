import { NextRequest, NextResponse } from "next/server";
import { allowsLocalCompatibilityRequest } from "@/lib/localCompatibility";
import axios, { type Method } from "axios";
import { compatibilityUpstream, readBoundedJson } from "@/lib/compatibilityUpstream";
import { resolvableSourceUrl } from "@/lib/mediaPolicy";

export const runtime = "nodejs";

const forbiddenHeaders = new Set([
  "host",
  "connection",
  "origin",
  "content-length",
  "sec-fetch-dest",
  "sec-fetch-mode",
  "sec-fetch-site",
  "sec-fetch-user",
  "sec-ch-ua",
  "sec-ch-ua-mobile",
  "sec-ch-ua-platform",
  "accept-encoding",
]);

interface BulkRequest {
  id: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

interface BulkResponse {
  id: string;
  ok: boolean;
  status: number;
  statusText: string;
  url: string;
  headers: Record<string, string>;
  body: string;
  setCookies: string[];
  error?: string;
}

async function executeOne(req: BulkRequest): Promise<BulkResponse> {
  const { id, url, method = "GET", headers = {}, body } = req;
  const reqMethod = method.toUpperCase();

  const headersToSend: Record<string, string> = {
    "user-agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
    accept:
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
    "accept-language": "en-US,en;q=0.9",
  };

  Object.entries(headers).forEach(([k, v]) => {
    const key = k.toLowerCase();
    if (!forbiddenHeaders.has(key)) {
      headersToSend[key] = v;
    }
  });

  try {
    const target = resolvableSourceUrl(url, { allowHttp: true });
    if (!target) throw new Error("Invalid proxy URL");
    const response = await axios({
      ...compatibilityUpstream,
      url: target.href,
      method: reqMethod as Method,
      headers: headersToSend,
      data: body || undefined,
      validateStatus: () => true,
      responseType: "text",
    });

    const responseHeaders: Record<string, string> = {};
    Object.entries(response.headers).forEach(([k, v]) => {
      if (v !== undefined) {
        responseHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
      }
    });

    const setCookies: string[] = [];
    const rawCookies = response.headers["set-cookie"];
    if (rawCookies) {
      if (Array.isArray(rawCookies)) setCookies.push(...rawCookies);
      else setCookies.push(rawCookies);
    }

    return {
      id,
      ok: response.status >= 200 && response.status < 300,
      status: response.status,
      statusText: response.statusText || "",
      url,
      headers: responseHeaders,
      body: response.data || "",
      setCookies,
    };
  } catch (err: unknown) {
    return {
      id,
      ok: false,
      status: 0,
      statusText: "Network Error",
      url,
      headers: {},
      body: "",
      setCookies: [],
      error: String(err),
    };
  }
}

export async function POST(req: NextRequest) {
  if (!allowsLocalCompatibilityRequest(req)) {
    return NextResponse.json({ error: "Local compatibility routes are disabled." }, { status: 403 });
  }
  try {
    const { requests } = await readBoundedJson(req, 2_097_152) as { requests?: BulkRequest[] };

    if (!Array.isArray(requests) || requests.length === 0 || requests.length > 32) {
      return NextResponse.json({ error: "Missing or empty requests array" }, { status: 400 });
    }

    // Execute all requests in parallel
    const responses = await Promise.all(requests.map((r: BulkRequest) => executeOne(r)));

    return NextResponse.json(
      { responses },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (err: unknown) {
    return NextResponse.json(
      { error: "Bulk proxy failed", detail: String(err) },
      { status: 500 }
    );
  }
}

export async function OPTIONS(req: NextRequest) {
  if (!allowsLocalCompatibilityRequest(req)) {
    return new NextResponse(null, { status: 403 });
  }
  return new NextResponse(null, {
    status: 204,
    headers: {
      "Allow": "POST, OPTIONS",
    },
  });
}
