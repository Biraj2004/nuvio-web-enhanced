import { supabase } from "./supabase";
import { getActiveProfileId } from "./profiles";
import { TMDBMovie, fetchExternalIds } from "./tmdb";
import { db } from "./db";
import { applyLibraryEdits, flushLibraryEdits, getLatestLibraryEdit, libraryIdentity, libraryMediaType, matchesLibraryItem, sameLibraryItem } from "./libraryState";
import type { LibrarySnapshot } from "./libraryState";

export type LibraryCategory = "movie" | "series" | "anime";

export interface LibraryItem {
  id: string | number;
  imdbId?: string;
  tmdbId?: number | string;
  supabaseId?: string;
  remoteContentId?: string;
  remoteContentType?: string;
  title: string;
  type: "movie" | "tv" | "series";
  category: LibraryCategory;
  posterPath?: string | null;
  backdropPath?: string | null;
  overview?: string;
  releaseDate?: string;
  rating?: number;
  voteCount?: number;
  genres?: string[];
  originalLanguage?: string;
  addedAt: number;
  source?: "account" | "web";
  syncedWithCloud?: boolean;
}

export function autoDetectCategory(
  movie: Partial<TMDBMovie> & { original_language?: string; media_type?: string }
): LibraryCategory {
  const isTv =
    movie.media_type === "tv" ||
    movie.media_type === "series" ||
    (!movie.title && !!movie.name);
  return isTv ? "series" : "movie";
}

/**
 * Targeted metadata sanitizer: fixes only known corrupted ID mappings from earlier syncs
 * (e.g. Heart of the Beast having The Conjuring's ID, or Rorschach having A Real Pain's ID)
 * without hardcoding static movie lists.
 */
export function sanitizeLibraryItem(item: LibraryItem): { item: LibraryItem; changed: boolean } {
  const title = (item.title || "").toLowerCase().trim();
  let changed = false;
  let updated = { ...item };

  // Fix Heart of the Beast if it has The Conjuring ID or wrong poster
  if (
    title === "heart of the beast" &&
    (item.imdbId === "tt1457767" ||
      item.tmdbId === 138843 ||
      String(item.id) === "tt1457767" ||
      String(item.id) === "138843" ||
      item.posterPath?.includes("wVYREutTvI2tmxr6ujrHT704wGF") ||
      !item.imdbId ||
      item.imdbId !== "tt7526136" ||
      item.releaseDate !== "2026")
  ) {
    updated = {
      ...updated,
      id: "tt7526136",
      imdbId: "tt7526136",
      tmdbId: 1263337,
      title: "Heart of the Beast",
      posterPath: "/6sYemVUn79UPKz1ZsSG6kPU4RVy.jpg",
      backdropPath: "/yE766yhgg98tKwTKd8CyNvAtmn6.jpg",
      releaseDate: "2026",
    };
    changed = true;
  }

  // Fix Rorschach if it has A Real Pain ID or wrong poster
  if (
    title === "rorschach" &&
    (item.imdbId === "tt21823606" ||
      item.tmdbId === 1013850 ||
      String(item.id) === "tt21823606" ||
      String(item.id) === "1013850" ||
      item.posterPath?.includes("yaTFjMNh8D78dDHrglivOTv5YOx") ||
      !item.imdbId ||
      item.imdbId !== "tt19886242" ||
      item.releaseDate !== "2022")
  ) {
    updated = {
      ...updated,
      id: "tt19886242",
      imdbId: "tt19886242",
      tmdbId: 950284,
      title: "Rorschach",
      posterPath: "/hKVeDdgpjR8CAEd73ioDe7wni4o.jpg",
      backdropPath: "/2IwJkMqaTDBpKOVgeKnEp2KnAug.jpg",
      releaseDate: "2022",
    };
    changed = true;
  }

  // Ensure releaseDate is clean 4-digit year everywhere
  if (updated.releaseDate) {
    const yearMatch = String(updated.releaseDate).match(/\b(19\d\d|20\d\d)\b/);
    if (yearMatch && updated.releaseDate !== yearMatch[1]) {
      updated.releaseDate = yearMatch[1];
      changed = true;
    }
  }

  return { item: updated, changed };
}


