export const ratingLabels = {
  imdb: "IMDb", tmdb: "TMDB", metacritic: "Metacritic", trakt: "Trakt", letterboxd: "Letterboxd",
  tomatoes: "Rotten Tomatoes", audience: "Audience Score", myanimelist: "MyAnimeList",
} as const;

export type MdbListProvider = keyof typeof ratingLabels;
export const MDBLIST_PROVIDERS = Object.keys(ratingLabels) as MdbListProvider[];

export function normalizeExternalRatings(input: unknown, providers: readonly string[]) {
  if (!Array.isArray(input)) return [];
  const bySource = new Map<string, string>();
  for (const row of input) {
    const source = row?.source === "mal" ? "myanimelist" : row?.source === "popcorn" ? "audience" : row?.source;
    if (typeof source !== "string" || !providers.includes(source) || bySource.has(source)) continue;
    const score = typeof row.score === "number" && Number.isFinite(row.score) && row.score > 0 && row.score <= 100 ? row.score : null;
    const value = typeof row.value === "number" && Number.isFinite(row.value) && row.value > 0 && row.value <= 100 ? row.value : null;
    if (score == null && value == null) continue;
    let formatted: string;
    if (source === "imdb" || source === "myanimelist") {
      const rating = value != null && value <= 10 ? value : (score ?? value!) / 10;
      formatted = `${rating.toFixed(1)}/10`;
    } else if (source === "letterboxd") {
      const rating = score != null ? score / 20 : value! <= 5 ? value! : value! / 2;
      if (rating > 5) continue;
      formatted = `${rating.toFixed(1)}/5`;
    } else {
      formatted = `${Math.round(score ?? value!)}%`;
    }
    bySource.set(source, formatted);
  }
  return providers.flatMap((source) => {
    const value = bySource.get(source);
    return value ? [{ source, value }] : [];
  });
}
