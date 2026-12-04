import { useEffect, useRef, useState, type RefObject } from "react";
import { ArrowUp } from "lucide-react";
import { shouldShowDetailsScrollTop } from "@/lib/detailsScrollTop";

export default function DetailsScrollTop({ scrollRoot }: { scrollRoot: RefObject<HTMLDivElement | null> }) {
  const [visible, setVisible] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const panel = scrollRoot.current;
    if (!panel) return;

    let shown = false;
    function update() {
      if (!panel) return;
      const next = shouldShowDetailsScrollTop(panel.scrollTop, panel.clientHeight, shown);
      if (next === shown) return;
      if (!next && button.current && document.activeElement === button.current) {
        panel.focus({ preventScroll: true });
      }
      shown = next;
      setVisible(next);
    }

    panel.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(panel);
    const frame = requestAnimationFrame(update);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      panel.removeEventListener("scroll", update);
    };
  }, [scrollRoot]);

  if (!visible) return null;

  return (
    <button
      ref={button}
      type="button"
      data-details-scroll-top
      aria-label="Scroll to top of title details"
      title="Scroll to top"
      onClick={() => {
        const panel = scrollRoot.current;
        if (!panel) return;
        panel.focus({ preventScroll: true });
        panel.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      }}
      className="pointer-events-auto absolute end-16 top-3 grid size-11 cursor-pointer place-items-center rounded-full border border-white/20 bg-black/60 text-(--nuvio-text) backdrop-blur-sm transition-colors hover:border-white/40 hover:bg-(--nuvio-bg-elevated) motion-reduce:transition-none"
    >
      <ArrowUp aria-hidden="true" className="size-5" />
    </button>
  );
}
