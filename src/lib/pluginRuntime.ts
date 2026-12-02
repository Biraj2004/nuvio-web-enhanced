import type { SubtitleItem } from "./addonService";
import type { ScraperSettingField } from "./plugins";

export interface PluginStreamResult {
  name?: string;
  title?: string;
  url?: string;
  infoHash?: string;
  quality?: string;
  size?: string;
  language?: string;
  seeders?: number;
  provider?: string;
  headers?: Record<string, string>;
  subtitles?: SubtitleItem[];
}

interface CheerioMapResult<T = unknown> {
  length: number;
  get(idx?: number): T | T[];
  toArray(): T[];
}

interface CheerioWrapper {
  length: number;
  [index: number]: Element;
  each(callback: (idx: number, el: CheerioWrapper) => void): CheerioWrapper;
  find(selector: string): CheerioWrapper;
  text(): string;
  html(): string;
  attr(name: string): string | undefined;
  first(): CheerioWrapper;
  last(): CheerioWrapper;
  next(): CheerioWrapper;
  prev(): CheerioWrapper;
  eq(index: number): CheerioWrapper;
  get(index?: number): Element | Element[];
  children(sel?: string): CheerioWrapper;
  parent(): CheerioWrapper;
  map<T>(callback: (idx: number, el: CheerioWrapper) => T): CheerioMapResult<T>;
  filter(selectorOrCallback: string | ((idx: number, el: CheerioWrapper) => boolean)): CheerioWrapper;
  toArray(): CheerioWrapper[];
}

interface CheerioSelector {
  (selector: string | Element | CheerioWrapper, context?: Element | CheerioWrapper): CheerioWrapper;
  html(el?: Element | CheerioWrapper): string;
}

// Memory cache for scraper JS codes to avoid fetching multiple times
const scraperCodeCache: Record<string, string> = {};

