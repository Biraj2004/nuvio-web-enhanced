import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Film, Play, Search, X } from "lucide-react";
import { createEpisodeSearchIndex, EPISODE_SEARCH_LIMIT, parseEpisodeNumberQuery, searchEpisodes } from "@/lib/episodeSearch";
import { isTimezoneTimestamp } from "@/lib/addonEpisodeState";
import { metadataImage } from "@/lib/addonMetadata";

const EPISODES_PER_BATCH = 16;
const EPISODES_BEFORE_JUMP = 2;
const initialRange = { start: 0, end: EPISODES_PER_BATCH };
const utcReleaseDateFormat = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const localReleaseDateFormat = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
});

function formatEpisodeAirDate(value?: string | null): string | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value;
  return isTimezoneTimestamp(value)
    ? localReleaseDateFormat.format(parsed)
    : utcReleaseDateFormat.format(parsed);
}

export interface EpisodeListItem {
  id: string | number;
  name: string;
  episode_number: number;
  season_number?: number;
  air_date?: string | null;
  runtime?: number;
  still_path?: string | null;
  fallback_still_path?: string | null;
  overview?: string;
  unavailable?: boolean;
}

interface EpisodeListProps {
  episodes: readonly EpisodeListItem[];
  season: number;
  imageBase: string;
  placeholderBackdrop?: string;
  scrollRoot: RefObject<HTMLDivElement | null>;
  onPlay: (episodeNumber: number, seasonNumber?: number) => void;
  onThumbnailError?: () => void;
}

