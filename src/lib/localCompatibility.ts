const loopbackOrigins = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function allowsLocalCompatibilityRequest(request: Request) {
  if (process.env.NUVIO_LOCAL_COMPATIBILITY !== "true") return false;
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    const source = new URL(origin);
    return loopbackOrigins.has(source.hostname) && source.host === host &&
      request.headers.get("sec-fetch-site") !== "cross-site";
  } catch {
    return false;
  }
}
