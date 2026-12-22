import { NextRequest } from "next/server";
import { sanitizeEpisodeThumbnail, type EpisodeStillSupplementCandidate } from "@/lib/addonEpisodeState";
import { MDBLIST_PROVIDERS, normalizeExternalRatings } from "@/lib/ratingPresentation";

export const dynamic = "force-dynamic";

const tmdbRoute = /^\/(?:(?:search\/(?:multi|movie|tv))|(?:discover\/(?:movie|tv))|(?:trending\/(?:all|movie|tv)\/(?:day|week))|(?:movie\/(?:upcoming|now_playing))|(?:(?:movie|tv)\/(?:top_rated|popular|\d+(?:\/(?:external_ids|images|episode_groups))?))|(?:tv\/\d+\/season\/\d+)|(?:tv\/episode_group\/[a-zA-Z0-9]+)|(?:(?:list|collection)\/\d+)|(?:find\/(?:tt)?\d+))$/;
const tmdbParams = new Set(["language", "query", "page", "external_source", "with_genres", "without_genres", "with_original_language", "with_origin_country", "with_companies", "with_networks", "with_cast", "sort_by", "vote_average.gte", "vote_count.gte", "primary_release_year", "first_air_date_year", "year", "include_adult", "include_image_language", "region", "primary_release_date.gte", "primary_release_date.lte", "first_air_date.gte", "first_air_date.lte", "with_watch_providers", "watch_region"]);
const noStore = { "Cache-Control": "no-store" };

function parsePositiveId(value: string | null): number | undefined {
  if (!value || !/^[1-9]\d{0,11}$/.test(value.trim())) return undefined;
  const num = Number(value.trim());
  return Number.isSafeInteger(num) && num > 0 ? num : undefined;
}

function parseNonNegativeInt(value: string | null): number | undefined {
  if (!value || !/^\d{1,6}$/.test(value.trim())) return undefined;
  const num = Number(value.trim());
  return Number.isSafeInteger(num) && num >= 0 ? num : undefined;
}

function safeHttpsStill(raw: unknown): string | undefined {
  const sanitized = sanitizeEpisodeThumbnail(raw);
  if (!sanitized || !sanitized.startsWith("https://")) return undefined;
  try {
    const parsed = new URL(sanitized);
    return parsed.protocol === "https:" ? parsed.href : undefined;
  } catch {
    return undefined;
  }
}

