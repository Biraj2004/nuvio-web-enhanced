import { useEffect, useRef, useState, type RefObject } from "react";
import { ArrowUp } from "lucide-react";
import { shouldShowDetailsScrollTop } from "@/lib/detailsScrollTop";

export default function DetailsScrollTop({ scrollRoot }: { scrollRoot: RefObject<HTMLDivElement | null> }) {
  const [toolbar, setToolbar] = useState({ visible: false, solid: false });
  const button = useRef<HTMLButtonElement>(null);
  const returnTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const panel = scrollRoot.current;
    if (!panel) return;

    let shown = false;
    let solid = false;
    function finishReturn() {
      clearTimeout(returnTimer.current);
      returnTimer.current = undefined;
      panel?.removeAttribute("data-returning-to-top");
    }

    function update() {
      if (!panel) return;
      if (panel.scrollTop <= 0 && returnTimer.current !== undefined) finishReturn();
      const next = shouldShowDetailsScrollTop(panel.scrollTop, panel.clientHeight, shown);
      const nextSolid = panel.scrollTop > 0;
      if (next === shown && nextSolid === solid) return;
      if (!next && button.current && document.activeElement === button.current) {
        panel.focus({ preventScroll: true });
      }
      shown = next;
      solid = nextSolid;
      setToolbar({ visible: shown, solid });
    }

    panel.addEventListener("scroll", update, { passive: true });
    panel.addEventListener("wheel", finishReturn, { passive: true });
    panel.addEventListener("touchmove", finishReturn, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(panel);
    const frame = requestAnimationFrame(update);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      panel.removeEventListener("scroll", update);
      panel.removeEventListener("wheel", finishReturn);
      panel.removeEventListener("touchmove", finishReturn);
      finishReturn();
    };
  }, [scrollRoot]);

  return (
    <>
      {toolbar.solid && <span aria-hidden="true" className="pointer-events-auto absolute inset-x-0 top-0 h-16 bg-(--nuvio-bg-card)" />}
      {toolbar.visible && (
        <button
          ref={button}
          type="button"
          aria-label="Scroll to top of title details"
          title="Scroll to top"
          onClick={() => {
            const panel = scrollRoot.current;
            if (!panel) return;
            const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            if (!reduceMotion && panel.hasAttribute("data-returning-to-top")) return;
            clearTimeout(returnTimer.current);
            if (!reduceMotion) {
              panel.setAttribute("data-returning-to-top", "");
              returnTimer.current = setTimeout(() => {
                panel.removeAttribute("data-returning-to-top");
                returnTimer.current = undefined;
              }, 1500);
            } else {
              panel.removeAttribute("data-returning-to-top");
              returnTimer.current = undefined;
            }
            panel.focus({ preventScroll: true });
            panel.scrollTo({ top: 0, behavior: reduceMotion ? "instant" : "smooth" });
          }}
          className="pointer-events-auto absolute end-16 top-3 grid size-11 cursor-pointer place-items-center rounded-full border border-white/20 bg-black/60 text-(--nuvio-text) backdrop-blur-sm transition-colors hover:border-white/40 hover:bg-(--nuvio-bg-elevated) motion-reduce:transition-none"
        >
          <ArrowUp aria-hidden="true" className="size-5" />
        </button>
      )}
    </>
  );
}