// Helper to load/poly-fill cheerio in browser using DOMParser
const cheerioPolyfill = {
  load: function (htmlString: string) {
    let doc: Document;
    if (typeof window !== "undefined") {
      const parser = new DOMParser();
      doc = parser.parseFromString(htmlString || "", "text/html");
    } else {
      // Server-side fallback (if ever run on server)
      doc = {} as Document;
    }

    function wrapElements(elements: Element[]): CheerioWrapper {
      const wrapper: CheerioWrapper = {
        length: elements.length,
        each: function (callback: (idx: number, el: CheerioWrapper) => void) {
          for (let i = 0; i < elements.length; i++) {
            const elWrapper = wrapElements([elements[i]]);
            callback.call(elWrapper, i, elWrapper);
          }
          return wrapper;
        },
        find: function (selector: string) {
          const found: Element[] = [];
          for (let i = 0; i < elements.length; i++) {
            const children = elements[i].querySelectorAll(selector);
            children.forEach((el) => found.push(el));
          }
          return wrapElements(found);
        },
        text: function () {
          return elements.map((el) => el.textContent || "").join("");
        },
        html: function () {
          if (elements.length === 0) return "";
          return elements[0].innerHTML || "";
        },
        attr: function (name: string) {
          if (elements.length === 0) return undefined;
          const val = elements[0].getAttribute(name);
          return val === null ? undefined : val;
        },
        first: function () {
          return wrapElements(elements.length > 0 ? [elements[0]] : []);
        },
        last: function () {
          return wrapElements(elements.length > 0 ? [elements[elements.length - 1]] : []);
        },
        next: function () {
          const nextEls = elements.map((el) => el.nextElementSibling).filter(Boolean) as Element[];
          return wrapElements(nextEls);
        },
        prev: function () {
          const prevEls = elements.map((el) => el.previousElementSibling).filter(Boolean) as Element[];
          return wrapElements(prevEls);
        },
        eq: function (index: number) {
          if (index >= 0 && index < elements.length) return wrapElements([elements[index]]);
          return wrapElements([]);
        },
        get: function (index?: number) {
          if (typeof index === "number") {
            return elements[index];
          }
          return elements;
        },
        children: function (sel?: string) {
          const children: Element[] = [];
          for (let i = 0; i < elements.length; i++) {
            const elChildren = Array.from(elements[i].children);
            elChildren.forEach((child) => {
              if (!sel || child.matches(sel)) {
                children.push(child);
              }
            });
          }
          return wrapElements(children);
        },
        parent: function () {
          const parents = elements.map((el) => el.parentElement).filter(Boolean) as Element[];
          return wrapElements(Array.from(new Set(parents)));
        },
        map: function <T>(callback: (idx: number, el: CheerioWrapper) => T): CheerioMapResult<T> {
          const results: T[] = [];
          for (let i = 0; i < elements.length; i++) {
            const elWrapper = wrapElements([elements[i]]);
            const res = callback.call(elWrapper, i, elWrapper);
            if (res !== undefined && res !== null) results.push(res);
          }
          return {
            length: results.length,
            get: function (idx?: number) { return typeof idx === "number" ? results[idx] : results; },
            toArray: function () { return results; },
          };
        },
        filter: function (selectorOrCallback: string | ((idx: number, el: CheerioWrapper) => boolean)) {
          if (typeof selectorOrCallback === "function") {
            const filtered: Element[] = [];
            for (let i = 0; i < elements.length; i++) {
              const elWrapper = wrapElements([elements[i]]);
              if (selectorOrCallback.call(elWrapper, i, elWrapper)) {
                filtered.push(elements[i]);
              }
            }
            return wrapElements(filtered);
          } else if (typeof selectorOrCallback === "string") {
            const filtered = elements.filter((el) => el.matches && el.matches(selectorOrCallback));
            return wrapElements(filtered);
          }
          return wrapper;
        },
        toArray: function () {
          return elements.map((el) => wrapElements([el]));
        },
      };

      // Expose numerical indices directly on the wrapper object
      for (let i = 0; i < elements.length; i++) {
        wrapper[i] = elements[i];
      }

      return wrapper;
    }

    const $impl = function (selector: string | Element | CheerioWrapper, context?: Element | CheerioWrapper) {
      if (selector && typeof selector !== "string") {
        if ("length" in selector && (selector[0] instanceof Element || "each" in selector)) {
          return selector as CheerioWrapper;
        }
        if (selector instanceof Element) {
          return wrapElements([selector]);
        }
      }
      const css = typeof selector === "string" ? selector : "";
      if (context) {
        const contextEl = context instanceof Element ? context : (context[0] || doc.body);
        const els = Array.from(contextEl.querySelectorAll(css));
        return wrapElements(els);
      }
      const els = Array.from(doc.querySelectorAll(css));
      return wrapElements(els);
    };

    const $ = $impl as CheerioSelector;
    $.html = function (el?: Element | CheerioWrapper) {
      if (el) {
        const element = el instanceof Element ? el : el[0];
        return element ? element.outerHTML : "";
      }
      return doc.documentElement.outerHTML;
    };

    return $;
  },
};

interface Cookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: number;
}

function getDomainFromUrl(urlStr: string): string {
  try {
    const url = new URL(urlStr);
    return url.hostname.replace(/^\./, "");
  } catch {
    return "";
  }
}

function parseSetCookie(cookieStr: string, defaultDomain: string): Cookie | null {
  const parts = cookieStr.split(";").map((p) => p.trim());
  if (parts.length === 0 || !parts[0]) return null;

  const keyValue = parts[0].split("=");
  if (keyValue.length < 2) return null;
  const name = keyValue[0].trim();
  const value = keyValue.slice(1).join("=").trim();

  let domain = defaultDomain;
  let path = "/";
  let expires: number | undefined;

  for (let i = 1; i < parts.length; i++) {
    const pair = parts[i].split("=");
    const key = pair[0].trim().toLowerCase();
    const val = pair[1] ? pair[1].trim() : "";

    if (key === "domain" && val) {
      domain = val.replace(/^\./, "");
    } else if (key === "path" && val) {
      path = val;
    } else if (key === "max-age" && val) {
      const seconds = parseInt(val, 10);
      if (!isNaN(seconds)) {
        expires = Date.now() + seconds * 1000;
      }
    } else if (key === "expires" && val) {
      const ms = Date.parse(val);
      if (!isNaN(ms)) {
        expires = ms;
      }
    }
  }

  return { name, value, domain, path, expires };
}

