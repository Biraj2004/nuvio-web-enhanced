"use client";

import { useId, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LoaderCircle } from "lucide-react";
import { useDialogFocus } from "@/lib/useDialogFocus";
import { useLockBodyScroll } from "@/lib/useLockBodyScroll";

interface ConfirmActionModalProps {
  isOpen: boolean;
  title: string;
  description: ReactNode;
  icon: ReactNode;
  confirmLabel: string;
  pendingLabel: string;
  pending?: boolean;
  error?: string;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
  children?: ReactNode;
}

export default function ConfirmActionModal({
  isOpen, title, description, icon, confirmLabel, pendingLabel,
  pending = false, error, onClose, onConfirm, children,
}: ConfirmActionModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const dismiss = () => { if (!pending) onClose(); };
  const panel = useDialogFocus(isOpen, dismiss);
  useLockBodyScroll(isOpen);

  if (!isOpen || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="nuvio-dialog-frame fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm overscroll-contain"
      onClick={(event) => { if (event.target === event.currentTarget) dismiss(); }}
    >
      <div
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
        className="nuvio-dialog-height w-full max-w-sm overflow-y-auto overscroll-contain rounded-2xl border border-white/10 bg-[#181818] p-6 shadow-2xl motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95"
      >
        <div aria-hidden="true" className="mb-4 grid size-12 place-items-center rounded-2xl border border-red-500/20 bg-red-500/10 text-red-400">
          {icon}
        </div>
        <h3 id={titleId} className="text-lg font-bold text-white">{title}</h3>
        <p id={descriptionId} className="mt-1.5 wrap-break-word text-sm leading-relaxed text-(--nuvio-text-muted)">
          {description}
        </p>
        {children}
        {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
        <div className="mt-6 flex items-center gap-3">
          <button
            data-initial-focus
            type="button"
            onClick={dismiss}
            disabled={pending}
            className="min-h-11 flex-1 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/10 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={pending}
            className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-red-600/25 transition-colors hover:bg-red-500 disabled:opacity-50"
          >
            {pending && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />}
            {pending ? pendingLabel : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