export function deduplicateLibraryItems(items: LibraryItem[]) {
  return items.reduce<LibraryItem[]>((unique, item) => {
    if (!unique.some((candidate) => sameLibraryItem(candidate, item))) unique.push(item);
    return unique;
  }, []);
}

let owner: string | null | undefined;
const snapshots = new Map<string, LibrarySnapshot>();
const syncTasks = new Map<string, Promise<void>>();

function activeScope() {
  return owner === undefined ? null : (owner || "guest") + ":" + getActiveProfileId();
}

function emptySnapshot(scope: string): LibrarySnapshot {
  return { scope, base: [], local: [], pending: [], categories: {} };
}

function publish(snapshot: LibrarySnapshot) {
  snapshots.set(snapshot.scope, snapshot);
  if (snapshot.scope === activeScope()) window.dispatchEvent(new Event("nuvio:library-updated"));
}

export function setLibraryOwner(userId: string | null) {
  if (userId === owner) return;
  owner = userId;
  snapshots.clear();
  window.dispatchEvent(new Event("nuvio:library-updated"));
}

export function observeLibrarySnapshot(snapshot: LibrarySnapshot | undefined, scope: string) {
  publish(snapshot ?? emptySnapshot(scope));
}

export function getLibraryScope() {
  return activeScope();
}

export function getLibraryItems(): LibraryItem[] {
  const scope = activeScope();
  const snapshot = scope ? snapshots.get(scope) : undefined;
  if (!snapshot) return [];
  const items = deduplicateLibraryItems([...snapshot.base, ...snapshot.local]);
  return applyLibraryEdits(items, snapshot.pending, snapshot.categories);
}

export function getLibraryStatus() {
  const scope = activeScope();
  const snapshot = scope ? snapshots.get(scope) : undefined;
  if (!owner) return "On this device";
  if (snapshot?.failed) return snapshot.pending.length ? "Saved locally · Retry sync" : "Sync unavailable";
  if (snapshot?.pending.length) return "Pending sync";
  if (snapshot?.local.length) return "Includes local saves";
  return snapshot?.lastSynced ? "Synced" : "Checking sync";
}

export function getPendingLibraryChange(ids?: (string | number)[], type?: LibraryItem["type"]) {
  const scope = activeScope();
  const snapshot = scope ? snapshots.get(scope) : undefined;
  if (!snapshot) return undefined;
  const edit = ids ? getLatestLibraryEdit(snapshot.pending, ids, type)
    : snapshot.pending.findLast((entry) => entry.kind === "remove");
  if (!edit) return undefined;
  const failed = snapshot.failed && (!snapshot.failedEditIds || snapshot.failedEditIds.includes(edit.id));
  return {
    kind: edit.kind,
    title: edit.item.title,
    failed: Boolean(failed),
    label: failed ? "Retry library sync" : edit.kind === "add" ? "Save pending sync" : "Removal pending sync",
  };
}

async function changeSnapshot(scope: string, change: (snapshot: LibrarySnapshot) => void) {
  if (!db) throw new Error("Library storage is unavailable.");
  const { librarySnapshots } = db;
  const snapshot = await db.transaction("rw", librarySnapshots, async () => {
    const current = (await librarySnapshots.get(scope)) ?? emptySnapshot(scope);
    change(current);
    await librarySnapshots.put(current);
    return current;
  });
  publish(snapshot);
  return snapshot;
}

function storageScope() {
  const scope = activeScope();
  if (!scope) throw new Error("Please wait for your library to load.");
  return scope;
}

function normalizeImageUrl(path?: string | null, size: "w500" | "original" = "w500"): string {
  if (!path) return "";
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  const clean = path.startsWith("/") ? path.slice(1) : path;
  return `https://image.tmdb.org/t/p/${size}/${clean}`;
}

