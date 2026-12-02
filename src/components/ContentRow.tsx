"use client";

import React, { useEffect, useMemo, useState, useRef, useSyncExternalStore } from "react";
import { tmdb, TMDB_IMAGE_W500, TMDBMovie } from "@/lib/tmdb";
import { extractYear } from "@/lib/searchUtils";
import MediaPosterCard from "./MediaPosterCard";

interface RowProps {
  title: string;
  url: string;
  large?: boolean;   // poster-style cards
  first?: boolean;   // overlap hero
  onSelectMovie?: (m: TMDBMovie) => void;
}

const ROW_CACHE_EVENT = "nuvio:row-cache-updated";
const rowSnapshotCache = new Map<string, { raw: string | null; parsed: TMDBMovie[] | null }>();

function subscribeRowCache(onStoreChange: () => void) {
  window.addEventListener(ROW_CACHE_EVENT, onStoreChange);
  return () => window.removeEventListener(ROW_CACHE_EVENT, onStoreChange);
}

function getRowCacheSnapshot(url: string): TMDBMovie[] | null {
  try {
    const raw = sessionStorage.getItem(`nuvio_row_${url}`);
    const existing = rowSnapshotCache.get(url);
    if (existing && existing.raw === raw) return existing.parsed;
    const parsed = raw ? (JSON.parse(raw) as TMDBMovie[]) : null;
    const valid = Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
    rowSnapshotCache.set(url, { raw, parsed: valid });
    return valid;
  } catch {
    return null;
  }
}

export default function ContentRow({ title, url, large, first, onSelectMovie }: RowProps) {
  const cachedMovies = useSyncExternalStore(
    subscribeRowCache,
    () => getRowCacheSnapshot(url),
    () => null,
  );
  const [liveState, setLiveState] = useState<{ url: string; items: TMDBMovie[] } | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const rowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;

    tmdb.get(url).then((res) => {
      if (cancelled) return;
      const results = (res.data.results || []) as TMDBMovie[];
      if (results.length > 0) {
        try {
          sessionStorage.setItem(`nuvio_row_${url}`, JSON.stringify(results));
          window.dispatchEvent(new Event(ROW_CACHE_EVENT));
        } catch {}
      }
      setLiveState({ url, items: results });
    }).catch(() => {
      if (!cancelled) setFailedUrl(url);
    });

    return () => { cancelled = true; };
  }, [url]);

  const movies = useMemo(
    () => (liveState?.url === url ? liveState.items : (cachedMovies ?? [])),
    [liveState, url, cachedMovies],
  );
  const loading = liveState?.url !== url && cachedMovies === null && failedUrl !== url;

  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  const checkScroll = () => {
    if (!rowRef.current) return;
    const { scrollLeft, scrollWidth, clientWidth } = rowRef.current;
    setCanScrollLeft(scrollLeft > 10);
    setCanScrollRight(scrollLeft + clientWidth < scrollWidth - 10);
  };

  useEffect(() => {
    checkScroll();
    const el = rowRef.current;
    if (!el) return;
    el.addEventListener("scroll", checkScroll, { passive: true });
    window.addEventListener("resize", checkScroll);
    return () => {
      el.removeEventListener("scroll", checkScroll);
      window.removeEventListener("resize", checkScroll);
    };
  }, [movies]);

  const scrollLeft = () => rowRef.current?.scrollBy({ left: -600, behavior: "smooth" });
  const scrollRight = () => rowRef.current?.scrollBy({ left: 600, behavior: "smooth" });

  const handlePlay = (movie: TMDBMovie) => {
    onSelectMovie?.(movie);
  };

  if (loading) {
    return (
      <div className="mb-8" style={{ marginTop: first ? "-6rem" : "" }}>
        <div className="h-5 w-36 bg-[#222] rounded animate-pulse mb-3 ml-1" />
        <div className="flex gap-4 overflow-hidden px-1.5 pt-2 pb-4">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className={`shrink-0 ${large ? "w-36 sm:w-40" : "w-56 sm:w-64"}`}>
              <div className={`animate-pulse rounded-xl bg-white/5 ${large ? "aspect-2/3" : "aspect-video"}`} />
              <div className="mt-2 h-3.5 w-4/5 rounded bg-white/10 animate-pulse" />
              <div className="mt-1 h-3 w-1/3 rounded bg-white/5 animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!movies.length) return null;

  return (
    <>
      <div className="mb-8 relative group" style={{ marginTop: first ? "-6rem" : "" }}>
        <h2 className="text-white font-semibold text-[17px] mb-3 ml-1">{title}</h2>

        <div className="relative">
          {/* Scroll row */}
          <div
            ref={rowRef}
            className="flex items-start gap-4 overflow-x-auto hide-scrollbar pb-4 pt-2 px-1.5"
          >
            {movies.map((movie, idx) => {
              const rawPath = large ? movie.poster_path : (movie.backdrop_path || movie.poster_path);
              const imgSrc = rawPath ? `${TMDB_IMAGE_W500}${rawPath}` : null;
              const title_ = movie.title || movie.name || "";
              const year = extractYear(movie.release_date || movie.first_air_date);

              return (
                <MediaPosterCard
                  key={`${movie.id}-${idx}`}
                  title={title_}
                  subtitle={year}
                  posterUrl={imgSrc}
                  variant={large ? "poster" : "landscape"}
                  onClick={() => (onSelectMovie ? onSelectMovie(movie) : handlePlay(movie))}
                />
              );
            })}
          </div>

          {/* Floating row navigation arrows rendered after row to ensure top stacking context */}
          {canScrollLeft && (
            <button
              onClick={scrollLeft}
              className="hidden sm:flex absolute left-2 top-[calc(50%-1.5rem)] -translate-y-1/2 z-40 w-10 h-10 bg-black/85 hover:bg-black backdrop-blur-md border border-white/25 rounded-full items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-all hover:scale-105 active:scale-95 shadow-2xl cursor-pointer pointer-events-auto"
              aria-label="Scroll left"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-4 h-4">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
              </svg>
            </button>
          )}

          {canScrollRight && (
            <button
              onClick={scrollRight}
              className="hidden sm:flex absolute right-2 top-[calc(50%-1.5rem)] -translate-y-1/2 z-40 w-10 h-10 bg-black/85 hover:bg-black backdrop-blur-md border border-white/25 rounded-full items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-all hover:scale-105 active:scale-95 shadow-2xl cursor-pointer pointer-events-auto"
              aria-label="Scroll right"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-4 h-4">
                <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
              </svg>
            </button>
          )}
        </div>
      </div>
    </>
  );
}
