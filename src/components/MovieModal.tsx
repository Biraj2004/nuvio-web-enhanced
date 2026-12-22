"use client";

import React, { useState, useEffect, useCallback, useRef, useId, useMemo } from "react";
import { createPortal } from "react-dom";
import { TMDB_IMAGE_W1280, TMDB_IMAGE_W500, TMDBMovie, getGenreNames, fetchTmdbTitleDetails, fetchTvSeason, fetchTvEpisodeGroups, fetchTvEpisodeGroup, fetchExternalIds, resolveStremioIdToMovie, searchTmdbTvCandidates, fetchAnimeEpisodeStillsFallback } from "@/lib/tmdb";
import StreamPickerModal from "./StreamPickerModal";
import EpisodeList, { type EpisodeListItem } from "./EpisodeList";
import DetailsScrollTop from "./DetailsScrollTop";
import WatchedControl from "./WatchedControl";
import { StreamItem } from "@/lib/addonService";
import { config } from "@/lib/config";
import { clearManifestCache } from "@/lib/addons";
import {
  appendMissingTmdbSeasons,
  buildAlignedAddonEpisodeMap,
  buildAlignedTmdbEpisodeMap,
  buildStrictEpisodeStillSupplementMap,
  collectTrailingTmdbSeasonEpisodes,
  findReplaceableAddonThumbnailSet,
  isGenericEpisodeTitle,
  isSeriesYearAligned,
  parseDirectTmdbId,
  type AddonEpisode,
  type TmdbEpisodeGroupDetail,
  type TmdbSeasonEpisodeSupplement,
} from "@/lib/addonEpisodeState";
import {
  buildAddonArcOptions,
  fetchInstalledAddonEpisodes,
  filterAiredEpisodeEntries,
  formatOverviewForDisplay,
  metadataImage,
  resolveAddonTitle,
  selectPreferredEpisodeGroup,
  selectVerifiedArcTmdbCandidate,
  shouldUseAddonEpisodes,
  stripArcLookupTitle,
} from "@/lib/addonMetadata";
import { fetchExternalRatings, ExternalRating } from "@/lib/mdblist";
import { ratingLabels, type MdbListProvider } from "@/lib/ratingPresentation";
import { rememberAddonTitle } from "@/lib/playerRoute";
import { isAnimeMovie } from "@/lib/searchUtils";
import { useDialogFocus } from "@/lib/useDialogFocus";
import { useLockBodyScroll } from "@/lib/useLockBodyScroll";
import {
  certificationLabel,
  formatTitleRuntime,
  mergeTitleDetails,
  readTmdbTitleDetails,
  resolveTitleReleaseStatus,
  type TitleDetails,
  type TitleReleaseStatusKind,
} from "@/lib/titleDetails";

const RELEASE_STATUS_STYLES: Record<TitleReleaseStatusKind, { pill: string; dot: string }> = {
  released: {
    pill: "border-emerald-400/25 bg-emerald-400/10 text-emerald-300",
    dot: "bg-emerald-400",
  },
  completed: {
    pill: "border-emerald-400/25 bg-emerald-400/10 text-emerald-300",
    dot: "bg-emerald-400",
  },
  ongoing: {
    pill: "border-sky-400/25 bg-sky-400/10 text-sky-300",
    dot: "bg-sky-400",
  },
  not_released: {
    pill: "border-amber-400/25 bg-amber-400/10 text-amber-300",
    dot: "bg-amber-400",
  },
};
import {
  LibraryCategory,
  addToLibrary,
  removeFromLibrary,
  getLibraryItem,
  getLibraryScope,
  getPendingLibraryChange,
  pullLibraryItems,
  autoDetectCategory,
} from "@/lib/library";

interface MovieModalProps {
  movie: TMDBMovie;
  onClose: () => void;
  onPlay: (movie: TMDBMovie, stream: StreamItem, season?: number, episode?: number) => void;
}

interface TMDBSeasonSummary {
  id: number;
  name: string;
  season_number: number;
  episode_count?: number;
  air_date?: string | null;
  poster_path?: string | null;
}

interface TMDBTvDetails {
  id: number;
  number_of_seasons?: number;
  seasons?: TMDBSeasonSummary[];
  genres?: Array<{ id: number; name?: string }>;
}

function filterTmdbSeasonEpisodes(seasonNum: number, raw: unknown): EpisodeListItem[] {
  if (!Array.isArray(raw)) return [];
  return filterAiredEpisodeEntries(
    (raw as EpisodeListItem[]).map((ep) => ({
      ...ep,
      season: seasonNum,
      episode: ep.episode_number,
      title: ep.name,
      released: ep.air_date,
    })),
  );
}

