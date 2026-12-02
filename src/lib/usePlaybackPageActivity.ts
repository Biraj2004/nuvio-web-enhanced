"use client";

import { useEffect, useEffectEvent, useState } from "react";

export function usePlaybackPageActivity(onSuspend: (leaving: boolean) => void) {
  const [active, setActive] = useState(() => typeof document !== "undefined" && !document.hidden);
  const suspend = useEffectEvent(onSuspend);
  useEffect(() => {
    const onHide = () => {
      suspend(true);
      setActive(false);
    };
    const onShow = () => setActive(!document.hidden);
    const onVisibility = () => {
      if (document.hidden) {
        const pip = (window as Window & { documentPictureInPicture?: { window?: Window } }).documentPictureInPicture;
        if (document.pictureInPictureElement || pip?.window) return;
        suspend(false);
        setActive(false);
      } else onShow();
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);
  return active;
}