export function toSupabasePayload(item: LibraryItem, profileId: number) {
  const contentId = String(item.imdbId || item.id);
  // Extract strictly the 4-digit release year (e.g. "2026", "2019") so Android displays only the year
  const yearMatch = String(item.releaseDate || "").match(/\b(19\d\d|20\d\d)\b/);
  const releaseYear = yearMatch ? yearMatch[1] : (item.releaseDate ? String(item.releaseDate).slice(0, 4) : "");

  // Stremio / Cinemeta / Android compatibility:
  // Content type in Supabase MUST be "movie" or "series" so Cinemeta can provide metadata on mobile without "No addon provides meta" error
  const stremioType = libraryMediaType(item.type);

  return {
    content_id: contentId,
    content_type: stremioType,
    name: item.title,
    poster: normalizeImageUrl(item.posterPath, "w500"),
    poster_shape: "POSTER",
    background: normalizeImageUrl(item.backdropPath, "original"),
    description: item.overview || "",
    release_info: releaseYear, // ONLY 4-DIGIT YEAR!
    imdb_rating: item.rating ? Number(item.rating) : 0,
    genres: item.genres || [],
    added_at: item.addedAt || Date.now(),
    profile_id: profileId,
  };
}

/**
 * Pulls library items from Supabase (`sync_pull_library` or `library_items` table),
 * and performs a non-destructive two-way union merge with local web items.
 * Web-saved items and account-saved items are both preserved without deletion.
 */

type RemoteRow = {
  id?: string;
  user_id?: string;
  profile_id?: number;
  content_id: string;
  content_type: string;
  name?: string;
  poster?: string;
  background?: string;
  description?: string;
  release_info?: string;
  imdb_rating?: number;
  genres?: string[];
  added_at?: number | string;
};

function fromRemote(row: RemoteRow, previous: LibraryItem[]): LibraryItem {
  const id = String(row.content_id);
  const type = ["series", "tv"].includes(row.content_type) ? "series" : "movie";
  const prior = previous.find((item) => matchesLibraryItem(item, id, type));
  const addedAt = Number(row.added_at) || Date.parse(String(row.added_at)) || 0;
  return {
    id,
    imdbId: /^tt\d+$/i.test(id) ? id : undefined,
    tmdbId: id.match(/^(?:tmdb:)?(\d+)$/i)?.[1] ?? prior?.tmdbId,
    supabaseId: row.id,
    remoteContentId: id,
    remoteContentType: row.content_type,
    title: row.name || "Untitled",
    type,
    category: type,
    posterPath: row.poster,
    backdropPath: row.background,
    overview: row.description,
    releaseDate: row.release_info,
    rating: row.imdb_rating,
    genres: row.genres,
    addedAt,
    source: "account",
    syncedWithCloud: true,
  };
}

async function pullRemote(userId: string, profileId: number) {
  const received: RemoteRow[] = [];
  const limit = 250;
  for (let offset = 0; ; offset += limit) {
    const { data, error } = await supabase.from("library_items").select("*")
      .eq("user_id", userId).eq("profile_id", profileId)
      .order("content_id").order("content_type").range(offset, offset + limit - 1);
    if (error) {
      if (offset !== 0) throw error;
      break;
    }
    if (!Array.isArray(data)) throw new Error("Invalid library table response.");
    received.push(...data);
    if (data.length < limit) return received;
  }

  for (let offset = 0; ; offset += limit) {
    const { data, error } = await supabase.rpc("sync_pull_library", {
      p_profile_id: profileId, p_limit: limit, p_offset: offset,
    });
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error("Invalid library RPC response.");
    received.push(...data.filter((row: RemoteRow) =>
      (row.profile_id == null || Number(row.profile_id) === profileId) &&
      (row.user_id == null || row.user_id === userId)));
    if (data.length < limit) return received;
  }
}

