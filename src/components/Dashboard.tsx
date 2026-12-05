"use client";

import { playerRoute } from "@/lib/playerRoute";

import React, { useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import Sidebar from "./Sidebar";
import HeroBanner from "./HeroBanner";
import BrowserPlaybackSetup from "./BrowserPlaybackSetup";
import ContinueWatchingRow from "./ContinueWatchingRow";
import CollectionRows from "./CollectionRows";
import { TMDBMovie } from "@/lib/tmdb";
import MovieModal from "./MovieModal";
import { syncWatchProgressFromCloud } from "@/lib/watchProgress";

import { useAuth } from "@/lib/useAuth";
import { useProfiles } from "@/lib/useProfiles";

const LAST_MOVIE_EVENT = "nuvio:last-opened-movie";
let cachedLastMovieRaw: string | null = null;
let cachedLastMovieParsed: TMDBMovie | null = null;

function subscribeLastMovie(onStoreChange: () => void) {
  window.addEventListener(LAST_MOVIE_EVENT, onStoreChange);
  return () => window.removeEventListener(LAST_MOVIE_EVENT, onStoreChange);
}

function getLastMovieSnapshot(): TMDBMovie | null {
  try {
    const raw = sessionStorage.getItem("lastOpenedMovie");
    if (raw === cachedLastMovieRaw) return cachedLastMovieParsed;
    cachedLastMovieRaw = raw;
    cachedLastMovieParsed = raw ? (JSON.parse(raw) as TMDBMovie) : null;
    return cachedLastMovieParsed;
  } catch {
    return null;
  }
}

export default function Dashboard() {
  const router = useRouter();
  const { isAuthenticated, isAnonymous, loading: authLoading } = useAuth();
  const { loading: profilesLoading } = useProfiles();
  const selectedMovie = useSyncExternalStore(subscribeLastMovie, getLastMovieSnapshot, () => null);
  const [mounted, setMounted] = React.useState(false);

  const handleSelectMovie = (m: TMDBMovie | null) => {
    try {
      if (m) {
        sessionStorage.setItem("lastOpenedMovie", JSON.stringify(m));
      } else {
        sessionStorage.removeItem("lastOpenedMovie");
      }
      window.dispatchEvent(new Event(LAST_MOVIE_EVENT));
    } catch {}
  };

  useEffect(() => {
    if (!authLoading) {
      if (!isAuthenticated && !isAnonymous) {
        router.replace("/");
      } else if (isAuthenticated) {
        syncWatchProgressFromCloud();
      }
      // Give a tiny frame delay to ensure browser layout is stable before fading in
      requestAnimationFrame(() => setMounted(true));
    }
  }, [isAuthenticated, isAnonymous, authLoading, router]);

  // While checking auth status or active profile database info, show a clean background with spinner
  if (authLoading || (isAuthenticated && profilesLoading)) {
    return (
      <div className="w-full min-h-dvh bg-[#111111] flex items-center justify-center">
        <div className="w-10 h-10 border-4 border-white/20 border-t-white rounded-full animate-spin" />
      </div>
    );
  }

  if (!isAuthenticated && !isAnonymous) {
    return null;
  }

  return (
    <div className="flex min-h-dvh bg-[#111111]">
      <Sidebar />

      {/* Main content offset by sidebar width */}
      <main
        className="flex-1 min-w-0 nuvio-shell-content"
        style={{
          opacity: mounted ? 1 : 0,
          transform: mounted ? "none" : "translateY(12px)",
          transition: "opacity 0.6s cubic-bezier(0.16, 1, 0.3, 1), transform 0.6s cubic-bezier(0.16, 1, 0.3, 1)",
        }}
      >
        {/* Hero */}
        <HeroBanner />

        {/* Content rows */}
        <div className="px-4 pt-2 pb-12 sm:px-6 lg:px-8">
          <BrowserPlaybackSetup />
          <ContinueWatchingRow first onSelectMovie={handleSelectMovie} />
          <CollectionRows onSelectMovie={handleSelectMovie} />
        </div>

        {selectedMovie && (
          <MovieModal
            movie={selectedMovie}
            onClose={() => handleSelectMovie(null)}
            onPlay={(movie, stream, season, episode) => {
              const url = stream.url ? encodeURIComponent(stream.url) : "";
              const tmdbId = encodeURIComponent(movie.id);
              const type = movie.media_type || (movie.title ? "movie" : "tv");
              let route = `/player?id=${tmdbId}&type=${type}&url=${url}`;
              if (stream.infoHash) route += `&hash=${stream.infoHash}`;
              if (stream.headers) {
                route += `&headers=${encodeURIComponent(JSON.stringify(stream.headers))}`;
              }
              if (season != null && episode != null) {
                route += `&s=${season}&e=${episode}`;
              }
              try {
                if (stream.addonUrl) sessionStorage.setItem("nuvio.currentAddonUrl", stream.addonUrl);
                else sessionStorage.removeItem("nuvio.currentAddonUrl");
              } catch { /* ok */ }
              window.location.href = playerRoute(route, movie.addon ? movie : undefined);
            }}
          />
        )}
      </main>
    </div>
  );
}
