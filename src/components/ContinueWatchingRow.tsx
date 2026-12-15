"use client";

import { findRecentAddonPlayback, playerRoute } from "@/lib/playerRoute";
import { fetchKitsuResumeMetadata, metadataImage } from "@/lib/addonMetadata";
import { isKitsuSeriesId, selectKitsuResumeEpisode } from "@/lib/addonEpisodeState";

import React, { useEffect, useId, useState, useRef } from "react";
import { createPortal } from "react-dom";
import { Info, LoaderCircle, X } from "lucide-react";
import { clearContinueWatching, getCloudWatchProgress, getWatchProgress, hasPendingProgressRemoval, WatchProgress, syncWatchProgressFromCloud } from "@/lib/watchProgress";
import { isRemovedProgress, progressId, progressType } from "@/lib/progressRemoval";
import { useDialogFocus } from "@/lib/useDialogFocus";
import { useLockBodyScroll } from "@/lib/useLockBodyScroll";
import { getLocalPlaybackSettings } from "@/lib/playbackSettings";
import { getLibraryScope } from "@/lib/library";
import { getWatchedRows, isResumeHidden, subscribeWatched } from "@/lib/watchedHistory";
import { TMDB_IMAGE_W500, TMDBMovie, resolveStremioIdToMovie } from "@/lib/tmdb";
import { extractYear } from "@/lib/searchUtils";
import MediaPosterCard from "./MediaPosterCard";
import StreamPickerModal from "./StreamPickerModal";
import { StreamItem } from "@/lib/addonService";

interface TmdbResolutionEntry {
  tmdbData: TMDBMovie | null;
  tmdbId?: number;
  title?: string;
  kitsuDisplay?: NonNullable<Awaited<ReturnType<typeof fetchKitsuResumeMetadata>>>;
}

export interface EnrichedWatchProgress extends WatchProgress {
  tmdbData?: TMDBMovie | null;
}

type ContinueWatchingItem = EnrichedWatchProgress & Pick<TmdbResolutionEntry, "kitsuDisplay"> & { scope: string; resumeIds: string[]; through: number; metadataReady: boolean };
type ResumeMetadataCacheEntry = { metadata?: TmdbResolutionEntry; request: Promise<void>; retryAt?: number };

let cachedEnrichedItems: { scope: string; items: ContinueWatchingItem[] } | undefined;
const tmdbResolutionCache = new Map<string, ResumeMetadataCacheEntry>();
const METADATA_BATCH_SIZE = 4;
// Dialog dismissal restores focus to its trigger. Reveal the row actions only for visible keyboard focus or hover.
const cornerAction = "absolute top-2 z-30 grid size-10 place-items-center rounded-full border border-white/20 bg-black/75 text-white transition-colors [@media(pointer:coarse)]:size-11 [@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover/resume:opacity-100 group-has-[:focus-visible]/resume:opacity-100 focus-visible:opacity-100";

function needsResumeMetadata(entry: ResumeMetadataCacheEntry | undefined) {
  return !entry?.metadata || (entry.retryAt !== undefined && entry.retryAt <= Date.now());
}

function metadataKey(scope: string, item: WatchProgress) {
  return JSON.stringify([scope, progressType(item.type), progressId(item.id)]);
}

function resumeWeight(item: WatchProgress) {
  return item.updatedAt - (progressType(item.type) === "series" && (item.season == null || item.episode == null)
    ? 1_000_000_000_000 : 0);
}


