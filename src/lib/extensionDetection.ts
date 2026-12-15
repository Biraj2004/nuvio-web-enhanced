export const mpvBridgeOrigin = "https://nuvio-web-enhanced-rho.vercel.app";
const EXTENSION_VERSION_PATTERN = /^\d{1,5}(?:\.\d{1,5}){1,3}$/;

export function isDesktopChromium(userAgent: string) {
  return /Chrom(?:e|ium)\//i.test(userAgent) && !/Android|Mobile/i.test(userAgent);
}

export function isDesktopFirefox(userAgent: string) {
  return /Firefox\//i.test(userAgent) && !/Android|Mobile/i.test(userAgent);
}

export function canCheckCorsExtension(origin: string, userAgent: string) {
  const supportedOrigin = origin === mpvBridgeOrigin || origin === "https://nuvio-web.vercel.app" ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return supportedOrigin && isDesktopChromium(userAgent);
}

export function canCheckSearchExtension(origin: string, userAgent: string) {
  return origin === mpvBridgeOrigin && (isDesktopChromium(userAgent) || isDesktopFirefox(userAgent));
}

function probeWindowExtensionVersion(
  signal: AbortSignal,
  requestType: string,
  responseType: string,
): Promise<string | null> {
  const { origin } = window.location;
  if (signal.aborted) return Promise.resolve(null);

  return new Promise((resolve) => {
    const id = crypto.randomUUID();
    const finish = (version: string | null) => {
      window.clearTimeout(timeout);
      window.removeEventListener("message", receive);
      signal.removeEventListener("abort", cancel);
      resolve(version);
    };
    const receive = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== origin ||
          event.data?.type !== responseType || event.data.id !== id) return;
      const { version } = event.data;
      if (typeof version === "string" && EXTENSION_VERSION_PATTERN.test(version)) finish(version);
    };
    const cancel = () => finish(null);
    const timeout = window.setTimeout(cancel, 1000);
    window.addEventListener("message", receive);
    signal.addEventListener("abort", cancel, { once: true });
    window.postMessage({ type: requestType, id }, origin);
  });
}

export function checkCorsExtension(signal: AbortSignal): Promise<string | null> {
  if (signal.aborted || !canCheckCorsExtension(window.location.origin, navigator.userAgent)) return Promise.resolve(null);
  return probeWindowExtensionVersion(signal, "nuvio:cors-status-request", "nuvio:cors-status-response");
}

export function checkSearchExtension(signal: AbortSignal): Promise<string | null> {
  if (signal.aborted || !canCheckSearchExtension(window.location.origin, navigator.userAgent)) return Promise.resolve(null);
  return probeWindowExtensionVersion(signal, "nuvio:search-status-request", "nuvio:search-status-response");
}

export function canCheckMpvBridge(origin: string, userAgent: string) {
  return origin === mpvBridgeOrigin && /Windows/i.test(userAgent) && /Chrom(?:e|ium)\//i.test(userAgent) && !/Android/i.test(userAgent);
}

export function checkMpvBridgeStatus(signal: AbortSignal): Promise<{ detected: boolean; version?: string }> {
  if (signal.aborted || !canCheckMpvBridge(window.location.origin, navigator.userAgent)) {
    return Promise.resolve({ detected: false });
  }
  return new Promise((resolve) => {
    const id = crypto.randomUUID();
    const finish = (result: { detected: boolean; version?: string }) => {
      window.clearTimeout(timeout);
      window.removeEventListener("message", receive);
      signal.removeEventListener("abort", cancel);
      resolve(result);
    };
    const receive = (event: MessageEvent) => {
      if (event.source === window && event.origin === mpvBridgeOrigin &&
          event.data?.type === "nuvio:mpv-result" && event.data.id === id && event.data.success === false) {
        const version = typeof event.data.version === "string" && EXTENSION_VERSION_PATTERN.test(event.data.version)
          ? event.data.version
          : undefined;
        finish({ detected: true, version });
      }
    };
    const cancel = () => finish({ detected: false });
    const timeout = window.setTimeout(cancel, 2000);
    signal.addEventListener("abort", cancel, { once: true });
    window.addEventListener("message", receive);
    // The published bridge rejects an empty URL before calling the native host.
    window.postMessage({ type: "nuvio:open-mpv", id, url: "" }, mpvBridgeOrigin);
  });
}

export function checkMpvBridge(signal: AbortSignal): Promise<boolean> {
  return checkMpvBridgeStatus(signal).then((result) => result.detected);
}
