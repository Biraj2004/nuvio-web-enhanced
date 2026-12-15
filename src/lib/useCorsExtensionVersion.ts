"use client";

import { useEffect, useState } from "react";
import { checkCorsExtension } from "./extensionDetection";

export function useCorsExtensionVersion(enabled = true, recheckKey = 0) {
  const [state, setState] = useState<{ key: number; version: string | null }>();

  useEffect(() => {
    if (!enabled) return;
    let request: AbortController;
    function refresh() {
      request?.abort();
      const active = new AbortController();
      request = active;
      void checkCorsExtension(active.signal).catch(() => null).then((detected) => {
        if (!active.signal.aborted) setState({ key: recheckKey, version: detected });
      });
    }
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      request.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [enabled, recheckKey]);

  return enabled && state?.key === recheckKey ? state.version : undefined;
}
