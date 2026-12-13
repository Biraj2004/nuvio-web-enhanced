"use client";

import { resolveCatalogTitle } from "@/lib/addonMetadata";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Collection, CollectionFolder, CollectionSource, pullCollections, loadLocalCollections, normalizeGithubUrl } from "@/lib/collections";
import { TMDBMovie } from "@/lib/tmdb";
import { fetchCollectionCatalog, readCachedCollectionCatalog, CatalogMeta } from "@/lib/catalogs";
import { scheduleCatalogRow } from "@/lib/addonFetch";
import { fetchTmdbCollectionSource } from "@/lib/tmdb";
import { extractYear } from "@/lib/searchUtils";
import { getLibraryScope } from "@/lib/library";
import MediaPosterCard from "./MediaPosterCard";
import { useRouter } from "next/navigation";

import {
  clearDynamicCollectionsCache,
  getDynamicSystemCollectionsWithMap,
  readCachedDynamicSystemCollections,
} from "@/lib/defaultCollections";

const PULLED_COLLECTIONS_TTL_MS = 5 * 60_000;

function readPulledCollectionsCache(cacheKey: string): { fresh: boolean; data: Collection[] } | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(cacheKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: number; data?: Collection[] } | Collection[];
    if (Array.isArray(parsed)) return { fresh: false, data: parsed };
    if (Array.isArray(parsed?.data)) {
      return { fresh: typeof parsed.at === "number" && Date.now() - parsed.at < PULLED_COLLECTIONS_TTL_MS, data: parsed.data };
    }
    return null;
  } catch {
    return null;
  }
}

function writePulledCollectionsCache(cacheKey: string, data: Collection[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), data }));
  } catch { /* ignore */ }
}

