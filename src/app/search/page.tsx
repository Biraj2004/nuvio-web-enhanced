"use client";

import { playerRoute } from "@/lib/playerRoute";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Sidebar from "@/components/Sidebar";
import MovieModal from "@/components/MovieModal";
import MediaPosterCard from "@/components/MediaPosterCard";
import { tmdb, TMDBMovie, resolveStremioIdToMovie } from "@/lib/tmdb";
import { fetchAddonManifest, fetchAddons } from "@/lib/addons";
import { searchCollectionCatalog } from "@/lib/catalogs";
import { normalizeGithubUrl } from "@/lib/collections";
import { useProfiles } from "@/lib/useProfiles";
import { useAuth } from "@/lib/useAuth";
import { config } from "@/lib/config";
import { resolveAddonTitle } from "@/lib/addonMetadata";
import {
  adjacentFirstLetterQueries,
  buildFallbackQueries,
  matchesCorrection,
  categorizeTmdbSearchResults,
  extractYear,
  formatCatalogSectionTitle,
  getSearchableCatalogs,
  normalizeSuggestionTitle,
  type SearchableCatalog,
  type SearchSection,
  type SearchSectionItem,
} from "@/lib/searchUtils";

const suggestionCache = new Map<string, string | null>();
const emptySections: SearchSection[] = [];
const searchDelayMs = 200;