function storeCookies(cookieJar: Cookie[], url: string, setCookies: string[]) {
  const defaultDomain = getDomainFromUrl(url);
  if (!defaultDomain) return;

  for (const cookieStr of setCookies) {
    const cookie = parseSetCookie(cookieStr, defaultDomain);
    if (!cookie || (cookie.domain !== defaultDomain && !defaultDomain.endsWith("." + cookie.domain))) continue;

    const index = cookieJar.findIndex(
      (c) => c.name === cookie.name && c.domain === cookie.domain && c.path === cookie.path
    );
    if (index !== -1) {
      cookieJar.splice(index, 1);
    }
    cookieJar.push(cookie);
  }
}

function getCookiesForUrl(cookieJar: Cookie[], urlStr: string): string {
  const domain = getDomainFromUrl(urlStr);
  if (!domain) return "";

  let path = "/";
  try {
    const url = new URL(urlStr);
    path = url.pathname || "/";
  } catch {}

  const now = Date.now();
  const matched = cookieJar.filter((c) => {
    if (c.expires && c.expires < now) return false;
    const domainMatch = domain === c.domain || domain.endsWith("." + c.domain);
    if (!domainMatch) return false;
    return path.startsWith(c.path);
  });

  if (matched.length === 0) return "";
  return matched.map((c) => `${c.name}=${c.value}`).join("; ");
}

// ---------------------------------------------------------------------------
// Micro-batch proxy: collects all fetch calls that arrive within a single JS
// microtask tick and sends them as ONE bulk POST to /api/proxyBulk.
// This reduces 500+ individual /api/proxy calls to a handful of bulk calls.
// ---------------------------------------------------------------------------

interface ProxyBulkItemResponse {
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

interface CustomFetchResponse {
  ok: boolean;
  status: number;
  statusText: string;
  url: string;
  headers: Headers;
  clone(): CustomFetchResponse;
  text(): Promise<string>;
  json(): Promise<unknown>;
}

interface CustomFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

interface PendingRequest {
  id: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string;
  cookies: Cookie[];
  resolve: (value: CustomFetchResponse) => void;
  reject: (reason: unknown) => void;
}

let _batchQueue: PendingRequest[] = [];
let _batchScheduled = false;
let _batchIdCounter = 0;

function buildFetchResponse(parsed: ProxyBulkItemResponse, url: string, cookies: Cookie[]): CustomFetchResponse {
  const responseHeaders = new Headers();
  if (parsed.headers) {
    Object.entries(parsed.headers).forEach(([k, v]) => {
      responseHeaders.append(k, String(v));
    });
  }
  if (parsed.setCookies && Array.isArray(parsed.setCookies)) {
    storeCookies(cookies, parsed.url || url, parsed.setCookies);
  }
  return {
    ok: parsed.ok,
    status: parsed.status,
    statusText: parsed.statusText,
    url: parsed.url || url,
    headers: responseHeaders,
    clone: function () { return this; },
    text: () => Promise.resolve(parsed.body),
    json: () => {
      try { return Promise.resolve(JSON.parse(parsed.body)); }
      catch { return Promise.resolve(null); }
    },
  };
}

async function flushBatch() {
  const requests = _batchQueue;
  _batchQueue = [];
  _batchScheduled = false;

  for (let offset = 0; offset < requests.length; offset += 32) {
    void sendBatch(requests.slice(offset, offset + 32));
  }
}

async function sendBatch(batch: PendingRequest[]) {
  if (batch.length === 0) return;

  try {
    const res = await fetch("/api/proxyBulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requests: batch.map(({ id, url, method, headers, body }) => ({
          id,
          url,
          method,
          headers,
          body,
        })),
      }),
    });

    if (!res.ok) {
      const err = new Error(`Bulk proxy failed: ${res.statusText}`);
      batch.forEach((p) => p.reject(err));
      return;
    }

    const data = (await res.json()) as { responses?: ProxyBulkItemResponse[] };
    const responseMap = new Map<string, ProxyBulkItemResponse>();
    (data.responses || []).forEach((r) => responseMap.set(r.id, r));

    batch.forEach((pending) => {
      const parsed = responseMap.get(pending.id);
      if (!parsed) {
        pending.reject(new Error("No response returned for request " + pending.id));
        return;
      }
      if (parsed.error) {
        pending.reject(new Error(parsed.error));
        return;
      }
      pending.resolve(buildFetchResponse(parsed, pending.url, pending.cookies));
    });
  } catch (err) {
    batch.forEach((p) => p.reject(err));
  }
}