async function resolveResumeMetadata(p: WatchProgress, scope: string): Promise<TmdbResolutionEntry> {
  if (p.id.startsWith("local_")) return { tmdbData: null };
  try {
    if (String(p.id).startsWith("torbox_")) {
      const parts = String(p.id).split("_");
      const torrentId = parseInt(parts[1]);

      // Dynamically import to avoid breaking components that don't need torbox.ts
      const { getTorboxApiKey, getTorboxTorrent } = await import("@/lib/torbox");
      if (getLibraryScope() !== scope) return { tmdbData: null };
      const key = getTorboxApiKey();
      if (key) {
        const tboxItem = await getTorboxTorrent(key, torrentId);
        if (tboxItem && tboxItem.name) {
          const name = tboxItem.name;
          let cleanTitle = "";
          let year = "";
          let isTv = false;

          // Try parsing TV show format (e.g. S01E01)
          const tvMatch = name.match(/^(.+?)(?:\b[sS]\d{1,2}[eE]\d{1,2}\b)/i);
          if (tvMatch) {
            cleanTitle = tvMatch[1].replace(/[\.\_]/g, " ").trim();
            isTv = true;
          } else {
            // Fallback to movie format with Year
            const movieMatch = name.match(/^(.+?)(?:\b(19\d{2}|20\d{2})\b)/i);
            if (movieMatch) {
              cleanTitle = movieMatch[1].replace(/[\.\_]/g, " ").trim();
              year = movieMatch[2];
            }
          }

          let tmdbData = null;
          if (cleanTitle) {
            const { searchTmdb } = await import("@/lib/tmdb");
            tmdbData = await searchTmdb(cleanTitle, year || undefined, isTv ? "tv" : "movie");
          }

          const resolvedTitle = (tmdbData ? (tmdbData.title || tmdbData.name) : tboxItem.name) || p.title || "Stream";
          const resVal = { tmdbData, title: resolvedTitle };
          return resVal;
        }
      }
      const resVal = { tmdbData: null };
      return resVal;
    }

    const tmdbType = p.type === "series" ? "tv" : p.type;
    const addonMovie = findRecentAddonPlayback(String(p.id), tmdbType);
    if (!addonMovie && tmdbType === "tv" && isKitsuSeriesId(p.id)) {
      const kitsuDisplay = await fetchKitsuResumeMetadata(p.id, () => getLibraryScope() === scope);
      return { tmdbData: null, kitsuDisplay: kitsuDisplay ?? undefined };
    }
    const rawId = /^(?:tt|tmdb:)/.test(String(p.id)) ? String(p.id) : `tmdb:${p.id}`;
    const movie = addonMovie ?? await resolveStremioIdToMovie(rawId, tmdbType);
    const resVal = { tmdbData: movie, tmdbId: movie?.addon?.tmdbId ?? (typeof movie?.id === "number" ? movie.id : undefined) };
    return resVal;
  } catch {
    return { tmdbData: null };
  }
}

function loadResumeMetadata(key: string, item: WatchProgress, scope: string) {
  const cached = tmdbResolutionCache.get(key);
  if (cached && (!cached.metadata || !needsResumeMetadata(cached))) return cached.request;
  const entry: ResumeMetadataCacheEntry = {
    request: resolveResumeMetadata(item, scope).then((metadata) => {
      entry.metadata = metadata;
      if (isKitsuSeriesId(item.id) && !metadata.kitsuDisplay && !metadata.tmdbData) entry.retryAt = Date.now() + 60_000;
      if (tmdbResolutionCache.size > 256) {
        for (const [oldKey, old] of tmdbResolutionCache) {
          if (!old.metadata || oldKey === key) continue;
          tmdbResolutionCache.delete(oldKey);
          break;
        }
      }
    }),
  };
  tmdbResolutionCache.set(key, entry);
  return entry.request;
}

