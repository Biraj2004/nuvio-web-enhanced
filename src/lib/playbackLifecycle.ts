export type PlaybackEntry = {
  selection: string;
  mode: "automatic" | "external" | "browser" | "paused";
  position?: number;
  handoffId?: string;
};

export function playbackEntry(previous: PlaybackEntry | undefined, selection: string, externalDefault: boolean): PlaybackEntry {
  return previous?.selection === selection
    ? previous
    : { selection, mode: externalDefault ? "automatic" : "browser" };
}

export function readPlaybackEntry(selection: string, externalDefault: boolean) {
  return playbackEntry(window.history.state?.nuvioPlayback, selection, externalDefault);
}

export function writePlaybackEntry(entry: PlaybackEntry) {
  window.history.replaceState({ ...window.history.state, nuvioPlayback: entry }, "");
}

export function releaseBrowserMedia(ref: { current: { currentTime?: number; duration?: number; muted?: boolean; remove(): void } | null }) {
  const video = ref.current;
  if (!video) return undefined;
  ref.current = null;
  const position = video.duration && Number.isFinite(video.currentTime) ? video.currentTime : undefined;
  video.muted = true;
  // movi-player's disconnectedCallback destroys its demuxer and HTTP source.
  video.remove();
  return position;
}

export function observeBrowserPlayerFailure(player: HTMLElement, onFailure: (message: string) => void) {
  let observer: MutationObserver | undefined;
  let cancelled = false;
  // The core's native fallback can fail without emitting a statechange or error.
  void customElements.whenDefined("movi-player").then(() => {
    const root = player.shadowRoot;
    if (cancelled || !root || !player.isConnected) return;
    const check = () => {
      const panel = root.querySelector<HTMLElement>(".movi-broken-indicator");
      if (panel?.style.display !== "flex") return;
      const softwareFallback = panel.querySelector<HTMLElement>(".movi-sw-fallback-btn");
      if (softwareFallback?.style.display === "flex") return;
      const message = panel.querySelector(".movi-broken-message")?.textContent?.trim();
      onFailure(message || "Failed to load or decode this stream.");
    };
    observer = new MutationObserver(check);
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["style"] });
    check();
  });
  return () => {
    cancelled = true;
    observer?.disconnect();
  };
}
