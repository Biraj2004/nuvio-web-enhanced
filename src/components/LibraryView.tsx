"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  LibraryItem,
  LibraryCategory,
  getLibraryItems,
  getLibraryStatus,
  pullLibraryItems,
  removeFromLibrary,
  updateLibraryCategory,
  addToLibrary,
  isInLibrary,
  deduplicateLibraryItems,
} from "@/lib/library";
import { TMDBMovie, TMDB_IMAGE_W500, tmdb, TMDB_API_KEY } from "@/lib/tmdb";
import MovieModal from "./MovieModal";
import TorboxLibrary from "./TorboxLibrary";
import { useAuth } from "@/lib/useAuth";
import { useProfiles } from "@/lib/useProfiles";
import { useDialogFocus } from "@/lib/useDialogFocus";
import { libraryIdentity } from "@/lib/libraryState";
import { useLockBodyScroll } from "@/lib/useLockBodyScroll";

export default function LibraryView() {
  const { isAuthenticated } = useAuth();
  const { activeProfileId } = useProfiles();

  const [items, setItems] = useState<LibraryItem[]>(() => getLibraryItems());
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  // Top level tabs: "saved" (Nuvio Saved Library) vs "cloud" (TorBox Cloud)
  const [primaryTab, setPrimaryTab] = useState<"saved" | "cloud">("saved");

  // Category sub-filter inside Saved tab
  const [activeCategory, setActiveCategory] = useState<"all" | LibraryCategory>("all");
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
  const [itemToDelete, setItemToDelete] = useState<LibraryItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [syncStatus, setSyncStatus] = useState(getLibraryStatus);
  const [saveError, setSaveError] = useState("");
  const addPanel = useDialogFocus(showAddModal, () => setShowAddModal(false));
  const removePanel = useDialogFocus(Boolean(itemToDelete), () => { if (!isDeleting) setItemToDelete(null); });

  // Prevent background scrolling when Add to Library modal or delete confirmation is open
  useLockBodyScroll(showAddModal || !!itemToDelete);

  const refreshLibrary = useCallback(async () => {
    setSyncing(true);
    try {
      await pullLibraryItems();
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
      setLoading(false);
    };
    update();
    window.addEventListener("nuvio:library-updated", update);
    return () => window.removeEventListener("nuvio:library-updated", update);
  }, [activeProfileId]);

  // Counts
  const counts = useMemo(() => {
    return {
      all: items.length,
      movie: items.filter((i) => i.category === "movie").length,
      series: items.filter((i) => i.category === "series").length,
      anime: items.filter((i) => i.category === "anime").length,
    };
  }, [items]);

  // Filtered and sorted items with guaranteed deduplication
  const displayedItems = useMemo(() => {
    let list = deduplicateLibraryItems(items);
    if (activeCategory !== "all") {
      list = list.filter((i) => i.category === activeCategory);
    }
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
  }, [items, activeCategory, searchQuery, sortBy]);

  // Search TMDB for "+ Add to Library"
  useEffect(() => {
    const query = addSearchQuery.trim();
    setAddSearchError(false);
    if (!showAddModal || !query) {
      setAddSearchResults([]);
      setAddSearching(false);
      return;
    }
    const controller = new AbortController();
    setAddSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await tmdb.get(
          `/search/multi?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(
            query
          )}&language=en-US`, { signal: controller.signal }
        );
        const filtered = (res.data.results || []).filter(
          (r: any) => r.media_type !== "person"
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
    const numericId = item.tmdbId
      ? Number(item.tmdbId)
      : typeof item.id === "string" && !isNaN(Number(item.id))
      ? Number(item.id)
      : (item.id as any);

    const movieObj: TMDBMovie = {
      id: numericId,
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
    (movieObj as any).imdb_id = item.imdbId || (String(item.id).startsWith("tt") ? item.id : undefined);
    setSelectedMovie(movieObj);
  };

  const handleConfirmDelete = async () => {
    if (!itemToDelete) return;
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

  const handleChangeCategory = async (
    e: React.MouseEvent,
    id: string | number,
    cat: LibraryCategory,
    type: LibraryItem["type"],
  ) => {
    e.stopPropagation();
    try {
      await updateLibraryCategory(id, cat, type);
      setSaveError("");
    } catch {
      setSaveError("Could not save this category on this device.");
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

  const getCategoryBadge = (cat: LibraryCategory) => {
    switch (cat) {
      case "anime":
        return { label: "Anime", bg: "bg-pink-500/15 text-pink-400 border-pink-500/30" };
      case "series":
        return { label: "Series", bg: "bg-purple-500/15 text-purple-400 border-purple-500/30" };
      case "movie":
      default:
        return { label: "Movie", bg: "bg-blue-500/15 text-blue-400 border-blue-500/30" };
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
            Your saved movies, series, anime, and connected cloud storage.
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
            {counts.all}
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
            {/* Category pills */}
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: "all", label: "All Items", count: counts.all },
                { id: "movie", label: "Movies", count: counts.movie },
                { id: "series", label: "TV Series", count: counts.series },
                { id: "anime", label: "Anime", count: counts.anime },
              ].map((tab) => {
                const isActive = activeCategory === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveCategory(tab.id as typeof activeCategory)}
                    aria-pressed={isActive}
                    className={`flex items-center gap-2 min-h-11 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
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
                  placeholder={`Search saved ${activeCategory === "all" ? "media" : activeCategory}...`}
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
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
              {Array.from({ length: 12 }).map((_, idx) => (
                <div
                  key={idx}
                  className="bg-[#181818] border border-white/5 rounded-2xl overflow-hidden flex flex-col animate-pulse"
                >
                  <div className="aspect-[2/3] w-full bg-white/5" />
                  <div className="p-3 space-y-2">
                    <div className="h-3.5 bg-white/10 rounded w-3/4" />
                    <div className="h-2.5 bg-white/5 rounded w-1/2" />
                  </div>
                </div>
              ))}
            </div>
          ) : displayedItems.length > 0 ? (
            /* Populated Cards Grid */
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
              {displayedItems.map((item) => {
                const badge = getCategoryBadge(item.category);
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
                    onClick={() => handleCardClick(item)}
                    className="group relative bg-[#181818] border border-white/5 hover:border-white/20 rounded-2xl overflow-hidden cursor-pointer transition-all duration-300  flex flex-col"
                  >
                    <button type="button" aria-label={`View details for ${item.title}`} onClick={(event) => { event.stopPropagation(); handleCardClick(item); }} className="absolute inset-0 z-10 rounded-2xl" />
                    {/* Poster container */}
                    <div className="aspect-[2/3] w-full relative bg-[#222] overflow-hidden">
                      {imgSrc && !failedPosters[String(item.id)] ? (
                        <img
                          src={imgSrc}
                          alt={item.title}
                          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          onError={() => setFailedPosters((prev) => ({ ...prev, [String(item.id)]: true }))}
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center text-[#888] text-xs bg-gradient-to-br from-[#202020] to-[#121212]">
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={1.5}
                            className="w-8 h-8 mb-2 opacity-50"
                          >
                            <path
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z"
                            />
                          </svg>
                          <span className="font-semibold text-white/90 line-clamp-2">{item.title}</span>
                        </div>
                      )}

                      {/* Top Badges */}
                      <div className="absolute top-2 left-2 right-2 flex items-center justify-between z-10 pointer-events-none">
                        <span
                          className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md border backdrop-blur-md ${badge.bg}`}
                        >
                          {badge.label}
                        </span>

                        {item.rating && item.rating > 0 && (
                          <span className="flex items-center gap-1 text-[11px] font-bold text-yellow-400 bg-black/70 backdrop-blur-md px-1.5 py-0.5 rounded-md border border-white/10">
                            ★ {item.rating.toFixed(1)}
                          </span>
                        )}
                      </div>

                      {/* Hover Overlay with Play Button & Remove */}
                      <div className="pointer-events-none absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity nuvio-poster-actions flex flex-col items-center justify-center p-3 z-20">
                        <div aria-hidden="true" className="w-12 h-12 rounded-full bg-white text-black flex items-center justify-center shadow-2xl">
                          <svg viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6 translate-x-0.5">
                            <path d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.348a1.125 1.125 0 010 1.971l-11.54 6.347a1.125 1.125 0 01-1.667-.985V5.653z" />
                          </svg>
                        </div>

                        {/* Quick category changer & delete */}
                        <div className="pointer-events-auto absolute bottom-2 inset-x-2 flex flex-wrap items-center justify-center gap-1 rounded-xl border border-white/20 bg-black/85 p-1">
                          <button
                            onClick={(e) => handleChangeCategory(e, item.id, "movie", item.type)}
                            className={`text-[10px] font-bold px-2 py-1 rounded-lg transition-colors ${
                              item.category === "movie"
                                ? "bg-blue-500 text-white"
                                : "text-[#aaa] hover:text-white"
                            }`}
                            title="Set as Movie"
                            aria-pressed={item.category === "movie"}
                          >
                            Movie
                          </button>
                          <button
                            onClick={(e) => handleChangeCategory(e, item.id, "series", item.type)}
                            className={`text-[10px] font-bold px-2 py-1 rounded-lg transition-colors ${
                              item.category === "series"
                                ? "bg-purple-500 text-white"
                                : "text-[#aaa] hover:text-white"
                            }`}
                            title="Set as TV Series"
                            aria-pressed={item.category === "series"}
                          >
                            Series
                          </button>
                          <button
                            onClick={(e) => handleChangeCategory(e, item.id, "anime", item.type)}
                            className={`text-[10px] font-bold px-2 py-1 rounded-lg transition-colors ${
                              item.category === "anime"
                                ? "bg-pink-500 text-white"
                                : "text-[#aaa] hover:text-white"
                            }`}
                            title="Set as Anime"
                            aria-pressed={item.category === "anime"}
                          >
                            Anime
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setItemToDelete(item);
                            }}
                            className="text-[#aaa] hover:text-red-400 p-1 transition-colors"
                            title="Remove from library"
                          >
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-3.5 h-3.5">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                            </svg>
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Metadata text */}
                    <div className="p-3 flex-1 flex flex-col justify-between">
                      <p className="text-white text-xs font-bold line-clamp-1 group-hover:text-orange-400 transition-colors">
                        {item.title}
                      </p>
                      <div className="flex items-center justify-between text-[11px] text-[#777] mt-1">
                        <span>{year || "—"}</span>
                        <div className="flex items-center gap-1.5">
                          {item.syncedWithCloud !== false ? (
                            <span className="flex items-center gap-0.5 text-[10px] text-emerald-400 font-medium" title="Synced with your Nuvio Cloud Account">
                              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-3 h-3">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 16.5V9.75m0 0l3 3m-3-3l-3 3M6.75 19.5a4.5 4.5 0 01-1.41-8.775 5.25 5.25 0 0110.233-2.33 3 3 0 013.758 3.848A3.752 3.752 0 0118 19.5H6.75z" />
                              </svg>
                              <span>Cloud</span>
                            </span>
                          ) : (
                            <span className="text-[10px] text-amber-400/90 font-medium" title="Saved locally on Web">
                              Web
                            </span>
                          )}
                          <span className="capitalize text-[#555]">· {item.type}</span>
                        </div>
                      </div>
                    </div>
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
                  : activeCategory !== "all"
                  ? `No ${activeCategory === "movie" ? "movies" : activeCategory === "series" ? "TV series" : "anime"} saved yet`
                  : "Your library is empty"}
              </h3>
              <p className="text-[#888] text-xs max-w-sm mx-auto mb-6">
                {searchQuery
                  ? "Try searching for a different movie, series, or anime."
                  : "Save movies, series, and anime you want to watch. Sign in to sync new saves with your other devices."}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overscroll-contain"
          style={{ overscrollBehavior: "contain" }}
          onClick={() => setShowAddModal(false)}
        >
          <div
            ref={addPanel}
            role="dialog"
            aria-modal="true"
            aria-labelledby="library-add-title"
            tabIndex={-1}
            className="bg-[#1a1a1a] border border-white/15 rounded-[var(--nuvio-radius-panel)] w-full max-w-xl max-h-[85dvh] flex flex-col overflow-hidden shadow-2xl overscroll-contain"
            style={{ overscrollBehavior: "contain" }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <h2 id="library-add-title" className="text-white font-bold text-lg">Add to Library</h2>
                <p className="text-[#888] text-xs">Search TMDB to add movies, TV shows, or anime.</p>
              </div>
              <button
                onClick={() => setShowAddModal(false)}
                aria-label="Close Add to Library"
                className="w-11 h-11 rounded-full bg-white/5 hover:bg-white/10 text-white flex items-center justify-center cursor-pointer transition-colors"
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
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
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
                      className="flex items-center gap-3 bg-white/5 hover:bg-white/[0.08] p-2.5 rounded-2xl border border-white/5 transition-colors [--nuvio-outer-radius:16px] [--nuvio-inset:11px]"
                    >
                      <div className="w-12 h-16 nuvio-nested bg-[#222] overflow-hidden shrink-0">
                        {poster ? (
                          <img src={poster} alt={title} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[10px] text-[#555]">
                            No img
                          </div>
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <p className="text-white text-sm font-semibold truncate">{title}</p>
                        <div className="flex items-center gap-2 text-xs text-[#888] mt-0.5">
                          <span>{year || "—"}</span>
                          <span>•</span>
                          <span className="capitalize">{isTv ? "TV Series" : "Movie"}</span>
                          {m.vote_average && m.vote_average > 0 ? (
                            <>
                              <span>•</span>
                              <span className="text-yellow-400 font-bold">
                                ★ {m.vote_average.toFixed(1)}
                              </span>
                            </>
                          ) : null}
                        </div>
                      </div>

                      {isSaved ? (
                        <div className="flex items-center gap-1.5 shrink-0 bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 px-3 py-1.5 rounded-xl text-xs font-bold">
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-3.5 h-3.5">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                          </svg>
                          <span>Saved</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={() => handleQuickAdd(m, isTv ? "series" : "movie")}
                            className="bg-white hover:bg-gray-200 text-black font-bold text-xs px-3 py-1.5 rounded-xl transition-all cursor-pointer"
                          >
                            + {isTv ? "Series" : "Movie"}
                          </button>
                          <button
                            onClick={() => handleQuickAdd(m, "anime")}
                            className="bg-pink-500/20 hover:bg-pink-500/30 text-pink-300 border border-pink-500/40 font-bold text-xs px-2.5 py-1.5 rounded-xl transition-all cursor-pointer"
                            title="Add as Anime"
                          >
                            + Anime
                          </button>
                        </div>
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
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm overscroll-contain animate-fade-in"
          style={{ overscrollBehavior: "contain" }}
          onClick={() => !isDeleting && setItemToDelete(null)}
        >
          <div
            ref={removePanel}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="library-remove-title"
            tabIndex={-1}
            className="bg-[#18181b] border border-white/15 rounded-3xl w-full max-w-md p-6 shadow-2xl relative overscroll-contain"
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
            <p className="text-[#888] text-xs mb-4">
              Are you sure you want to remove this title?
            </p>

            {/* Item Card Preview */}
            <div className="flex items-center gap-3 bg-white/5 border border-white/5 rounded-2xl p-3 mb-5">
              {itemToDelete.posterPath ? (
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
                <p className="text-white font-bold text-sm truncate">{itemToDelete.title}</p>
                <div className="flex items-center gap-2 mt-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-white/10 text-white/80">
                    {itemToDelete.category}
                  </span>
                  <span className="text-xs text-[#888]">{itemToDelete.releaseDate ? itemToDelete.releaseDate.slice(0, 4) : "—"}</span>
                </div>
              </div>
            </div>

            <p className="text-xs text-[#aaa] leading-relaxed mb-6">
              The title will be removed here. If it is synced, the removal will be sent to your current cloud profile.
            </p>

            {/* Actions */}
            <div className="flex items-center justify-end gap-3">
              <button
                onClick={() => setItemToDelete(null)}
                disabled={isDeleting}
                className="px-4 py-2.5 rounded-xl text-xs font-semibold text-[#aaa] hover:text-white bg-white/5 hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-red-600 to-rose-600 hover:from-red-500 hover:to-rose-500 transition-all shadow-lg shadow-red-600/30 cursor-pointer disabled:opacity-50"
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
            const tmdbId = movie.id;
            const type = movie.media_type || (movie.title ? "movie" : "tv");
            let route = `/player?id=${tmdbId}&type=${type}&url=${url}`;
            if (stream.infoHash) route += `&hash=${stream.infoHash}`;
            if (stream.headers) {
              route += `&headers=${encodeURIComponent(JSON.stringify(stream.headers))}`;
            }
            if (season && episode) route += `&s=${season}&e=${episode}`;
            if (stream.addonUrl) {
              try {
                sessionStorage.setItem("nuvio.currentAddonUrl", stream.addonUrl);
              } catch {
                /* ignore */
              }
            }
            window.location.href = route;
          }}
        />
      )}
    </div>
  );
}