export default function EpisodeList({ episodes, season, imageBase, placeholderBackdrop, scrollRoot, onPlay, onThumbnailError }: EpisodeListProps) {
  const [query, setQuery] = useState("");
  const [range, setRange] = useState(initialRange);
  const [jump, setJump] = useState<{ id: EpisodeListItem["id"]; number: number } | null>(null);
  const [finderPinned, setFinderPinned] = useState(false);
  const [failedThumbUrls, setFailedThumbUrls] = useState<Set<string>>(() => new Set());
  const input = useRef<HTMLInputElement>(null);
  const finder = useRef<HTMLDivElement>(null);
  const finderStart = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const earlier = useRef<HTMLButtonElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const selectedRow = useRef<HTMLLIElement>(null);
  const prependAnchor = useRef<{ element: Element; top: number; startedAtTop: boolean; restoreFocus: boolean } | null>(null);
  const index = useMemo(() => createEpisodeSearchIndex(episodes), [episodes]);
  const numberQuery = parseEpisodeNumberQuery(query);
  const filtering = Boolean(query.trim() && !numberQuery);
  const matches = useMemo(() => filtering ? searchEpisodes(index, query, season) : episodes, [episodes, filtering, index, query, season]);
  const targetIndex = numberQuery && (numberQuery.season === undefined || numberQuery.season === season)
    ? episodes.findIndex((episode) => episode.episode_number === numberQuery.number) : -1;
  const end = Math.min(range.end, matches.length);
  const hasEarlier = range.start > 0;
  const hasMore = end < matches.length;

  function updateQuery(value: string) {
    setQuery(value);
    setJump(null);
    if (filtering || (value.trim() && !parseEpisodeNumberQuery(value))) setRange(initialRange);
  }

  function jumpToEpisode() {
    if (targetIndex < 0) return;
    const target = episodes[targetIndex];
    const contextStart = Math.max(0, targetIndex - EPISODES_BEFORE_JUMP);
    setRange((current) => contextStart >= current.start && targetIndex < current.end ? current : {
      start: Math.max(0, targetIndex - EPISODES_PER_BATCH),
      end: targetIndex + EPISODES_PER_BATCH + 1,
    });
    setJump({ id: target.id, number: target.episode_number });
  }

  useLayoutEffect(() => {
    const row = selectedRow.current;
    const root = scrollRoot.current;
    if (!jump || !row || !root) return;
    const finderPanel = finder.current;
    const inset = finderPanel ? (Number.parseFloat(getComputedStyle(finderPanel).top) || 0) + finderPanel.offsetHeight : 0;
    const availableHeight = root.clientHeight - inset;
    const rowBounds = row.getBoundingClientRect();
    let landingTop = rowBounds.top;
    let previous = row.previousElementSibling;
    for (let count = 0; count < EPISODES_BEFORE_JUMP && previous; count += 1) {
      const previousTop = previous.getBoundingClientRect().top;
      if (rowBounds.bottom - previousTop > availableHeight) break;
      landingTop = previousTop;
      previous = previous.previousElementSibling;
    }
    const top = root.scrollTop + landingTop - root.getBoundingClientRect().top - root.clientTop - inset;
    root.scrollTo({ top, behavior: "instant" });
    row.querySelector("button")?.focus({ preventScroll: true });
  }, [jump, scrollRoot]);

  useEffect(() => {
    const root = scrollRoot.current;
    if (!root || (!range.start && !jump)) return;

    function resetAtTop() {
      if (!root || root.scrollTop > 0) return;
      prependAnchor.current = null;
      if (range.start) {
        if (selectedRow.current?.contains(document.activeElement)) root.focus({ preventScroll: true });
        setRange(initialRange);
      }
      setJump(null);
    }

    root.addEventListener("scroll", resetAtTop, { passive: true });
    return () => root.removeEventListener("scroll", resetAtTop);
  }, [jump, range.start, scrollRoot]);

  useEffect(() => {
    const root = scrollRoot.current;
    const start = finderStart.current;
    if (!root || !start) return;
    const desktop = window.matchMedia("(min-width: 64rem)");
    let frame = 0;
    let pinned = false;
    const update = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const next = desktop.matches && start.getBoundingClientRect().bottom <= root.getBoundingClientRect().top + root.clientTop + 0.5;
        if (next === pinned) return;
        pinned = next;
        setFinderPinned(next);
      });
    };
    root.addEventListener("scroll", update, { passive: true });
    desktop.addEventListener("change", update);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(root);
    update();
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener("scroll", update);
      desktop.removeEventListener("change", update);
      observer?.disconnect();
    };
  }, [scrollRoot]);

  const expandEarlier = useCallback((root: HTMLDivElement | null, restoreFocus = false) => {
    const element = list.current?.firstElementChild;
    if (!element || !root || !range.start || prependAnchor.current) return;
    prependAnchor.current = { element, top: element.getBoundingClientRect().top, startedAtTop: root.scrollTop === 0, restoreFocus };
    setRange((current) => ({ ...current, start: Math.max(0, current.start - EPISODES_PER_BATCH) }));
  }, [range.start]);

  useLayoutEffect(() => {
    const anchor = prependAnchor.current;
    const root = scrollRoot.current;
    prependAnchor.current = null;
    if (!anchor?.element.isConnected || !root) return;
    if (!anchor.startedAtTop && root.scrollTop > 0 && !root.hasAttribute("data-returning-to-top")) {
      root.scrollBy({ top: anchor.element.getBoundingClientRect().top - anchor.top, behavior: "instant" });
    }
    if (anchor.restoreFocus) anchor.element.querySelector("button")?.focus({ preventScroll: true });
  }, [range.start, scrollRoot]);

  useEffect(() => {
    const root = scrollRoot.current;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const before = hasEarlier ? earlier.current : null;
    const after = hasMore ? more.current : null;
    if (!before && !after) return;

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        if (entry.target === before && (root.scrollTop === 0 || root.hasAttribute("data-returning-to-top"))) continue;
        observer.unobserve(entry.target);
        if (entry.target === before) expandEarlier(root);
        else setRange((current) => ({ ...current, end: current.end + EPISODES_PER_BATCH }));
      }
    }, { root, rootMargin: "120px 0px" });
    if (before) observer.observe(before);
    if (after) observer.observe(after);
    return () => observer.disconnect();
  }, [expandEarlier, hasEarlier, hasMore, range.end, matches, scrollRoot]);

  return (
    <>
      <div ref={finderStart} aria-hidden="true" className="h-px" />
      <div ref={finder} data-pinned={finderPinned || undefined} className="nuvio-episode-finder sticky top-16 z-20 bg-(--nuvio-bg-card) pb-2 pt-1">
        <div role="search" aria-label="Episode finder" className="relative mb-2 min-w-0">
          <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-(--nuvio-text-muted)" />
          <input
            ref={input}
            type="search"
            aria-label="Search episodes in this season"
            autoComplete="off"
            maxLength={EPISODE_SEARCH_LIMIT}
            placeholder="Episode number or title"
            value={query}
            onChange={(event) => updateQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && numberQuery && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (!event.repeat) jumpToEpisode();
              }
            }}
            className={`min-h-11 w-full min-w-0 rounded-xl border border-white/15 bg-(--nuvio-bg-elevated) ps-10 text-base text-(--nuvio-text) placeholder:text-(--nuvio-text-muted) sm:text-sm [&::-webkit-search-cancel-button]:appearance-none ${targetIndex >= 0 ? "pe-28" : "pe-11"}`}
          />
          {targetIndex >= 0 && (
            <button type="button" onClick={jumpToEpisode} aria-label={`Jump to episode ${episodes[targetIndex].episode_number}`}
              className="absolute inset-y-0 end-11 rounded-lg px-3 text-sm font-semibold text-(--nuvio-focus) hover:bg-white/6">
              Jump
            </button>
          )}
          {query && (
            <button
              type="button"
              aria-label="Clear episode search"
              onClick={() => { updateQuery(""); input.current?.focus(); }}
              className="absolute inset-y-0 end-0 grid min-w-11 place-items-center rounded-xl text-(--nuvio-text-muted) hover:text-(--nuvio-text)"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          )}
        </div>
        <p role="status" className="text-xs text-(--nuvio-text-muted)">
          {jump ? `Jumped to episode ${jump.number}.`
            : numberQuery ? (targetIndex >= 0 ? `Episode ${numberQuery.number} found. Press Enter or select Jump.`
              : numberQuery.season !== undefined && numberQuery.season !== season ? `Select Season ${numberQuery.season} to find this episode.`
                : `Episode ${numberQuery.number} is unavailable in this list.`)
            : matches.length === 0 ? "No episodes match in this season."
            : hasMore
              ? `Showing ${end - range.start} of ${matches.length} ${filtering ? "matches" : "episodes"}`
              : `${matches.length} ${filtering ? (matches.length === 1 ? "match" : "matches") : (matches.length === 1 ? "episode" : "episodes")}`}
        </p>
      </div>
      {hasEarlier && (
        <button ref={earlier} type="button" onClick={(event) => expandEarlier(scrollRoot.current, event.detail === 0)}
          className="mb-3 min-h-11 w-full rounded-xl border border-white/15 bg-(--nuvio-bg-elevated) px-4 text-sm font-semibold text-(--nuvio-text) hover:bg-white/10">
          Load earlier episodes
        </button>
      )}
      {matches.length > 0 && (
        <ul ref={list} className="flex flex-col gap-1.5">
          {matches.slice(range.start, end).map((episode) => {
            const primaryThumbnail = metadataImage(episode.still_path, imageBase);
            const fallbackThumbnail = metadataImage(episode.fallback_still_path, "");
            const thumbnail = primaryThumbnail && !failedThumbUrls.has(primaryThumbnail)
              ? primaryThumbnail
              : fallbackThumbnail && !failedThumbUrls.has(fallbackThumbnail)
                ? fallbackThumbnail
                : undefined;
            const highlighted = episode.id === jump?.id;
            const releaseDate = episode.unavailable ? formatEpisodeAirDate(episode.air_date) : null;
            return (
              <li
                key={episode.id}
                ref={highlighted ? selectedRow : undefined}
                className={highlighted ? "rounded-xl bg-(--nuvio-focus)/10 ring-1 ring-inset ring-(--nuvio-focus)/50 has-[:focus-visible]:ring-0" : undefined}
              >
                <button
                  type="button"
                  disabled={episode.unavailable}
                  aria-disabled={episode.unavailable || undefined}
                  aria-label={episode.unavailable
                    ? `Episode ${episode.episode_number}, ${episode.name} — Unavailable${releaseDate ? `, releases ${releaseDate}` : ""}`
                    : `Play episode ${episode.episode_number}, ${episode.name}`}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && event.repeat) event.preventDefault();
                  }}
                  onClick={() => {
                    if (!episode.unavailable) onPlay(episode.episode_number, episode.season_number);
                  }}
                  className={episode.unavailable
                    ? "flex min-h-11 w-full min-w-0 cursor-not-allowed items-start gap-2.5 rounded-xl p-2 text-start opacity-65 sm:gap-4 sm:p-3"
                    : "group flex min-h-11 w-full min-w-0 items-start gap-2.5 rounded-xl p-2 text-start hover:bg-white/5 focus-visible:bg-white/5 sm:gap-4 sm:p-3"}
                >
                  <span className="relative grid aspect-video w-20 shrink-0 place-items-center overflow-hidden rounded-lg bg-(--nuvio-bg-elevated) sm:w-32">
                    {thumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        key={thumbnail}
                        src={thumbnail}
                        alt=""
                        width={128}
                        height={72}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        onError={() => {
                          setFailedThumbUrls((prev) => {
                            if (prev.has(thumbnail)) return prev;
                            const next = new Set(prev);
                            next.add(thumbnail);
                            return next;
                          });
                          onThumbnailError?.();
                        }}
                        className="size-full object-cover"
                      />
                    ) : placeholderBackdrop && !failedThumbUrls.has(placeholderBackdrop) ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={placeholderBackdrop}
                          alt=""
                          width={128}
                          height={72}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={() => {
                            setFailedThumbUrls((prev) => {
                              if (prev.has(placeholderBackdrop)) return prev;
                              const next = new Set(prev);
                              next.add(placeholderBackdrop);
                              return next;
                            });
                          }}
                          className="size-full object-cover opacity-35"
                        />
                        <span aria-hidden="true" className="absolute rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold tracking-wider text-white/80">
                          S{episode.season_number ?? season} E{episode.episode_number}
                        </span>
                      </>
                    ) : (
                      <Film aria-hidden="true" className="size-4 text-(--nuvio-text-muted)" />
                    )}
                    {!episode.unavailable && (
                      <span className="absolute inset-0 grid place-items-center bg-black/55 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none">
                        <Play aria-hidden="true" className="size-5 fill-current text-white" />
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                      <span className="min-w-0 text-sm font-semibold wrap-anywhere text-(--nuvio-text)">{episode.episode_number}. {episode.name}</span>
                      {episode.unavailable ? (
                        <span className="inline-flex items-center gap-2">
                          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-(--nuvio-text-muted)">
                            Unavailable
                          </span>
                          {releaseDate && <span className="text-xs text-(--nuvio-text-muted)">{releaseDate}</span>}
                        </span>
                      ) : episode.runtime ? (
                        <span className="text-xs tabular-nums text-(--nuvio-text-muted)">{episode.runtime}m</span>
                      ) : null}
                    </span>
                    {episode.overview && <span className="mt-1 line-clamp-2 text-xs leading-relaxed wrap-anywhere text-(--nuvio-text-muted)">{episode.overview}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {(hasMore || (matches.length > EPISODES_PER_BATCH && range.end > EPISODES_PER_BATCH)) && (
        <button
          ref={more}
          type="button"
          aria-disabled={!hasMore}
          onClick={() => { if (hasMore) setRange((current) => ({ ...current, end: current.end + EPISODES_PER_BATCH })); }}
          className="mt-3 min-h-11 w-full rounded-xl border border-white/15 bg-(--nuvio-bg-elevated) px-4 text-sm font-semibold text-(--nuvio-text) enabled:hover:bg-white/10 aria-disabled:text-(--nuvio-text-muted) aria-disabled:hover:bg-(--nuvio-bg-elevated)"
        >
          {hasMore ? "Load more episodes" : "End of episode list"}
        </button>
      )}
    </>
  );
}
