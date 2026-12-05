import { NextRequest } from "next/server";
import { MDBLIST_PROVIDERS, normalizeExternalRatings } from "@/lib/ratingPresentation";

export const dynamic = "force-dynamic";

const tmdbRoute = /^\/(?:(?:search\/(?:multi|movie|tv))|(?:discover\/(?:movie|tv))|(?:trending\/(?:all|movie|tv)\/(?:day|week))|(?:movie\/(?:upcoming|now_playing))|(?:(?:movie|tv)\/(?:top_rated|popular|\d+(?:\/(?:external_ids|images|episode_groups))?))|(?:tv\/\d+\/season\/\d+)|(?:tv\/episode_group\/[a-zA-Z0-9]+)|(?:(?:list|collection)\/\d+)|(?:find\/(?:tt)?\d+))$/;
const tmdbParams = new Set(["language", "query", "page", "external_source", "with_genres", "without_genres", "with_original_language", "with_origin_country", "with_companies", "with_networks", "with_cast", "sort_by", "vote_average.gte", "vote_count.gte", "primary_release_year", "first_air_date_year", "year", "include_adult", "include_image_language", "region", "primary_release_date.gte", "primary_release_date.lte", "first_air_date.gte", "first_air_date.lte", "with_watch_providers", "watch_region"]);
const noStore = { "Cache-Control": "no-store" };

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
  } catch {
    return Response.json({}, { status: 502, headers: noStore });
  }
  return Response.json({}, { status: 400, headers: noStore });
}
