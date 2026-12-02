import { NextRequest, NextResponse } from "next/server";
import { allowsLocalCompatibilityRequest } from "@/lib/localCompatibility";
import axios, { type Method } from "axios";
import { compatibilityUpstream, readBoundedJson } from "@/lib/compatibilityUpstream";
import { resolvableSourceUrl } from "@/lib/mediaPolicy";

export const runtime = "nodejs";

interface CacheEntry {
  ok: boolean;
  status: number;
  statusText: string;
  url: string;
  headers: Record<string, string>;
  body: string;
  setCookies: string[];
  expiresAt: number;
}

// Memory cache for proxy GET requests
const proxyCache = new Map<string, CacheEntry>();
const MAX_CACHE_ENTRIES = 500;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes TTL

export async function POST(req: NextRequest) {
  if (!allowsLocalCompatibilityRequest(req)) {
    return NextResponse.json({ error: "Local compatibility routes are disabled." }, { status: 403 });
  }
  try {
    const { url, method, headers, body } = await readBoundedJson(req, 1_100_000) as {
      url?: string; method?: string; headers?: Record<string, string>; body?: string;
    };
    const target = resolvableSourceUrl(url, { allowHttp: true });
    if (!target) {
      return NextResponse.json({ error: "Invalid proxy URL" }, { status: 400 });
    }

    const reqMethod = (method || "GET").toUpperCase();

    // Check memory cache for GET requests
    const cacheKey = `${reqMethod}_${url}_${JSON.stringify(headers || {})}`;
    const cacheable = reqMethod === "GET" && !Object.keys(headers || {}).some((name) => /cookie|authorization|token|key/i.test(name));
    if (cacheable) {
      const cached = proxyCache.get(cacheKey);
      const now = Date.now();
      if (cached && cached.expiresAt > now) {
        return NextResponse.json(
          {
            ok: cached.ok,
            status: cached.status,
            statusText: cached.statusText,
            url: cached.url,
            headers: cached.headers,
            body: cached.body,
            setCookies: cached.setCookies,
          },
          {
            status: 200,
            headers: {
              "Cache-Control": "no-store",
              "X-Proxy-Cache": "HIT",
            },
          }
        );
      }
    }

    // Build headers to send mimicking a real browser
    const headersToSend: Record<string, string> = {
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7",
      "accept-language": "en-US,en;q=0.9",
    };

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

    if (headers && typeof headers === "object") {
      Object.entries(headers).forEach(([k, v]) => {
        const key = k.toLowerCase();
        if (forbiddenHeaders.has(key)) {
          return;
        }
        if (key === "referer") {
          const val = String(v);
          if (val.startsWith("http://localhost") || val.startsWith("https://localhost") || val.includes("127.0.0.1")) {
            return;
          }
        }
        headersToSend[key] = v as string;
      });
    }

    // Perform request using axios + custom httpsAgent (Chrome TLS ciphers)
    const response = await axios({
      ...compatibilityUpstream,
      url: target.href,
      method: reqMethod as Method,
      headers: headersToSend,
      data: body || undefined,
      validateStatus: () => true, // Don't throw on error status codes
      responseType: "text",
    });

    const responseBody = response.data || "";

    // Map response headers to a plain object
    const responseHeaders: Record<string, string> = {};
    Object.entries(response.headers).forEach(([key, value]) => {
      if (value !== undefined) {
        responseHeaders[key.toLowerCase()] = Array.isArray(value) ? value.join(", ") : String(value);
      }
    });

    // Capture set-cookie values
    const setCookies: string[] = [];
    const rawCookies = response.headers["set-cookie"];
    if (rawCookies) {
      if (Array.isArray(rawCookies)) {
        setCookies.push(...rawCookies);
      } else {
        setCookies.push(rawCookies);
      }
    }

    const ok = response.status >= 200 && response.status < 300;

    // Store in cache
    if (cacheable && !setCookies.length && responseBody.length < 131_072) {
      if (proxyCache.size >= MAX_CACHE_ENTRIES) {
        const now = Date.now();
        for (const [key, val] of proxyCache.entries()) {
          if (val.expiresAt < now) {
            proxyCache.delete(key);
          }
        }
        if (proxyCache.size >= MAX_CACHE_ENTRIES) {
          const oldestKey = proxyCache.keys().next().value;
          if (oldestKey) proxyCache.delete(oldestKey);
        }
      }

      proxyCache.set(cacheKey, {
        ok,
        status: response.status,
        statusText: response.statusText || "",
        url: target.href,
        headers: responseHeaders,
        body: responseBody,
        setCookies,
        expiresAt: Date.now() + CACHE_TTL_MS,
      });
    }

    return NextResponse.json(
      {
        ok,
        status: response.status,
        statusText: response.statusText || "",
        url: target.href,
        headers: responseHeaders,
        body: responseBody,
        setCookies,
      },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
          "X-Proxy-Cache": "MISS",
        },
      }
    );
  } catch (err: unknown) {
    return NextResponse.json(
      { error: "Failed to proxy request", detail: String(err) },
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
