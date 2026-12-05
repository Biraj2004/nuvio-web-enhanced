window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== window.location.origin ||
      event.data?.type !== "nuvio:cors-status-request" ||
      typeof event.data.id !== "string" || !/^[a-f0-9-]{36}$/.test(event.data.id)) return;

  try {
    const { version } = chrome.runtime.getManifest();
    window.postMessage({ type: "nuvio:cors-status-response", id: event.data.id, version }, event.origin);
  } catch {
    // An already-open tab can retain this listener after the extension is disabled or reloaded.
  }
});
