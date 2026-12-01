export const MOVI_PLAYER_CDN_URL = "https://cdn.jsdelivr.net/npm/movi-player@0.4.0/dist/element.js";

let moviPlayerLoadPromise: Promise<void> | null = null;

export function ensureMoviPlayerLoaded(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();

  if (moviPlayerLoadPromise) return moviPlayerLoadPromise;
  if (customElements.get("movi-player")) return Promise.resolve();
  moviPlayerLoadPromise = new Promise<void>(async (resolve, reject) => {
    const existing = document.querySelector('script[data-nuvio-movi-player]') as HTMLScriptElement | null;
    if (existing) {
      customElements.whenDefined("movi-player").then(() => resolve());
      return;
    }
    const source = localStorage.getItem("nuvio.element_js_source_v3.5") || "cdn";
    const scriptUrl = source === "local" ? "/element.js" : MOVI_PLAYER_CDN_URL;
    console.log(`[Player] Loading player core from ${source} source: ${scriptUrl}`);

    let finalSrc = scriptUrl;

    try {
      if ("caches" in window) {
        const cache = await caches.open("nuvio-player-cache");
        let res = await cache.match(scriptUrl);
        if (!res) {
          console.log(`[Player] Fetching and caching ${scriptUrl}`);
          res = await fetch(scriptUrl);
          if (res.ok) {
            await cache.put(scriptUrl, res.clone());
          } else {
            throw new Error(`HTTP ${res.status}`);
          }
        } else {
          console.log(`[Player] Loaded from cache: ${scriptUrl}`);
        }
        
        const blob = await res.blob();
        finalSrc = URL.createObjectURL(blob);
      }
    } catch (e) {
      console.warn("[Player] Cache failed, falling back to direct src", e);
    }

    const s = document.createElement("script");
    s.type = "module";
    s.src = finalSrc;
    s.async = false;
    s.crossOrigin = "anonymous";
    s.dataset.nuvioMoviPlayer = "true";
    s.onload = () => {
      customElements.whenDefined("movi-player").then(() => resolve());
    };
    s.onerror = () => reject(new Error(`Failed to load ${scriptUrl}`));
    document.head.appendChild(s);
  });
  return moviPlayerLoadPromise;
}
