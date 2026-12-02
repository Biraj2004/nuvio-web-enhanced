const sourcePrefix = "nuvio:playback:";
const sourceLifetime = 12 * 60 * 60 * 1000;

export function playerRoute(path: string) {
  const route = new URL(path, window.location.origin);
  const url = route.searchParams.get("url");
  if (!url) return path;
  const headers = route.searchParams.get("headers");
  route.searchParams.delete("url");
  route.searchParams.delete("headers");
  const expires = Date.now() + sourceLifetime;
  try {
    const id = crypto.randomUUID();
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(sourcePrefix) && JSON.parse(sessionStorage.getItem(key) || "null")?.expires <= Date.now()) {
        sessionStorage.removeItem(key);
      }
    }
    sessionStorage.setItem(sourcePrefix + id, JSON.stringify({ url, headers, expires }));
    route.searchParams.set("source", id);
  } catch {
    // Storage-restricted browsers still keep the source out of server request URLs.
    route.hash = new URLSearchParams(headers ? { url, headers } : { url }).toString();
  }
  return `${route.pathname}${route.search}${route.hash}`;
}

export function readPlayerSource(params: { get(name: string): string | null }) {
  const source = params.get("source");
  if (typeof window !== "undefined") {
    try {
      if (source) {
        const record = JSON.parse(sessionStorage.getItem(sourcePrefix + source) || "null");
        if (record?.expires > Date.now() && typeof record.url === "string") {
          return { url: record.url as string, headers: typeof record.headers === "string" ? record.headers : null };
        }
      }
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      const url = fragment.get("url");
      if (url) return { url, headers: fragment.get("headers") };
    } catch { /* Support direct links when browser storage is unavailable. */ }
  }
  return { url: params.get("url"), headers: params.get("headers") };
}
