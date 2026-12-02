"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Sidebar from "@/components/Sidebar";
import MovieModal from "@/components/MovieModal";
import { tmdb, TMDB_API_KEY, TMDBMovie, resolveStremioIdToMovie } from "@/lib/tmdb";
import { fetchAddonManifest, fetchAddons } from "@/lib/addons";
import { searchCollectionCatalog } from "@/lib/catalogs";
import { normalizeGithubUrl } from "@/lib/collections";
import { useProfiles } from "@/lib/useProfiles";
import {
  buildFallbackQueries,
  categorizeTmdbSearchResults,
  extractYear,
  formatCatalogSectionTitle,
  getSearchableCatalogs,
  normalizeSuggestionTitle,
  type SearchableCatalog,
  type SearchSection,
  type SearchSectionItem,
} from "@/lib/searchUtils";

const SEARCH_CACHE_KEY = "lastSearchSectionsV2";
const suggestionCache = new Map<string, string | null>();

async function searchTmdbRaw(query: string, signal: AbortSignal): Promise<{ movies: TMDBMovie[]; tv: TMDBMovie[] }> {
  const [movieRes, tvRes] = await Promise.all([
    tmdb
      .get(`/search/movie?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(query)}&language=en-US`, { signal })
      .catch((err) => {
        if (signal.aborted) throw err;
        return { data: { results: [] } };
      }),
    tmdb
      .get(`/search/tv?api_key=${TMDB_API_KEY}&query=${encodeURIComponent(query)}&language=en-US`, { signal })
      .catch((err) => {
        if (signal.aborted) throw err;
        return { data: { results: [] } };
      }),
  ]);

  return {
    movies: Array.isArray(movieRes.data?.results) ? movieRes.data.results : [],
    tv: Array.isArray(tvRes.data?.results) ? tvRes.data.results : [],
  };
}

async function fetchSpellingSuggestion(query: string, signal: AbortSignal): Promise<string | null> {
  const key = query.trim().toLowerCase();
  if (!key) return null;
  if (suggestionCache.has(key)) return suggestionCache.get(key) ?? null;

  try {
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srinfo=suggestion&srlimit=3&format=json&origin=*`;
    const res = await fetch(searchUrl, { signal });
    if (res.ok) {
      const data = await res.json();
      const rawSuggestion: string | undefined = data?.query?.searchinfo?.suggestion;
      if (rawSuggestion && rawSuggestion.trim().toLowerCase() !== key) {
        const cleaned = normalizeSuggestionTitle(rawSuggestion);
        suggestionCache.set(key, cleaned || null);
        return cleaned || null;
      }
      const firstTitle: string | undefined = data?.query?.search?.[0]?.title;
      if (firstTitle) {
        const cleaned = normalizeSuggestionTitle(firstTitle);
        if (cleaned && cleaned.toLowerCase() !== key) {
          suggestionCache.set(key, cleaned);
          return cleaned;
        }
      }
    }

    const openUrl = `https://en.wikipedia.org/w/api.php?action=opensearch&origin=*&limit=3&search=${encodeURIComponent(query)}`;
    const openRes = await fetch(openUrl, { signal });
    if (openRes.ok) {
      const openData = await openRes.json();
      const topTitle = Array.isArray(openData?.[1]) ? openData[1][0] : null;
      if (typeof topTitle === "string") {
        const cleaned = normalizeSuggestionTitle(topTitle);
        if (cleaned && cleaned.toLowerCase() !== key) {
          suggestionCache.set(key, cleaned);
          return cleaned;
        }
      }
    }
  } catch {
    // Ignore transient network errors during spell suggestion lookup.
  }

  suggestionCache.set(key, null);
  return null;
}