export default function MovieModal({ movie: inputMovie, onClose, onPlay }: MovieModalProps) {
  const [updatedMovie, setUpdatedMovie] = useState<TMDBMovie | null>(null);
  const [retryingDetails, setRetryingDetails] = useState(false);
  const movie = updatedMovie?.id === inputMovie.id ? updatedMovie : inputMovie;
  const addon = movie.addon;
  const directTmdbId = addon
    ? addon.tmdbId
    : parseDirectTmdbId((movie as TMDBMovie & { tmdbId?: unknown }).tmdbId) ?? parseDirectTmdbId(movie.id);
  const [resolvedTmdbEntry, setResolvedTmdbEntry] = useState<{
    movieId: number | string;
    tmdbId: number | null;
    imdbId?: string;
  }>();
  const resolvedTmdbId = resolvedTmdbEntry?.movieId === movie.id ? (resolvedTmdbEntry.tmdbId ?? undefined) : undefined;
  const tmdbId = directTmdbId ?? resolvedTmdbId;
  const [installedAddonMeta, setInstalledAddonMeta] = useState<{
    key: string;
    episodes: AddonEpisode[];
  }>();
  const preferAddonEpisodes = shouldUseAddonEpisodes(addon, config.addonEpisodeEnrichment);
  const rawAddonEpisodes = useMemo(() => preferAddonEpisodes ? addon?.episodes ?? [] : undefined, [addon, preferAddonEpisodes]);
  const useAddonEpisodes = preferAddonEpisodes && ((rawAddonEpisodes?.length ?? 0) > 0 || tmdbId == null);
  const addonEpisodes = useAddonEpisodes ? rawAddonEpisodes : undefined;
  const addonSeasons = useMemo(() => [...new Set(addonEpisodes?.map((episode) => episode.season))], [addonEpisodes]);
  const regularAddonEpisodes = useMemo(() => addonEpisodes?.filter((episode) => episode.season > 0 && !episode.unavailable) ?? [], [addonEpisodes]);
  const regularAddonSeasonCount = useMemo(() => new Set(regularAddonEpisodes.map((episode) => episode.season)).size, [regularAddonEpisodes]);
  const [openedAt] = useState(Date.now);
  const watchedEpisodes = useMemo(() => addonEpisodes?.filter((episode) =>
    episode.season > 0 && !episode.unavailable && episode.released && Date.parse(episode.released) <= openedAt)
    .map(({ season, episode }) => ({ season, episode })), [addonEpisodes, openedAt]);
  const backdrop = metadataImage(movie.backdrop_path, TMDB_IMAGE_W1280) ?? metadataImage(movie.poster_path, TMDB_IMAGE_W500);
  const logo = metadataImage(movie.logo_path, TMDB_IMAGE_W500);
  async function retryMetadata() {
    if (!addon || retryingDetails) return;
    setRetryingDetails(true);
    try {
      clearManifestCache(addon.source.manifestUrl);
      setUpdatedMovie(await resolveAddonTitle(addon.source));
    }
    finally { setRetryingDetails(false); }
  }

  // Prevent background scrolling when MovieModal is active
  useLockBodyScroll(true);
  const backdropRef = useRef<HTMLDivElement>(null);

  const [tvDetails, setTvDetails] = useState<TMDBTvDetails | null>(null);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [episodeGroup, setEpisodeGroup] = useState<{ key: string; detail: TmdbEpisodeGroupDetail }>();
  const [selectedArcKey, setSelectedArcKey] = useState<string>("");
  const [episodeState, setEpisodeState] = useState<{
    key: string;
    episodes: EpisodeListItem[];
    error: boolean;
  }>({ key: "", episodes: [], error: false });
  const [tmdbSeasonSupplement, setTmdbSeasonSupplement] = useState<{
    key: string;
    episodes: TmdbSeasonEpisodeSupplement[];
  }>();
  const [animeStillSupplement, setAnimeStillSupplement] = useState<{
    key: string;
    stills: Map<number, string>;
  }>();
  const [forceSeasonSupplementKey, setForceSeasonSupplementKey] = useState<string>("");
  
  const [imdbRating, setImdbRating] = useState<string | null>(null);
  const [parentalGuide, setParentalGuide] = useState<{ key: string; certification: string }>();
  const [tmdbDetails, setTmdbDetails] = useState<{ key: string; details?: TitleDetails }>();
  const [externalRatings, setExternalRatings] = useState<ExternalRating[]>([]);
  
  const [showStreamPicker, setShowStreamPicker] = useState(false);
  const [targetSeason, setTargetSeason] = useState<number | undefined>();
  const [targetEpisode, setTargetEpisode] = useState<number | undefined>();

  // Library state
  const [inLibrary, setInLibrary] = useState(false);
  const [libraryCat, setLibraryCat] = useState<LibraryCategory>("movie");
  const [showCategoryMenu, setShowCategoryMenu] = useState(false);
  const [showRemoveConfirm, setShowRemoveConfirm] = useState(false);
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [pendingLibraryChange, setPendingLibraryChange] = useState<ReturnType<typeof getPendingLibraryChange>>();
  const [retryingLibrary, setRetryingLibrary] = useState(false);
  const libraryRemovalScope = useRef<string | null>(null);
  const [externalIdentity, setExternalIdentity] = useState<{
    movieId: number | string;
    imdbId?: string;
    tvdbId?: number;
  }>();
  const isSeries = movie.media_type === "tv" || movie.media_type === "series" || (!movie.media_type && !movie.title && !!movie.name);
  const resolvingSeriesIdentity = Boolean(
    isSeries && !addon && directTmdbId == null && resolvedTmdbEntry?.movieId !== movie.id,
  );
  const libraryMatchId = (externalIdentity?.movieId === movie.id ? externalIdentity.imdbId : undefined) || movie.imdb_id || movie.id;
  const libraryControls = useRef<HTMLDivElement>(null);
  const categoryTrigger = useRef<HTMLButtonElement>(null);
  const removeTrigger = useRef<HTMLButtonElement>(null);
  const categoryId = useId();
  const removeId = useId();
  const libraryRemovePanel = useDialogFocus(showRemoveConfirm, () => setShowRemoveConfirm(false));
  const detailsPanel = useDialogFocus(!showStreamPicker, () => {
    if (showCategoryMenu) {
      setShowCategoryMenu(false);
      categoryTrigger.current?.focus({ preventScroll: true });
    } else if (showRemoveConfirm) {
      setShowRemoveConfirm(false);
      removeTrigger.current?.focus({ preventScroll: true });
    } else {
      onClose();
    }
  });

  useEffect(() => {
    if (!showCategoryMenu) return;
    const dismissOutside = (event: Event) => {
      if (event.target instanceof Node && !libraryControls.current?.contains(event.target)) {
        setShowCategoryMenu(false);
      }
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("focusin", dismissOutside, true);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("focusin", dismissOutside, true);
    };
  }, [showCategoryMenu]);

  useEffect(() => {
    const movieTitle = movie.title || movie.name || "";
    const checkLib = () => {
      setPendingLibraryChange(getPendingLibraryChange([libraryMatchId, movie.id], isSeries ? "series" : "movie"));
      const item = getLibraryItem(libraryMatchId, movieTitle, isSeries ? "series" : "movie") ??
        getLibraryItem(movie.id, movieTitle, isSeries ? "series" : "movie");
      if (item) {
        setInLibrary(true);
        setLibraryCat(item.category);
      } else {
        setInLibrary(false);
        setLibraryCat(autoDetectCategory(movie));
      }
    };
    checkLib();
    const handleUpdate = () => checkLib();
    window.addEventListener("nuvio:library-updated", handleUpdate);
    return () => window.removeEventListener("nuvio:library-updated", handleUpdate);
  }, [movie, isSeries, libraryMatchId]);

  const handleToggleLibrary = async (preferredCat?: LibraryCategory, remove = false) => {
    const targetCat = preferredCat || libraryCat || autoDetectCategory(movie);
    const movieTitle = movie.title || movie.name || "";
    setShowCategoryMenu(false);
    setLibraryBusy(true);
    setSaveError("");
    try {
      if (remove) {
        if (!libraryRemovalScope.current || libraryRemovalScope.current !== getLibraryScope()) {
          throw new Error("The active profile changed. Open the confirmation again.");
        }
        const type = isSeries ? "series" : "movie";
        const saved = getLibraryItem(libraryMatchId, movieTitle, type) ?? getLibraryItem(movie.id, movieTitle, type);
        if (saved) await removeFromLibrary(saved.id, movieTitle, type);
      } else {
        const resolvedImdb =
          typeof libraryMatchId === "string" && libraryMatchId.startsWith("tt")
            ? libraryMatchId
            : movie.imdb_id;
        await addToLibrary({ ...movie, imdb_id: resolvedImdb, tmdbId: addon?.tmdbId ?? resolvedTmdbId ?? directTmdbId }, targetCat);
        rememberAddonTitle(movie);
      }
    } catch (error) {
      setSaveError(error instanceof Error && error.message.startsWith("The active profile changed")
        ? error.message : "The Library change could not be saved on this device.");
    } finally {
      setLibraryBusy(false);
    }
  };

  async function retryLibrarySync() {
    setRetryingLibrary(true);
    try {
      await pullLibraryItems();
    } catch {
      setSaveError("Library sync could not be retried. Try again.");
    } finally {
      setRetryingLibrary(false);
    }
  }

  const title = movie.title || movie.name || "";
  const date = movie.release_date || movie.first_air_date || "";
  const mediaType = isSeries ? "tv" : "movie";
  const titleKey = JSON.stringify([mediaType, movie.id, tmdbId, addon?.source.manifestUrl]);
  const details = mergeTitleDetails(movie.titleDetails, tmdbDetails?.key === titleKey ? tmdbDetails.details : undefined);
  const overviewDisplay = useMemo(
    () => (movie.overview ? formatOverviewForDisplay(movie.overview, title) : null),
    [movie.overview, title],
  );
  const releaseStatus = resolveTitleReleaseStatus({
    isSeries,
    date,
    details,
    nextAiring: overviewDisplay?.nextAiring,
    episodes: addon?.episodes,
    awaitingTmdbDetails: (tmdbId != null && tmdbDetails?.key !== titleKey) || resolvingSeriesIdentity,
  });
  const runtime = formatTitleRuntime(details.runtime);
  const runtimeLabel = details.latestEpisodeRuntime ? "Latest episode runtime" : isSeries ? "Episode runtime" : "Runtime";
  const runtimeSuffix = details.latestEpisodeRuntime ? "latest episode" : isSeries ? "/ ep" : undefined;
  const certification = details.certification ?? (parentalGuide?.key === titleKey ? parentalGuide.certification : undefined);
  const genres = [...new Set((movie.genre_names?.length ? movie.genre_names : getGenreNames(movie.genre_ids || []))
    .filter((genre) => genre.toLowerCase() !== certification?.toLowerCase()))];
  const cast = details.cast.slice(0, 7);
  const castHeadingId = useId();

  useEffect(() => {
    if (addon || directTmdbId != null) return;
    let cancelled = false;
    const rawLookup = [movie.imdb_id, String(movie.id)]
      .find((value) => typeof value === "string" && /^(?:tt\d+|(?:tmdb|tv|movie|series|tvdb|kitsu):\d+)$/i.test(value.trim()));
    if (!rawLookup && !title) {
      return;
    }
    const lookupKey = rawLookup ?? title;
    resolveStremioIdToMovie(lookupKey, mediaType, {
      name: title || undefined,
      year: date ? date.slice(0, 4) : undefined,
    })
      .then((resolved) => {
        if (cancelled) return;
        const matchedTmdb = resolved?.media_type === mediaType ? parseDirectTmdbId(resolved.id) ?? null : null;
        setResolvedTmdbEntry({
          movieId: movie.id,
          tmdbId: matchedTmdb,
          imdbId: resolved?.imdb_id ?? undefined,
        });
      })
      .catch(() => {
        if (!cancelled) setResolvedTmdbEntry({ movieId: movie.id, tmdbId: null });
      });
    return () => { cancelled = true; };
  }, [addon, date, directTmdbId, mediaType, movie.id, movie.imdb_id, title]);

  useEffect(() => {
    let cancelled = false;
    const request = new AbortController();
    const needsSeasons = isSeries && (!useAddonEpisodes || config.addonSeasonPosters);
    if (tmdbId != null) {
      fetchTmdbTitleDetails(tmdbId, mediaType, request.signal)
        .then((data: TMDBTvDetails) => {
          if (cancelled) return;
          setTmdbDetails({ key: titleKey, details: readTmdbTitleDetails(data, mediaType) });
          if (isSeries) setTvDetails(data);
          if (!needsSeasons) return;
          if (!useAddonEpisodes && data.seasons && data.seasons.length > 0) {
            const lastSeasonId = sessionStorage.getItem("lastOpenedMovieId");
            const lastSeasonStr = sessionStorage.getItem("lastOpenedSeason");
            const lastSeason = (lastSeasonId === String(movie.id) && lastSeasonStr) ? parseInt(lastSeasonStr) : null;

            if (lastSeason) {
              setSelectedSeason(lastSeason);
            } else {
              const s1 = data.seasons.find((s) => s.season_number > 0);
              setSelectedSeason(s1 ? s1.season_number : data.seasons[0].season_number);
            }
          }
        })
        .catch(err => {
          if (cancelled) return;
          setTmdbDetails({ key: titleKey });
          if (!needsSeasons) return;
          console.error("Failed to fetch TV details", err);
          setEpisodeState({ key: `${movie.id}:1`, episodes: [], error: true });
        });
    }

    const needsEpisodeGroups = isSeries && useAddonEpisodes
      && regularAddonSeasonCount === 1 && regularAddonEpisodes.length >= 30;
    if (needsEpisodeGroups) {
      const resolveArcGroupTmdbId = async () => {
        if (tmdbId != null) return tmdbId;
        const query = stripArcLookupTitle(title);
        if (!query) return undefined;
        const ep1 = regularAddonEpisodes.find((ep) => ep.episode === 1) ?? regularAddonEpisodes[0];
        const yearMatch = /^(\d{4})/.exec(ep1?.released ?? date);
        const year = yearMatch?.[1];
        const withYear = await searchTmdbTvCandidates(query, year, request.signal);
        const verified = selectVerifiedArcTmdbCandidate(withYear, title, date, regularAddonEpisodes);
        if (verified != null || !year) return verified;
        const broader = await searchTmdbTvCandidates(query, undefined, request.signal);
        return selectVerifiedArcTmdbCandidate(broader, title, date, regularAddonEpisodes);
      };
      void resolveArcGroupTmdbId()
        .then((groupTmdbId) => groupTmdbId == null
          ? null
          : fetchTvEpisodeGroups(groupTmdbId, request.signal)
              .then((groups) => selectPreferredEpisodeGroup(groups, regularAddonEpisodes.length))
              .then((preferred) => preferred ? fetchTvEpisodeGroup(preferred.id, request.signal) : null))
        .then((detail) => {
          if (!cancelled && detail) setEpisodeGroup({ key: titleKey, detail });
        })
        .catch(() => {});
    }

    // Fetch external ID for IMDB specific APIs
    const type = isSeries ? "tv" : "movie";
    const imdb = movie.imdb_id;
    const external = imdb ? Promise.resolve({ imdb_id: imdb }) : tmdbId == null ? Promise.resolve(null) : fetchExternalIds(tmdbId, type);
    const ratingsIdentity = /^tt\d+$|^(?:mal|tvdb|tmdb):\d+$/.test(String(movie.id)) ? String(movie.id)
      : imdb || (tmdbId != null ? `tmdb:${tmdbId}` : null);
    if (ratingsIdentity) void fetchExternalRatings(ratingsIdentity, type)
      .then((ratings) => { if (!cancelled) setExternalRatings(ratings); });
    external.then(externalIds => {
      if (cancelled) return;
      const imdbId = typeof externalIds?.imdb_id === "string" && externalIds.imdb_id ? externalIds.imdb_id : undefined;
      const rawTvdbId = Number(externalIds?.tvdb_id);
      const tvdbId = Number.isSafeInteger(rawTvdbId) && rawTvdbId > 0 ? rawTvdbId : undefined;
      if (imdbId || tvdbId) {
        setExternalIdentity({ movieId: movie.id, imdbId, tvdbId });
      }
      if (!imdbId) return;

      if (config.imdbRatingsApiBaseUrl) {
        fetch(`${config.imdbRatingsApiBaseUrl}rating?id=${imdbId}`)
          .then(res => res.json())
          .then(data => {
            if (!cancelled && data?.rating) setImdbRating(data.rating);
          })
          .catch(() => {});
      }

      if (config.parentalGuideApiUrl) {
        fetch(`${config.parentalGuideApiUrl}title/${imdbId}`)
          .then(res => res.json())
          .then(data => {
            const certification = certificationLabel(data?.contentRating);
            if (!cancelled && certification) setParentalGuide({ key: titleKey, certification });
          })
          .catch(() => {});
      }
    }).catch(() => {});
    return () => { cancelled = true; request.abort(); };
  }, [movie.id, movie.imdb_id, title, date, isSeries, mediaType, tmdbId, titleKey, useAddonEpisodes, regularAddonSeasonCount, regularAddonEpisodes]);

  const arcOptions = useMemo(() => (
    useAddonEpisodes && episodeGroup?.key === titleKey && addonEpisodes
      ? buildAddonArcOptions(addonEpisodes, episodeGroup.detail)
      : []
  ), [addonEpisodes, episodeGroup, titleKey, useAddonEpisodes]);
  const isAnime = isAnimeMovie(movie)
    || /^anime/i.test(addon?.source.type ?? "")
    || Boolean(movie.genre_names?.some((genre) => /^anime$/i.test(genre)));
  const activeArc = useMemo(() => (
    arcOptions.length
      ? arcOptions.find((option) => option.key === selectedArcKey)
        ?? (isAnime ? arcOptions[0] : arcOptions.find((option) => option.key.startsWith("arc:")) ?? arcOptions[0])
      : undefined
  ), [arcOptions, isAnime, selectedArcKey]);
  const tmdbSeriesAligned = useMemo(() => {
    const canSupplement = Boolean(
      isSeries
      && useAddonEpisodes
      && !activeArc
      && !isAnime
      && tmdbId != null
      && !/^(?:kitsu|mal|anilist):/i.test(String(movie.id)),
    );
    return canSupplement && isSeriesYearAligned(movie, regularAddonEpisodes, tvDetails?.seasons);
  }, [activeArc, isAnime, isSeries, movie, regularAddonEpisodes, tmdbId, tvDetails?.seasons, useAddonEpisodes]);
  const extraTmdbSeasons = useMemo(
    () => appendMissingTmdbSeasons(addonSeasons, tvDetails?.seasons, tmdbSeriesAligned),
    [addonSeasons, tmdbSeriesAligned, tvDetails?.seasons],
  );
  const maxAddonRegularSeason = useMemo(
    () => Math.max(0, ...addonSeasons.filter((season) => season > 0)),
    [addonSeasons],
  );
  const combinedAddonSeasonNumbers = useMemo(
    () => [...addonSeasons, ...extraTmdbSeasons],
    [addonSeasons, extraTmdbSeasons],
  );
  const displayedSeason = activeArc?.season ?? (combinedAddonSeasonNumbers.includes(selectedSeason) || !useAddonEpisodes
    ? selectedSeason : combinedAddonSeasonNumbers.find((season) => season > 0) ?? combinedAddonSeasonNumbers[0] ?? selectedSeason);
  const usingTmdbOnlySeason = Boolean(useAddonEpisodes && !activeArc && !addonSeasons.includes(displayedSeason));
  const seasons = useAddonEpisodes ? combinedAddonSeasonNumbers.map((season) => ({
    id: season,
    name: addon?.seasonNames?.[season]
      || tvDetails?.seasons?.find((entry) => entry.season_number === season)?.name
      || (season ? `Season ${season}` : "Specials"),
    season_number: season,
  })) : tvDetails?.seasons;
  const seasonPoster = metadataImage(
    (config.addonSeasonPosters ? tvDetails?.seasons?.find((season) => season.season_number === displayedSeason)?.poster_path : undefined) ||
      addon?.seasonPosters[displayedSeason], TMDB_IMAGE_W500,
  );
  const seasonKey = `${movie.id}:${displayedSeason}`;
  const addonSeasonSupplementKey = seasonKey;
  const displayedAddonEpisodes = useMemo(
    () => (useAddonEpisodes && !activeArc && !usingTmdbOnlySeason ? (addonEpisodes ?? []).filter((episode) => episode.season === displayedSeason) : []),
    [activeArc, addonEpisodes, displayedSeason, useAddonEpisodes, usingTmdbOnlySeason],
  );
  const replaceableAddonThumbs = useMemo(
    () => findReplaceableAddonThumbnailSet(displayedAddonEpisodes, [movie.backdrop_path, movie.poster_path]),
    [displayedAddonEpisodes, movie.backdrop_path, movie.poster_path],
  );
  const hasTrailingTmdbEpisodesInSeason = Boolean(
    tmdbSeriesAligned
    && displayedSeason > 0
    && displayedSeason === maxAddonRegularSeason
    && (tvDetails?.seasons?.find((season) => season.season_number === displayedSeason)?.episode_count ?? 0) > displayedAddonEpisodes.length,
  );
  const needsTmdbSeasonSupplement = Boolean(
    isSeries
    && useAddonEpisodes
    && !usingTmdbOnlySeason
    && !activeArc
    && tmdbId != null
    && displayedAddonEpisodes.length > 0
    && (
      forceSeasonSupplementKey === addonSeasonSupplementKey
      || hasTrailingTmdbEpisodesInSeason
      || displayedAddonEpisodes.some((episode) =>
        !episode.thumbnail
        || replaceableAddonThumbs.has(episode.thumbnail)
        || isGenericEpisodeTitle(episode.title)
        || !episode.overview)
    ),
  );
  const addonFallbackEpisodes = useMemo(() => {
    const fallbackEpisodes = installedAddonMeta?.key === titleKey ? installedAddonMeta.episodes : [];
    if (!fallbackEpisodes.length) return [];
    return fallbackEpisodes.filter((ep) => ep.season === displayedSeason);
  }, [displayedSeason, installedAddonMeta, titleKey]);
  const episodesError = (!useAddonEpisodes || usingTmdbOnlySeason) && episodeState.key === seasonKey && episodeState.error && addonFallbackEpisodes.length === 0;
  const loadingEpisodes = isSeries && (!useAddonEpisodes || usingTmdbOnlySeason) && displayedSeason !== undefined && (resolvingSeriesIdentity || (tmdbId != null && episodeState.key !== seasonKey && !episodesError));
  const baseEpisodes = useMemo<EpisodeListItem[]>(() => {
    if (useAddonEpisodes && !usingTmdbOnlySeason) {
      const sourceList = activeArc ? activeArc.episodes : displayedAddonEpisodes;
      const alignedTmdb = !activeArc && tmdbSeasonSupplement?.key === addonSeasonSupplementKey
        ? buildAlignedTmdbEpisodeMap(sourceList, tmdbSeasonSupplement.episodes)
        : undefined;
      const baseItems: EpisodeListItem[] = sourceList.map((episode) => {
        const tmdbMatch = alignedTmdb?.get(episode.episode);
        const tmdbStill = tmdbMatch?.still_path ? metadataImage(tmdbMatch.still_path, TMDB_IMAGE_W500) : undefined;
        const isReplaceable = Boolean(episode.thumbnail && replaceableAddonThumbs.has(episode.thumbnail));
        const preferTmdbStill = Boolean(tmdbStill && (!episode.thumbnail || isReplaceable));
        const primaryStill = preferTmdbStill ? tmdbStill : (episode.thumbnail ?? tmdbStill);
        const backupStill = preferTmdbStill
          ? (isReplaceable ? undefined : episode.thumbnail)
          : (episode.thumbnail && tmdbStill && episode.thumbnail !== tmdbStill ? tmdbStill : undefined);
        return {
          id: episode.id,
          name: isGenericEpisodeTitle(episode.title) && tmdbMatch?.name?.trim() ? tmdbMatch.name.trim() : episode.title,
          episode_number: episode.episode,
          season_number: episode.season,
          air_date: episode.released,
          runtime: episode.runtime,
          still_path: primaryStill,
          fallback_still_path: backupStill,
          overview: episode.overview || tmdbMatch?.overview || undefined,
          unavailable: episode.unavailable,
        };
      });
      if (!activeArc && tmdbSeasonSupplement?.key === addonSeasonSupplementKey) {
        const trailingTmdb = collectTrailingTmdbSeasonEpisodes(
          sourceList,
          tmdbSeasonSupplement.episodes,
          displayedSeason,
          tmdbSeriesAligned,
          displayedSeason === maxAddonRegularSeason,
        );
        for (const ep of trailingTmdb) {
          baseItems.push({
            id: `${movie.id}:${displayedSeason}:${ep.episode_number}`,
            name: ep.title,
            episode_number: ep.episode_number,
            season_number: displayedSeason,
            air_date: ep.air_date,
            runtime: ep.runtime,
            still_path: ep.still_path ? metadataImage(ep.still_path, TMDB_IMAGE_W500) : undefined,
            overview: ep.overview || undefined,
            unavailable: ep.unavailable,
          });
        }
      }
      return baseItems;
    }
    const baseTmdbEpisodes = episodeState.key === seasonKey ? episodeState.episodes : [];
    if (baseTmdbEpisodes.length > 0 && addonFallbackEpisodes.length > 0) {
      const alignedAddon = buildAlignedAddonEpisodeMap(baseTmdbEpisodes, addonFallbackEpisodes);
      const replaceableFallback = findReplaceableAddonThumbnailSet(addonFallbackEpisodes, [movie.backdrop_path, movie.poster_path]);
      return baseTmdbEpisodes.map((ep) => {
        if (ep.still_path && ep.overview) return ep;
        const addonMatch = alignedAddon.get(ep.episode_number);
        if (!addonMatch) return ep;
        const addonStill = addonMatch.thumbnail && !replaceableFallback.has(addonMatch.thumbnail)
          ? addonMatch.thumbnail
          : undefined;
        return {
          ...ep,
          still_path: ep.still_path || addonStill,
          overview: ep.overview || addonMatch.overview,
        };
      });
    }
    if (baseTmdbEpisodes.length === 0 && !loadingEpisodes && addonFallbackEpisodes.length > 0) {
      return addonFallbackEpisodes.map((episode) => ({
        id: episode.id,
        name: episode.title,
        episode_number: episode.episode,
        season_number: episode.season,
        air_date: episode.released,
        runtime: episode.runtime,
        still_path: episode.thumbnail,
        overview: episode.overview,
        unavailable: episode.unavailable,
      }));
    }
    return baseTmdbEpisodes;
  }, [activeArc, addonFallbackEpisodes, addonSeasonSupplementKey, displayedAddonEpisodes, displayedSeason, episodeState, loadingEpisodes, maxAddonRegularSeason, movie.backdrop_path, movie.id, movie.poster_path, replaceableAddonThumbs, seasonKey, tmdbSeasonSupplement, tmdbSeriesAligned, useAddonEpisodes, usingTmdbOnlySeason]);

  const episodes = useMemo<EpisodeListItem[]>(() => {
    if (animeStillSupplement?.key !== seasonKey || animeStillSupplement.stills.size === 0) {
      return baseEpisodes;
    }
    return baseEpisodes.map((ep) => {
      const hasUsableStill = Boolean(ep.still_path && !replaceableAddonThumbs.has(ep.still_path));
      if (hasUsableStill) return ep;
      const fallbackStill = animeStillSupplement.stills.get(ep.episode_number);
      if (!fallbackStill) return ep;
      return {
        ...ep,
        still_path: fallbackStill,
        fallback_still_path: ep.fallback_still_path,
      };
    });
  }, [animeStillSupplement, baseEpisodes, replaceableAddonThumbs, seasonKey]);
  const firstPlayableEpisode = useMemo(() => episodes.find((episode) => !episode.unavailable), [episodes]);

  const loadSeason = useCallback((seasonNum: number) => {
    if (tmdbId == null) return;
    const key = `${movie.id}:${seasonNum}`;
    fetchTvSeason(tmdbId, seasonNum)
      .then(seasonData => {
        setEpisodeState({ key, episodes: filterTmdbSeasonEpisodes(seasonNum, seasonData.episodes), error: false });
      })
      .catch(err => {
        console.error("Failed to fetch TV season", err);
        setEpisodeState({ key, episodes: [], error: true });
      });
  }, [movie.id, tmdbId]);

  useEffect(() => {
    if (!needsTmdbSeasonSupplement || tmdbId == null) return;
    if (tmdbSeasonSupplement?.key === addonSeasonSupplementKey) return;
    let active = true;
    fetchTvSeason(tmdbId, displayedSeason)
      .then((seasonData) => {
        if (!active || !Array.isArray(seasonData?.episodes)) return;
        setTmdbSeasonSupplement({
          key: addonSeasonSupplementKey,
          episodes: seasonData.episodes as TmdbSeasonEpisodeSupplement[],
        });
      })
      .catch(() => { /* Keep add-on episodes when TMDB season supplement fails. */ });
    return () => { active = false; };
  }, [addonSeasonSupplementKey, displayedSeason, needsTmdbSeasonSupplement, tmdbId, tmdbSeasonSupplement?.key]);

  useEffect(() => {
    if (!isSeries || (useAddonEpisodes && !usingTmdbOnlySeason) || displayedSeason === undefined) return;
    if (installedAddonMeta?.key === titleKey) return;
    const tmdbSettledWithGap = tmdbId != null
      && episodeState.key === seasonKey
      && (episodeState.episodes.length === 0 || episodeState.episodes.some((ep) => !ep.still_path));
    const noTmdbResolved = !resolvingSeriesIdentity && tmdbId == null;
    if (!tmdbSettledWithGap && !noTmdbResolved) return;
    const lookupIds = [
      externalIdentity?.movieId === movie.id ? externalIdentity.imdbId : undefined,
      movie.imdb_id,
      resolvedTmdbEntry?.movieId === movie.id ? resolvedTmdbEntry.imdbId : undefined,
      externalIdentity?.movieId === movie.id && externalIdentity.tvdbId
        ? `tvdb:${externalIdentity.tvdbId}`
        : undefined,
      tmdbId != null ? `tmdb:${tmdbId}` : undefined,
      typeof movie.id === "string" ? movie.id : undefined,
    ];
    let active = true;
    const controller = new AbortController();
    void fetchInstalledAddonEpisodes(lookupIds, mediaType, controller.signal)
      .then((fetched) => {
        if (active) setInstalledAddonMeta({ key: titleKey, episodes: fetched });
      })
      .catch(() => {
        if (active) setInstalledAddonMeta({ key: titleKey, episodes: [] });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [
    displayedSeason,
    episodeState.episodes,
    episodeState.key,
    externalIdentity?.imdbId,
    externalIdentity?.movieId,
    externalIdentity?.tvdbId,
    installedAddonMeta?.key,
    isSeries,
    mediaType,
    movie.id,
    movie.imdb_id,
    resolvedTmdbEntry?.imdbId,
    resolvedTmdbEntry?.movieId,
    resolvingSeriesIdentity,
    seasonKey,
    titleKey,
    tmdbId,
    useAddonEpisodes,
    usingTmdbOnlySeason,
  ]);

  const isAnimationSeries = isAnime
    || Boolean(movie.genre_ids?.includes(16))
    || Boolean(tvDetails?.genres?.some((g) => g.id === 16));
  const firstMissingStillEp = useMemo(
    () => baseEpisodes.find((ep) => !ep.still_path || replaceableAddonThumbs.has(ep.still_path))?.episode_number,
    [baseEpisodes, replaceableAddonThumbs],
  );
  const externalImdbForStills = (externalIdentity?.movieId === movie.id ? externalIdentity.imdbId : undefined)
    ?? movie.imdb_id
    ?? (resolvedTmdbEntry?.movieId === movie.id ? resolvedTmdbEntry.imdbId : undefined);
  const externalTvdbForStills = externalIdentity?.movieId === movie.id ? externalIdentity.tvdbId : undefined;
  const externalKitsuForStills = useMemo(() => {
    const raw = typeof movie.id === "string" ? movie.id : "";
    const m = /^kitsu:([1-9]\d*)$/i.exec(raw.trim());
    return m ? Number(m[1]) : undefined;
  }, [movie.id]);

  useEffect(() => {
    if (!isSeries || !isAnimationSeries || loadingEpisodes || displayedSeason === undefined) return;
    if (firstMissingStillEp === undefined || animeStillSupplement?.key === seasonKey) return;
    if (!tmdbId && !externalImdbForStills && !externalTvdbForStills && !externalKitsuForStills) return;

    let active = true;
    const controller = new AbortController();
    void fetchAnimeEpisodeStillsFallback(
      {
        tmdbId,
        imdbId: externalImdbForStills,
        tvdbId: externalTvdbForStills,
        kitsuId: externalKitsuForStills,
        startEp: firstMissingStillEp,
      },
      controller.signal,
    ).then((candidates) => {
      if (!active) return;
      const aligned = buildStrictEpisodeStillSupplementMap(baseEpisodes, candidates, displayedSeason);
      setAnimeStillSupplement({ key: seasonKey, stills: aligned });
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    animeStillSupplement?.key,
    baseEpisodes,
    displayedSeason,
    externalImdbForStills,
    externalKitsuForStills,
    externalTvdbForStills,
    firstMissingStillEp,
    isAnimationSeries,
    isSeries,
    loadingEpisodes,
    seasonKey,
    tmdbId,
  ]);

  useEffect(() => {
    if (!isSeries || (useAddonEpisodes && !usingTmdbOnlySeason) || tmdbId == null || displayedSeason === undefined) return;
    let active = true;
    sessionStorage.setItem("lastOpenedMovieId", String(movie.id));
    sessionStorage.setItem("lastOpenedSeason", String(displayedSeason));
    const key = `${movie.id}:${displayedSeason}`;
    fetchTvSeason(tmdbId, displayedSeason)
      .then((seasonData) => {
        if (active) setEpisodeState({ key, episodes: filterTmdbSeasonEpisodes(displayedSeason, seasonData.episodes), error: false });
      })
      .catch((err) => {
        console.error("Failed to fetch TV season", err);
        if (active) setEpisodeState({ key, episodes: [], error: true });
      });
    return () => { active = false; };
  }, [isSeries, displayedSeason, movie.id, tmdbId, useAddonEpisodes, usingTmdbOnlySeason]);

  // Prevent wheel and touch scrolling on backdrop from propagating to underlying page
  useEffect(() => {
    const backdrop = backdropRef.current;
    if (!backdrop) return;
    const preventScroll = (e: WheelEvent | TouchEvent) => {
      if (e.target === backdrop) {
        e.preventDefault();
      }
    };
    backdrop.addEventListener("wheel", preventScroll, { passive: false });
    backdrop.addEventListener("touchmove", preventScroll, { passive: false });
    return () => {
      backdrop.removeEventListener("wheel", preventScroll);
      backdrop.removeEventListener("touchmove", preventScroll);
    };
  }, []);

  const handlePlayClick = (s?: number, e?: number) => {
    setTargetSeason(s);
    setTargetEpisode(e);
    setShowStreamPicker(true);
  };

  const handleStreamSelected = (stream: StreamItem) => {
    setShowStreamPicker(false);
    onPlay(movie, stream, targetSeason, targetEpisode);
  };

  const resolvedImdbId =
    (externalIdentity?.movieId === movie.id ? externalIdentity.imdbId : undefined)
    ?? movie.imdb_id
    ?? (resolvedTmdbEntry?.movieId === movie.id ? resolvedTmdbEntry.imdbId : undefined);
  const streamMetadata = useMemo(() => {
    if (!movie.addon) return undefined;
    if (movie.imdb_id === resolvedImdbId && movie.addon.tmdbId === tmdbId && movie.addon.imdbId === resolvedImdbId) {
      return movie;
    }
    return {
      ...movie,
      imdb_id: resolvedImdbId,
      addon: {
        ...movie.addon,
        tmdbId: movie.addon.tmdbId ?? tmdbId,
        imdbId: movie.addon.imdbId ?? resolvedImdbId,
      },
    };
  }, [movie, resolvedImdbId, tmdbId]);
  const targetEpisodeUnavailable = isSeries && targetSeason != null && targetEpisode != null
    ? episodes.find((item) =>
        (item.season_number ?? displayedSeason) === targetSeason && item.episode_number === targetEpisode,
      )?.unavailable
    : undefined;

  return (
    <div
      ref={backdropRef}
      className="nuvio-dialog-frame modal-backdrop fixed inset-0 z-50 flex items-center justify-center overscroll-contain backdrop-blur-[6px]"
      style={{ background: "rgba(0,0,0,0.75)", overscrollBehavior: "contain" }}
    >
      <div
        ref={detailsPanel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`nuvio-dialog-height hide-scrollbar slide-up relative bg-[#1a1a1a] rounded-2xl w-full max-w-3xl overflow-x-hidden overflow-y-auto overscroll-contain scroll-pt-16 shadow-2xl ${showStreamPicker ? 'hidden' : ''}`}
        style={{ overscrollBehavior: "contain" }}
      >
        <div className="nuvio-title-actions pointer-events-none sticky top-0 z-40 h-0">
          <DetailsScrollTop scrollRoot={detailsPanel} />
          <button
            onClick={onClose}
            aria-label="Close title details"
            className="absolute top-3 end-3 z-10 flex size-11 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-black/60 text-white backdrop-blur-sm pointer-events-auto hover:border-(--nuvio-accent)/70 hover:bg-[color-mix(in_oklab,var(--nuvio-accent)_50%,black)] transition-colors motion-reduce:transition-none"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-5 h-5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        {saveError && <p role="alert" className="px-5 py-3 text-sm text-red-300">{saveError}</p>}
        {/* Backdrop image */}
        <div className="relative h-[clamp(11rem,40svh,14rem)] sm:h-[clamp(12rem,46svh,20rem)] w-full">
          {backdrop ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={backdrop}
              alt={title}
              className="w-full h-full object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="w-full h-full bg-[#222]" />
          )}
          {/* Gradient overlay */}
          <div className="absolute inset-0 bg-linear-to-t from-[#1a1a1a] via-[#1a1a1a]/40 to-transparent" />

          {/* Action buttons overlaid on image */}
          <div className="absolute inset-x-4 bottom-4 flex flex-wrap items-center gap-3 z-10 sm:inset-x-6">
            <button
              disabled={useAddonEpisodes && isSeries && !firstPlayableEpisode}
              onClick={() => handlePlayClick(isSeries ? (firstPlayableEpisode?.season_number ?? displayedSeason) : undefined, isSeries ? (firstPlayableEpisode?.episode_number || 1) : undefined)}
              className="nuvio-press flex min-h-11 items-center gap-2 bg-white hover:bg-gray-200 text-black font-bold px-4 sm:px-6 rounded-xl transition-colors text-sm cursor-pointer"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5">
                <path d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.348a1.125 1.125 0 010 1.971l-11.54 6.347a1.125 1.125 0 01-1.667-.985V5.653z" />
              </svg>
              {isSeries ? "Play S" + (firstPlayableEpisode?.season_number ?? displayedSeason) + " E" + (firstPlayableEpisode?.episode_number || 1) : "Play"}
            </button>

            {/* Library button with category selection & two-step remove confirmation */}
            <div className="flex min-w-0 max-w-full items-center gap-2 sm:gap-3">
              <div ref={libraryControls} className="relative min-w-0 inline-flex items-center">
                <div
                  className={`inline-flex items-stretch min-h-11 rounded-xl overflow-hidden backdrop-blur-md transition-colors ${
                    inLibrary
                      ? "bg-linear-to-r from-orange-500/25 to-pink-500/25 border border-orange-500/50 shadow-orange-500/10"
                      : "bg-white/10 hover:bg-white/15 border border-white/15 hover:border-white/25"
                  }`}
                >
                  <button
                    ref={removeTrigger}
                    aria-haspopup={inLibrary ? "dialog" : undefined}
                    aria-expanded={inLibrary ? showRemoveConfirm : undefined}
                    aria-controls={showRemoveConfirm ? removeId : undefined}
                    onClick={() => {
                      if (libraryBusy) return;
                      setShowCategoryMenu(false);
                      if (inLibrary) {
                        libraryRemovalScope.current = getLibraryScope();
                        setShowRemoveConfirm(true);
                      } else {
                        handleToggleLibrary();
                      }
                    }}
                    aria-disabled={libraryBusy || undefined}
                    className="flex min-w-0 items-center gap-1.5 px-2.5 sm:gap-2 sm:px-4 text-sm font-semibold transition-colors cursor-pointer text-white aria-disabled:opacity-75"
                  >
                    {libraryBusy ? (
                      <>
                        <svg className="animate-spin w-4 h-4 text-orange-400" viewBox="0 0 24 24" fill="none">
                          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                        </svg>
                        <span>Saving...</span>
                      </>
                    ) : inLibrary ? (
                      <>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-4 h-4 text-orange-400 shrink-0">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                        </svg>
                        <span className="text-white font-semibold">In Library</span>
                        <span className="text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.5 rounded bg-white/15 text-orange-300">
                          {libraryCat === "series" ? "Series" : "Movie"}
                        </span>
                      </>
                    ) : (
                      <>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-4 h-4 text-white shrink-0">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                        </svg>
                        <span className="text-white font-semibold">Add to Library</span>
                      </>
                    )}
                  </button>

                  {/* Vertical Divider */}
                  <div className={`w-px my-1 ${inLibrary ? "bg-orange-500/30" : "bg-white/15"}`} />

                  <button
                    ref={categoryTrigger}
                    onClick={() => {
                      setShowRemoveConfirm(false);
                      setShowCategoryMenu((open) => !open);
                    }}
                    className="px-2 sm:px-2.5 flex shrink-0 items-center justify-center text-white/80 hover:text-white transition-colors cursor-pointer"
                    title="Choose Category"
                    aria-label="Choose Category"
                    aria-expanded={showCategoryMenu}
                    aria-controls={showCategoryMenu ? categoryId : undefined}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={`w-3.5 h-3.5 transition-transform ${showCategoryMenu ? "rotate-180" : ""}`}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                    </svg>
                  </button>
                </div>

                {/* Category dropdown menu */}
                {showCategoryMenu && (
                  <div id={categoryId} className="absolute left-0 top-full mt-2 w-40 rounded-xl border border-white/15 bg-[#1f1f1f] py-1 shadow-2xl z-30 sm:w-48">
                    <div className="px-3 py-1.5 text-[10px] uppercase font-bold text-[#888] tracking-wider border-b border-white/5">
                      Categorize As
                    </div>
                    {[
                      { id: "movie", label: "Movie", desc: "Feature film" },
                      { id: "series", label: "TV Series", desc: "Episodic show" },
                    ].map((c) => (
                      <button
                        key={c.id}
                        onClick={() => {
                          categoryTrigger.current?.focus({ preventScroll: true });
                          void handleToggleLibrary(c.id as LibraryCategory);
                        }}
                        className={`w-full text-left px-3 py-2 flex items-center justify-between transition-colors ${
                          inLibrary && libraryCat === c.id
                            ? "bg-orange-500/15 text-orange-400 font-bold"
                            : "text-white/80 hover:bg-white/10 hover:text-white"
                        }`}
                      >
                        <div>
                          <p className="text-xs font-semibold">{c.label}</p>
                          <p className="text-[11px] text-[#aaa]">{c.desc}</p>
                        </div>
                        {inLibrary && libraryCat === c.id && (
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} className="w-3.5 h-3.5 text-orange-400">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                          </svg>
                        )}
                      </button>
                    ))}
                  </div>
                )}
                {pendingLibraryChange && !showRemoveConfirm && (
                  <div role="status" className="absolute bottom-full left-0 mb-2 max-w-52 whitespace-nowrap rounded-md bg-[#222] px-2 py-1 text-xs text-white">
                    {pendingLibraryChange.failed
                      ? <button type="button" className="underline" disabled={retryingLibrary} onClick={() => void retryLibrarySync()}>
                          {retryingLibrary ? "Retrying library sync…" : pendingLibraryChange.label}
                        </button>
                      : pendingLibraryChange.label}
                  </div>
                )}
              </div>
              <WatchedControl
                key={`${isSeries ? "series" : "movie"}:${movie.id}`}
                identity={{ content_type: isSeries ? "series" : "movie", ids: useAddonEpisodes ? [movie.id] : [libraryMatchId, movie.id] }}
                tmdbId={useAddonEpisodes ? undefined : tmdbId}
                addonRoster={watchedEpisodes}
                title={title}
              />
            </div>
          </div>
        </div>

        {/* Details */}
        <div className="p-4 sm:p-6">
          <h2 className="text-2xl sm:text-3xl font-bold text-white mb-2 wrap-break-word">{title}</h2>
          <div className="mb-4 flex flex-wrap items-center gap-2.5">
            <span data-media-type={isSeries ? "series" : "movie"} className="nuvio-media-type rounded-lg px-2.5 py-1 text-xs font-semibold">
              {isSeries ? "Series" : "Movie"}
            </span>
            {date && <span className="text-green-400 font-semibold text-sm">{date.slice(0, 4)}</span>}
            {movie.vote_average > 0 && !imdbRating && !externalRatings.some(({ source }) => source === "tmdb") && (
              <span className="text-yellow-400 font-semibold text-sm flex items-center gap-1">
                ★ {movie.vote_average.toFixed(1)}
              </span>
            )}
            {imdbRating && !externalRatings.some(({ source }) => source === "imdb") && (
              <span className="text-[#f5c518] font-bold text-sm flex items-center gap-1">
                <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>
                {imdbRating}
              </span>
            )}
            {movie.original_language && (
              <span className="text-[#888] text-sm font-semibold uppercase border border-white/20 px-2 py-0.5 rounded">
                {movie.original_language}
              </span>
            )}
            {isSeries && tvDetails?.number_of_seasons && (
              <span className="text-[#aaa] text-sm">
                {tvDetails.number_of_seasons} Season{tvDetails.number_of_seasons > 1 ? 's' : ''}
              </span>
            )}
            {certification && (
              <span
                aria-label={`Age rating${details.certificationCountry ? ` (${details.certificationCountry})` : ""}: ${certification}`}
                title={details.certificationCountry ? `Age rating (${details.certificationCountry})` : "Age rating"}
                className="rounded-md border border-white/20 px-2 py-0.5 text-xs font-semibold text-(--nuvio-text-muted)"
              >
                {certification}
              </span>
            )}
            {runtime && (
              <span aria-label={`${runtimeLabel}: ${runtime}`} className="whitespace-nowrap text-sm font-medium tabular-nums text-(--nuvio-text-muted)">
                {runtime}{runtimeSuffix && <span className="ml-1 text-xs">{runtimeSuffix}</span>}
              </span>
            )}
            {releaseStatus && (
              <span
                data-release-status={releaseStatus.kind}
                aria-label={`Release status: ${releaseStatus.label}`}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium ${RELEASE_STATUS_STYLES[releaseStatus.kind].pill}`}
              >
                <span aria-hidden="true" className={`size-1.5 rounded-full ${RELEASE_STATUS_STYLES[releaseStatus.kind].dot}`} />
                {releaseStatus.label}
              </span>
            )}
          </div>

          {genres.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              {genres.map((g) => (
                <span key={g} className="text-xs text-white bg-white/10 px-2.5 py-1 rounded-full border border-white/5">
                  {g}
                </span>
              ))}
            </div>
          )}

          {externalRatings.length > 0 && (
            <ul aria-label="External ratings" className="mb-5 flex flex-wrap items-center gap-2">
              {externalRatings.map((r) => (
                <li key={r.source} className="flex items-center gap-2 rounded-xl border border-white/10 bg-(--nuvio-bg-elevated) px-3 py-2">
                  <span className="text-xs font-semibold text-(--nuvio-text-muted)">{ratingLabels[r.source as MdbListProvider]}</span>
                  <span className="text-sm font-semibold text-(--nuvio-text) tabular-nums">{r.value}</span>
                </li>
              ))}
            </ul>
          )}

          {logo && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo} alt="" className="mb-4 max-h-16 max-w-48 object-contain" referrerPolicy="no-referrer" />
          )}
          {addon?.detailUnavailable && (!isSeries ? tmdbId == null : (!loadingEpisodes && !resolvingSeriesIdentity && episodes.length === 0)) && (
            <p role="status" className="mb-4 text-sm text-(--nuvio-text-muted)">
              Add-on details are unavailable. <button type="button" onClick={retryMetadata} disabled={retryingDetails}
                className="text-(--nuvio-text) underline">{retryingDetails ? "Retrying…" : "Retry"}</button>
            </p>
          )}
          {overviewDisplay && (overviewDisplay.subtitleCue || overviewDisplay.nextAiring || overviewDisplay.body) && (
            <div className="mb-6 max-w-2xl space-y-2.5">
              {overviewDisplay.subtitleCue && (
                <p className="text-sm font-semibold text-white/90">{overviewDisplay.subtitleCue}</p>
              )}
              {overviewDisplay.nextAiring && (
                <p className="inline-flex items-center rounded-lg border border-amber-400/25 bg-amber-400/10 px-2.5 py-1 text-xs font-medium text-amber-200">
                  Next Airing: {overviewDisplay.nextAiring}
                </p>
              )}
              {overviewDisplay.body && (
                <p className="text-[#aaa] text-sm leading-relaxed whitespace-pre-line">{overviewDisplay.body}</p>
              )}
            </div>
          )}
          {cast.length > 0 && (
            <section aria-labelledby={castHeadingId} className="mt-6 border-t border-white/10 pt-5">
              <h3 id={castHeadingId} className="mb-4 text-lg font-semibold text-white">Cast</h3>
              <ul className="grid grid-cols-3 gap-x-3 gap-y-5 min-[480px]:grid-cols-4 sm:grid-cols-7">
                {cast.map((person) => {
                  const portrait = metadataImage(person.portrait, "https://image.tmdb.org/t/p/w185");
                  const initials = person.name.split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join("");
                  return (
                    <li key={person.name} className="min-w-0 text-center">
                      <div className="relative mx-auto mb-2 grid size-14 place-items-center overflow-hidden rounded-full border border-white/10 bg-(--nuvio-bg-elevated) sm:size-16">
                        <span aria-hidden="true" className="text-sm font-semibold uppercase text-(--nuvio-text-muted)">{initials}</span>
                        {portrait && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={portrait} alt="" loading="lazy" referrerPolicy="no-referrer"
                            onError={(event) => { event.currentTarget.hidden = true; }}
                            className="absolute inset-0 size-full object-cover object-top" />
                        )}
                      </div>
                      <p className="wrap-break-word text-xs font-semibold leading-snug text-white">{person.name}</p>
                      {person.character && <p className="mt-1 line-clamp-2 wrap-break-word text-xs leading-snug text-(--nuvio-text-muted)" title={person.character}>{person.character}</p>}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {/* Series Episode Selector */}
          {isSeries && (tvDetails || addon || resolvingSeriesIdentity || tmdbId != null || episodes.length > 0) && (
            <div className="mt-8 border-t border-white/10 pt-6">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xl font-bold text-white">Episodes</h3>
                {activeArc ? (
                  <select
                    aria-label="Arc or season"
                    value={activeArc.key}
                    onChange={(event) => setSelectedArcKey(event.target.value)}
                    className="min-h-11 max-w-[min(100%,14rem)] truncate rounded-xl border border-white/20 bg-(--nuvio-bg-elevated) px-3 py-1.5 text-base text-(--nuvio-text) sm:text-sm"
                  >
                    {arcOptions.map((option) => (
                      <option key={option.key} value={option.key}>{option.label}</option>
                    ))}
                  </select>
                ) : Boolean(seasons?.length) && (
                  <select
                    aria-label="Season"
                    value={displayedSeason}
                    onChange={(event) => setSelectedSeason(Number(event.target.value))}
                    className="min-h-11 max-w-[min(100%,14rem)] truncate rounded-xl border border-white/20 bg-(--nuvio-bg-elevated) px-3 py-1.5 text-base text-(--nuvio-text) sm:text-sm"
                  >
                    {seasons?.map((season) => (
                      <option key={season.id} value={season.season_number}>{season.name}</option>
                    ))}
                  </select>
                )}
              </div>

              {seasonPoster && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={seasonPoster} alt={`Season ${displayedSeason} poster`} className="mb-4 w-20 rounded-lg object-cover" referrerPolicy="no-referrer" />
              )}
              {loadingEpisodes ? (
                <div className="flex justify-center py-10">
                  <div className="w-8 h-8 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                </div>
              ) : episodesError ? (
                <div className="text-center py-10">
                  <p className="text-red-400 font-semibold mb-2">Failed to load episodes.</p>
                  <button onClick={() => loadSeason(displayedSeason)} className="bg-white/10 hover:bg-white/20 text-white px-4 py-2 rounded-lg text-sm transition-colors">
                    Retry
                  </button>
                </div>
              ) : episodes.length === 0 ? (
                <div className="text-center py-10">
                  <p className="text-[#888]">No episodes available for this season.</p>
                </div>
              ) : (
                <EpisodeList
                  key={JSON.stringify([movie.id, activeArc ? activeArc.key : displayedSeason])}
                  episodes={episodes}
                  season={displayedSeason}
                  imageBase={useAddonEpisodes && !usingTmdbOnlySeason ? "" : TMDB_IMAGE_W500}
                  placeholderBackdrop={backdrop}
                  scrollRoot={detailsPanel}
                  onThumbnailError={useAddonEpisodes && !usingTmdbOnlySeason && !activeArc && tmdbId != null
                    ? () => setForceSeasonSupplementKey(addonSeasonSupplementKey)
                    : undefined}
                  onPlay={(episode, seasonNum) => handlePlayClick(seasonNum ?? displayedSeason, episode)}
                />
              )}
            </div>
          )}
        </div>
      </div>

      {showRemoveConfirm && createPortal(
        <div
          className="nuvio-dialog-frame fixed inset-0 z-120 grid place-items-center bg-black/75"
          onClick={(event) => { if (event.target === event.currentTarget) setShowRemoveConfirm(false); }}
        >
          <div
            id={removeId}
            ref={libraryRemovePanel}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={`${removeId}-title`}
            aria-describedby={`${removeId}-description`}
            tabIndex={-1}
            className="nuvio-dialog-height w-full max-w-sm overflow-y-auto overscroll-contain rounded-3xl border border-white/15 bg-[#191919] p-5 text-white"
          >
            <h2 id={`${removeId}-title`} className="text-lg font-semibold">Remove from Library?</h2>
            <p id={`${removeId}-description`} className="mt-2 wrap-break-word text-sm text-white/75">
              Remove {title} from your saved Library?
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" data-initial-focus onClick={() => setShowRemoveConfirm(false)} className="min-h-11 rounded-xl bg-white/10 px-4 text-sm font-semibold hover:bg-white/15">Cancel</button>
              <button type="button" onClick={() => {
                setShowRemoveConfirm(false);
                void handleToggleLibrary(undefined, true);
              }} className="min-h-11 rounded-xl bg-(--nuvio-danger) px-4 text-sm font-semibold text-(--nuvio-on-danger) hover:bg-(--nuvio-danger-hover)">Remove from Library</button>
            </div>
          </div>
        </div>, document.body,
      )}

      {showStreamPicker && (
        <StreamPickerModal
          tmdbId={movie.id}
          metadata={streamMetadata}
          type={movie.media_type || (movie.title ? "movie" : "tv")}
          season={targetSeason}
          episode={targetEpisode}
          episodeUnavailable={targetEpisodeUnavailable}
          onClose={() => setShowStreamPicker(false)}
          onPlayStream={handleStreamSelected}
        />
      )}
    </div>
  );
}