async function searchTmdbRaw(query: string, signal: AbortSignal): Promise<{ movies: TMDBMovie[]; tv: TMDBMovie[] }> {
  const [movieRes, tvRes] = await Promise.all([
    tmdb
      .get(`/search/movie?query=${encodeURIComponent(query)}&language=en-US`, { signal })
      .catch((err) => {
        if (signal.aborted) throw err;
        return { data: { results: [] } };
      }),
    tmdb
      .get(`/search/tv?query=${encodeURIComponent(query)}&language=en-US`, { signal })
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
    return null;
  }

  if (signal.aborted) return null;
  suggestionCache.set(key, null);
  return null;
}

export default function SearchPage() {
  const { activeProfileId, loading: profilesLoading } = useProfiles();
  const { user, loading } = useAuth();
  if (loading || profilesLoading) return <div role="status" className="p-6 text-white">Loading search…</div>;
  const addonOnly = Boolean(user) && config.signedInAddonOnlySearch;
  const scope = `${user?.id ?? "guest"}:${activeProfileId}:${addonOnly ? "addons" : "mixed"}`;
  return <ScopedSearch key={scope} profileId={activeProfileId} addonOnly={addonOnly} scope={scope} />;
}

function ScopedSearch({ profileId: activeProfileId, addonOnly, scope }: { profileId: number; addonOnly: boolean; scope: string }) {
  const searchCacheKey = "nuvio:search:sections:" + scope;
  const searchQueryKey = "nuvio:search:query:" + scope;
  const searchMovieKey = "nuvio:search:movie:" + scope;
  const [query, setQuery] = useState("");
  const [sections, setSections] = useState<SearchSection[]>([]);
  const [resultsQuery, setResultsQuery] = useState("");
  const [correctedQuery, setCorrectedQuery] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [noCatalogs, setNoCatalogs] = useState(false);
  const [restored, setRestored] = useState(false);
  const [expandedSectionId, setExpandedSectionId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<"all" | "movie" | "series" | "anime">("all");
  const [selectedMovie, setSelectedMovie] = useState<TMDBMovie | null>(null);
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);

  const restoredQuery = useRef<string | null>(null);
  const selection = useRef<AbortController | null>(null);
  const catalogsCache = useRef<Promise<SearchableCatalog[]> | null>(null);
  const trimmedQuery = query.trim();
  const currentSections = resultsQuery === trimmedQuery ? sections : emptySections;
  const currentCorrection = resultsQuery === trimmedQuery ? correctedQuery : null;
  const searchPending = Boolean(trimmedQuery) && (loading || resultsQuery !== trimmedQuery);

  useEffect(() => () => selection.current?.abort(), []);

  // Restore session search when returning through the sidebar or from playback.
  useEffect(() => {
    const timer = setTimeout(() => {
      const q = sessionStorage.getItem(searchQueryKey);
      const cachedRaw = sessionStorage.getItem(searchCacheKey);
      const m = sessionStorage.getItem(searchMovieKey);
      if (q?.trim()) {
        setQuery(q);
        if (cachedRaw && !addonOnly) {
          try {
            const parsed = JSON.parse(cachedRaw);
            if (Array.isArray(parsed?.sections)) {
              setSections(parsed.sections);
              setResultsQuery(q.trim());
              setCorrectedQuery(typeof parsed.correctedQuery === "string" ? parsed.correctedQuery : null);
              restoredQuery.current = q.trim();
            }
          } catch { /* ignore */ }
        }
      }
      if (m && q?.trim() && !addonOnly) {
        try {
          setSelectedMovie(JSON.parse(m));
        } catch { /* ignore */ }
      }
      setRestored(true);
    }, 0);

    return () => clearTimeout(timer);
  }, [addonOnly, searchCacheKey, searchQueryKey, searchMovieKey]);

  // Debounced sectioned search + typo fallback + searchable addon catalogs.
  useEffect(() => {
    if (!restored) return;
    const trimmed = trimmedQuery;
    if (trimmed && restoredQuery.current === trimmed) {
      return;
    }
    restoredQuery.current = null;

    if (!trimmed) {
      const clearTimer = setTimeout(() => {
        setSections([]);
        setResultsQuery("");
        setCorrectedQuery(null);
        setSearchError(false);
        setLoading(false);
        sessionStorage.removeItem(searchQueryKey);
        sessionStorage.removeItem(searchCacheKey);
      }, 0);
      return () => clearTimeout(clearTimer);
    }

    const controller = new AbortController();
    const { signal } = controller;

    // Discovery is scoped to this mounted profile and can overlap the input debounce.
    const catalogsPromise = (catalogsCache.current ??= fetchAddons(activeProfileId, { installedOnly: addonOnly })
      .then(async (addons) => {
        const enabled = addons.filter((addon) => addon.enabled !== false);
        const withManifests = await Promise.all(enabled.map(async (addon) => ({
          ...addon,
          manifest: addon.manifest || (await fetchAddonManifest(addon.url)),
        })));
        if (addonOnly && enabled.length && !withManifests.some((addon) => addon.manifest)) {
          throw new Error("Add-on manifests unavailable");
        }
        const catalogs = getSearchableCatalogs(withManifests);
        // Use any available manifests now, while allowing failed providers to recover on the next query.
        if (withManifests.some((addon) => !addon.manifest)) catalogsCache.current = null;
        return catalogs;
      }).catch((error: unknown) => {
        catalogsCache.current = null;
        throw error;
      })).catch(() => null);

    const timer = setTimeout(async () => {
      setLoading(true);
      setResultsQuery(trimmed);
      setSections([]);
      setSearchError(false);
      setNoCatalogs(false);
      setCorrectedQuery(null);
      setExpandedSectionId(null);
      sessionStorage.removeItem(searchCacheKey);
      sessionStorage.setItem(searchQueryKey, trimmed);

      try {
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

        let successfulCatalogRequests = 0;
        const runTimedAddonSearches = async (
          catalogs: SearchableCatalog[],
          searchText: string,
          onResults?: (sections: SearchSection[]) => void,
        ) => {
          if (signal.aborted || !catalogs.length) return [];
          const addonTimeoutSignal = AbortSignal.any([signal, AbortSignal.timeout(8500)]);
          const results: (SearchSection | undefined)[] = Array(catalogs.length);
          const availableResults = () => results.filter((section): section is SearchSection => section !== undefined);
          await Promise.all(
            catalogs.map(async (catalog, index) => {
              const metas = await searchCollectionCatalog(
                catalog.manifestUrl,
                catalog.type,
                catalog.catalogId,
                searchText,
                addonTimeoutSignal,
                addonOnly,
              ).catch(() => null);
              if (!metas || signal.aborted) return;
              successfulCatalogRequests++;
              if (metas.length === 0) return;

              const items: SearchSectionItem[] = metas.map((meta, idx) => ({
                key: `addon:${catalog.manifestUrl}:${catalog.type}:${catalog.catalogId}:${meta.id}:${idx}`,
                id: meta.id,
                title: meta.name,
                year: extractYear(meta.releaseInfo),
                posterUrl: meta.poster ? normalizeGithubUrl(meta.poster) : null,
                mediaType: /^(?:series|tv|anime\.series)$/i.test(meta.type || catalog.type) ? "tv" : "movie",
                addon: { manifestUrl: catalog.manifestUrl, type: meta.type || catalog.type, meta },
              }));

              results[index] = {
                id: `addon:${index}:${catalog.type}:${catalog.catalogId}`,
                title: formatCatalogSectionTitle(catalog.catalogName, catalog.type),
                kind: "addon",
                catalogType: catalog.type,
                items,
              };
              onResults?.(availableResults());
            }),
          );
          return availableResults();
        };

        let initialTmdbSections: SearchSection[] = [];
        let initialAddonSections: SearchSection[] = [];
        const publishResults = () => {
          if (!signal.aborted) setSections([...initialTmdbSections, ...initialAddonSections]);
        };
        const [initialCategories, addonResults] = await Promise.all([
          (addonOnly ? Promise.resolve({ movies: [], tv: [] }) : searchTmdbRaw(trimmed, signal)).then((raw) => {
            const categories = categorizeTmdbSearchResults(raw.movies, raw.tv);
            initialTmdbSections = buildTmdbSections(categories);
            if (initialTmdbSections.length) publishResults();
            return categories;
          }),
          catalogsPromise.then(async (discovered) => {
            if (addonOnly && !discovered) throw new Error("Search catalogs unavailable");
            const catalogs = discovered ?? [];
            if (!signal.aborted) setNoCatalogs(addonOnly && !catalogs.length);
            const sections = await runTimedAddonSearches(catalogs, trimmed, (partial) => {
              initialAddonSections = partial;
              publishResults();
            });
            return { catalogs, sections };
          }),
        ]);
        if (signal.aborted) return;
        const { catalogs } = addonResults;
        let categorized = initialCategories;
        let addonSections = addonResults.sections;
        let usedCorrection: string | null = null;
        const hasImmediateTmdb = initialTmdbSections.length > 0;

        // Automatic spelling-mistake recovery when TMDB returns no hits.
        const literalMatch = addonSections.some((section) => section.items.some((item) => matchesCorrection(item.title, trimmed)));
        if (addonOnly && catalogs.length && successfulCatalogRequests && !literalMatch && trimmed.length >= 4) {
          const tried = new Set([trimmed.toLowerCase()]);
          const tryCandidate = async (candidate: string) => {
            if (signal.aborted || tried.has(candidate.toLowerCase())) return false;
            tried.add(candidate.toLowerCase());
            const hits = await runTimedAddonSearches(catalogs, candidate);
            if (!hits.some((section) => section.items.some((item) => matchesCorrection(item.title, candidate)))) return false;
            addonSections = hits.map((section) => ({ ...section, items: section.items.filter((item) => matchesCorrection(item.title, candidate)) }))
              .filter((section) => section.items.length);
            usedCorrection = candidate;
            return true;
          };
          for (const candidate of buildFallbackQueries(trimmed)) {
            if (await tryCandidate(candidate)) break;
          }
          if (!usedCorrection) {
            for (const candidate of adjacentFirstLetterQueries(trimmed)) {
              if (await tryCandidate(candidate)) break;
            }
          }
          if (!usedCorrection && !signal.aborted && !addonSections.length) {
            const suggestion = await fetchSpellingSuggestion(trimmed, AbortSignal.any([signal, AbortSignal.timeout(2500)]));
            if (suggestion) await tryCandidate(suggestion);
          }
        }
        if (!addonOnly && !hasImmediateTmdb) {
          const candidates = [...buildFallbackQueries(trimmed), ...adjacentFirstLetterQueries(trimmed)];

          const addonLeadTitle = addonSections[0]?.items[0]?.title;
          if (addonLeadTitle && addonLeadTitle.toLowerCase() !== trimmed.toLowerCase()) {
            candidates.push(addonLeadTitle);
          }

          let recovered = false;
          const matchesCandidate = (results: ReturnType<typeof categorizeTmdbSearchResults>, candidate: string) =>
            [results.movies, results.series, results.anime].some((items) => items.some((item) => matchesCorrection(item.title, candidate)));
          for (const candidate of candidates) {
            if (signal.aborted) return;
            const retry = await searchTmdbRaw(candidate, signal);
            const nextCat = categorizeTmdbSearchResults(retry.movies, retry.tv);
            if (matchesCandidate(nextCat, candidate)) {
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
              if (matchesCandidate(nextCat, suggestion)) {
                categorized = nextCat;
                usedCorrection = suggestion;
                recovered = true;
              }
            }
          }

          if (recovered && usedCorrection && addonSections.length === 0 && catalogs.length > 0 && !signal.aborted) {
            addonSections = await runTimedAddonSearches(catalogs, usedCorrection);
          }
        }

        if (signal.aborted) return;

        const nextSections = addonOnly ? addonSections : [...buildTmdbSections(categorized), ...addonSections];
        if (addonOnly && catalogs.length && !successfulCatalogRequests) setSearchError(true);

        setSections(nextSections);
        setCorrectedQuery(usedCorrection);
        try {
          sessionStorage.setItem(
            searchCacheKey,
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
    }, searchDelayMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedQuery, restored, activeProfileId, addonOnly, searchCacheKey, searchQueryKey]);

  const handleClear = () => {
    setQuery("");
    setSections([]);
    setCorrectedQuery(null);
    setSearchError(false);
    setSelectedCategory("all");
    setExpandedSectionId(null);
    sessionStorage.removeItem(searchQueryKey);
    sessionStorage.removeItem(searchCacheKey);
  };

  const handleSelectMovie = (movie: TMDBMovie | null) => {
    setSelectedMovie(movie);
    if (movie) {
      try {
        sessionStorage.setItem(searchMovieKey, JSON.stringify(movie));
      } catch { /* ignore */ }
    } else {
      sessionStorage.removeItem(searchMovieKey);
    }
  };

  const handleItemClick = async (item: SearchSectionItem) => {
    selection.current?.abort();
    const request = new AbortController();
    selection.current = request;
    if (item.tmdbMovie) {
      setResolvingKey(null);
      handleSelectMovie(item.tmdbMovie);
      return;
    }
    setResolvingKey(item.key);
    try {
      const resolved = item.addon ? await resolveAddonTitle(item.addon, request.signal) : await resolveStremioIdToMovie(item.id, item.mediaType, {
        name: item.title,
        year: item.year || undefined,
      });
      if (resolved && !request.signal.aborted) {
        handleSelectMovie(resolved);
      }
    } catch {
      if (!request.signal.aborted) setSearchError(true);
    } finally {
      if (selection.current === request) setResolvingKey(null);
    }
  };

  const availableCategories = useMemo(() => {
    const kinds = new Set(currentSections.map((s) => s.kind));
    const tabs: Array<{ id: "all" | "movie" | "series" | "anime"; label: string }> = [
      { id: "all", label: "All" },
    ];
    if (kinds.has("movie") || currentSections.some((section) => section.items.some((item) => item.addon?.type === "movie"))) tabs.push({ id: "movie", label: "Movies" });
    if (kinds.has("series") || currentSections.some((section) => section.items.some((item) => ["series", "tv"].includes(item.addon?.type || "")))) tabs.push({ id: "series", label: "Series" });
    if (kinds.has("anime") || currentSections.some((section) => section.items.some((item) => item.addon?.type.startsWith("anime")))) tabs.push({ id: "anime", label: "Anime" });
    return tabs;
  }, [currentSections]);

  const displayedSections = useMemo(() => {
    if (selectedCategory === "all") return currentSections;
    return currentSections.filter((section) => {
      if (section.kind === selectedCategory) return true;
      if (section.kind === "addon") {
        const lower = section.title.toLowerCase();
        if (selectedCategory === "movie") return lower.includes("movie") && !lower.includes("anime");
        if (selectedCategory === "series") return lower.includes("series") && !lower.includes("anime");
        if (selectedCategory === "anime") return lower.includes("anime");
      }
      return false;
    });
  }, [currentSections, selectedCategory]);

  const activeCategory = availableCategories.some((tab) => tab.id === selectedCategory)
    ? selectedCategory
    : "all";

  return (
    <div className="flex min-h-dvh bg-[#111111]">
      <Sidebar />
      <main className="flex-1 min-w-0 nuvio-shell-content px-4 py-6 sm:p-8">
        <div className="max-w-7xl mx-auto">
          {/* Header */}
          <div className="mb-6 flex flex-wrap items-end justify-between gap-x-4">
            <div>
              <h1 className="text-3xl font-bold text-white tracking-tight">Search</h1>
              <p className="text-[#888] text-sm mt-1">
                {addonOnly ? "Find movies, series, and anime from your enabled add-ons." : "Find movies, series, and anime across TMDB and installed catalogs."}
              </p>
            </div>
            <a href="/extensions#search-extension" className="inline-flex min-h-11 items-center rounded-lg text-sm font-medium text-(--nuvio-text-muted) underline underline-offset-4 hover:text-white focus-visible:outline-2 focus-visible:outline-(--nuvio-focus)">
              Get the Watch on Nuvio shortcut
            </a>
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
            {searchPending ? (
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
          {trimmedQuery && (currentCorrection || availableCategories.length > 2) && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
              {currentCorrection ? (
                <p className="text-xs text-white/70">
                  Showing results for <strong className="text-white">&ldquo;{currentCorrection}&rdquo;</strong>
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
          {trimmedQuery && displayedSections.length > 0 ? (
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
                />
              ))}
            </div>
          ) : searchPending ? (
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
          ) : trimmedQuery ? (
            <div role="status" className="bg-[#181818] border border-white/5 rounded-3xl px-6 py-10 sm:p-12 text-center max-w-md mx-auto my-12">
              <div className="w-16 h-16 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto mb-4 text-[#888]">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="w-8 h-8">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
                </svg>
              </div>
              <h3 className="text-white font-bold text-lg mb-1">
                {searchError ? "Search is unavailable" : noCatalogs ? "No searchable add-ons enabled" : "No matching titles"}
              </h3>
              <p className="text-[#888] text-xs leading-relaxed mb-6">
                {searchError
                  ? "Check your connection and try searching again."
                  : noCatalogs ? "Enable an add-on with a search catalog in Settings."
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
            const id = encodeURIComponent(movie.id);
            const type = movie.media_type || (movie.title ? "movie" : "tv");
            let route = `/player?id=${id}&type=${type}&url=${url}`;
            if (stream.headers) {
              route += `&headers=${encodeURIComponent(JSON.stringify(stream.headers))}`;
            }
            if (season != null && episode != null) {
              route += `&s=${season}&e=${episode}`;
            }
            try {
              if (stream.addonUrl) sessionStorage.setItem("nuvio.currentAddonUrl", stream.addonUrl);
              else sessionStorage.removeItem("nuvio.currentAddonUrl");
            } catch { /* ignore */ }
            window.location.href = playerRoute(route, movie.addon ? movie : undefined);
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
}: {
  section: SearchSection;
  expanded: boolean;
  onToggleExpand: () => void;
  onSelectItem: (item: SearchSectionItem) => void;
  resolvingKey: string | null;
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
              ? "nuvio-poster-grid"
              : "flex items-start gap-4 overflow-x-auto hide-scrollbar pb-3 pt-2 px-1.5"
          }
        >
          {section.items.map((item) => (
            <MediaPosterCard
              key={item.key}
              title={item.title}
              subtitle={item.year}
              mediaTypeLabel={section.catalogType?.toLowerCase() === "collection" ||
                (item.addon && !/^(?:movies?|series|tv|anime\.(?:movies?|series))$/i.test(item.addon.type))
                ? undefined : item.mediaType === "tv" ? "Series" : "Movie"}
              posterUrl={item.posterUrl}
              fullWidth={expanded}
              resolving={resolvingKey === item.key}
              onClick={() => onSelectItem(item)}
            />
          ))}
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
