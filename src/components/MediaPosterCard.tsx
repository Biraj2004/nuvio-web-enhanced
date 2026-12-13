"use client";

import React, { useEffect, useRef, useState } from "react";
import { optimizeCardImageUrl } from "@/lib/addonFetch";

export interface MediaPosterCardProps {
  title: string;
  subtitle?: string;
  mediaTypeLabel?: "Movie" | "Series";
  posterUrl?: string | null;
  variant?: "poster" | "landscape";
  fullWidth?: boolean;
  priority?: boolean;
  eager?: boolean;
  cardIndex?: number;
  resolving?: boolean;
  progressPct?: number;
  ariaLabel?: string;
  onClick: () => void;
  fallbackContent?: React.ReactNode;
}

/**
 * Shared artwork-first media card used across Search, Home collections, and Continue Watching
 * so hover, keyboard focus, alignment, and fallback rendering stay consistent.
 */
export default function MediaPosterCard({
  title,
  subtitle,
  mediaTypeLabel,
  posterUrl,
  variant = "poster",
  fullWidth = false,
  priority = false,
  eager = false,
  cardIndex,
  resolving = false,
  progressPct,
  ariaLabel,
  onClick,
  fallbackContent,
}: MediaPosterCardProps) {
  const [retryState, setRetryState] = useState<{ src: string; attempt: number; failed: boolean } | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const displayTitle = title.trim() || "Untitled";
  const resolvedPosterUrl = optimizeCardImageUrl(posterUrl, variant);
  const currentAttempt = retryState && retryState.src === resolvedPosterUrl ? retryState.attempt : 0;
  const hasPermanentError = Boolean(retryState && retryState.src === resolvedPosterUrl && retryState.failed);
  const showImage = Boolean(resolvedPosterUrl && !hasPermanentError);

  useEffect(() => () => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, [resolvedPosterUrl]);

  const sizeClass = fullWidth
    ? "w-full"
    : variant === "landscape"
      ? "w-56 sm:w-64 shrink-0"
      : "w-36 sm:w-40 shrink-0";

  const aspectClass = variant === "landscape" ? "aspect-video" : "aspect-2/3";

  return (
    <button
      type="button"
      data-card-idx={cardIndex}
      aria-label={ariaLabel || `View details for ${displayTitle}${mediaTypeLabel ? `, ${mediaTypeLabel}` : ""}`}
      onClick={onClick}
      className={`group/card flex flex-col justify-start items-stretch text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white rounded-xl ${sizeClass}`}
    >
      <div
        className={`${aspectClass} w-full shrink-0 rounded-xl overflow-hidden relative bg-[#1e1e1e] border border-white/5 group-hover/card:border-white/25 group-focus-visible/card:border-white/40 transition-all duration-200 group-hover/card:scale-[1.02] group-focus-visible/card:scale-[1.02]`}
      >
        {showImage ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            key={`${resolvedPosterUrl}#${currentAttempt}`}
            src={resolvedPosterUrl!}
            alt={displayTitle}
            className="w-full h-full object-cover transition-opacity duration-200 opacity-0"
            loading={priority || eager ? "eager" : "lazy"}
            fetchPriority={priority ? "high" : "auto"}
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={(e) => { e.currentTarget.style.opacity = "1"; }}
            ref={(img) => {
              if (img?.complete && img.naturalWidth > 0) {
                img.style.transition = "none";
                img.style.opacity = "1";
              }
            }}
            onError={() => {
              const target = resolvedPosterUrl;
              if (!target) return;
              if (retryTimerRef.current) {
                clearTimeout(retryTimerRef.current);
                retryTimerRef.current = null;
              }
              if ((typeof navigator !== "undefined" && navigator.onLine === false) || currentAttempt >= 2) {
                setRetryState({ src: target, attempt: currentAttempt, failed: true });
                return;
              }
              const nextAttempt = currentAttempt + 1;
              retryTimerRef.current = setTimeout(() => {
                retryTimerRef.current = null;
                setRetryState({ src: target, attempt: nextAttempt, failed: false });
              }, nextAttempt * 900);
            }}
          />
        ) : fallbackContent ? (
          fallbackContent
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center text-[#888] text-xs bg-linear-to-br from-[#232323] to-[#141414]">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.5}
              className="w-7 h-7 mb-2 opacity-45 shrink-0"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z"
              />
            </svg>
            <span className="font-semibold text-white/85 line-clamp-2">{displayTitle}</span>
          </div>
        )}

        {/* Watch progress indicator when resuming */}
        {typeof progressPct === "number" && progressPct > 0 && (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-white/25 z-10">
            <div
              className="h-full bg-[#e50914]"
              style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
            />
          </div>
        )}

        {/* Hover / focus play affordance */}
        <div className="absolute inset-0 bg-black/45 opacity-0 group-hover/card:opacity-100 group-focus-visible/card:opacity-100 transition-opacity flex items-center justify-center z-20">
          <div className="w-11 h-11 rounded-full bg-white text-black flex items-center justify-center shadow-2xl">
            <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 translate-x-0.5">
              <path d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.348a1.125 1.125 0 010 1.971l-11.54 6.347a1.125 1.125 0 01-1.667-.985V5.653z" />
            </svg>
          </div>
        </div>

        {resolving && (
          <div className="absolute inset-0 bg-black/65 flex items-center justify-center z-30">
            <div className="w-6 h-6 border-2 border-white/25 border-t-white rounded-full animate-spin" />
          </div>
        )}
      </div>

      <p className="mt-2 text-white text-sm font-semibold line-clamp-1 group-hover/card:text-white/90">
        {displayTitle}
      </p>
      {mediaTypeLabel ? (
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-(--nuvio-text-muted)">
          {subtitle && <span>{subtitle}</span>}
          <span data-media-type={mediaTypeLabel.toLowerCase()} className="nuvio-media-type rounded-md px-1.5 py-px text-[11px] leading-4 font-semibold">
            {mediaTypeLabel}
          </span>
        </div>
      ) : (
        <p className="mt-0.5 text-xs text-[#888] min-h-4 line-clamp-1">
          {subtitle && subtitle.trim() ? subtitle : "\u00A0"}
        </p>
      )}
    </button>
  );
}
