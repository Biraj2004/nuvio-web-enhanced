"use client";

import React, { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { RefreshCw } from "lucide-react";
import { TMDBMovie, fetchExternalIds, resolveStremioIdToMovie } from "@/lib/tmdb";
import { canRequestAddonStreams, StreamItem, fetchUserAddons, fetchStreamsFromAddon } from "@/lib/addonService";
import {
  fetchPlugins,
  getPluginsEnabledGlobal,
  getGroupPluginsByRepo,
  loadScraperSettings,
} from "@/lib/plugins";
import { config } from "@/lib/config";
import { shouldUseAddonEpisodes } from "@/lib/addonMetadata";
import { executeScraper } from "@/lib/pluginRuntime";
import { useDialogFocus } from "@/lib/useDialogFocus";
import { useLockBodyScroll } from "@/lib/useLockBodyScroll";
import { useProfiles } from "@/lib/useProfiles";
import { useAuth } from "@/lib/useAuth";
import StreamLinkActions from "./StreamLinkActions";
import {
  getVisibleStreamSources,
  orderStreamAddons,
  replaceStreamAddonSources,
  resolveStreamEpisodeState,
  settleStreamSource,
  type StreamSource,
} from "@/lib/streamPickerState";

const addonLoadError = "Couldn’t load your installed add-ons. Try reloading.";

interface StreamPickerModalProps {
  tmdbId: number | string;
  metadata?: TMDBMovie;
  type: string;
  season?: number;
  episode?: number;
  episodeUnavailable?: boolean;
  onClose: () => void;
  onPlayStream: (stream: StreamItem) => void;
}

export default function StreamPickerModal({ tmdbId, metadata, type: mediaType, season, episode, episodeUnavailable, onClose, onPlayStream }: StreamPickerModalProps) {
  useLockBodyScroll(true);
  const panel = useDialogFocus(true, onClose);
  const { activeProfileId, loading: profilesLoading } = useProfiles();
  const { user, loading: authLoading } = useAuth();
  const owner = user?.id;
  const isSeries = mediaType === "tv" || mediaType === "series" || !!season;

  if (profilesLoading || authLoading) {
    return null;
  }

  return (
    <StreamPickerModalContent
      key={`${tmdbId}:${mediaType}:${season ?? ""}:${episode ?? ""}:${activeProfileId}:${owner ?? "guest"}`}
      tmdbId={tmdbId}
      metadata={metadata}
      isSeries={isSeries}
      season={season}
      episode={episode}
      episodeUnavailable={episodeUnavailable}
      activeProfileId={activeProfileId}
      owner={owner}
      panel={panel}
      onClose={onClose}
      onPlayStream={onPlayStream}
    />
  );
}

function StreamPickerModalContent({
  tmdbId,
  metadata,
  isSeries,
  season,
  episode,
  episodeUnavailable,
  activeProfileId,
  owner,
  panel,
  onClose,
  onPlayStream,
}: {
  tmdbId: number | string;
  metadata?: TMDBMovie;
  isSeries: boolean;
  season?: number;
  episode?: number;
  episodeUnavailable?: boolean;
  activeProfileId: number;
  owner?: string;
  panel: React.RefObject<HTMLDivElement | null>;
  onClose: () => void;
  onPlayStream: (stream: StreamItem) => void;
}) {
  const resultsPanel = useRef<HTMLDivElement>(null);
  const reloadAddons = useRef<(() => void) | null>(null);
  const source = metadata?.addon;
  const addonEpisodes = isSeries && shouldUseAddonEpisodes(source, config.addonEpisodeEnrichment) ? source?.episodes : undefined;
  const { addonEpisode, unavailableEpisode } = resolveStreamEpisodeState({
    isSeries,
    season,
    episode,
    addonEpisodes,
    episodeUnavailable,
  });
  const invalidId = !tmdbId || tmdbId === "NaN";
  const pluginsEnabledInitial = typeof window !== "undefined" ? getPluginsEnabledGlobal() : false;
  const [sources, setSources] = useState<StreamSource[]>([]);
  const [loadingAddons, setLoadingAddons] = useState(!invalidId && !unavailableEpisode);
  const [addonRun, setAddonRun] = useState<"initial" | "idle" | "reload">("initial");
  const [loadingPlugins, setLoadingPlugins] = useState(!invalidId && !unavailableEpisode && pluginsEnabledInitial);
  const [errors, setErrors] = useState<string[]>(() => invalidId ? ["Invalid metadata ID."] : unavailableEpisode ? ["This episode is unavailable from your metadata add-on."] : []);
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [movieData, setMovieData] = useState<TMDBMovie | null>(metadata ?? null);
  const [linkStatus, setLinkStatus] = useState("");
  const streamProxyEnabled = config.streamProxyEnabled;

  useEffect(() => {
    if (invalidId || unavailableEpisode) return;
    const controller = new AbortController();
    const { signal } = controller;
    const pluginsEnabled = getPluginsEnabledGlobal();
    let addonRunInFlight = false;

    const type = isSeries ? "tv" : "movie";
    const addonMediaType = isSeries ? "series" : "movie";
    const safeSeason = season ?? 1;
    const safeEpisode = episode ?? 1;
    const selectedTmdb = source ? source.tmdbId : /^\d+$/.test(String(tmdbId)) ? tmdbId : undefined;
    const providedImdbId = metadata?.imdb_id ?? (typeof tmdbId === "string" && /^tt\d+$/.test(tmdbId) ? tmdbId : null);
    const imdbId = providedImdbId
      ? Promise.resolve(providedImdbId)
      : selectedTmdb == null ? Promise.resolve(null) : fetchExternalIds(selectedTmdb, type, 8000).then((ids) => ids?.imdb_id ?? null).catch(() => null);

    if (!metadata) void resolveStremioIdToMovie(String(tmdbId), type).then((meta) => {
      if (!signal.aborted && meta) setMovieData(meta);
    }).catch(() => {});

    const finish = (id: string, streams: StreamItem[] | null) => {
      if (signal.aborted) return;
      setSources((current) => settleStreamSource(current, id, streams));
      if (!streams || streams.length === 0) {
        setSelectedSourceId((currentId) => (currentId === id ? null : currentId));
      }
    };
    async function loadAddons(manual = false) {
      if (addonRunInFlight || signal.aborted) return;
      addonRunInFlight = true;
      setAddonRun(manual ? "reload" : "initial");
      if (manual) {
        setErrors((current) => current.filter((error) => error !== addonLoadError));
        setLinkStatus("");
      }
      const discoverySignal = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
      let cancelDiscovery: () => void = () => {};
      try {
        const cancelled = new Promise<never>((_, reject) => {
          cancelDiscovery = () => reject(discoverySignal.reason);
          discoverySignal.addEventListener("abort", cancelDiscovery, { once: true });
        });
        const installed = await Promise.race([fetchUserAddons(activeProfileId), cancelled]);
        discoverySignal.throwIfAborted();
        discoverySignal.removeEventListener("abort", cancelDiscovery);
        const addons = orderStreamAddons(installed).filter(canRequestAddonStreams);
        const unique = new Map(addons.map((addon) => [addon.url, addon]));
        const entries = [...unique.values()].map((addon) => ({ addon, id: `addon:${addon.url}`, name: addon.name }));
        setSources((current) => replaceStreamAddonSources(current, entries.map(({ id, name }) => ({ id, name }))));
        setSelectedSourceId((currentId) => currentId?.startsWith("addon:") && !entries.some(({ id }) => id === currentId) ? null : currentId);
        setLoadingAddons(false);
        if (!entries.length) return;

        const baseId = await imdbId ?? (selectedTmdb ? `tmdb:${selectedTmdb}` : String(tmdbId));
        if (signal.aborted) return;
        const videoId = addonEpisode?.id ?? (isSeries ? `${baseId}:${safeSeason}:${safeEpisode}` : baseId);
        await Promise.all(entries.map(async ({ addon, id }) => {
          try {
            const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(18000)]);
            const cache = manual ? "reload" : undefined;
            let streams = await fetchStreamsFromAddon(addon, addonMediaType, videoId, requestSignal, cache);
            if (!streams.length && source && !isSeries && source.source.meta.id !== videoId) {
              streams = await fetchStreamsFromAddon(addon, addonMediaType, source.source.meta.id, requestSignal, cache);
            }
            const forceProxy = /pengu/i.test(addon.name + addon.url);
            finish(id, streams.map((stream) => ({
              ...stream,
              addonName: addon.name,
              proxy: streamProxyEnabled && (forceProxy || stream.proxy),
            })));
          } catch {
            finish(id, null);
          }
        }));
      } catch {
        if (signal.aborted) return;
        setErrors((current) => [...current.filter((error) => error !== addonLoadError), addonLoadError]);
      } finally {
        discoverySignal.removeEventListener("abort", cancelDiscovery);
        addonRunInFlight = false;
        if (!signal.aborted) {
          setLoadingAddons(false);
          setAddonRun("idle");
        }
      }
    }

    async function loadPlugins() {
      try {
        const repos = orderStreamAddons(await fetchPlugins());
        if (signal.aborted) return;
        const groupByRepo = getGroupPluginsByRepo();
        const entries = repos.filter((repo) => repo.enabled).flatMap((repo) => {
          const scrapers = (repo.scrapers ?? []).filter(
            (scraper) => scraper.enabled && (!scraper.supportedTypes || scraper.supportedTypes.includes(type)),
          );
          return groupByRepo
            ? scrapers.length ? [{ repo, scrapers, id: `repo:${repo.url}`, name: repo.name }] : []
            : scrapers.map((scraper) => ({
              repo, scrapers: [scraper], id: `scraper:${repo.url}:${scraper.id}`, name: scraper.name,
            }));
        });
        const pending = entries.map(({ id, name }): StreamSource => ({ id, name, status: "loading", streams: [] }));
        setSources((current) => [...current.filter((source) => source.id.startsWith("addon:")), ...pending]);
        setLoadingPlugins(false);
        if (!entries.length) return;

        const imdb = await imdbId;
        if (signal.aborted) return;
        await Promise.all(entries.map(async ({ repo, scrapers, id, name }) => {
          const batches = await Promise.allSettled(scrapers.map(async (scraper) => {
            const usesTmdb = ["anikototv", "hianime", "animepahe", "allanime", "anikoto"].includes(scraper.id);
            if ((addonEpisode && addonEpisode.id !== `${imdb}:${safeSeason}:${safeEpisode}`) || (usesTmdb && !selectedTmdb)) return [];
            const results = await executeScraper(
              repo.url, scraper.filename, usesTmdb ? String(selectedTmdb) : imdb ?? String(selectedTmdb ?? tmdbId),
              type, safeSeason, safeEpisode, scraper.id, loadScraperSettings(repo.url, scraper.id),
              `${owner ?? "guest"}:${activeProfileId}`,
            );
            return results.map((result): StreamItem => {
              const title = result.title || result.name || `Stream from ${scraper.name}`;
              return {
                name: title,
                title,
                description: [
                  result.quality, result.size, result.language && `Lang: ${result.language}`,
                  result.seeders !== undefined && `Seeders: ${result.seeders}`,
                ].filter(Boolean).join(" | ") || result.provider || scraper.name,
                url: result.url,
                infoHash: result.infoHash,
                addonName: name,
                addonUrl: repo.url,
                headers: result.headers,
                subtitles: result.subtitles,
                proxy: streamProxyEnabled,
              };
            });
          }));
          const streams = batches.flatMap((batch) => batch.status === "fulfilled" ? batch.value : []);
          finish(id, !streams.length && batches.some((batch) => batch.status === "rejected") ? null : streams);
        }));
      } catch {
        if (signal.aborted) return;
        setErrors((current) => [...current, "Couldn’t load your plugins."]);
        setLoadingPlugins(false);
      }
    }

    reloadAddons.current = () => { void loadAddons(true); };
    void loadAddons();
    if (pluginsEnabled) void loadPlugins();
    return () => {
      reloadAddons.current = null;
      controller.abort();
    };
  }, [activeProfileId, tmdbId, metadata, isSeries, season, episode, streamProxyEnabled, owner, invalidId, source, unavailableEpisode, addonEpisode]);

  const listedSources = loadingAddons ? [] : sources;
  const tabSources = getVisibleStreamSources(listedSources);
  const selectedSource = tabSources.find((source) => source.id === selectedSourceId) ?? null;
  const visibleSources = selectedSource ? [selectedSource] : tabSources;
  const pending = visibleSources.filter((source) => source.status === "loading").length;
  const discovering = !selectedSource && (loadingAddons || loadingPlugins);
  const loading = discovering || pending > 0;
  const failed = listedSources.filter((source) => source.status === "failed").length;
  const streamCount = visibleSources.reduce((count, source) => count + source.streams.length, 0);
  const hasStreams = streamCount > 0;
  const chooseSource = (sourceId: string | null) => {
    setSelectedSourceId(sourceId);
    setLinkStatus("");
    if (resultsPanel.current) resultsPanel.current.scrollTop = 0;
  };

  const modalContent = (
    <div
      className="modal-backdrop fixed inset-0 z-60 flex items-center justify-center p-4 overscroll-contain"
      style={{ background: "rgba(0,0,0,0.85)", overscrollBehavior: "contain" }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="stream-picker-title"
        tabIndex={-1}
        className="slide-up relative bg-[#1a1a1a] rounded-2xl overflow-hidden w-full max-w-xl h-[min(40rem,85dvh)] flex flex-col shadow-2xl border border-white/10 overscroll-contain"
        style={{ overscrollBehavior: "contain" }}
      >
        
        {/* Header */}
        <div className="shrink-0 p-5 border-b border-white/10 flex justify-between items-center">
          <div>
            <h2 id="stream-picker-title" className="text-xl font-bold text-white line-clamp-1">{movieData ? movieData.title || movieData.name : "Select Stream"}</h2>
            <p className="text-[#888] text-sm mt-1">
              {movieData 
                ? (isSeries && season && episode ? `S${season} E${episode}` : (movieData.release_date || movieData.first_air_date || "").split("-")[0]) 
                : "Stream Selection" + (isSeries && season && episode ? ` - S${season} E${episode}` : "")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close stream picker"
            className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-transparent bg-white/5 text-white transition-colors hover:border-(--nuvio-accent)/30 hover:bg-(--nuvio-accent)/20 motion-reduce:transition-none"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="shrink-0 border-b border-white/10 px-4 sm:px-5">
          <div role="group" aria-label="Stream add-ons" className="-mx-1 flex gap-2 overflow-x-auto px-1 py-2.5 [scrollbar-color:#595959_transparent] scrollbar-thin">
            <button
              type="button"
              aria-pressed={!selectedSource}
              onClick={() => chooseSource(null)}
              className={`nuvio-press shrink-0 rounded-full px-4 min-h-10 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white ${!selectedSource ? "bg-white text-black focus-visible:outline-black" : "bg-white/10 text-white/75 hover:bg-white/15"}`}
            >
              <span>All</span>
            </button>
            {tabSources.map((source) => (
              <button
                key={source.id}
                type="button"
                aria-pressed={source.id === selectedSource?.id}
                title={source.status === "loading" ? `Searching ${source.name}` : source.name}
                onClick={() => chooseSource(source.id)}
                className={`nuvio-press shrink-0 max-w-60 rounded-full px-4 min-h-10 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white ${source.id === selectedSource?.id ? "bg-white text-black focus-visible:outline-black" : "bg-white/10 text-white/75 hover:bg-white/15"}`}
              >
                <span className="flex items-center gap-2">
                  <span className="truncate">{source.name}</span>
                  {source.status === "loading" && (
                    <span
                      aria-hidden="true"
                      className="inline-block size-3 shrink-0 rounded-full border-2 border-current/30 border-t-current motion-safe:animate-spin"
                    />
                  )}
                </span>
              </button>
            ))}
          </div>
          <div className="flex min-h-11 items-center justify-between gap-2">
            <p role="status" className="flex min-w-0 items-center gap-2 text-xs text-white/65">
              {loading && <span aria-hidden="true" className="inline-block size-3 shrink-0 rounded-full border-2 border-white/25 border-t-white motion-safe:animate-spin" />}
              {addonRun === "reload" ? "Reloading stream add-ons…"
                : !selectedSource && loadingAddons ? "Loading your add-ons…"
                : pending ? (selectedSource ? `Searching ${selectedSource.name}…` : `Searching ${pending} ${pending === 1 ? "source" : "sources"}…`)
                : discovering ? "Loading plugins…"
                : hasStreams ? `${streamCount} ${streamCount === 1 ? "stream" : "streams"}${!selectedSource && failed ? ` · ${failed} unavailable` : ""}`
                : failed ? `${failed} ${failed === 1 ? "source" : "sources"} couldn’t be reached` : ""}
            </p>
            {!invalidId && !unavailableEpisode && addonRun !== "initial" && (
              <button
                type="button"
                aria-label="Reload stream add-ons"
                title="Reload stream add-ons"
                aria-disabled={addonRun === "reload"}
                onClick={() => reloadAddons.current?.()}
                className="nuvio-press flex size-11 shrink-0 items-center justify-center rounded-full text-white/75 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white aria-disabled:cursor-wait aria-disabled:text-white/45"
              >
                <RefreshCw aria-hidden="true" className={`size-4 ${addonRun === "reload" ? "motion-safe:animate-spin" : ""}`} />
              </button>
            )}
          </div>
        </div>

        <div ref={resultsPanel} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">
          {errors.length > 0 && (!selectedSource || errors.includes(addonLoadError)) && (
            <p className="mb-4 text-sm text-red-300">{selectedSource ? addonLoadError : errors.join(" ")}</p>
          )}
          {loading && !hasStreams ? (
            <div aria-hidden="true" className="space-y-3">
              {[0, 1, 2, 3].map((row) => (
                <div key={row} className="h-26 rounded-xl border border-white/5 bg-white/[0.035] px-4 py-4 flex flex-col justify-center">
                  <div className="h-3.5 w-3/5 rounded bg-white/12 motion-safe:animate-pulse" />
                  <div className="mt-3 h-3 w-4/5 rounded bg-white/7 motion-safe:animate-pulse" />
                </div>
              ))}
            </div>
          ) : !hasStreams ? (
            <div className="flex min-h-full flex-col items-center justify-center px-4 py-8 text-center">
              <p className="font-semibold text-white">
                {sources.length === 0 && errors.length === 0 ? "No streaming add-ons" : "No streams found"}
              </p>
              <p className="mt-1 text-sm text-white/65">
                {sources.length === 0
                  ? "Check your installed add-ons in Settings."
                  : "No playable streams were returned for this selection."}
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {visibleSources.filter((source) => source.streams.length > 0).map((source) => (
                <section key={source.id} aria-label={source.name} className="space-y-2 motion-safe:animate-[stream-results-in_180ms_ease-out_both]">
                  {!selectedSource && <h3 className="wrap-break-word text-sm font-semibold text-white/85">{source.name}</h3>}
                  {source.streams.map((stream, idx) => (
                    <div
                      key={idx}
                      className="w-full h-26 bg-[#222] hover:bg-[#333] border border-white/5 rounded-xl flex items-stretch transition-colors group overflow-hidden"
                    >
                      <button
                        onClick={() => onPlayStream(stream)}
                        className="flex-1 min-w-0 px-4 py-3 flex flex-col justify-center text-left overflow-hidden"
                      >
                        <span className="text-white font-semibold text-sm leading-5 line-clamp-2 wrap-break-word">
                          {stream.title || stream.name || "Unknown Stream"}
                        </span>
                        {stream.description && (
                          <p className="mt-1 text-white/65 text-xs leading-4 line-clamp-2 wrap-break-word">{stream.description}</p>
                        )}
                      </button>
                      <StreamLinkActions stream={stream} title={movieData?.title || movieData?.name} onStatus={setLinkStatus} />
                    </div>
                  ))}
                </section>
              ))}
            </div>
          )}
        </div>

        <p role="status" className={linkStatus ? "shrink-0 border-t border-white/10 px-5 py-2.5 text-xs text-white/75" : "sr-only"}>
          {linkStatus}
        </p>
      </div>
    </div>
  );

  // State to track fullscreen element so we can portal into it
  const [fsNode, setFsNode] = useState<Element | null>(() => (typeof document !== "undefined" ? document.fullscreenElement : null));
  useEffect(() => {
    if (typeof document === "undefined") return;
    const updateFs = () => setFsNode(document.fullscreenElement || null);
    document.addEventListener("fullscreenchange", updateFs);
    document.addEventListener("webkitfullscreenchange", updateFs);
    return () => {
      document.removeEventListener("fullscreenchange", updateFs);
      document.removeEventListener("webkitfullscreenchange", updateFs);
    };
  }, []);

  if (typeof window !== "undefined") {
    return createPortal(modalContent, fsNode || document.body);
  }
  return null;
}
