"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Check, CircleAlert, LoaderCircle, Minus } from "lucide-react";
import { getLibraryScope } from "@/lib/library";
import { fetchExternalIds, fetchTvDetails, fetchTvSeason, resolveStremioIdToMovie } from "@/lib/tmdb";
import { useDialogFocus } from "@/lib/useDialogFocus";
import { useLockBodyScroll } from "@/lib/useLockBodyScroll";
import { editWatched, getWatchedRows, getWatchedSnapshot, subscribeWatched, syncWatchedHistory } from "@/lib/watchedHistory";
import {
  airedEpisodes, expandWatchedIdentity, findWatched, watchedStatus,
  type EpisodeNumber, type WatchedIdentity, type WatchedRow,
} from "@/lib/watchedState";

const rosterCache = new Map<string, Promise<EpisodeNumber[]>>();
let rosterQueue: Promise<unknown> = Promise.resolve();

function loadRoster(tmdbId: number | string) {
  const today = new Intl.DateTimeFormat("sv-SE").format(new Date());
  const key = `${tmdbId}:${today}`;
  const cached = rosterCache.get(key);
  if (cached) return cached;
  const task = rosterQueue.then(async () => {
    const details = await fetchTvDetails(tmdbId);
    if (!Array.isArray(details?.seasons)) throw new Error("Episode information is unavailable.");
    const seasonNumbers: number[] = details.seasons.map((season: { season_number: number }) => season.season_number)
      .filter((number: number) => Number.isInteger(number) && number > 0);
    const seasons = [];
    for (let offset = 0; offset < seasonNumbers.length; offset += 4) {
      const batch = await Promise.all(seasonNumbers.slice(offset, offset + 4).map(async (number) => {
        const data = await fetchTvSeason(tmdbId, number);
        if (data?.season_number !== number || !Array.isArray(data.episodes)) {
          throw new Error("An episode list is unavailable.");
        }
        return data;
      }));
      seasons.push(...batch);
    }
    return airedEpisodes(seasons, today);
  });
  rosterQueue = task.catch(() => undefined);
  rosterCache.set(key, task);
  void task.catch(() => rosterCache.delete(key));
  return task;
}

interface WatchedControlProps {
  identity: WatchedIdentity;
  tmdbId?: number | string;
  title: string;
  card?: boolean;
  addonRoster?: EpisodeNumber[];
}

interface UnmarkRequest {
  scope: string;
  identity: WatchedIdentity;
  episodes: EpisodeNumber[];
  rows: WatchedRow[];
}