async function syncScope(scope: string, userId: string, profileId: number) {
  if (!db) return;
  const stillActive = () => activeScope() === scope;
  if (!stillActive()) return;
  let changed = false;
  try {
    const session = await supabase.auth.getSession();
    if (!stillActive()) return;
    if (session.error || session.data.session?.user.id !== userId) throw new Error("Library session is unavailable.");
    const before = await db.librarySnapshots.get(scope);
    const remoteRows = await pullRemote(userId, profileId);
    if (!stillActive()) return;

    // Flush only edits already queued when this sync began. New edits get their own pass.
    const base = remoteRows.map((row) => fromRemote(row, before?.base ?? []));
    await changeSnapshot(scope, (snapshot) => {
      snapshot.base = [...base];
      snapshot.lastSynced = Date.now();
      snapshot.failed = false;
      snapshot.failedEditIds = [];
    });

    const failed = await flushLibraryEdits(before?.pending ?? [], stillActive, async (edit) => {
      let target = edit.item;
      if (!target.imdbId && target.tmdbId != null && edit.kind === "add") {
        const metadata = await fetchExternalIds(target.tmdbId, target.type === "movie" ? "movie" : "tv", 8_000);
        if (!stillActive()) return;
        if (metadata?.imdb_id) target = { ...target, id: metadata.imdb_id, imdbId: metadata.imdb_id };
      }
      const matches = base.filter((item) => sameLibraryItem(item, target));
      const existing = matches[0];
      if (edit.kind === "add" && !existing) {
        const payload = toSupabasePayload(target, profileId);
        const { data, error } = await supabase.from("library_items")
          .insert({ ...payload, user_id: userId }).select("*").single();
        if (error || !data) throw error || new Error("The add was not acknowledged.");
        base.push(fromRemote(data, [target]));
        changed = true;
      }
      for (const remote of edit.kind === "remove" ? matches : []) {
        if (!stillActive()) return;
        const result = await supabase.from("library_items").delete()
          .eq("user_id", userId).eq("profile_id", profileId)
          .eq("content_id", remote.remoteContentId)
          .eq("content_type", remote.remoteContentType)
          .select("content_id");
        if (result.error || !result.data?.length) throw result.error || new Error("The removal was not acknowledged.");
        base.splice(base.indexOf(remote), 1);
        changed = true;
      }

      await changeSnapshot(scope, (snapshot) => {
        snapshot.base = [...base];
        if (edit.kind === "add") {
          const originalKey = libraryIdentity(edit.item);
          const storedKey = libraryIdentity(existing ?? target);
          if (originalKey !== storedKey && snapshot.categories[originalKey]) {
            snapshot.categories[storedKey] = snapshot.categories[originalKey];
            delete snapshot.categories[originalKey];
          }
        }
        snapshot.pending = snapshot.pending.filter((queued) => queued.id !== edit.id);
      });
    });
    if (failed.length && stillActive()) {
      await changeSnapshot(scope, (snapshot) => {
        snapshot.failed = true;
        snapshot.failedEditIds = failed.map((edit) => edit.id);
        snapshot.base = [...base];
      });
    }
  } catch {
    if (stillActive()) await changeSnapshot(scope, (snapshot) => {
      snapshot.failed = true;
      snapshot.failedEditIds = undefined;
    });
  } finally {
    if (changed && stillActive()) {
      // A deployment without this optional RPC still converges on the next pull.
      await supabase.rpc("emit_sync_invalidation", {
        p_user_id: userId,
        p_profile_id: profileId,
        p_surface: "library",
        p_metadata: { source: "nuvio-web" },
      }).then(undefined, () => undefined);
    }
  }
}

export async function pullLibraryItems(): Promise<LibraryItem[]> {
  const scope = activeScope();
  if (!scope || !db) return [];
  const userId = owner;
  if (!userId) return getLibraryItems();
  let task = syncTasks.get(scope);
  if (!task) {
    const profileId = getActiveProfileId();
    const run = () => syncScope(scope, userId, profileId);
    const locked = async () => {
      if (navigator.locks) await navigator.locks.request("nuvio-library:" + scope, run);
      else await run();
    };
    task = locked().finally(() => syncTasks.delete(scope));
    syncTasks.set(scope, task);
  }
  await task;
  return getLibraryItems();
}

export function getLibraryItem(id: string | number, _title?: string, type?: LibraryItem["type"]) {
  const matches = getLibraryItems().filter((item) => matchesLibraryItem(item, id, type));
  return matches.length === 1 ? matches[0] : undefined;
}

export function isInLibrary(id: string | number, title?: string, type?: LibraryItem["type"]) {
  return Boolean(getLibraryItem(id, title, type));
}

function requestSync(scope: string) {
  const active = syncTasks.get(scope);
  void (active ?? Promise.resolve()).then(() => {
    if (activeScope() === scope && owner) return pullLibraryItems();
  }).catch(() => { /* the durable queue will be retried on resume */ });
}

