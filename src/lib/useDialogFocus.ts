"use client";

import { useLayoutEffect, useRef } from "react";

const focusable = "button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex='0']";
const openDialogs: HTMLElement[] = [];

export function useDialogFocus(open: boolean, onDismiss: () => void) {
  const panel = useRef<HTMLDivElement>(null);
  const dismiss = useRef(onDismiss);
  useLayoutEffect(() => { dismiss.current = onDismiss; }, [onDismiss]);

  useLayoutEffect(() => {
    const dialog = panel.current;
    if (!open || !dialog) return;
    const trigger = document.activeElement;
    openDialogs.push(dialog);
    const controls = () => [...dialog.querySelectorAll<HTMLElement>(focusable)]
      .filter((control) => control.getClientRects().length && !control.closest("[inert]"));
    (dialog.querySelector<HTMLElement>("[data-initial-focus]") ?? controls()[0] ?? dialog).focus();

    const handleKey = (event: KeyboardEvent) => {
      if (openDialogs.at(-1) !== dialog) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        dismiss.current();
      }
      if (event.key !== "Tab") return;
      const items = controls();
      const current = items.indexOf(document.activeElement as HTMLElement);
      if (!items.length || current < 0 || (event.shiftKey ? current === 0 : current === items.length - 1)) {
        event.preventDefault();
        (items[event.shiftKey ? items.length - 1 : 0] ?? dialog).focus();
      }
    };
    document.addEventListener("keydown", handleKey, true);
    return () => {
      document.removeEventListener("keydown", handleKey, true);
      openDialogs.splice(openDialogs.indexOf(dialog), 1);
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [open]);

  return panel;
}
