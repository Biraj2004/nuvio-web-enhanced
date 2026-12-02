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
  failedEditIds?: string[];
}

export function libraryMediaType(type: LibraryItem["type"]) {
  return type === "movie" ? "movie" : "series";
}

export function libraryIdentity(item: LibraryItem) {
  return `${libraryMediaType(item.type)}:${String(item.imdbId || item.id).toLowerCase()}`;
}

function normalizeLibraryId(id: string | number) {
  return String(id).toLowerCase().replace(/^tmdb:(?=\d+$)/, "");
}

export function matchesLibraryItem(item: LibraryItem, id: string | number, type?: LibraryItem["type"]) {
  const normalized = normalizeLibraryId(id);
  return (!type || libraryMediaType(item.type) === libraryMediaType(type)) &&
    [item.id, item.imdbId, item.tmdbId, item.remoteContentId]
      .some((candidate) => candidate != null && normalizeLibraryId(candidate) === normalized);
}

export function getLatestLibraryEdit(pending: LibraryEdit[], ids: (string | number)[], type?: LibraryItem["type"]) {
  return pending.findLast((edit) => ids.some((id) => matchesLibraryItem(edit.item, id, type)));
}

export function sameLibraryItem(left: LibraryItem, right: LibraryItem) {
  if (libraryMediaType(left.type) !== libraryMediaType(right.type)) return false;
  if (left.imdbId && right.imdbId) return left.imdbId.toLowerCase() === right.imdbId.toLowerCase();
  return matchesLibraryItem(left, right.id) ||
    (right.tmdbId != null && matchesLibraryItem(left, right.tmdbId));
}

export async function flushLibraryEdits(
  edits: LibraryEdit[],
  isCurrent: () => boolean,
  apply: (edit: LibraryEdit) => Promise<void>,
) {
  const failed: LibraryEdit[] = [];
  for (const edit of edits) {
    if (!isCurrent()) break;
    if (failed.some((earlier) => sameLibraryItem(earlier.item, edit.item))) {
      failed.push(edit);
      continue;
    }
    try {
      await apply(edit);
    } catch {
      failed.push(edit);
    }
  }
  return failed;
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