export default function WatchedControl({ identity, tmdbId, title, card = false, addonRoster }: WatchedControlProps) {
  const snapshot = useSyncExternalStore(subscribeWatched, getWatchedSnapshot, () => undefined);
  const [roster, setRoster] = useState<EpisodeNumber[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unmark, setUnmark] = useState<UnmarkRequest>();
  const trigger = useRef<HTMLButtonElement>(null);
  const inFlight = useRef(false);
  const descriptionId = useId();
  const scope = getLibraryScope();
  const resolvedIdentity = expandWatchedIdentity(identity, snapshot?.aliases);
  const seriesTmdbId = tmdbId ?? resolvedIdentity.ids.find((id) => /^tmdb:\d+$/.test(String(id)))?.toString().slice(5);
  const status = watchedStatus(getWatchedRows(snapshot), resolvedIdentity, addonRoster ?? roster);
  const pending = snapshot?.pending.some((edit) => findWatched(edit.rows, resolvedIdentity).length > 0);
  const checking = !snapshot || (!scope?.startsWith("guest:") && !snapshot.checked && !snapshot.failed && !pending);
  const syncLabel = pending ? (snapshot?.failed ? "Saved here. Retry watched sync." : "Watched sync pending.") : "";
  const hasWatchedEpisodes = status !== "unwatched" && identity.content_type === "series";

  useEffect(() => {
    if (addonRoster || !hasWatchedEpisodes || seriesTmdbId == null) return;
    let current = true;
    const load = () => { void loadRoster(seriesTmdbId).then((episodes) => {
      if (current) setRoster(episodes);
    }).catch(() => { /* The explicit action offers a retry. */ }); };
    let observer: IntersectionObserver | undefined;
    if (card && trigger.current && "IntersectionObserver" in window) {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer?.disconnect();
          load();
        }
      });
      observer.observe(trigger.current);
    } else load();
    return () => { current = false; observer?.disconnect(); };
  }, [addonRoster, card, hasWatchedEpisodes, seriesTmdbId]);

  async function toggle() {
    if (!scope || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      let target = resolvedIdentity;
      if (tmdbId != null && !target.ids.some((value) => /^tt\d+$/i.test(String(value)))) {
        try {
          const external = await fetchExternalIds(tmdbId, identity.content_type === "movie" ? "movie" : "tv");
          if (external?.imdb_id) target = { ...target, ids: [external.imdb_id, ...target.ids] };
        } catch { /* The known TMDB identity remains usable. */ }
      }
      let episodes: EpisodeNumber[] = [];
      if (target.content_type === "series") {
        if (addonRoster) {
          episodes = addonRoster;
        } else {
        let seriesId = seriesTmdbId;
        if (seriesId == null) {
          const imdb = target.ids.find((value) => /^tt\d+$/i.test(String(value)));
          const series = imdb && await resolveStremioIdToMovie(String(imdb), "series");
          if (!series || series.media_type !== "tv") throw new Error("Episode information is unavailable. Try again from title details.");
          seriesId = series.id;
          target = { ...target, ids: [...target.ids, seriesId] };
        }
        episodes = await loadRoster(seriesId);
        }
        if (!episodes.length) throw new Error("No aired regular episodes could be verified.");
        setRoster(episodes);
      }
      if (getLibraryScope() !== scope) return;
      const current = getWatchedRows();
      if (watchedStatus(current, target, episodes) === "watched") {
        const keys = new Set(episodes.map(({ season, episode }) => `${season}:${episode}`));
        const matched = findWatched(current, target).filter((row) =>
          target.content_type === "movie" || keys.has(`${row.season}:${row.episode}`));
        setUnmark({ scope, identity: target, episodes, rows: matched });
      } else {
        await editWatched(scope, target, title, "add", episodes);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update watched status. Try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const action = status === "watched" ? "Remove watched status for" :
    status === "partial" ? "Mark remaining aired episodes watched for" : "Mark watched for";
  const indicator = status === "watched" ? "Watched" : status === "partial" ? "Partially watched" : "";
  const Icon = busy ? LoaderCircle : status === "partial" ? Minus : Check;
  const persistent = status !== "unwatched" || Boolean(error || pending);
  const confirmation = unmark?.scope === scope ? unmark : undefined;
  const feedback = error || syncLabel;
  return (
    <>
      <div className={card ? `nuvio-library-watched absolute top-2 left-2 z-20 transition-opacity ${persistent ? "" : "opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100"}` : "relative shrink-0"}>
        <button
          type="button"
          ref={trigger}
          onClick={() => void toggle()}
          disabled={checking}
          aria-disabled={busy || undefined}
          data-watched={status}
          data-surface={card ? "poster" : "details"}
          aria-label={`${action} ${title}`}
          aria-describedby={feedback ? descriptionId : undefined}
          title={[indicator, `${action} ${title}`, feedback].filter(Boolean).join(" · ")}
          className={`nuvio-watched-button nuvio-press grid place-items-center rounded-full border cursor-pointer motion-safe:transition-colors disabled:opacity-55 ${card ? "size-8 pointer-coarse:size-11 backdrop-blur-md" : "size-11"}`}
        >
          <Icon aria-hidden="true" size={card ? 14 : 18} strokeWidth={Icon === Check ? 3 : undefined} className={busy ? "motion-safe:animate-spin" : undefined} />
        </button>
        {feedback && (
          <div id={descriptionId} role="status" className={`absolute top-full left-0 z-30 mt-1 flex gap-2 rounded-md bg-[#222] px-2 py-1 text-xs text-white ${card ? "w-max max-w-40" : "w-40"}`}>
            <CircleAlert aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
            {pending && snapshot?.failed && !error
              ? <button type="button" className="text-left underline" onClick={() => void syncWatchedHistory().catch(() => undefined)}>{syncLabel}</button>
              : <span>{feedback}</span>}
          </div>
        )}
      </div>
      {confirmation && (
        <UnmarkDialog
          title={title}
          request={confirmation}
          onClose={() => setUnmark(undefined)}
        />
      )}
    </>
  );
}

function UnmarkDialog({ title, request, onClose }: { title: string; request: UnmarkRequest; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const heading = useId();
  const description = useId();
  const panel = useDialogFocus(true, () => { if (!busy) onClose(); });
  useLockBodyScroll(true);
  const count = new Set(request.rows.map((row) => `${row.season}:${row.episode}`)).size;
  const message = request.identity.content_type === "series"
    ? `Clear watched status for ${count} aired ${count === 1 ? "episode" : "episodes"} of ${title}?`
    : `Clear watched status for ${title}?`;

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      await editWatched(request.scope, request.identity, title, "remove", request.episodes, Date.now(), false, request.rows);
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not clear watched status. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return createPortal(
    <div className="nuvio-dialog-frame fixed inset-0 z-120 grid place-items-center bg-black/75" onClick={() => { if (!busy) onClose(); }}>
      <div ref={panel} role="alertdialog" aria-modal="true" aria-labelledby={heading} aria-describedby={description}
        tabIndex={-1} onClick={(event) => event.stopPropagation()}
        className="nuvio-dialog-height w-full max-w-sm overflow-y-auto overscroll-contain rounded-3xl border border-white/15 bg-[#191919] p-5 text-white"
      >
        <h2 id={heading} className="text-lg font-semibold">Remove watched status?</h2>
        <p id={description} className="mt-2 wrap-break-word text-sm text-white/75">{message}</p>
        {error && <p role="alert" className="mt-2 text-sm text-red-300">{error}</p>}
        <div className="mt-5 grid gap-2 min-[380px]:flex min-[380px]:flex-wrap min-[380px]:justify-end">
          <button type="button" data-initial-focus disabled={busy} onClick={onClose} className="min-h-11 rounded-xl bg-white/10 px-4 text-sm font-semibold">Cancel</button>
          <button type="button" disabled={busy} onClick={() => void confirm()} className="min-h-11 rounded-xl bg-(--nuvio-danger) px-4 text-sm font-semibold text-(--nuvio-on-danger) hover:bg-(--nuvio-danger-hover)">Remove watched status</button>
        </div>
      </div>
    </div>, document.body,
  );
}