// Polyfilled fetch that coalesces all scraper HTTP requests into bulk proxy calls
const customFetch = (url: string, options: CustomFetchOptions = {}, cookies: Cookie[] = []): Promise<CustomFetchResponse | Response> => {
  const hostname = new URL(url).hostname;
  if (hostname === "api.themoviedb.org" || hostname === "api.trakt.tv") {
    return window.fetch(url, options);
  }

  const method = (options.method || "GET").toUpperCase();
  const incomingHeaders = options.headers || {};

  // Attach cookies from our client-side cookie jar
  const cookieHeader = getCookiesForUrl(cookies, url);
  const headers = { ...incomingHeaders };
  if (cookieHeader) {
    headers["Cookie"] = cookieHeader;
  }

  const body = options.body || "";

  return new Promise((resolve, reject) => {
    const id = String(++_batchIdCounter);
    _batchQueue.push({ id, url, method, headers, body, cookies, resolve, reject });

    if (!_batchScheduled) {
      _batchScheduled = true;
      // Use queueMicrotask so the batch flushes after all synchronous scraper
      // setup is done but before any await resumes — maximising batch size.
      queueMicrotask(flushBatch);
    }
  });
};


// Load the scraper JS code
async function loadScraperCode(url: string): Promise<string | null> {
  if (scraperCodeCache[url]) {
    return scraperCodeCache[url];
  }
  try {
    const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(12_000) });
    if (response.ok) {
      const code = await response.text();
      if (code.length && code.length <= 1_048_576) return (scraperCodeCache[url] = code);
    }
  } catch { /* Try the optional local compatibility proxy. */ }
  try {
    const response = await customFetch(url);
    if (response.ok) {
      const code = await response.text();
      if (code.length && code.length <= 1_048_576) return (scraperCodeCache[url] = code);
    }
  } catch { /* The scraper code is unavailable. */ }
  return null;
}

// In-flight deduplication: concurrent calls with the same params share one Promise.
// Result cache: repeat calls within CACHE_TTL (e.g. StrictMode remounts, multiple modal
// instances for the same content) return the cached result without hitting the server.
const _inFlightScraper = new Map<string, Promise<PluginStreamResult[]>>();
const _scraperResultCache = new Map<string, { results: PluginStreamResult[]; expiresAt: number }>();
const SCRAPER_CACHE_TTL = 30_000; // 30 seconds

export function executeScraper(
  manifestUrl: string,
  filename: string,
  tmdbId: string,
  mediaType: string,
  season?: number,
  episode?: number,
  scraperId?: string,
  settings?: unknown,
  cacheScope?: string,
): Promise<PluginStreamResult[]> {
  const dedupKey = JSON.stringify([cacheScope, scraperId, manifestUrl, tmdbId, mediaType, season, episode, settings]);

  // Return cached result if still fresh
  const cached = _scraperResultCache.get(dedupKey);
  if (cached && cached.expiresAt > Date.now()) {
    return Promise.resolve(cached.results);
  }

  // Return in-flight promise if already running
  const inflight = _inFlightScraper.get(dedupKey);
  if (inflight) return inflight;

  const promise = _executeScraperInner(manifestUrl, filename, tmdbId, mediaType, season, episode, scraperId, settings)
    .then((results) => {
      // Cache the results for SCRAPER_CACHE_TTL so rapid re-calls are free
      _scraperResultCache.set(dedupKey, { results, expiresAt: Date.now() + SCRAPER_CACHE_TTL });
      return results;
    })
    .finally(() => _inFlightScraper.delete(dedupKey));

  _inFlightScraper.set(dedupKey, promise);
  return promise;
}

