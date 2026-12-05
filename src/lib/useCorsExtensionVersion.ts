"use client";

import { useEffect, useState } from "react";
import { checkCorsExtension } from "./extensionDetection";

export function useCorsExtensionVersion(enabled = true) {
  const [version, setVersion] = useState<string | null>();

  useEffect(() => {
    if (!enabled) return;
    let request: AbortController;
    function refresh() {
      request?.abort();
      const active = new AbortController();
      request = active;
      void checkCorsExtension(active.signal).catch(() => null).then((detected) => {
        if (!active.signal.aborted) setVersion(detected);
      });
    }
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      request.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [enabled]);

  return version;
}