export default function ContinueWatchingRow({ first: _unused, onSelectMovie }: { first?: boolean; onSelectMovie: (movie: TMDBMovie) => void }) {
  void _unused;
  const [enrichedItems, setEnrichedItems] = useState<ContinueWatchingItem[]>(() =>
    cachedEnrichedItems && cachedEnrichedItems.scope === getLibraryScope() ? cachedEnrichedItems.items : [],
  );
  const [picker, setPicker] = useState<EnrichedWatchProgress | null>(null);
  const [loadingDetails, setLoadingDetails] = useState<string | null>(null);
  const [detailsError, setDetailsError] = useState("");
  const detailsRequest = useRef<AbortController | null>(null);
  const [confirmation, setConfirmation] = useState<{ item: ContinueWatchingItem; title: string } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{ message: string } | null>(null);
  const [pending, setPending] = useState(() => hasPendingProgressRemoval());
  const rowRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const confirmPanel = useDialogFocus(Boolean(confirmation), () => setConfirmation(null));
  useLockBodyScroll(Boolean(confirmation));

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => {
      setNotice((current) => current === notice ? null : current);
    }, 4000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  useEffect(() => {
    let request = 0;
    let queued = false;
    let disposed = false;
    let lastScope = getLibraryScope();

    function loadCached() {
      const sequence = ++request;
      const scope = getLibraryScope();
      if (!scope) return;
      const settings = getLocalPlaybackSettings();
      const local = getWatchProgress().filter((item) => settings.localWatchHistoryEnabled || !item.id.startsWith("local_"));
      const cloud: WatchProgress[] = getCloudWatchProgress().map((row) => ({
        id: String(row.content_id), type: row.content_type, title: "Stream", poster: "",
        season: row.season ?? undefined, episode: row.episode ?? undefined, videoId: row.video_id ?? undefined,
        currentTime: row.position / 1000, duration: row.duration / 1000, updatedAt: row.last_watched,
      }));
      const watched = getWatchedRows();
      const unique = new Map<string, WatchProgress>();
      for (const item of [...local, ...cloud]) {
        if (isResumeHidden(item.id, item.type, item.updatedAt, item.season, item.episode, undefined, watched)) continue;
        const key = JSON.stringify([metadataKey(scope, item), item.season, item.episode]);
        const existing = unique.get(key);
        if (!existing || resumeWeight(item) > resumeWeight(existing)) {
          unique.set(key, existing && item.title === "Stream" ? { ...item, title: existing.title, poster: existing.poster, tmdbId: existing.tmdbId } : item);
        }
      }

      const progress = [...unique.values()].sort((a, b) => b.updatedAt - a.updatedAt);
      const hiddenByAlias = new WeakMap<WatchProgress, boolean>();
      const active = () => !disposed && sequence === request && scope === getLibraryScope();
      const publish = () => {
        if (!active()) return;
        const groups = new Map<string, ContinueWatchingItem>();
        for (const row of progress) {
          const info = tmdbResolutionCache.get(metadataKey(scope, row))?.metadata;
          if (!info && row.title === "Stream") continue;
          const item = { ...row, ...info, tmdbId: info?.tmdbId ?? row.tmdbId };
          const nativeId = item.tmdbData?.addon || item.id.startsWith("torbox_") ? undefined : item.tmdbData?.id ?? item.tmdbId;
          if (info && nativeId != null && progressId(nativeId) !== progressId(item.id)) {
            let hidden = hiddenByAlias.get(row);
            if (hidden === undefined) {
              hidden = isResumeHidden(item.id, item.type, item.updatedAt, item.season, item.episode, String(nativeId), watched);
              hiddenByAlias.set(row, hidden);
            }
            if (hidden) continue;
          }
          const group = JSON.stringify([progressType(item.type), String(item.tmdbData?.id ?? nativeId ?? progressId(item.id))]);
          const existing = groups.get(group);
          const preferred = existing && resumeWeight(existing) >= resumeWeight(item) ? existing : item;
          groups.set(group, {
            ...preferred,
            scope,
            resumeIds: [...new Set([...(existing?.resumeIds ?? []), item.id,
              ...(nativeId == null ? [] : [String(nativeId)]), ...(nativeId != null && item.tmdbData?.imdb_id ? [item.tmdbData.imdb_id] : [])])],
            through: Math.max(existing?.through ?? item.updatedAt, item.updatedAt),
            metadataReady: Boolean(info) && (existing?.metadataReady ?? true),
          });
        }
        const items = [...groups.values()].sort((a, b) => b.updatedAt - a.updatedAt);
        cachedEnrichedItems = { scope, items };
        setEnrichedItems(items);
      };

      publish();
      const missing = new Map<string, WatchProgress>();
      for (const item of progress) {
        const key = metadataKey(scope, item);
        if (needsResumeMetadata(tmdbResolutionCache.get(key)) && !missing.has(key)) missing.set(key, item);
      }
      const lookups = [...missing];
      void (async () => {
        for (let start = 0; active() && start < lookups.length; start += METADATA_BATCH_SIZE) {
          await Promise.all(lookups.slice(start, start + METADATA_BATCH_SIZE).map(([key, item]) => loadResumeMetadata(key, item, scope)));
          publish();
        }
      })();
    }

    const refresh = () => {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        if (disposed) return;
        setPending(hasPendingProgressRemoval(lastScope));
        loadCached();
      });
    };

    const handleProfileChange = () => {
      const scope = getLibraryScope();
      if (scope === lastScope) return;
      lastScope = scope;
      request++;
      setEnrichedItems([]);
      setConfirmation(null);
      setPicker(null);
      detailsRequest.current?.abort();
      detailsRequest.current = null;
      setLoadingDetails(null);
      setDetailsError("");
      setNotice(null);
      refresh();
      void syncWatchProgressFromCloud();
    };
    const reloadCached = () => {
      if (getLibraryScope() !== lastScope) handleProfileChange();
      else refresh();
    };
    const stopWatching = subscribeWatched(reloadCached);
    const onStorage = (event: StorageEvent) => {
      if (lastScope && event.key?.endsWith(lastScope) &&
        /^nuvio_(?:progress_removals_|cloud_progress_|watch_progress:owner:)/.test(event.key)) reloadCached();
    };

    refresh();
    void syncWatchProgressFromCloud();
    window.addEventListener("nuvio:profile-changed", handleProfileChange);
    window.addEventListener("nuvio:library-updated", handleProfileChange);
    window.addEventListener("storage", onStorage);
    window.addEventListener("nuvio:watch-progress-updated", reloadCached);
    return () => {
      disposed = true;
      detailsRequest.current?.abort();
      stopWatching();
      window.removeEventListener("nuvio:profile-changed", handleProfileChange);
      window.removeEventListener("nuvio:library-updated", handleProfileChange);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("nuvio:watch-progress-updated", reloadCached);
    };
  }, []);

  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  const cardCount = enrichedItems.length;

  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    let frame = 0;
    const scheduleCheck = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const { scrollLeft, scrollWidth, clientWidth } = el;
        setCanScrollLeft(scrollLeft > 10);
        setCanScrollRight(scrollLeft + clientWidth < scrollWidth - 10);
      });
    };
    scheduleCheck();
    el.addEventListener("scroll", scheduleCheck, { passive: true });
    window.addEventListener("resize", scheduleCheck);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", scheduleCheck);
      window.removeEventListener("resize", scheduleCheck);
    };
  }, [cardCount]);

  if (!enrichedItems.length && !notice && !pending && !confirmation) return null;

  function confirmClear() {
    if (!confirmation) return;
    const { item, title } = confirmation;
    try {
      const removal = { type: item.type, ids: item.resumeIds, through: item.through };
      if (!clearContinueWatching(item.scope, removal)) {
        setConfirmation(null);
        return;
      }
      setEnrichedItems((rows) => rows.filter((row) =>
        row.scope !== item.scope || !isRemovedProgress([removal], row.id, row.type, row.updatedAt)));
      setConfirmation(null);
      setNotice({ message: `Cleared progress for ${title}.` });
      requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }));
    } catch {
      setError("Couldn’t clear progress on this device. Try again.");
    }
  }

  const scrollLeft = () => rowRef.current?.scrollBy({ left: -600, behavior: "smooth" });
  const scrollRight = () => rowRef.current?.scrollBy({ left: 600, behavior: "smooth" });

  const cancelDetails = () => {
    detailsRequest.current?.abort();
    detailsRequest.current = null;
    setLoadingDetails(null);
    setDetailsError("");
  };

  const handleDetails = async (item: ContinueWatchingItem) => {
    const key = metadataKey(item.scope, item);
    if (loadingDetails === key || getLibraryScope() !== item.scope) return;
    cancelDetails();
    if (item.tmdbData) {
      onSelectMovie(item.tmdbData);
      return;
    }
    if (!item.kitsuDisplay) return;

    const request = new AbortController();
    detailsRequest.current = request;
    setLoadingDetails(key);
    try {
      const movie = await item.kitsuDisplay.resolveDetails(request.signal);
      if (!request.signal.aborted && getLibraryScope() === item.scope) onSelectMovie(movie);
    } catch {
      if (!request.signal.aborted) setDetailsError("Couldn’t load title details. Try again.");
    } finally {
      if (detailsRequest.current === request) {
        detailsRequest.current = null;
        setLoadingDetails(null);
      }
    }
  };

  const handlePlay = async (item: EnrichedWatchProgress) => {
    cancelDetails();
    if (String(item.id).startsWith("torbox_")) {
      const parts = String(item.id).split("_");
      if (parts.length >= 3) {
        const torrentId = parseInt(parts[1]);
        const fileId = parseInt(parts[2]);

        import("@/lib/torbox").then(async ({ getTorboxApiKey, requestTorboxLink }) => {
          const key = getTorboxApiKey();
          if (key) {
            const link = await requestTorboxLink(key, torrentId, fileId);
            if (link) {
              window.location.href = playerRoute(`/player?id=${item.id}&type=${item.type}&url=${encodeURIComponent(link)}`);
              return;
            }
          }
          alert("Could not resolve TorBox stream. Ensure your API key is configured.");
        });
        return;
      }
    }
    setPicker(item);
  };

  const handleStreamSelected = (stream: StreamItem) => {
    if (!picker) return;
    const url = stream.url ? encodeURIComponent(stream.url) : "";
    let route = `/player?id=${picker.id}&type=${picker.type}&url=${url}`;
    if (stream.headers) {
      route += `&headers=${encodeURIComponent(JSON.stringify(stream.headers))}`;
    }
    if (picker.season != null && picker.episode != null) route += `&s=${picker.season}&e=${picker.episode}`;
    if (stream.addonUrl) {
      try { sessionStorage.setItem("nuvio.currentAddonUrl", stream.addonUrl); } catch { /* ignore */ }
    }
    setPicker(null);
    window.location.href = playerRoute(route, picker.tmdbData?.addon ? picker.tmdbData : undefined);
  };

  return (
    <>
      <div className="mb-8 relative group">
        <h2 ref={headingRef} tabIndex={-1} className="text-white font-semibold text-[17px] mb-3 ml-1">Continue Watching</h2>
        {detailsError && <p role="status" className="mb-2 ml-1 text-sm text-(--nuvio-text-muted)">{detailsError}</p>}
        {(notice || pending) && (
          <div className="mb-2 flex flex-wrap items-center gap-x-3 px-1 text-sm text-(--nuvio-text-muted)">
            <span role="status">
              {notice?.message}{notice && pending ? " " : ""}{pending ? "Cloud sync pending." : ""}
            </span>
            {pending && <button type="button" className="min-h-11 rounded-lg px-2 text-white underline" onClick={() => void syncWatchProgressFromCloud()}>Retry sync</button>}
          </div>
        )}

        {enrichedItems.length > 0 && <div className="relative">
          <div
            ref={rowRef}
            className="flex items-start gap-4 overflow-x-auto hide-scrollbar pb-4 pt-2 px-1.5"
          >
            {enrichedItems.map((item, idx) => {
              const data = item.tmdbData;
              const kitsuEpisodes = item.kitsuDisplay?.episodes ?? (isKitsuSeriesId(item.id) ? data?.addon?.episodes : undefined);
              const episode = kitsuEpisodes && selectKitsuResumeEpisode(kitsuEpisodes, item.videoId, item.season, item.episode);
              const imgSrc = metadataImage(episode?.thumbnail, TMDB_IMAGE_W500) ??
                metadataImage(item.kitsuDisplay?.artwork || data?.backdrop_path || data?.poster_path || item.poster, TMDB_IMAGE_W500);

              const isTorbox = String(item.id).startsWith("torbox_");
              const title_ = isTorbox
                ? (item.title !== "Stream" ? item.title : "TorBox Media")
                : (item.kitsuDisplay?.title || data?.title || data?.name || (item.title !== "Stream" ? item.title : "Resume Playback"));
              const rawYear = item.kitsuDisplay?.year || extractYear(data?.release_date || data?.first_air_date);
              const episodeBadge = item.season && item.episode ? `S${item.season} E${item.episode}` : "";
              const subtitle =
                [episodeBadge, episode?.title || rawYear].filter(Boolean).join(" · ") ||
                (isTorbox ? "TorBox Cloud" : "");
              const percent = item.duration > 0 ? (item.currentTime / item.duration) * 100 : 0;
              const detailsBusy = loadingDetails === metadataKey(item.scope, item);

              return (
                <div key={`${item.type}:${item.id}`} className="group/resume relative shrink-0">
                <MediaPosterCard
                  title={title_}
                  subtitle={subtitle}
                  posterUrl={imgSrc}
                  variant="landscape"
                  priority={idx < 4}
                  progressPct={percent}
                  ariaLabel={`Resume ${title_}${episodeBadge ? ` ${episodeBadge}` : ""}`}
                  onClick={() => handlePlay(item)}
                  fallbackContent={
                    isTorbox ? (
                      <div className="w-full h-full bg-linear-to-br from-[#0f172a] to-[#020617] flex flex-col items-center justify-center text-white">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-8 h-8 text-blue-500 mb-1.5">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12" />
                        </svg>
                        <span className="font-bold text-sm tracking-wide text-blue-100">TorBox</span>
                        <span className="text-[10px] text-blue-400/80">Cloud Storage</span>
                      </div>
                    ) : undefined
                  }
                />
                  {(data || item.kitsuDisplay) && (
                    <button
                      type="button"
                      aria-label={`View details for ${title_}`}
                      aria-haspopup="dialog"
                      aria-busy={detailsBusy}
                      title="View details"
                      onClick={() => void handleDetails(item)}
                      className={`${cornerAction} start-2 hover:bg-(--nuvio-bg-elevated) focus-visible:bg-(--nuvio-bg-elevated)`}
                    >
                      {detailsBusy ? <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <Info aria-hidden="true" className="size-4" />}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!item.metadataReady}
                    aria-label={`Clear progress for ${title_}`}
                    title="Clear progress"
                    onClick={() => { cancelDetails(); setError(""); setConfirmation({ item, title: title_ }); }}
                    className={`${cornerAction} end-2 hover:bg-(--nuvio-danger-hover) focus-visible:bg-(--nuvio-danger-hover) disabled:hidden`}
                  >
                    <X aria-hidden="true" className="size-4" strokeWidth={2.5} />
                  </button>
                </div>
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
        </div>}
      </div>

      {confirmation && createPortal(
        <div
          className="nuvio-dialog-frame fixed inset-0 z-120 grid place-items-center bg-black/75"
          onClick={(event) => { if (event.target === event.currentTarget) setConfirmation(null); }}
        >
          <div
            ref={confirmPanel}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
            tabIndex={-1}
            className="nuvio-dialog-height w-full max-w-sm overflow-y-auto overscroll-contain rounded-3xl border border-white/15 bg-(--nuvio-bg-card) p-5 text-white"
          >
            <h2 id={titleId} className="text-lg font-semibold">Clear watch progress?</h2>
            <p id={descriptionId} className="mt-2 wrap-anywhere text-sm text-white/75">
              Clear saved resume positions for <strong>{confirmation.title}</strong> on this profile. Your saved library and watched history will stay intact.
            </p>
            {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" data-initial-focus onClick={() => setConfirmation(null)} className="min-h-11 rounded-xl bg-white/10 px-4 text-sm font-semibold hover:bg-white/15">Cancel</button>
              <button type="button" onClick={confirmClear} className="min-h-11 rounded-xl bg-(--nuvio-danger) px-4 text-sm font-semibold text-(--nuvio-on-danger) hover:bg-(--nuvio-danger-hover)">Clear progress</button>
            </div>
          </div>
        </div>, document.body,
      )}

      {picker && (
        <StreamPickerModal
          metadata={picker.tmdbData?.addon ? picker.tmdbData : undefined}
          tmdbId={picker.tmdbId ?? picker.id}
          type={picker.type}
          season={picker.season}
          episode={picker.episode}
          onClose={() => setPicker(null)}
          onPlayStream={handleStreamSelected}
        />
      )}
    </>
  );
}
