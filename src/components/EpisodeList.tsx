import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ImageOff, Play, Search, X } from "lucide-react";
import { createEpisodeSearchIndex, EPISODE_SEARCH_LIMIT, searchEpisodes } from "@/lib/episodeSearch";
import { metadataImage } from "@/lib/addonMetadata";

const EPISODES_PER_BATCH = 16;

export interface EpisodeListItem {
  id: string | number;
  name: string;
  episode_number: number;
  season_number?: number;
  air_date?: string | null;
  runtime?: number;
  still_path?: string | null;
  overview?: string;
}

interface EpisodeListProps {
  episodes: readonly EpisodeListItem[];
  season: number;
  imageBase: string;
  scrollRoot: RefObject<HTMLDivElement | null>;
  onPlay: (episodeNumber: number, seasonNumber?: number) => void;
}

export default function EpisodeList({ episodes, season, imageBase, scrollRoot, onPlay }: EpisodeListProps) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(EPISODES_PER_BATCH);
  const input = useRef<HTMLInputElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const index = useMemo(() => createEpisodeSearchIndex(episodes), [episodes]);
  const matches = useMemo(() => searchEpisodes(index, query, season), [index, query, season]);
  const visibleCount = Math.min(limit, matches.length);
  const hasMore = visibleCount < matches.length;

  function updateQuery(value: string) {
    setQuery(value);
    setLimit(EPISODES_PER_BATCH);
  }

  useEffect(() => {
    const button = more.current;
    const root = scrollRoot.current;
    if (!button || !root || !hasMore || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      setLimit((current) => current === limit ? current + EPISODES_PER_BATCH : current);
    }, { root, rootMargin: "0px 0px 120px 0px" });
    observer.observe(button);
    return () => observer.disconnect();
  }, [hasMore, limit, matches, scrollRoot]);

  return (
    <>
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
          className="min-h-11 w-full min-w-0 rounded-xl border border-white/15 bg-(--nuvio-bg-elevated) ps-10 pe-11 text-base text-(--nuvio-text) placeholder:text-(--nuvio-text-muted) sm:text-sm [&::-webkit-search-cancel-button]:appearance-none"
        />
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
      <p role="status" className="mb-3 text-xs text-(--nuvio-text-muted)">
        {matches.length === 0
          ? "No episodes match in this season."
          : hasMore
            ? `Showing ${visibleCount} of ${matches.length} ${query.trim() ? "matches" : "episodes"}`
            : `${matches.length} ${query.trim() ? (matches.length === 1 ? "match" : "matches") : (matches.length === 1 ? "episode" : "episodes")}`}
      </p>
      {matches.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {matches.slice(0, visibleCount).map((episode) => {
            const thumbnail = metadataImage(episode.still_path, imageBase);
            return (
              <li key={episode.id}>
                <button
                  type="button"
                  aria-label={`Play episode ${episode.episode_number}, ${episode.name}`}
                  onClick={() => onPlay(episode.episode_number, episode.season_number)}
                  className="group flex min-h-11 w-full min-w-0 items-start gap-2.5 rounded-xl p-2 text-start hover:bg-white/5 focus-visible:bg-white/5 sm:gap-4 sm:p-3"
                >
                  <span className="relative grid aspect-video w-20 shrink-0 place-items-center overflow-hidden rounded-lg bg-(--nuvio-bg-elevated) sm:w-32">
                    {thumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={thumbnail} alt="" width={128} height={72} loading="lazy" decoding="async" referrerPolicy="no-referrer" className="size-full object-cover" />
                    ) : (
                      <ImageOff aria-hidden="true" className="size-4 text-(--nuvio-text-muted)" />
                    )}
                    <span className="absolute inset-0 grid place-items-center bg-black/55 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none">
                      <Play aria-hidden="true" className="size-5 fill-current text-white" />
                    </span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-2">
                      <span className="min-w-0 text-sm font-semibold wrap-anywhere text-(--nuvio-text)">{episode.episode_number}. {episode.name}</span>
                      {episode.runtime ? <span className="text-xs tabular-nums text-(--nuvio-text-muted)">{episode.runtime}m</span> : null}
                    </span>
                    {episode.overview && <span className="mt-1 line-clamp-2 text-xs leading-relaxed wrap-anywhere text-(--nuvio-text-muted)">{episode.overview}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {(hasMore || (matches.length > EPISODES_PER_BATCH && limit > EPISODES_PER_BATCH)) && (
        <button
          ref={more}
          type="button"
          aria-disabled={!hasMore}
          onClick={() => { if (hasMore) setLimit((current) => current === limit ? current + EPISODES_PER_BATCH : current); }}
          className="mt-3 min-h-11 w-full rounded-xl border border-white/15 bg-(--nuvio-bg-elevated) px-4 text-sm font-semibold text-(--nuvio-text) enabled:hover:bg-white/10 aria-disabled:text-(--nuvio-text-muted) aria-disabled:hover:bg-(--nuvio-bg-elevated)"
        >
          {hasMore ? "Load more episodes" : "All results shown"}
        </button>
      )}
    </>
  );
}
