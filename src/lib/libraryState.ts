import type { LibraryCategory, LibraryItem } from "./library";

export type LibraryEdit = { id: string; kind: "add" | "remove"; item: LibraryItem };
export interface LibrarySnapshot {
  scope: string;
  base: LibraryItem[];
  local: LibraryItem[];
  pending: LibraryEdit[];
  categories: Record<string, LibraryCategory>;
  lastSynced?: number;
  failed?: boolean;
}

export function libraryMediaType(type: LibraryItem["type"]) {
  return type === "movie" ? "movie" : "series";
}

export function libraryIdentity(item: LibraryItem) {
  return `${libraryMediaType(item.type)}:${String(item.imdbId || item.id).toLowerCase()}`;
}

export function matchesLibraryItem(item: LibraryItem, id: string | number, type?: LibraryItem["type"]) {
  const normalized = String(id).toLowerCase();
  return (!type || libraryMediaType(item.type) === libraryMediaType(type)) &&
    [item.id, item.imdbId, item.tmdbId, item.remoteContentId]
      .some((candidate) => candidate != null && String(candidate).toLowerCase() === normalized);
}

export function sameLibraryItem(left: LibraryItem, right: LibraryItem) {
  if (libraryMediaType(left.type) !== libraryMediaType(right.type)) return false;
  if (left.imdbId && right.imdbId) return left.imdbId.toLowerCase() === right.imdbId.toLowerCase();
  return matchesLibraryItem(left, right.id) ||
    (right.tmdbId != null && matchesLibraryItem(left, right.tmdbId));
}

export function applyLibraryEdits(
  base: LibraryItem[],
  pending: LibraryEdit[],
  categories: LibrarySnapshot["categories"],
) {
  let items = base;
  for (const edit of pending) {
    items = items.filter((item) => !sameLibraryItem(item, edit.item));
    if (edit.kind === "add") items.unshift(edit.item);
  }
  return items.map((item) => {
    const category = categories[libraryIdentity(item)];
    return category ? { ...item, category } : item;
  });
}
