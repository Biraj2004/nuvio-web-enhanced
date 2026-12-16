"use client";

import { findRecentAddonPlayback, playerRoute } from "@/lib/playerRoute";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  LibraryItem,
  LibraryCategory,
  getLibraryItems,
  getLibraryStatus,
  getLibraryScope,
  getPendingLibraryChange,
  pullLibraryItems,
  removeFromLibrary,
  addToLibrary,
  isInLibrary,
  deduplicateLibraryItems,
} from "@/lib/library";
import { TMDBMovie, TMDB_IMAGE_W500, tmdb } from "@/lib/tmdb";
import MovieModal from "./MovieModal";
import WatchedControl from "./WatchedControl";
import TorboxLibrary from "./TorboxLibrary";
import { useAuth } from "@/lib/useAuth";
import { useProfiles } from "@/lib/useProfiles";
import { useDialogFocus } from "@/lib/useDialogFocus";
import { libraryIdentity, libraryMediaType } from "@/lib/libraryState";
import { useLockBodyScroll } from "@/lib/useLockBodyScroll";
import { syncWatchedHistory } from "@/lib/watchedHistory";

export default function LibraryView() {
  const { isAuthenticated } = useAuth();
  const { activeProfileId } = useProfiles();

  const [items, setItems] = useState<LibraryItem[]>(() => getLibraryItems());
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  // Top level tabs: "saved" (Nuvio Saved Library) vs "cloud" (TorBox Cloud)
  const [primaryTab, setPrimaryTab] = useState<"saved" | "cloud">("saved");

  // Category sub-filter inside Saved tab (Movies and TV Series only, matching Nuvio)
  const [activeCategory, setActiveCategory] = useState<"movie" | "series">("movie");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<"recent" | "title" | "rating" | "year">("recent");

  // Selected movie for MovieModal playback
  const [selectedMovie, setSelectedMovie] = useState<TMDBMovie | null>(null);

  // "+ Add to Library" search modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [addSearchQuery, setAddSearchQuery] = useState("");
  const [addSearchResults, setAddSearchResults] = useState<TMDBMovie[]>([]);
  const [addSearching, setAddSearching] = useState(false);
  const [addSearchError, setAddSearchError] = useState(false);

  // Two-step deletion confirmation state
  const [itemToDelete, setItemToDelete] = useState<(LibraryItem & { scope: string | null }) | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [syncStatus, setSyncStatus] = useState(getLibraryStatus);
  const [pendingRemoval, setPendingRemoval] = useState(() => getPendingLibraryChange());
  const [saveError, setSaveError] = useState("");
  const addPanel = useDialogFocus(showAddModal, () => setShowAddModal(false));
  const removePanel = useDialogFocus(Boolean(itemToDelete), () => { if (!isDeleting) setItemToDelete(null); });

  // Prevent background scrolling when Add to Library modal or delete confirmation is open
  useLockBodyScroll(showAddModal || !!itemToDelete);

  const refreshLibrary = useCallback(async () => {
    setSyncing(true);
    try {
      await Promise.all([pullLibraryItems(), syncWatchedHistory()]);
    } catch {
      setSaveError("Library storage is unavailable. Try again.");
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    const update = () => {
      setItems(getLibraryItems());
      setSyncStatus(getLibraryStatus());
      setPendingRemoval(getPendingLibraryChange());
      setLoading(false);
    };
    update();
    window.addEventListener("nuvio:library-updated", update);
    return () => window.removeEventListener("nuvio:library-updated", update);
  }, [activeProfileId]);

  const dedupedItems = useMemo(() => deduplicateLibraryItems(items), [items]);

  // Counts grouped strictly by Movie vs TV Series (folding any legacy "anime" override back by media type)
  const counts = useMemo(() => {
    let movie = 0;
    let series = 0;
    for (const item of dedupedItems) {
      if (libraryMediaType(item.type) === "series") series++;
      else movie++;
    }
    return { saved: dedupedItems.length, movie, series };
  }, [dedupedItems]);

  // Filtered and sorted items
  const displayedItems = useMemo(() => {
    let list = dedupedItems.filter((item) => libraryMediaType(item.type) === activeCategory);
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter((i) => i.title.toLowerCase().includes(q));
    }
    return [...list].sort((a, b) => {
      if (sortBy === "recent") return b.addedAt - a.addedAt;
      if (sortBy === "title") return a.title.localeCompare(b.title);
      if (sortBy === "rating") return (b.rating || 0) - (a.rating || 0);
      if (sortBy === "year") {
        const yA = a.releaseDate ? parseInt(a.releaseDate.slice(0, 4)) : 0;
        const yB = b.releaseDate ? parseInt(b.releaseDate.slice(0, 4)) : 0;
        return yB - yA;
      }
      return 0;
    });
  }, [dedupedItems, activeCategory, searchQuery, sortBy]);

  // Search TMDB for "+ Add to Library"
  useEffect(() => {
    const query = addSearchQuery.trim();
    if (!showAddModal || !query) {
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setAddSearchError(false);
      setAddSearching(true);
      try {
        const res = await tmdb.get(
          `/search/multi?query=${encodeURIComponent(
            query
          )}&language=en-US`, { signal: controller.signal }
        );
        const filtered = ((res.data.results || []) as TMDBMovie[]).filter(
          (r) => r.media_type !== "person"
        );
        if (!controller.signal.aborted) setAddSearchResults(filtered);
      } catch {
        if (!controller.signal.aborted) {
          setAddSearchResults([]);
          setAddSearchError(true);
        }
      } finally {
        if (!controller.signal.aborted) setAddSearching(false);
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [addSearchQuery, showAddModal]);

  const [failedPosters, setFailedPosters] = useState<Record<string, boolean>>({});

  const handleCardClick = (item: LibraryItem) => {
    const addonTitle = findRecentAddonPlayback(String(item.id), item.type === "movie" ? "movie" : "tv");
    if (addonTitle) {
      setSelectedMovie(addonTitle);
      return;
    }
    const numericId = item.tmdbId
      ? Number(item.tmdbId)
      : !isNaN(Number(item.id))
      ? Number(item.id)
      : 0;

    const movieObj: TMDBMovie & { tmdbId?: number | string } = {
      id: numericId || item.id,
      imdb_id: item.imdbId || (String(item.id).startsWith("tt") ? String(item.id) : undefined),
      tmdbId: numericId || item.tmdbId || undefined,
      title: item.title,
      name: item.title,
      overview: item.overview || "",
      poster_path: item.posterPath || "",
      backdrop_path: item.backdropPath || "",
      media_type: item.type === "tv" || item.type === "series" ? "tv" : "movie",
      release_date: item.releaseDate,
      first_air_date: item.releaseDate,
      vote_average: item.rating || 0,
      genre_ids: [],
      original_language: item.originalLanguage || "en",
    };
    setSelectedMovie(movieObj);
  };

  const handleConfirmDelete = async () => {
    if (!itemToDelete) return;
    if (!itemToDelete.scope || itemToDelete.scope !== getLibraryScope()) {
      setItemToDelete(null);
      setSaveError("The active profile changed. Open the confirmation again.");
      return;
    }
    setIsDeleting(true);
    try {
      await removeFromLibrary(itemToDelete.id, itemToDelete.title, itemToDelete.type);
      setItemToDelete(null);
      setSaveError("");
    } catch {
      setSaveError("Could not save this removal on this device.");
    } finally {
      setIsDeleting(false);
    }
  };

  const handleQuickAdd = async (m: TMDBMovie, cat: LibraryCategory) => {
    try {
      await addToLibrary(m, cat);
      setSaveError("");
    } catch {
      setSaveError("Could not save this title on this device.");
    }
  };

  return (
    <div className="w-full">
      {/* Header controls & stats */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-bold text-white tracking-tight">Library</h1>
            <span role="status"
              className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${
                syncStatus === "Synced"
                  ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                  : "bg-white/10 text-[#b5b5b5] border-white/10"
              }`}
            >
              {syncStatus}
            </span>
          </div>
          <p className="text-[#888] text-sm mt-1">
            Your saved movies, TV series, and connected cloud storage.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          {/* Sync Button with Tooltip and Status */}
          <div className="relative group">
            <button
              onClick={refreshLibrary}
              disabled={syncing || !isAuthenticated}
              className="flex items-center gap-1.5 bg-white/5 hover:bg-white/10 border border-white/10 text-white/90 hover:text-white font-semibold text-xs px-3.5 py-2.5 rounded-xl transition-all cursor-pointer disabled:opacity-50"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                className={`w-3.5 h-3.5 ${syncing ? "animate-spin text-orange-400" : ""}`}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
              </svg>
              <span>{syncing ? "Syncing..." : "Sync"}</span>
            </button>

          </div>

          {/* Add to Library Button */}
          <button
            onClick={() => {
              setAddSearchQuery("");
              setAddSearchResults([]);
              setShowAddModal(true);
            }}
            className="nuvio-press flex min-h-11 items-center gap-2 rounded-xl bg-[#f5f5f5] px-4 text-sm font-bold text-[#171717] transition-colors hover:bg-[#ffe7d3]"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-4 h-4">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            <span>Add to Library</span>
          </button>
        </div>
      </div>

      {saveError && <p role="alert" className="mb-4 text-sm text-red-300">{saveError}</p>}
      {pendingRemoval && (
        <p role="status" className="mb-4 flex flex-wrap items-baseline gap-x-2 text-sm text-white/70">
          <span>{pendingRemoval.failed ? "Removal saved on this device" : "Removal pending sync"} · {pendingRemoval.title}</span>
          {pendingRemoval.failed && (
            <button type="button" disabled={syncing} onClick={() => void refreshLibrary()} className="text-white underline">Retry sync</button>
          )}
        </p>
      )}

      {/* Primary Section Toggle: [Saved] vs [TorBox Cloud] (matching Nuvio Android) */}
      <div className="flex flex-wrap items-center gap-2 mb-6">
        <button
          onClick={() => setPrimaryTab("saved")}
          aria-pressed={primaryTab === "saved"}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold transition-all cursor-pointer ${
            primaryTab === "saved"
              ? "bg-white text-black shadow-lg"
              : "bg-white/5 hover:bg-white/10 text-white/70 hover:text-white border border-white/5"
          }`}
        >
          <span>Saved</span>
          <span
            className={`text-xs px-2 py-0.5 rounded-full font-bold ${
              primaryTab === "saved" ? "bg-black/10 text-black" : "bg-white/10 text-white/60"
            }`}
          >
            {counts.saved}
          </span>
        </button>

        <button
          onClick={() => setPrimaryTab("cloud")}
          aria-pressed={primaryTab === "cloud"}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-bold transition-all cursor-pointer ${
            primaryTab === "cloud"
              ? "bg-white text-black shadow-lg"
              : "bg-white/5 hover:bg-white/10 text-white/70 hover:text-white border border-white/5"
          }`}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
            <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15a4.5 4.5 0 004.5 4.5H18a3.75 3.75 0 001.332-7.257 3 3 0 00-3.758-3.848 5.25 5.25 0 00-10.233 2.33A4.502 4.502 0 002.25 15z" />
          </svg>
          <span>TorBox Cloud</span>
        </button>
      </div>

      {/* Cloud tab display */}
      {primaryTab === "cloud" ? (
        <div className="mt-2">
          <TorboxLibrary />
        </div>
      ) : (
        <>
          {/* Category filter sub-bar & Search/Sort */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/10 pb-4 mb-6">
            {/* Category pills (Movies & TV Series only) */}
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: "movie", label: "Movies", count: counts.movie },
                { id: "series", label: "TV Series", count: counts.series },
              ].map((tab) => {
                const isActive = activeCategory === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveCategory(tab.id as typeof activeCategory)}
                    aria-pressed={isActive}
                    className={`flex items-center gap-2 min-h-11 px-4 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      isActive
                        ? "bg-white/20 text-white border border-white/30"
                        : "bg-white/5 hover:bg-white/10 text-white/60 hover:text-white border border-white/5"
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                        isActive ? "bg-white text-black" : "bg-white/10 text-white/50"
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Search and Sort controls */}
            <div className="flex w-full flex-wrap items-center gap-3 xl:w-auto">
              <div className="relative min-w-36 flex-1 xl:w-56">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  className="w-4 h-4 text-[#777] absolute left-3 top-1/2 -translate-y-1/2"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
                </svg>
                <input
                  type="text"
                  aria-label="Search saved titles"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={`Search saved ${activeCategory === "series" ? "TV series" : "movies"}...`}
                  className="w-full bg-[#1a1a1a] border border-white/10 rounded-xl pl-9 pr-3 min-h-11 text-xs text-white placeholder-[#aaa] focus:border-white/30 transition-colors"
                />
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-xs text-[#777] font-semibold">Sort:</span>
                <select
                  aria-label="Sort saved titles"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                  className="bg-[#1a1a1a] border border-white/10 text-white text-xs font-semibold rounded-xl px-2.5 py-1.5 min-h-11 cursor-pointer focus:border-white/30"
                >
                  <option value="recent">Recently Added</option>
                  <option value="title">Title (A-Z)</option>
                  <option value="rating">Rating (Highest)</option>
                  <option value="year">Release Year (Newest)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Loading Skeleton State */}
          {loading && items.length === 0 ? (
            <div className="nuvio-poster-grid">
              {Array.from({ length: 12 }).map((_, idx) => (
                <div key={idx} className="w-full">
                  <div className="aspect-2/3 w-full rounded-xl bg-white/5 animate-pulse" />
                  <div className="mt-2 h-3.5 w-4/5 rounded bg-white/10 animate-pulse" />
                  <div className="mt-1 h-3 w-1/3 rounded bg-white/5 animate-pulse" />
                </div>
              ))}
            </div>
          ) : displayedItems.length > 0 ? (
            /* Populated Cards Grid */
            <div className="nuvio-poster-grid">
              {displayedItems.map((item) => {
                const pending = item.syncedWithCloud === false ? getPendingLibraryChange([item.id], item.type) : undefined;
                const rawPoster = item.posterPath || item.backdropPath;
                const imgSrc = rawPoster?.startsWith("http")
                  ? rawPoster
                  : rawPoster
                  ? `${TMDB_IMAGE_W500}${rawPoster}`
                  : null;
                const year = item.releaseDate
                  ? String(item.releaseDate).match(/\b(19\d\d|20\d\d)\b/)?.[1] || String(item.releaseDate).slice(0, 4)
                  : "";

                return (
                  <div
                    key={libraryIdentity(item)}
                    className="group/card relative flex flex-col justify-start"
                  >
                    <button
                      type="button"
                      aria-label={`View details for ${item.title}`}
                      onClick={() => handleCardClick(item)}
                      className="flex flex-col justify-start items-stretch text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white rounded-xl w-full"
                    >
                      {/* Clean artwork-first poster */}
                      <div className="aspect-2/3 w-full shrink-0 relative bg-[#1e1e1e] rounded-xl overflow-hidden border border-white/5 group-hover/card:border-white/25 group-focus-within/card:border-white/40 transition-all duration-200 group-hover/card:scale-[1.02]">
                        {imgSrc && !failedPosters[String(item.id)] ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={imgSrc}
                            alt={item.title}
                            className="w-full h-full object-cover"
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            onError={() => setFailedPosters((prev) => ({ ...prev, [String(item.id)]: true }))}
                          />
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
                            <span className="font-semibold text-white/85 line-clamp-2">{item.title}</span>
                          </div>
                        )}

                        {/* Hover / focus play affordance */}
                        <div className="absolute inset-0 bg-black/45 opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 transition-opacity flex items-center justify-center z-10 pointer-events-none">
                          <div aria-hidden="true" className="w-11 h-11 rounded-full bg-white text-black flex items-center justify-center shadow-2xl">
                            <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 translate-x-0.5">
                              <path d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.348a1.125 1.125 0 010 1.971l-11.54 6.347a1.125 1.125 0 01-1.667-.985V5.653z" />
                            </svg>
                          </div>
                        </div>
                      </div>

                      {/* Metadata text below poster */}
                      <p className="mt-2 text-white text-sm font-semibold line-clamp-1 group-hover/card:text-white/90">
                        {item.title}
                      </p>
                      <div className="flex items-center justify-between text-xs text-[#888] mt-0.5 min-h-4 gap-2">
                        <span>{year || "\u00A0"}</span>
                        {item.syncedWithCloud !== false ? (
                          <span className="flex items-center gap-1 text-[10px] text-emerald-400 font-medium shrink-0" title="Synced with your Nuvio Cloud Account">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-3 h-3">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M12 16.5V9.75m0 0l3 3m-3-3l-3 3M6.75 19.5a4.5 4.5 0 01-1.41-8.775 5.25 5.25 0 0110.233-2.33 3 3 0 013.758 3.848A3.752 3.752 0 0118 19.5H6.75z" />
                            </svg>
                            <span>Cloud</span>
                          </span>
                        ) : (
                          <span className="text-[10px] text-amber-400/90 font-medium shrink-0" title={pending?.label ?? "Saved locally on Web"}>
                            {pending ? (pending.failed ? "Sync failed" : "Pending") : "Web"}
                          </span>
                        )}
                      </div>
                    </button>

                    <WatchedControl
                      card
                      identity={{
                        content_type: libraryMediaType(item.type),
                        ids: [item.imdbId, item.tmdbId, item.remoteContentId, item.id],
                      }}
                      tmdbId={item.tmdbId ?? (String(item.id).match(/^(?:tmdb:)?(\d+)$/)?.[1])}
                      title={item.title}
                    />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setItemToDelete({ ...item, scope: getLibraryScope() });
                      }}
                      aria-label={`Remove ${item.title} from library`}
                      title="Remove from library"
                      className="nuvio-library-remove absolute top-2 right-2 z-20 size-8 pointer-coarse:size-11 rounded-full bg-black/75 hover:bg-(--nuvio-danger-hover) text-white/80 hover:text-(--nuvio-on-danger) border border-white/15 backdrop-blur-md flex items-center justify-center opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 motion-safe:transition-[color,background-color,opacity] shadow-lg cursor-pointer"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                      </svg>
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            /* Empty state */
            <div className="bg-[#181818] border border-white/5 rounded-3xl p-12 text-center max-w-lg mx-auto my-12">
              <div className="w-16 h-16 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto mb-4 text-[#888]">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="w-8 h-8">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M12 6.042A8.967 8.967 0 006 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 016 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 016-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0018 18a8.967 8.967 0 00-6 2.292m0-14.25v14.25"
                  />
                </svg>
              </div>
              <h3 className="text-white font-bold text-lg mb-1">
                {searchQuery
                  ? "No matching titles found"
                  : `No ${activeCategory === "series" ? "TV series" : "movies"} saved yet`}
              </h3>
              <p className="text-[#888] text-xs max-w-sm mx-auto mb-6">
                {searchQuery
                  ? `Try searching for a different ${activeCategory === "series" ? "TV series" : "movie"}.`
                  : "Save movies and TV series you want to watch. Sign in to sync new saves with your other devices."}
              </p>
              <div className="flex items-center justify-center">
                <button
                  onClick={() => {
                    setAddSearchQuery("");
                    setShowAddModal(true);
                  }}
                  className="bg-white hover:bg-gray-200 text-black font-bold text-xs px-6 py-3 rounded-xl transition-all shadow-lg cursor-pointer hover:scale-105"
                >
                  + Add Media to Library
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* "+ Add to Library" search modal */}
      {showAddModal && (
        <div
          className="nuvio-dialog-frame fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm overscroll-contain"
          style={{ overscrollBehavior: "contain" }}
          onClick={() => setShowAddModal(false)}
        >
          <div
            ref={addPanel}
            role="dialog"
            aria-modal="true"
            aria-labelledby="library-add-title"
            tabIndex={-1}
            className="nuvio-dialog-height bg-[#1a1a1a] border border-white/15 rounded-(--nuvio-radius-panel) w-full max-w-xl flex flex-col overflow-hidden shadow-2xl overscroll-contain"
            style={{ overscrollBehavior: "contain" }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="shrink-0 p-4 sm:p-5 border-b border-white/10 flex items-center justify-between gap-3">
              <div>
                <h2 id="library-add-title" className="text-white font-bold text-lg">Add to Library</h2>
                <p className="text-[#888] text-xs">Search TMDB to add movies or TV series.</p>
              </div>
              <button
                onClick={() => setShowAddModal(false)}
                aria-label="Close Add to Library"
                className="size-11 shrink-0 rounded-full bg-white/5 hover:bg-white/10 text-white flex items-center justify-center cursor-pointer transition-colors"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Search Input */}
            <div className="p-4 border-b border-white/5">
              <div className="relative">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  className="w-4 h-4 text-[#777] absolute left-3.5 top-1/2 -translate-y-1/2"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
                </svg>
                <input
                  data-initial-focus
                  aria-label="Search titles to add"
                  type="text"
                  value={addSearchQuery}
                  onChange={(e) => setAddSearchQuery(e.target.value)}
                  placeholder="Type a title (e.g., Inception, Attack on Titan, Breaking Bad)..."
                  className="w-full bg-[#111] border border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder-[#aaa] focus:border-white/30"
                />
                {addSearching && (
                  <div className="absolute right-3.5 top-1/2 -translate-y-1/2 w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                )}
              </div>
            </div>

            {/* Results List */}
            <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 space-y-2.5">
              {addSearchResults.length > 0 ? (
                addSearchResults.map((m) => {
                  const title = m.title || m.name || "";
                  const isSaved = isInLibrary(m.id, title, m.media_type === "tv" ? "series" : "movie");
                  const year = (m.release_date || m.first_air_date || "").slice(0, 4);
                  const isTv = m.media_type === "tv";
                  const poster = m.poster_path ? `${TMDB_IMAGE_W500}${m.poster_path}` : null;

                  return (
                    <div
                      key={m.id}
                      className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 bg-white/5 hover:bg-white/8 p-2.5 rounded-2xl border border-white/5 transition-colors min-[400px]:grid-cols-[auto_minmax(0,1fr)_auto] min-[400px]:items-center [--nuvio-outer-radius:16px] [--nuvio-inset:11px]"
                    >
                      <div className="row-span-2 min-[400px]:row-span-1 w-12 h-16 nuvio-nested bg-[#222] overflow-hidden">
                        {poster ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={poster} alt={title} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[10px] text-[#555]">
                            No img
                          </div>
                        )}
                      </div>

                      <div className="min-w-0">
                        <p className="text-white text-sm font-semibold wrap-break-word">{title}</p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#aaa] mt-0.5">
                          <span>{year || "—"}</span>
                          <span>•</span>
                          <span className="capitalize">{isTv ? "TV Series" : "Movie"}</span>
                          {m.vote_average && m.vote_average > 0 ? (
                            <>
                              <span>•</span>
                              <span className="whitespace-nowrap text-yellow-400 font-bold">
                                ★ {m.vote_average.toFixed(1)}
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>

                      {isSaved ? (
                        <div className="col-start-2 justify-self-start min-[400px]:col-start-3 min-[400px]:row-start-1 flex items-center gap-1.5 bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 px-3 py-1.5 rounded-xl text-xs font-bold">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-3.5 h-3.5">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                          </svg>
                          <span>Saved</span>
                        </div>
                      ) : (
                        <button
                          onClick={() => handleQuickAdd(m, isTv ? "series" : "movie")}
                          aria-label={`Add ${title} to Library as ${isTv ? "TV Series" : "Movie"}`}
                          className="col-start-2 justify-self-start min-[400px]:col-start-3 min-[400px]:row-start-1 min-h-9 pointer-coarse:min-h-11 bg-white hover:bg-gray-200 text-black font-bold text-xs px-3 py-1.5 rounded-xl transition-all cursor-pointer"
                        >
                          + {isTv ? "Series" : "Movie"}
                        </button>
                      )}
                    </div>
                  );
                })
              ) : addSearching ? (
                <p role="status" className="text-[#aaa] text-sm text-center py-8">Searching TMDB…</p>
              ) : addSearchError ? (
                <p role="alert" className="text-red-300 text-sm text-center py-8">Search is unavailable. Change your query to try again.</p>
              ) : addSearchQuery.trim() ? (
                <p className="text-[#888] text-xs text-center py-8">No results found on TMDB.</p>
              ) : (
                <p className="text-[#666] text-xs text-center py-8">Type in the search bar above to find media.</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Two-Step Deletion Confirmation Modal */}
      {itemToDelete && (
        <div
          className="nuvio-dialog-frame fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm overscroll-contain animate-fade-in"
          style={{ overscrollBehavior: "contain" }}
          onClick={() => !isDeleting && setItemToDelete(null)}
        >
          <div
            ref={removePanel}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="library-remove-title"
            tabIndex={-1}
            className="nuvio-dialog-height bg-[#18181b] border border-white/15 rounded-3xl w-full max-w-md overflow-y-auto p-5 sm:p-6 shadow-2xl relative overscroll-contain"
            style={{ overscrollBehavior: "contain" }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Trash Warning Icon */}
            <div className="w-12 h-12 rounded-2xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400 mb-4 shadow-lg shadow-red-500/10">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-6 h-6">
                <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
              </svg>
            </div>

            <h2 id="library-remove-title" className="text-lg font-bold text-white mb-1">Remove from Library?</h2>

            {/* Item Card Preview */}
            <div className="flex items-center gap-3 bg-white/5 border border-white/5 rounded-2xl p-3 mt-4 mb-4">
              {itemToDelete.posterPath ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={itemToDelete.posterPath.startsWith("http") ? itemToDelete.posterPath : `${TMDB_IMAGE_W500}${itemToDelete.posterPath}`}
                  alt={itemToDelete.title}
                  className="w-12 h-16 object-cover rounded-xl shadow-md shrink-0"
                />
              ) : (
                <div className="w-12 h-16 bg-[#222] rounded-xl flex items-center justify-center text-[#555] text-xs shrink-0">
                  No Pic
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-white font-bold text-sm wrap-break-word">{itemToDelete.title}</p>
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-white/10 text-white/80">
                    {libraryMediaType(itemToDelete.type) === "series" ? "TV Series" : "Movie"}
                  </span>
                  <span className="text-xs text-[#888]">{itemToDelete.releaseDate ? itemToDelete.releaseDate.slice(0, 4) : "—"}</span>
                </div>
              </div>
            </div>

            <p className="text-xs text-[#aaa] leading-relaxed mb-6">
              The title will be removed here. If it is synced, the removal will be sent to your current cloud profile.
            </p>

            {/* Actions */}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                onClick={() => setItemToDelete(null)}
                disabled={isDeleting}
                className="min-h-11 px-4 rounded-xl text-xs font-semibold text-[#bbb] hover:text-white bg-white/5 hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="flex min-h-11 items-center gap-2 px-5 rounded-xl text-xs font-bold text-(--nuvio-on-danger) bg-(--nuvio-danger) hover:bg-(--nuvio-danger-hover) transition-colors cursor-pointer disabled:opacity-50"
              >
                {isDeleting ? (
                  <>
                    <svg className="animate-spin w-3.5 h-3.5 text-white" viewBox="0 0 24 24" fill="none">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                    </svg>
                    <span>Removing...</span>
                  </>
                ) : (
                  <span>Remove Item</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MovieModal for playback when any item is clicked */}
      {selectedMovie && (
        <MovieModal
          movie={selectedMovie}
          onClose={() => setSelectedMovie(null)}
          onPlay={(movie, stream, season, episode) => {
            const url = stream.url ? encodeURIComponent(stream.url) : "";
            const tmdbId = encodeURIComponent(movie.id);
            const type = movie.media_type || (movie.title ? "movie" : "tv");
            let route = `/player?id=${tmdbId}&type=${type}&url=${url}`;
            if (stream.infoHash) route += `&hash=${stream.infoHash}`;
            if (stream.headers) {
              route += `&headers=${encodeURIComponent(JSON.stringify(stream.headers))}`;
            }
            if (season != null && episode != null) route += `&s=${season}&e=${episode}`;
            if (stream.addonUrl) {
              try {
                sessionStorage.setItem("nuvio.currentAddonUrl", stream.addonUrl);
              } catch {
                /* ignore */
              }
            }
            window.location.href = playerRoute(route, movie.addon ? movie : undefined);
          }}
        />
      )}
    </div>
  );
}