async function _executeScraperInner(
  manifestUrl: string,
  filename: string,
  tmdbId: string,
  mediaType: string,
  season?: number,
  episode?: number,
  scraperId?: string,
  settings?: unknown
): Promise<PluginStreamResult[]> {
  const baseUrl = manifestUrl.split("?")[0].split("/manifest.json")[0];
  const codeUrl = filename.startsWith("http://") || filename.startsWith("https://")
    ? filename
    : `${baseUrl}/${filename.replace(/^\//, "")}`;

  const code = await loadScraperCode(codeUrl);
  if (!code) {
    throw new Error(`Failed to load code for scraper: ${scraperId || filename}`);
  }

  return (await runIsolatedScraper<PluginStreamResult>("getStreams", code, scraperId, settings, [tmdbId, mediaType, season, episode])) ?? [];
}

function runIsolatedScraper<T>(
  entry: "getStreams" | "getSettingsLayout",
  code: string,
  scraperId?: string,
  settings?: unknown,
  params: unknown[] = [],
): Promise<T[] | null> {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.title = "Scraper runtime";
    frame.sandbox.add("allow-scripts");
    frame.src = "/api/pluginSandbox";
    const channel = new MessageChannel();
    const signal = new AbortController();
    let requests = 0;
    const cookies: Cookie[] = [];
    const finish = (result: T[] | null) => {
      window.clearTimeout(timeout);
      signal.abort();
      channel.port1.close();
      frame.remove();
      resolve(result);
    };
    const timeout = window.setTimeout(() => finish(null), 30_000);
    channel.port1.onmessage = async ({ data }) => {
      if (data?.type === "result") {
        finish(Array.isArray(data.result) ? (data.result as T[]) : null);
        return;
      }
      if (data?.type !== "fetch" || !Number.isSafeInteger(data.id)) return;
      try {
        if (++requests > 512 || typeof data.url !== "string" || data.url.length > 8192 ||
          (data.body != null && (typeof data.body !== "string" || data.body.length > 1_048_576))) {
          throw new Error("Invalid scraper request");
        }
        const url = new URL(data.url);
        if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port ||
          url.origin === location.origin || !/^[a-z][a-z0-9.-]*\.[a-z]{2,}$/i.test(url.hostname) ||
          /(?:^|\.)(?:localhost|local|internal)$/i.test(url.hostname)) throw new Error("Invalid scraper URL");
        const method = typeof data.method === "string" ? data.method.toUpperCase() : "GET";
        if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(method)) throw new Error("Invalid method");
        const headers = Object.fromEntries(new Headers(data.headers));
        const options = { method, headers, body: data.body, signal: signal.signal,
          credentials: "omit", redirect: "error" } as const;
        const response = await customFetch(url.href, options, cookies).catch(() => fetch(url.href, options));
        const body = await response.text();
        if (body.length > 8_388_608) throw new Error("Scraper response exceeded the size limit");
        if (signal.signal.aborted) return;
        channel.port1.postMessage({ id: data.id, response: {
          body, headers: [...response.headers], status: response.status, statusText: response.statusText,
          ok: response.ok, url: response.url,
        } });
      } catch {
        if (!signal.signal.aborted) channel.port1.postMessage({ id: data.id });
      }
    };
    frame.addEventListener("load", () => {
      frame.contentWindow?.postMessage({
        type: "nuvio-scraper", entry, code, scraperId, settings, params,
        cheerioLoad: cheerioPolyfill.load.toString(),
      }, "*", [channel.port2]);
    }, { once: true });
    document.body.append(frame);
  });
}

export async function executeGetSettingsLayout(
  manifestUrl: string,
  filename: string,
  scraperId?: string,
): Promise<ScraperSettingField[] | null> {
  const baseUrl = manifestUrl.split("?")[0].split("/manifest.json")[0];
  const codeUrl = filename.startsWith("http://") || filename.startsWith("https://")
    ? filename
    : `${baseUrl}/${filename.replace(/^\//, "")}`;
  const code = await loadScraperCode(codeUrl);
  return code ? runIsolatedScraper<ScraperSettingField>("getSettingsLayout", code, scraperId) : null;
}
