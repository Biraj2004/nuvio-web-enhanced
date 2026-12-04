interface SearchableEpisode {
  episode_number: number;
  name: string;
}

export const EPISODE_SEARCH_LIMIT = 100;

const episodeNumber = /^(?:#\s*|e(?:p(?:isode)?)?\.?\s*)?([0-9]{1,9})$/i;
const seasonEpisode = /^(?:s([0-9]{1,9})\s*e\s*|([0-9]{1,9})\s*x\s*)([0-9]{1,9})$/i;

function normalizeTitle(text: string) {
  return text.normalize("NFKD").toLowerCase()
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC")
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

export function createEpisodeSearchIndex<T extends SearchableEpisode>(episodes: readonly T[]) {
  return episodes.map((episode) => ({ episode, title: normalizeTitle(episode.name ?? "") }));
}

export function searchEpisodes<T extends SearchableEpisode>(
  index: readonly { episode: T; title: string }[],
  rawQuery: string,
  season: number,
) {
  const query = rawQuery.slice(0, EPISODE_SEARCH_LIMIT).normalize("NFKC").trim();
  if (!query) return index.map(({ episode }) => episode);

  const coordinates = seasonEpisode.exec(query);
  if (coordinates && Number(coordinates[1] ?? coordinates[2]) !== season) return [];
  const number = coordinates?.[3] ?? episodeNumber.exec(query)?.[1];
  if (number !== undefined) {
    return index.filter(({ episode }) => episode.episode_number === Number(number)).map(({ episode }) => episode);
  }

  const titleQuery = normalizeTitle(query);
  if (!titleQuery) return [];
  const words = titleQuery.split(" ");
  return index.filter(({ title }) => words.every((word) => title.includes(word))).map(({ episode }) => episode);
}