export default function SearchPage() {
  const { activeProfileId, loading: profilesLoading } = useProfiles();
  const [query, setQuery] = useState("");
  const [sections, setSections] = useState<SearchSection[]>([]);
  const [correctedQuery, setCorrectedQuery] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [restored, setRestored] = useState(false);
  const [expandedSectionId, setExpandedSectionId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<"all" | "movie" | "series" | "anime">("all");
  const [selectedMovie, setSelectedMovie] = useState<TMDBMovie | null>(null);
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);
  const [failedPosters, setFailedPosters] = useState<Record<string, boolean>>({});

  const restoredQuery = useRef<string | null>(null);
  const catalogsCache = useRef<{ profileId: number; catalogs: SearchableCatalog[] } | null>(null);

  // Restore session search when returning through the sidebar or from playback.
  useEffect(() => {
    const timer = setTimeout(() => {
      const q = sessionStorage.getItem("lastSearchQuery");
      const cachedRaw = sessionStorage.getItem(SEARCH_CACHE_KEY);
      const m = sessionStorage.getItem("lastOpenedMovie");
      if (q?.trim()) {
        setQuery(q);
        if (cachedRaw) {
          try {
            const parsed = JSON.parse(cachedRaw);
            if (Array.isArray(parsed?.sections)) {
              setSections(parsed.sections);
              setCorrectedQuery(typeof parsed.correctedQuery === "string" ? parsed.correctedQuery : null);
              restoredQuery.current = q.trim();
            }
          } catch { /* ignore */ }
        }
      }
      if (m && q?.trim()) {
        try {
          setSelectedMovie(JSON.parse(m));
        } catch { /* ignore */ }
      }
      setRestored(true);
    }, 0);

    return () => clearTimeout(timer);
  }, []);

  // Debounced sectioned search + typo fallback + searchable addon catalogs.
  useEffect(() => {
    if (!restored || profilesLoading) return;
    const trimmed = query.trim();
    if (trimmed && restoredQuery.current === trimmed) {
      return;
    }
    restoredQuery.current = null;

    if (!trimmed) {
      const clearTimer = setTimeout(() => {
        setSections([]);
        setCorrectedQuery(null);
        setSearchError(false);
        setLoading(false);
        sessionStorage.removeItem("lastSearchQuery");
        sessionStorage.removeItem(SEARCH_CACHE_KEY);
      }, 0);
      return () => clearTimeout(clearTimer);
    }

    const controller = new AbortController();
    const { signal } = controller;

    const timer = setTimeout(async () => {
      setLoading(true);
      setSearchError(false);
      setCorrectedQuery(null);
      setExpandedSectionId(null);
      sessionStorage.removeItem(SEARCH_CACHE_KEY);
      sessionStorage.setItem("lastSearchQuery", trimmed);

      try {
        // Resolve searchable catalogs for active profile (cached per profile during session).
        const loadCatalogs = async (): Promise<SearchableCatalog[]> => {
          if (catalogsCache.current?.profileId === activeProfileId) {
            return catalogsCache.current.catalogs;
          }
          const addons = await fetchAddons(activeProfileId);
          const enabled = addons.filter((a) => a.enabled !== false);
          const withManifests = await Promise.all(
            enabled.map(async (addon) => ({
              ...addon,
              manifest: addon.manifest || (await fetchAddonManifest(addon.url)),
            })),
          );
          const discovered = getSearchableCatalogs(withManifests);
          catalogsCache.current = { profileId: activeProfileId, catalogs: discovered };
          return discovered;
        };

        const buildTmdbSections = (cat: ReturnType<typeof categorizeTmdbSearchResults>): SearchSection[] => {
          const list: SearchSection[] = [];
          if (cat.movies.length > 0) {
            list.push({ id: "tmdb:movies", title: "Movies", kind: "movie", items: cat.movies });
          }
          if (cat.series.length > 0) {
            list.push({ id: "tmdb:series", title: "Series", kind: "series", items: cat.series });
          }
          if (cat.anime.length > 0) {
            list.push({ id: "tmdb:anime", title: "Anime", kind: "anime", items: cat.anime });
          }
          return list;
        };

        // Start both TMDB search and addon catalog discovery in parallel,
        // rendering TMDB sections immediately so slow external addons never block typing feedback.
        const catalogsPromise = loadCatalogs().catch(() => [] as SearchableCatalog[]);
        const rawTmdb = await searchTmdbRaw(trimmed, signal);
        if (signal.aborted) return;

        let categorized = categorizeTmdbSearchResults(rawTmdb.movies, rawTmdb.tv);
        let usedCorrection: string | null = null;
        const hasImmediateTmdb =
          categorized.movies.length > 0 || categorized.series.length > 0 || categorized.anime.length > 0;

        if (hasImmediateTmdb) {
          const initialTmdbSections = buildTmdbSections(categorized);
          setSections(initialTmdbSections);
          setCorrectedQuery(null);
        }

        const catalogs = await catalogsPromise;
        if (signal.aborted) return;

        const addonTimeoutSignal = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
        const runTimedAddonSearches = async (searchText: string) => {
          if (!catalogs.length) return [];
          const settled = await Promise.all(
            catalogs.map(async (catalog, index): Promise<SearchSection | null> => {
              const metas = await searchCollectionCatalog(
                catalog.manifestUrl,
                catalog.type,
                catalog.catalogId,
                searchText,
                addonTimeoutSignal,
              );
              if (signal.aborted || metas.length === 0) return null;

              const isTv = catalog.type === "series" || catalog.type === "tv" || catalog.type === "anime.series";
              const items: SearchSectionItem[] = metas.map((meta, idx) => ({
                key: `addon:${catalog.manifestUrl}:${catalog.type}:${catalog.catalogId}:${meta.id}:${idx}`,
                id: meta.id,
                title: meta.name,
                year: extractYear(meta.releaseInfo),
                posterUrl: meta.poster ? normalizeGithubUrl(meta.poster) : null,
                mediaType: isTv ? "tv" : "movie",
              }));

              return {
                id: `addon:${index}:${catalog.type}:${catalog.catalogId}`,
                title: formatCatalogSectionTitle(catalog.catalogName, catalog.type),
                kind: "addon",
                items,
              };
            }),
          );
          return settled.filter((section): section is SearchSection => section !== null);
        };

        let addonSections = await runTimedAddonSearches(trimmed);
        if (signal.aborted) return;

        // Automatic spelling-mistake recovery when TMDB returns no hits.
        if (!hasImmediateTmdb) {
          const candidates = buildFallbackQueries(trimmed);

          const addonLeadTitle = addonSections[0]?.items[0]?.title;
          if (addonLeadTitle && addonLeadTitle.toLowerCase() !== trimmed.toLowerCase()) {
            candidates.push(addonLeadTitle);
          }

          let recovered = false;
          for (const candidate of candidates) {
            if (signal.aborted) return;
            const retry = await searchTmdbRaw(candidate, signal);
            const nextCat = categorizeTmdbSearchResults(retry.movies, retry.tv);
            if (nextCat.movies.length || nextCat.series.length || nextCat.anime.length) {
              categorized = nextCat;
              usedCorrection = candidate;
              recovered = true;
              break;
            }
          }

          if (!recovered && !signal.aborted) {
            const suggestion = await fetchSpellingSuggestion(trimmed, signal);
            if (suggestion && !signal.aborted) {
              const retry = await searchTmdbRaw(suggestion, signal);
              const nextCat = categorizeTmdbSearchResults(retry.movies, retry.tv);
              if (nextCat.movies.length || nextCat.series.length || nextCat.anime.length) {
                categorized = nextCat;
                usedCorrection = suggestion;
                recovered = true;
              }
            }
          }

          if (recovered && usedCorrection && addonSections.length === 0 && catalogs.length > 0 && !signal.aborted) {
            addonSections = await runTimedAddonSearches(usedCorrection);
          }
        }

        if (signal.aborted) return;

        const nextSections = [...buildTmdbSections(categorized), ...addonSections];

        setSections(nextSections);
        setCorrectedQuery(usedCorrection);
        try {
          sessionStorage.setItem(
            SEARCH_CACHE_KEY,
            JSON.stringify({ sections: nextSections, correctedQuery: usedCorrection }),
          );
        } catch { /* ignore storage quota */ }
      } catch {
        if (!signal.aborted) {
          setSections([]);
          setSearchError(true);
        }
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }, 350);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, restored, profilesLoading, activeProfileId]);

  const handleClear = () => {
    setQuery("");
    setSections([]);
    setCorrectedQuery(null);
    setSearchError(false);
    setSelectedCategory("all");
    setExpandedSectionId(null);
    sessionStorage.removeItem("lastSearchQuery");
    sessionStorage.removeItem(SEARCH_CACHE_KEY);
  };

  const handleSelectMovie = (movie: TMDBMovie | null) => {
    setSelectedMovie(movie);
    if (movie) {
      try {
        sessionStorage.setItem("lastOpenedMovie", JSON.stringify(movie));
      } catch { /* ignore */ }
    } else {
      sessionStorage.removeItem("lastOpenedMovie");
    }
  };

  const handleItemClick = async (item: SearchSectionItem) => {
    if (item.tmdbMovie) {
      handleSelectMovie(item.tmdbMovie);
      return;
    }
    setResolvingKey(item.key);
    try {
      const resolved = await resolveStremioIdToMovie(item.id, item.mediaType, {
        name: item.title,
        year: item.year || undefined,
      });
      if (resolved) {
        handleSelectMovie(resolved);
      }
    } finally {
      setResolvingKey((current) => (current === item.key ? null : current));
    }
  };

  const availableCategories = useMemo(() => {
    const kinds = new Set(sections.map((s) => s.kind));
    const tabs: Array<{ id: "all" | "movie" | "series" | "anime"; label: string }> = [
      { id: "all", label: "All" },
    ];
    if (kinds.has("movie")) tabs.push({ id: "movie", label: "Movies" });
    if (kinds.has("series")) tabs.push({ id: "series", label: "Series" });
    if (kinds.has("anime")) tabs.push({ id: "anime", label: "Anime" });
    return tabs;
  }, [sections]);

  const displayedSections = useMemo(() => {
    if (selectedCategory === "all") return sections;
    return sections.filter((section) => {
      if (section.kind === selectedCategory) return true;
      if (section.kind === "addon") {
        const lower = section.title.toLowerCase();
        if (selectedCategory === "movie") return lower.includes("movie") && !lower.includes("anime");
        if (selectedCategory === "series") return lower.includes("series") && !lower.includes("anime");
        if (selectedCategory === "anime") return lower.includes("anime");
      }
      return false;
    });
  }, [sections, selectedCategory]);

  const activeCategory = availableCategories.some((tab) => tab.id === selectedCategory)
    ? selectedCategory
    : "all";

  return (
    <div className="flex min-h-screen bg-[#111111]">
      <Sidebar />
      <main className="flex-1 min-w-0 nuvio-shell-content px-4 py-6 sm:p-8">
        <div className="max-w-7xl mx-auto">
          {/* Header */}
          <div className="mb-6">
            <h1 className="text-3xl font-bold text-white tracking-tight">Search</h1>
            <p className="text-[#888] text-sm mt-1">
              Find movies, series, and anime organized by section across TMDB and installed catalogs.
            </p>
          </div>

          {/* Search Input Bar */}
          <div className="relative mb-5">
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-[#777]"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
              />
            </svg>
            <input
              autoFocus
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSelectedCategory("all");
              }}
              placeholder="Search movies, series, anime..."
              className="w-full bg-[#1a1a1a] border border-white/10 focus:border-white/30 rounded-2xl pl-12 pr-12 py-3.5 text-white placeholder-[#555] outline-none transition-colors text-base shadow-lg"
            />
            {loading ? (
              <div className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 border-2 border-white/20 border-t-white rounded-full animate-spin" />
            ) : query.trim() ? (
              <button
                type="button"
                onClick={handleClear}
                aria-label="Clear search"
                className="absolute right-4 top-1/2 -translate-y-1/2 text-[#888] hover:text-white p-1 rounded-full transition-colors cursor-pointer"
                title="Clear search"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-4 h-4">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            ) : null}
          </div>

          {/* Spelling correction notice + optional category filter */}
          {query.trim() && (correctedQuery || availableCategories.length > 2) && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              {correctedQuery ? (
                <p className="text-xs text-white/70">
                  Showing results for <strong className="text-white">&ldquo;{correctedQuery}&rdquo;</strong>
                  <span className="text-[#777]"> (searched &ldquo;{query.trim()}&rdquo;)</span>
                </p>
              ) : (
                <span />
              )}

              {availableCategories.length > 2 && (
                <div role="group" aria-label="Filter search sections" className="flex flex-wrap gap-2">
                  {availableCategories.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      aria-pressed={activeCategory === tab.id}
                      onClick={() => {
                        setSelectedCategory(tab.id);
                        setExpandedSectionId(null);
                      }}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                        activeCategory === tab.id
                          ? "bg-white text-black"
                          : "bg-white/10 text-white/75 hover:bg-white/15"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Sectioned Results */}
          {query.trim() && displayedSections.length > 0 ? (
            <div className="space-y-8">
              {displayedSections.map((section) => (
                <SearchSectionRow
                  key={section.id}
                  section={section}
                  expanded={expandedSectionId === section.id || activeCategory !== "all"}
                  onToggleExpand={() =>
                    setExpandedSectionId((current) => (current === section.id ? null : section.id))
                  }
                  onSelectItem={handleItemClick}
                  resolvingKey={resolvingKey}
                  failedPosters={failedPosters}
                  onPosterError={(key) => setFailedPosters((prev) => ({ ...prev, [key]: true }))}
                />
              ))}
            </div>
          ) : query.trim() && loading ? (
            <div aria-hidden="true" className="space-y-8">
              {[0, 1].map((row) => (
                <div key={row}>
                  <div className="h-5 w-32 bg-white/10 rounded animate-pulse mb-3" />
                  <div className="flex gap-4 overflow-hidden">
                    {[0, 1, 2, 3, 4, 5].map((card) => (
                      <div key={card} className="w-36 sm:w-40 shrink-0">
                        <div className="aspect-2/3 rounded-xl bg-white/5 animate-pulse" />
                        <div className="h-3.5 w-4/5 bg-white/10 rounded animate-pulse mt-2.5" />
                        <div className="h-3 w-1/3 bg-white/5 rounded animate-pulse mt-1.5" />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : query.trim() && !loading ? (
            <div role="status" className="bg-[#181818] border border-white/5 rounded-3xl px-6 py-10 sm:p-12 text-center max-w-md mx-auto my-12">
              <div className="w-16 h-16 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto mb-4 text-[#888]">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="w-8 h-8">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
                </svg>
              </div>
              <h3 className="text-white font-bold text-lg mb-1">
                {searchError ? "Search is unavailable" : "No matching titles"}
              </h3>
              <p className="text-[#888] text-xs leading-relaxed mb-6">
                {searchError
                  ? "Check your connection and try searching again."
                  : <>We couldn&apos;t find any titles matching &ldquo;{query.trim()}&rdquo;.</>}
              </p>
              <button
                onClick={handleClear}
                className="bg-white hover:bg-gray-200 text-black font-bold text-xs px-5 py-2.5 rounded-xl transition-all cursor-pointer"
              >
                Clear Search
              </button>
            </div>
          ) : (
            <div className="bg-[#181818] border border-white/5 rounded-3xl p-12 text-center max-w-lg mx-auto my-12">
              <div className="w-16 h-16 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto mb-4 text-[#888]">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="w-8 h-8">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
                </svg>
              </div>
              <h3 className="text-white font-bold text-lg mb-1">Search Catalogs</h3>
              <p className="text-[#888] text-xs leading-relaxed max-w-sm mx-auto">
                Type any movie, series, or anime title to browse results cleanly grouped by section.
              </p>
            </div>
          )}
        </div>
      </main>

      {selectedMovie && (
        <MovieModal
          movie={selectedMovie}
          onClose={() => handleSelectMovie(null)}
          onPlay={(movie, stream, season, episode) => {
            const url = stream.url ? encodeURIComponent(stream.url) : "";
            const id = movie.id;
            const type = movie.media_type || (movie.title ? "movie" : "tv");
            let route = `/player?id=${id}&type=${type}&url=${url}`;
            if (stream.headers) {
              route += `&headers=${encodeURIComponent(JSON.stringify(stream.headers))}`;
            }
            if (season && episode) {
              route += `&s=${season}&e=${episode}`;
            }
            try {
              if (stream.addonUrl) sessionStorage.setItem("nuvio.currentAddonUrl", stream.addonUrl);
              else sessionStorage.removeItem("nuvio.currentAddonUrl");
            } catch { /* ignore */ }
            window.location.href = route;
          }}
        />
      )}
    </div>
  );
}

function SearchSectionRow({
  section,
  expanded,
  onToggleExpand,
  onSelectItem,
  resolvingKey,
  failedPosters,
  onPosterError,
}: {
  section: SearchSection;
  expanded: boolean;
  onToggleExpand: () => void;
  onSelectItem: (item: SearchSectionItem) => void;
  resolvingKey: string | null;
  failedPosters: Record<string, boolean>;
  onPosterError: (key: string) => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const checkScroll = () => {
    const el = rowRef.current;
    if (!el || expanded) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    setCanScrollLeft(el.scrollLeft > 10);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 10);
  };

  useEffect(() => {
    const raf = requestAnimationFrame(checkScroll);
    const el = rowRef.current;
    if (!el || expanded) return () => cancelAnimationFrame(raf);
    el.addEventListener("scroll", checkScroll, { passive: true });
    window.addEventListener("resize", checkScroll);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("scroll", checkScroll);
      window.removeEventListener("resize", checkScroll);
    };
  });

  const scrollByAmount = (delta: number) => rowRef.current?.scrollBy({ left: delta, behavior: "smooth" });

  return (
    <section aria-label={section.title} className="relative group">
      <div className="flex items-center justify-between gap-3 mb-3 px-0.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <h2 className="text-white font-bold text-lg tracking-tight truncate">{section.title}</h2>
          <span className="text-[11px] bg-white/10 text-white/75 font-semibold px-2 py-0.5 rounded-full border border-white/5 shrink-0">
            {section.items.length}
          </span>
        </div>
        {section.items.length > 6 && (
          <button
            type="button"
            onClick={onToggleExpand}
            className="text-xs font-semibold text-white/65 hover:text-white transition-colors shrink-0"
          >
            {expanded ? "Show row" : "View all"}
          </button>
        )}
      </div>

      <div className="relative">
        <div
          ref={rowRef}
          className={
            expanded
              ? "grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4"
              : "flex gap-4 overflow-x-auto hide-scrollbar pb-2 pt-1"
          }
        >
          {section.items.map((item) => {
            const hasFailed = Boolean(failedPosters[item.key]);
            const isResolving = resolvingKey === item.key;

            return (
              <button
                key={item.key}
                type="button"
                aria-label={`View details for ${item.title}`}
                onClick={() => onSelectItem(item)}
                className={`group/card text-left cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white rounded-xl ${
                  expanded ? "w-full" : "w-36 sm:w-40 shrink-0"
                }`}
              >
                <div className="aspect-2/3 w-full rounded-xl overflow-hidden relative bg-[#1e1e1e] border border-white/5 group-hover/card:border-white/25 transition-all duration-200 group-hover/card:scale-[1.02]">
                  {item.posterUrl && !hasFailed ? (
                    <img
                      src={item.posterUrl}
                      alt={item.title}
                      className="w-full h-full object-cover"
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={() => onPosterError(item.key)}
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-3 text-center text-[#888] text-xs bg-linear-to-br from-[#232323] to-[#141414]">
                      <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={1.5}
                        className="w-7 h-7 mb-2 opacity-45"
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

                  {/* Subtle hover/focus play affordance */}
                  <div className="absolute inset-0 bg-black/45 opacity-0 group-hover/card:opacity-100 group-focus-visible/card:opacity-100 transition-opacity flex items-center justify-center">
                    <div className="w-11 h-11 rounded-full bg-white text-black flex items-center justify-center shadow-2xl">
                      <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5 translate-x-0.5">
                        <path d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.348a1.125 1.125 0 010 1.971l-11.54 6.347a1.125 1.125 0 01-1.667-.985V5.653z" />
                      </svg>
                    </div>
                  </div>

                  {isResolving && (
                    <div className="absolute inset-0 bg-black/65 flex items-center justify-center">
                      <div className="w-6 h-6 border-2 border-white/25 border-t-white rounded-full animate-spin" />
                    </div>
                  )}
                </div>

                <p className="mt-2 text-white text-sm font-semibold line-clamp-1 group-hover/card:text-white/90">
                  {item.title}
                </p>
                {item.year && (
                  <p className="mt-0.5 text-xs text-[#888]">{item.year}</p>
                )}
              </button>
            );
          })}
        </div>

        {canScrollLeft && !expanded && (
          <button
            type="button"
            onClick={() => scrollByAmount(-600)}
            aria-label={`Scroll ${section.title} left`}
            className="hidden sm:flex absolute left-2 top-[calc(50%-1.5rem)] -translate-y-1/2 z-30 w-10 h-10 bg-black/85 hover:bg-black backdrop-blur-md border border-white/25 rounded-full items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-all shadow-2xl"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-4 h-4">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
            </svg>
          </button>
        )}

        {canScrollRight && !expanded && (
          <button
            type="button"
            onClick={() => scrollByAmount(600)}
            aria-label={`Scroll ${section.title} right`}
            className="hidden sm:flex absolute right-2 top-[calc(50%-1.5rem)] -translate-y-1/2 z-30 w-10 h-10 bg-black/85 hover:bg-black backdrop-blur-md border border-white/25 rounded-full items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-all shadow-2xl"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-4 h-4">
              <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
            </svg>
          </button>
        )}
      </div>
    </section>
  );
}