export default function CollectionRows({ onSelectMovie }: { onSelectMovie: (m: TMDBMovie) => void }) {
  const [collections, setCollections] = useState<Collection[]>([]);
  const [addonUrlById, setAddonUrlById] = useState<Map<string, string> | null>(null);
  const [initializing, setInitializing] = useState(true);
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;

    const mergeCollections = (local: Collection[], remote: Collection[] | null, sys: Collection[]) => {
      const allData = remote ? [...local, ...remote, ...sys] : [...local, ...sys];
      const uniqueData = Array.from(new Map(allData.map((c) => [c.id, c])).values());
      return uniqueData.sort((a, b) => Number(b.pinToTop) - Number(a.pinToTop));
    };

    const load = async () => {
      const local = loadLocalCollections();
      const scope = getLibraryScope() || (typeof window !== "undefined" ? (localStorage.getItem("nuvio_active_profile_id") || "1") : "1");
      const cacheKey = `nuvio_collections_pulled_v2_${scope}`;
      const cachedPulled = readPulledCollectionsCache(cacheKey);
      const cachedSys = readCachedDynamicSystemCollections();

      const applyAddonUrlMap = (next: Map<string, string>) => {
        setAddonUrlById((prev) => {
          if (prev && prev.size === next.size && Array.from(prev.entries()).every(([k, v]) => next.get(k) === v)) {
            return prev;
          }
          return next;
        });
      };

      const applyCollections = (next: Collection[]) => {
        const nextSig = next.map((c) => `${c.id}:${c.pinToTop ? 1 : 0}:${(c.folders || []).map((f) => f.id).join(",")}`).join("|");
        setCollections((prev) => {
          const prevSig = prev.map((c) => `${c.id}:${c.pinToTop ? 1 : 0}:${(c.folders || []).map((f) => f.id).join(",")}`).join("|");
          return prevSig === nextSig ? prev : next;
        });
      };

      if (!cancelled && (cachedSys || cachedPulled)) {
        if (cachedSys?.addonUrlById) applyAddonUrlMap(cachedSys.addonUrlById);
        applyCollections(mergeCollections(local, cachedPulled?.data ?? null, cachedSys?.collections ?? []));
        setInitializing(false);
      }

      const sysResult = await getDynamicSystemCollectionsWithMap();
      if (cancelled) return;

      applyAddonUrlMap(sysResult.addonUrlById);
      let remoteCollections = cachedPulled?.data ?? null;
      applyCollections(mergeCollections(local, remoteCollections, sysResult.collections));
      setInitializing(false);

      if (!cachedPulled?.fresh) {
        const data = await pullCollections();
        if (!cancelled && data) {
          writePulledCollectionsCache(cacheKey, data);
          remoteCollections = data;
          applyCollections(mergeCollections(local, remoteCollections, sysResult.collections));
        }
      }
    };
    load();

    const handleProfileChange = () => {
      clearDynamicCollectionsCache();
      setCollections([]);
      setAddonUrlById(null);
      setInitializing(true);
      load();
    };
    
    window.addEventListener("nuvio:profile-changed", handleProfileChange);

    return () => { 
      cancelled = true; 
      window.removeEventListener("nuvio:profile-changed", handleProfileChange);
    };
  }, []);

  if (initializing && collections.length === 0) {
    return (
      <div className="mb-4" aria-hidden="true">
        {[0, 1].map((row) => (
          <div key={row} className="mb-8">
            <div className="h-5 w-44 rounded bg-white/10 animate-pulse mb-3 ml-1" />
            <div className="flex gap-4 overflow-hidden px-1.5 pt-2 pb-4">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="w-36 sm:w-40 shrink-0">
                  <div className="aspect-2/3 rounded-xl bg-white/5 animate-pulse" />
                  <div className="mt-2 h-5 w-4/5 rounded bg-white/10 animate-pulse" />
                  <div className="mt-0.5 h-4 w-1/3 rounded bg-white/5 animate-pulse" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (collections.length === 0) return null;

  const handleFolderClick = (folder: CollectionFolder) => {
    router.push(`/collection/${encodeURIComponent(folder.id)}`);
  };

  let rowCursor = 0;

  return (
    <>
      {collections.map((col) => {
        // If viewMode is ROWS, we render each folder of this collection as a horizontal row of movies.
        if (col.viewMode === "ROWS") {
          return (
            <div key={col.id} className="mb-4">
              {col.folders?.map((folder) => {
                const rowIndex = rowCursor;
                rowCursor += 1;
                return (
                  <FolderAsMovieRow
                    key={`${col.id}:${folder.id}`}
                    folder={folder}
                    rowIndex={rowIndex}
                    addonUrlById={addonUrlById}
                    onSelectMovie={onSelectMovie}
                  />
                );
              })}
            </div>
          );
        }

        // Otherwise (TABBED_GRID, FOLLOW_LAYOUT, or default), we render a row of Folder Cards.
        return (
          <CollectionRow
            key={col.id}
            collection={col}
            onSelectFolder={handleFolderClick}
          />
        );
      })}
    </>
  );
}

/**
 * Renders a folder as a horizontal row of folder cards.
 */
function CollectionRow({
  collection,
  onSelectFolder,
}: {
  collection: Collection;
  onSelectFolder: (f: CollectionFolder) => void;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const folders = useMemo(() => collection.folders || [], [collection.folders]);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);

  const checkScroll = () => {
    if (!rowRef.current) return;
    const { scrollLeft, scrollWidth, clientWidth } = rowRef.current;
    setCanScrollLeft(scrollLeft > 10);
    setCanScrollRight(scrollLeft + clientWidth < scrollWidth - 10);
  };

  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    const observer = new ResizeObserver(checkScroll);
    observer.observe(el);
    el.addEventListener("scroll", checkScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", checkScroll);
      observer.disconnect();
    };
  }, [folders]);

  const scrollLeft = () => rowRef.current?.scrollBy({ left: -600, behavior: "smooth" });
  const scrollRight = () => rowRef.current?.scrollBy({ left: 600, behavior: "smooth" });

  if (folders.length === 0) return null;

  return (
    <div className="mb-8 relative group">
      <div className="flex items-center gap-2 mb-3 ml-1">
        <h2 className="text-white font-bold text-lg tracking-wide">{collection.title}</h2>
        <span className="text-[11px] bg-white/10 text-gray-300 font-semibold px-2 py-0.5 rounded-full border border-white/5">
          {folders.length}
        </span>
      </div>

      <div className="relative">
        <div ref={rowRef} className="flex gap-4 overflow-x-auto hide-scrollbar pb-6 pt-2 px-1.5">
          {folders.map((folder) => {
            const shape = folder.tileShape || "landscape";

            // Layout size classes based on tileShape
            let sizeClass = "w-56 sm:w-64 aspect-video"; // Default landscape
            if (shape === "wide") sizeClass = "w-56 sm:w-64 md:w-72 h-29.5 sm:h-33.75";
            else if (shape === "square") sizeClass = "w-36 sm:w-40 aspect-square";
            else if (shape === "poster") sizeClass = "w-36 sm:w-40 aspect-2/3";

            // Count of sources in this folder
            const sourceCount = (folder.sources?.length || folder.catalogSources?.length || 0);

            return (
              <div
                key={folder.id}
                onClick={() => onSelectFolder(folder)}
                className={`row-card cursor-pointer rounded-xl relative group/card shrink-0 transition-all duration-300 hover:scale-105 hover:z-10 shadow-lg border border-white/5 hover:border-white/20 overflow-hidden ${sizeClass}`}
              >
                {/* Source count badge at top-left */}
                {sourceCount > 0 && (
                  <div className="absolute top-2 left-2 z-20 bg-black/70 backdrop-blur-md text-white text-[10px] font-bold w-5 h-5 flex items-center justify-center rounded-full border border-white/10">
                    {sourceCount}
                  </div>
                )}

                <div className="w-full h-full relative bg-linear-to-br from-[#202020] to-[#151515] flex flex-col items-center justify-center p-3 text-center">
                  {folder.coverImageUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={normalizeGithubUrl(folder.coverImageUrl)}
                      alt={folder.title}
                      className="absolute inset-0 w-full h-full object-cover transition-opacity duration-700 opacity-0"
                      loading="lazy"
                      decoding="async"
                      onLoad={(e) => (e.currentTarget.style.opacity = '1')}
                      ref={(img) => { if (img?.complete) { img.style.transition = 'none'; img.style.opacity = '1'; } }}
                    />
                  ) : null}

                  {/* Gradient overlay for cover image cards */}
                  {folder.coverImageUrl && !folder.hideTitle && (
                    <div className="absolute inset-0 bg-linear-to-t from-black/95 via-black/50 to-transparent z-1" />
                  )}

                  {/* Render content layout */}
                  {folder.coverImageUrl ? (
                    // With Background Image: Place title at bottom left
                    !folder.hideTitle && (
                      <div className="absolute bottom-3 left-3 right-3 z-10 text-left">
                        <span className="text-white font-extrabold text-[14px] tracking-wide uppercase line-clamp-2 drop-shadow-md">
                          {folder.title}
                        </span>
                      </div>
                    )
                  ) : (
                    // Without Background Image: Centered large title
                    <div className="relative z-10 flex flex-col items-center gap-1.5 w-full justify-center h-full">
                      {folder.coverEmoji && (
                        <span className="text-3xl mb-1 drop-shadow-sm">{folder.coverEmoji}</span>
                      )}
                      {!folder.hideTitle && (
                        <span className="text-white font-black text-base tracking-widest uppercase line-clamp-2 px-2">
                          {folder.title}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Floating row navigation arrows rendered after row to ensure top stacking context */}
        {canScrollLeft && (
          <button
            onClick={scrollLeft}
            className="absolute left-2 top-1/2 -translate-y-1/2 z-40 w-10 h-10 bg-black/85 hover:bg-black group-hover:backdrop-blur-md border border-white/30 rounded-full flex items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-all hover:scale-110 active:scale-95 shadow-2xl cursor-pointer pointer-events-auto"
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
            className="absolute right-2 top-1/2 -translate-y-1/2 z-40 w-10 h-10 bg-black/85 hover:bg-black group-hover:backdrop-blur-md border border-white/30 rounded-full flex items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-all hover:scale-110 active:scale-95 shadow-2xl cursor-pointer pointer-events-auto"
            aria-label="Scroll right"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-4 h-4">
              <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Renders a folder as a horizontal row of movies/shows directly on the page.
 * Used when a collection is configured with viewMode = "ROWS".
 */
function FolderAsMovieRow({
  folder,
  rowIndex,
  addonUrlById,
  onSelectMovie,
}: {
  folder: CollectionFolder;
  rowIndex: number;
  addonUrlById: Map<string, string> | null;
  onSelectMovie: (m: TMDBMovie) => void;
}) {
  const [metas, setMetas] = useState<CatalogMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [nearViewport, setNearViewport] = useState(rowIndex < 3);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  const handleHeaderClick = () => {
    router.push(`/collection/${encodeURIComponent(folder.id)}`);
  };

  useEffect(() => {
    if (nearViewport) return;
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setNearViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNearViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: "700px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [nearViewport]);

  useEffect(() => {
    if (!nearViewport) return;
    let active = true;
    const controller = new AbortController();
    const resolveSourceUrl = (s: CollectionSource): { url?: string; catalogId?: string; isTmdb: boolean } => {
      if (s.provider === "tmdb" || s.tmdbSourceType || (!s.provider && !s.addonId && !s.catalogId)) {
        return { isTmdb: true };
      }
      let url = s.url || (s.addonId ? addonUrlById?.get(s.addonId) : undefined);
      let catalogId = s.catalogId;
      if (url && url.includes("v3-cinemeta.strem.io")) {
        if (catalogId === "imdbRating" || catalogId === "featured") {
          url = "https://cinemeta-catalogs.strem.io/imdbRating/manifest.json";
          catalogId = "imdbRating";
        } else {
          url = "https://cinemeta-catalogs.strem.io/top/manifest.json";
          catalogId = "top";
        }
      }
      return { url, catalogId, isTmdb: false };
    };

    const loadData = async () => {
      const sources: CollectionSource[] = (folder.sources && folder.sources.length > 0)
        ? folder.sources
        : (folder.catalogSources || []).map((c) => ({ provider: "addon", ...c }));
      const hasAddonSourcesNeedingLookup = sources.some(
        (s) => (!s.provider || s.provider === "addon") && !s.url,
      );
      if (hasAddonSourcesNeedingLookup && !addonUrlById) return;

      const dedupeMetas = (lists: CatalogMeta[][]) => {
        const seen = new Set<string>();
        return lists.flat().filter((m) => {
          if (!m.id || seen.has(m.id)) return false;
          seen.add(m.id);
          return true;
        });
      };

      try {
        const cachedLists = sources.map((s) => {
          const resolved = resolveSourceUrl(s);
          if (resolved.isTmdb || !resolved.url || !s.type || !resolved.catalogId) return [];
          return readCachedCollectionCatalog(resolved.url, s.type, resolved.catalogId, s.genre) ?? [];
        });
        const cachedUnique = dedupeMetas(cachedLists);
        if (active && cachedUnique.length > 0) {
          setMetas(cachedUnique);
          setLoading(false);
        }

        const metaLists = await scheduleCatalogRow(rowIndex, controller.signal, () =>
          Promise.all(
            sources.map(async (s) => {
              const resolved = resolveSourceUrl(s);
              if (resolved.isTmdb) return fetchTmdbCollectionSource(s);
              if (!resolved.url || !s.type || !resolved.catalogId) return [];
              return fetchCollectionCatalog(resolved.url, s.type, resolved.catalogId, s.genre, undefined, controller.signal);
            }),
          ),
        );

        if (!active || controller.signal.aborted) return;
        const unique = dedupeMetas(metaLists);
        if (unique.length > 0 || cachedUnique.length === 0) {
          setMetas(unique);
        }
      } catch (err) {
        if (!controller.signal.aborted) console.error("Failed to load movie row", err);
      } finally {
        if (active) setLoading(false);
      }
    };
    loadData();
    return () => {
      active = false;
      controller.abort();
    };
  }, [folder.id, folder.sources, folder.catalogSources, addonUrlById, nearViewport, rowIndex]);

  const handleMovieClick = async (meta: CatalogMeta) => {
    setResolvingId(meta.id);
    try {
      const movie = await resolveCatalogTitle(meta, {
        name: meta.name,
        year: extractYear(meta.releaseInfo) || undefined,
      });
      if (movie) onSelectMovie(movie);
    } catch (e) {
      console.error(e);
    } finally {
      setResolvingId(null);
    }
  };

  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);
  const [preloadedIndices, setPreloadedIndices] = useState<Set<number>>(() => new Set());

  const checkScroll = () => {
    if (!rowRef.current) return;
    const { scrollLeft, scrollWidth, clientWidth } = rowRef.current;
    setCanScrollLeft(scrollLeft > 10);
    setCanScrollRight(scrollLeft + clientWidth < scrollWidth - 10);
  };

  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    const observer = new ResizeObserver(checkScroll);
    observer.observe(el);
    el.addEventListener("scroll", checkScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", checkScroll);
      observer.disconnect();
    };
  }, [metas]);

  useEffect(() => {
    const el = rowRef.current;
    if (!el || loading || metas.length === 0 || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const revealed: number[] = [];
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const idx = Number((entry.target as HTMLElement).dataset.cardIdx);
          if (Number.isInteger(idx)) revealed.push(idx);
          observer.unobserve(entry.target);
        }
        if (revealed.length > 0) {
          setPreloadedIndices((prev) => {
            const next = new Set(prev);
            let changed = false;
            for (const idx of revealed) {
              if (!next.has(idx)) {
                next.add(idx);
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        }
      },
      { root: el, rootMargin: "0px 420px 0px 120px", threshold: 0 },
    );
    for (const child of Array.from(el.children)) {
      if ((child as HTMLElement).dataset.cardIdx !== undefined) {
        observer.observe(child);
      }
    }
    return () => observer.disconnect();
  }, [metas, loading]);

  const scrollLeft = () => rowRef.current?.scrollBy({ left: -600, behavior: "smooth" });
  const scrollRight = () => rowRef.current?.scrollBy({ left: 600, behavior: "smooth" });

  if (!loading && metas.length === 0) return null;

  const shape = folder.tileShape || "poster";
  const landscape = shape === "landscape" || shape === "wide";

  return (
    <div ref={containerRef} className="mb-8 relative group">
      <div
        onClick={handleHeaderClick}
        className="flex items-center gap-2 cursor-pointer group/header w-fit mb-3 ml-1"
      >
        <h2 className="text-white font-semibold text-[17px] group-hover/header:text-white/80 transition-colors">
          {folder.title}
        </h2>
        <div className="w-6 h-6 rounded-full bg-white/10 group-hover/header:bg-white/25 flex items-center justify-center text-white transition-colors">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} className="w-3.5 h-3.5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
          </svg>
        </div>
      </div>
      <div className="relative">
        <div ref={rowRef} className="flex items-start gap-4 overflow-x-auto hide-scrollbar pb-4 pt-2 px-1.5">
          {loading ? (
            <div className="flex gap-4 overflow-hidden">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className={`shrink-0 ${landscape ? "w-56 sm:w-64" : "w-36 sm:w-40"}`}>
                  <div className={`animate-pulse rounded-xl bg-white/5 ${landscape ? "aspect-video" : "aspect-2/3"}`} />
                  <div className="mt-2 h-5 w-4/5 rounded bg-white/10 animate-pulse" />
                  <div className="mt-0.5 h-4 w-1/3 rounded bg-white/5 animate-pulse" />
                </div>
              ))}
            </div>
          ) : (
            metas.map((meta, idx) => (
              <MediaPosterCard
                key={`${meta.id}-${idx}`}
                cardIndex={idx}
                title={meta.name}
                subtitle={extractYear(meta.releaseInfo)}
                posterUrl={meta.poster ? normalizeGithubUrl(meta.poster) : null}
                variant={landscape ? "landscape" : "poster"}
                priority={rowIndex < 2 && idx < 4}
                eager={preloadedIndices.has(idx)}
                resolving={resolvingId === meta.id}
                onClick={() => handleMovieClick(meta)}
              />
            ))
          )}
        </div>

        {/* Floating row navigation arrows rendered after row to ensure top stacking context */}
        {canScrollLeft && (
          <button
            onClick={scrollLeft}
            className="hidden sm:flex absolute left-2 top-[calc(50%-1.5rem)] -translate-y-1/2 z-40 w-10 h-10 bg-black/85 hover:bg-black group-hover:backdrop-blur-md border border-white/25 rounded-full items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-all hover:scale-105 active:scale-95 shadow-2xl cursor-pointer pointer-events-auto"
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
            className="hidden sm:flex absolute right-2 top-[calc(50%-1.5rem)] -translate-y-1/2 z-40 w-10 h-10 bg-black/85 hover:bg-black group-hover:backdrop-blur-md border border-white/25 rounded-full items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-all hover:scale-105 active:scale-95 shadow-2xl cursor-pointer pointer-events-auto"
            aria-label="Scroll right"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-4 h-4">
              <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
            </svg>
          </button>
        )}
      </div>
    </div>
  );
}