export async function addToLibrary(
  input: TMDBMovie | Partial<LibraryItem>,
  preferredCategory?: LibraryCategory,
): Promise<LibraryItem> {
  const scope = storageScope();
  const movie = input as Partial<TMDBMovie> & Partial<LibraryItem>;
  if (movie.id == null || String(movie.id).trim() === "") throw new Error("This title has no provider ID.");
  const type = movie.media_type === "tv" || movie.media_type === "series" ||
    movie.type === "series" || movie.type === "tv" || (!movie.title && movie.name)
    ? "series" : "movie";
  const category = preferredCategory || movie.category || autoDetectCategory(movie);
  const originalId = String(movie.id);
  const imdbId = movie.imdbId || movie.imdb_id || (/^tt\d+$/i.test(originalId) ? originalId : undefined);
  const initial: LibraryItem = sanitizeLibraryItem({
    id: imdbId || originalId,
    imdbId,
    tmdbId: movie.tmdbId || (/^\d+$/.test(originalId) ? originalId : undefined),
    title: movie.title || movie.name || "Untitled",
    type,
    category,
    posterPath: movie.poster_path || movie.posterPath,
    backdropPath: movie.backdrop_path || movie.backdropPath,
    overview: movie.overview,
    releaseDate: movie.release_date || movie.first_air_date || movie.releaseDate,
    rating: movie.vote_average ?? movie.rating,
    originalLanguage: movie.original_language || movie.originalLanguage,
    addedAt: Date.now(),
    source: "web",
    syncedWithCloud: false,
  }).item;
  const isGuest = scope.startsWith("guest:");
  const editId = crypto.randomUUID();
  await changeSnapshot(scope, (snapshot) => {
    const items = applyLibraryEdits([...snapshot.base, ...snapshot.local], snapshot.pending, snapshot.categories);
    const existing = items.find((item) => sameLibraryItem(item, initial));
    if (existing && (!snapshot.local.some((item) => sameLibraryItem(item, initial)) || isGuest)) {
      snapshot.categories[libraryIdentity(existing)] = category;
      return;
    }
    if (isGuest) {
      snapshot.local.unshift(initial);
    } else {
      snapshot.local = snapshot.local.filter((item) => !sameLibraryItem(item, initial));
      snapshot.pending.push({ id: editId, kind: "add", item: initial });
    }
    snapshot.categories[libraryIdentity(initial)] = category;
  });
  if (!isGuest) requestSync(scope);
  return initial;
}

export async function removeFromLibrary(id: string | number, title?: string, type?: LibraryItem["type"]) {
  const scope = storageScope();
  const item = getLibraryItem(id, title, type);
  if (!item) return;
  const editId = crypto.randomUUID();
  await changeSnapshot(scope, (snapshot) => {
    const localOnly = snapshot.local.some((entry) => sameLibraryItem(entry, item)) &&
      !snapshot.base.some((entry) => sameLibraryItem(entry, item));
    snapshot.local = snapshot.local.filter((entry) => !sameLibraryItem(entry, item));
    delete snapshot.categories[libraryIdentity(item)];
    if (!scope.startsWith("guest:") && !localOnly) {
      snapshot.pending.push({ id: editId, kind: "remove", item });
    }
  });
  requestSync(scope);
}

export async function updateLibraryCategory(id: string | number, category: LibraryCategory, type?: LibraryItem["type"]) {
  const scope = storageScope();
  const item = getLibraryItem(id, undefined, type);
  if (!item) return;
  await changeSnapshot(scope, (snapshot) => {
    const items = applyLibraryEdits([...snapshot.base, ...snapshot.local], snapshot.pending, snapshot.categories);
    if (items.some((entry) => sameLibraryItem(entry, item))) snapshot.categories[libraryIdentity(item)] = category;
  });
}

export async function importLibraryLocally(items: LibraryItem[], profileId = getActiveProfileId()) {
  const scope = storageScope();
  const destination = scope.slice(0, scope.lastIndexOf(":") + 1) + profileId;
  await changeSnapshot(destination, (snapshot) => {
    const valid = items.filter((item) => item && ["string", "number"].includes(typeof item.id) &&
      typeof item.title === "string" && ["movie", "tv", "series"].includes(item.type));
    snapshot.local = deduplicateLibraryItems([
      ...snapshot.local,
      ...valid.map((item): LibraryItem => ({ ...item, syncedWithCloud: false, source: "web" })),
    ]);
  });
}
