"use client";

import React, { useEffect } from "react";

interface ToastProps {
  message: string;
  duration?: number;
  onClose: () => void;
}

export default function Toast({ message, duration = 3000, onClose }: ToastProps) {
  useEffect(() => {
    const timer = setTimeout(() => {
      onClose();
    }, duration);
    return () => clearTimeout(timer);
  }, [duration, onClose]);

  return (
    <div className="fixed top-4 inset-x-4 z-70 flex justify-center pointer-events-none">
      <div
        role="status"
        className="max-w-md bg-black/90 border border-white/15 px-4 py-2.5 rounded-2xl sm:rounded-full shadow-2xl flex items-center gap-2.5 backdrop-blur-md animate-[toastSlideDown_0.35s_cubic-bezier(0.16,1,0.3,1)_both]"
        style={{
          boxShadow: "0 10px 30px rgba(0, 0, 0, 0.55), 0 0 12px rgba(251, 146, 60, 0.08)",
        }}
      >
        <style>{`
          @keyframes toastSlideDown {
            from {
              transform: translateY(-14px);
              opacity: 0;
            }
            to {
              transform: translateY(0);
              opacity: 1;
            }
          }
        `}</style>

        <span className="w-2 h-2 rounded-full bg-linear-to-r from-orange-400 to-pink-500 animate-pulse shrink-0" />

        <span className="text-white text-xs font-semibold tracking-wide leading-snug text-center sm:text-left">
          {message}
        </span>
      </div>
    </div>
  );
}
