export const mpvBridgeOrigin = "https://nuvio-web-enhanced-rho.vercel.app";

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
