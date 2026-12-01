const TORBOX_ORIGIN = "https://api.torbox.app";

export function resolveTorboxUrl(rawPath: string | null, apiKey: string): URL | null {
  if (!rawPath || !rawPath.startsWith("/v1/api/")) return null;
  const substituted = rawPath.replace("__KEY__", encodeURIComponent(apiKey));
  try {
    const target = new URL(substituted, TORBOX_ORIGIN);
    if (target.origin !== TORBOX_ORIGIN || !target.pathname.startsWith("/v1/api/")) {
      return null;
    }
    return target;
  } catch {
    return null;
  }
}
