"use client";

import React, { useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import MoviPlayerScreen from "./MoviPlayerScreen";
import LocalPlayerScreen from "./LocalPlayerScreen";

function subscribePlayerEngine(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  return () => window.removeEventListener("storage", onStoreChange);
}

function getPlayerEngineSnapshot(): string {
  try {
    return localStorage.getItem("nuvio.player_engine") || "movi-player";
  } catch {
    return "movi-player";
  }
}

export default function PlayerScreen() {
  const engine = useSyncExternalStore<string | null>(subscribePlayerEngine, getPlayerEngineSnapshot, () => null);
  const searchParams = useSearchParams();
  const isLocalTesting = searchParams.get("localTesting") === "true";

  if (isLocalTesting) {
    return <LocalPlayerScreen />;
  }

  if (!engine) {
    return <div className="w-full h-dvh bg-black" />;
  }

  /*
  if (engine === "PlaysVideo") {
    return <PlaysVideoPlayerScreen />;
  }

  if (engine === "vlc.js") {
    return <VlcPlayerScreen />;
  }
  */

  return <MoviPlayerScreen />;
}
