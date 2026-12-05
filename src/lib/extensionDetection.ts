export const mpvBridgeOrigin = "https://nuvio-web-enhanced-rho.vercel.app";

export function isDesktopChromium(userAgent: string) {
  return /Chrom(?:e|ium)\//i.test(userAgent) && !/Android|Mobile/i.test(userAgent);
}

export function canCheckCorsExtension(origin: string, userAgent: string) {
  const supportedOrigin = origin === mpvBridgeOrigin || origin === "https://nuvio-web.vercel.app" ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return supportedOrigin && isDesktopChromium(userAgent);
}

export function checkCorsExtension(signal: AbortSignal): Promise<string | null> {
  const { origin } = window.location;
  if (signal.aborted || !canCheckCorsExtension(origin, navigator.userAgent)) return Promise.resolve(null);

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
          event.data?.type !== "nuvio:cors-status-response" || event.data.id !== id) return;
      const { version } = event.data;
      if (typeof version === "string" && /^\d{1,5}(?:\.\d{1,5}){1,3}$/.test(version)) finish(version);
    };
    const cancel = () => finish(null);
    const timeout = window.setTimeout(cancel, 1000);
    window.addEventListener("message", receive);
    signal.addEventListener("abort", cancel, { once: true });
    window.postMessage({ type: "nuvio:cors-status-request", id }, origin);
  });
}

export function canCheckMpvBridge(origin: string, userAgent: string) {
  return origin === mpvBridgeOrigin && /Windows/i.test(userAgent) && /Chrom(?:e|ium)\//i.test(userAgent) && !/Android/i.test(userAgent);
}

export function checkMpvBridge(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted || !canCheckMpvBridge(window.location.origin, navigator.userAgent)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const id = crypto.randomUUID();
    const finish = (detected: boolean) => {
      window.clearTimeout(timeout);
      window.removeEventListener("message", receive);
      signal.removeEventListener("abort", cancel);
      resolve(detected);
    };
    const receive = (event: MessageEvent) => {
      if (event.source === window && event.origin === mpvBridgeOrigin &&
          event.data?.type === "nuvio:mpv-result" && event.data.id === id && event.data.success === false) {
        finish(true);
      }
    };
    const cancel = () => finish(false);
    const timeout = window.setTimeout(cancel, 1600);
    signal.addEventListener("abort", cancel, { once: true });
    window.addEventListener("message", receive);
    // The published bridge rejects an empty URL before calling the native host.
    window.postMessage({ type: "nuvio:open-mpv", id, url: "" }, mpvBridgeOrigin);
  });
}