export async function GET(req: NextRequest) {
  const tmdbKey = process.env.TMDB_API_KEY?.trim() || process.env.NEXT_PUBLIC_TMDB_API_KEY?.trim();
  const mdbKey = process.env.MDBLIST_API_KEY?.trim();
  const query = req.nextUrl.searchParams;
  const provider = query.get("provider");
  if (!provider) return Response.json({ tmdb: Boolean(tmdbKey), mdblist: Boolean(mdbKey) }, { headers: noStore });

  try {
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(8_000)]);
    if (provider === "tmdb") {
      const path = query.get("path") || "";
      if (!tmdbRoute.test(path) || path.length > 125) return Response.json({}, { status: 400 });
      if (!tmdbKey) return Response.json({}, { status: 503 });
      const url = new URL(`https://api.themoviedb.org/3${path}`);
      for (const [name, value] of query) {
        if (tmdbParams.has(name) && value.length <= 300) url.searchParams.set(name, value);
      }
      const append = query.get("append_to_response");
      if ((/^\/movie\/\d+$/.test(path) && append === "credits,release_dates") ||
          (/^\/tv\/\d+$/.test(path) && append === "credits,content_ratings")) {
        url.searchParams.set("append_to_response", append);
      }
      url.searchParams.set("api_key", tmdbKey);
      const result = await fetch(url, { signal, redirect: "error", next: { revalidate: 120 } });
      return Response.json(result.ok ? await result.json() : {}, { status: result.status, headers: noStore });
    }

    if (provider === "mdblist") {
      const id = query.get("id") || "";
      const type = query.get("type");
      const namespace = query.get("idProvider");
      const validId = namespace === "imdb" ? /^tt\d{3,14}$/.test(id)
        : (namespace === "tmdb" || namespace === "mal" || namespace === "tvdb") && /^\d{1,12}$/.test(id);
      const requested = (query.get("sources") || "").split(",");
      const sources = MDBLIST_PROVIDERS.filter((name) => requested.includes(name));
      if (!validId || (type !== "movie" && type !== "show") || !sources.length) {
        return Response.json({ ratings: [] }, { status: 400, headers: noStore });
      }
      if (!mdbKey) return Response.json({ ratings: [] }, { headers: noStore });
      const url = new URL(`https://api.mdblist.com/${namespace}/${type}/${id}`);
      url.searchParams.set("apikey", mdbKey);
      const result = await fetch(url, { signal, redirect: "error", next: { revalidate: 3600 } });
      const data = result.ok ? await result.json() : null;
      return Response.json({ ratings: normalizeExternalRatings(data?.ratings, sources) }, { headers: noStore });
    }

    if (provider === "episode_stills") {
      const tmdbId = parsePositiveId(query.get("tmdb_id"));
      const tvdbId = parsePositiveId(query.get("tvdb_id"));
      let kitsuId = parsePositiveId(query.get("kitsu_id"));
      const malId = parsePositiveId(query.get("mal_id"));
      const anilistId = parsePositiveId(query.get("anilist_id"));
      const rawImdb = query.get("imdb_id")?.trim();
      const imdbId = rawImdb && /^tt\d{3,14}$/.test(rawImdb) ? rawImdb : undefined;
      const startEp = parsePositiveId(query.get("start_ep")) ?? 1;

      if (!tmdbId && !tvdbId && !kitsuId && !malId && !anilistId && !imdbId) {
        return Response.json({ episodes: [] }, { status: 400, headers: noStore });
      }

      const candidates: EpisodeStillSupplementCandidate[] = [];
      const seenEpisodes = new Set<number>();

      // 1. Try AniZip (maps TMDB/IMDB/TVDB/Kitsu/MAL/AniList -> TVDB/AniDB episode stills & air dates).
      const anizipUrl = new URL("https://api.ani.zip/mappings");
      if (kitsuId) anizipUrl.searchParams.set("kitsu_id", String(kitsuId));
      else if (anilistId) anizipUrl.searchParams.set("anilist_id", String(anilistId));
      else if (malId) anizipUrl.searchParams.set("mal_id", String(malId));
      else if (tvdbId) anizipUrl.searchParams.set("tvdb_id", String(tvdbId));
      else if (imdbId) anizipUrl.searchParams.set("imdb_id", imdbId);
      else if (tmdbId) anizipUrl.searchParams.set("tmdb_id", String(tmdbId));

      const anizipRes = await fetch(anizipUrl, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(4_500)]),
        redirect: "error",
        next: { revalidate: 3600 },
      }).catch(() => null);

      if (anizipRes?.ok) {
        const data = await anizipRes.json().catch(() => null) as {
          mappings?: { kitsu_id?: number; kitsu?: number };
          episodes?: Record<string, {
            episodeNumber?: number;
            absoluteEpisodeNumber?: number;
            seasonNumber?: number;
            episode?: string | number;
            airDate?: string;
            airdate?: string;
            airDateUtc?: string;
            image?: string;
          }>;
        } | null;
        const mappedKitsu = data?.mappings?.kitsu_id ?? data?.mappings?.kitsu;
        if (!kitsuId && typeof mappedKitsu === "number" && mappedKitsu > 0) {
          kitsuId = mappedKitsu;
        }
        if (data?.episodes && typeof data.episodes === "object") {
          for (const [key, ep] of Object.entries(data.episodes)) {
            if (!ep || typeof ep !== "object") continue;
            const epNum = parsePositiveId(String(ep.episodeNumber ?? ep.episode ?? key));
            const image = safeHttpsStill(ep.image);
            if (!epNum || !image) continue;
            const season = parseNonNegativeInt(
              ep.seasonNumber !== undefined ? String(ep.seasonNumber) : null,
            );
            const rawAirDate = ep.airDate ?? ep.airdate ?? ep.airDateUtc;
            candidates.push({
              episode: epNum,
              ...(season !== undefined ? { season } : {}),
              ...(typeof rawAirDate === "string" ? { airDate: rawAirDate } : {}),
              image,
            });
            seenEpisodes.add(epNum);
          }
        }
      }

      // 2. If Kitsu ID is known and target window still has unpopulated episodes, query up to 2 bounded pages.
      if (kitsuId) {
        const offset = Math.max(0, startEp - 1);
        const pageOffsets = [offset, offset + 20];
        const kitsuPages = await Promise.all(
          pageOffsets.map((off) =>
            fetch(`https://kitsu.app/api/edge/anime/${kitsuId}/episodes?page[limit]=20&page[offset]=${off}`, {
              headers: { accept: "application/vnd.api+json" },
              signal: AbortSignal.any([signal, AbortSignal.timeout(3_500)]),
              redirect: "error",
              next: { revalidate: 3600 },
            })
              .then((res) => (res.ok ? res.json() : null))
              .catch(() => null),
          ),
        );
        for (const pageData of kitsuPages) {
          const rows = Array.isArray((pageData as { data?: unknown[] } | null)?.data)
            ? (pageData as {
                data: Array<{
                  attributes?: {
                    number?: number;
                    relativeNumber?: number;
                    airdate?: string;
                    thumbnail?: Record<string, unknown>;
                  };
                }>;
              }).data
            : [];
          for (const row of rows) {
            const attrs = row?.attributes;
            if (!attrs) continue;
            const epNum = attrs.number ?? attrs.relativeNumber;
            if (typeof epNum !== "number" || !Number.isSafeInteger(epNum) || epNum < 1 || seenEpisodes.has(epNum)) {
              continue;
            }
            const thumb = attrs.thumbnail;
            const image = safeHttpsStill(thumb?.original ?? thumb?.large ?? thumb?.medium ?? thumb?.small);
            if (!image) continue;
            candidates.push({
              episode: epNum,
              ...(typeof attrs.airdate === "string" ? { airDate: attrs.airdate } : {}),
              image,
            });
            seenEpisodes.add(epNum);
          }
        }
      }

      return Response.json({ episodes: candidates }, { headers: noStore });
    }
  } catch {
    return Response.json({}, { status: 502, headers: noStore });
  }
  return Response.json({}, { status: 400, headers: noStore });
}
