const loopbackOrigins = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function allowsLocalCompatibilityRequest(request: Request) {
  if (process.env.NUVIO_LOCAL_COMPATIBILITY !== "true" || process.env.VERCEL === "1") return false;
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  const remote = request.headers.get("x-forwarded-for");
  if (!origin || !host || request.headers.get("sec-fetch-site") !== "same-origin" ||
    (remote && !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote))) return false;
  try {
    const source = new URL(origin);
    return ["http:", "https:"].includes(source.protocol) && source.origin === origin &&
      loopbackOrigins.has(source.hostname) && source.host === host;
  } catch {
    return false;
  }
}
