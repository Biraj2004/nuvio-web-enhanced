import { supabase } from "./supabase";
import { getActiveProfileId } from "./profiles";
import { deviceStorageKey, readDeviceList } from "./deviceStorage";
import { getLibraryScope } from "./library";

/**
 * Plugin management — a Plugin is a REPOSITORY of scrapers. Its manifest lists
 * multiple scraper scripts, each backed by a JS file. This is distinct from an
 * Addon (a single Stremio addon, see addons.ts).
 *
 * Storage:
 *  - Supabase table `plugins` (profile_id, url, name, enabled, sort_order)
 *  - RPC `sync_push_plugins` { p_profile_id, p_plugins: [{ url, name, enabled, sort_order }] }
 *  - Local cache scoped to account and profile.
 *
 * Mirrors NuvioMobile PluginManifest / PluginManifestScraper.
 */

export interface PluginManifestScraper {
  id: string;
  name: string;
  description?: string;
  version: string;
  filename: string;
  supportedTypes?: string[];
  enabled?: boolean;
  hasSettings?: boolean;
  logo?: string;
  contentLanguage?: string[];
  supportsExternalPlayer?: boolean;
}

export interface PluginManifest {
  name: string;
  version: string;
  description?: string;
  author?: string;
  scrapers: PluginManifestScraper[];
}

export interface PluginRepository {
  url: string;            // manifest URL
  name: string;
  enabled: boolean;
  sort_order: number;
  version?: string;
  description?: string;
  author?: string;
  scraperCount: number;
  scrapers: PluginManifestScraper[];
  errorMessage?: string | null;
}

const LOCAL_KEY = "nuvio_plugin_repos";

function readLocal(key: string): PluginRepository[] {
  try {
    return readDeviceList<PluginRepository>(localStorage, key) ?? [];
  } catch {
    return [];
  }
}

function writeLocal(key: string, repos: PluginRepository[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(repos));
  } catch { /* ignore */ }
}

export async function fetchPluginManifest(url: string): Promise<PluginManifest | null> {
  const target = url.trim();
  try {
    const response = await fetch(target, { credentials: "omit", signal: AbortSignal.timeout(12_000) });
    if (response.ok) {
      const manifest = await response.json();
      if (Array.isArray(manifest?.scrapers)) return manifest;
    }
  } catch { /* Try the optional local compatibility proxy. */ }
  try {
    const response = await fetch("/api/proxy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: target, method: "GET" }),
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) {
      const result = await response.json();
      const manifest = result.ok && typeof result.body === "string" ? JSON.parse(result.body) : null;
      if (Array.isArray(manifest?.scrapers)) return manifest;
    }
  } catch { /* The manifest is unavailable. */ }
  return null;
}

/** Load plugin repositories for the active profile (Supabase first, then local). */
export async function fetchPlugins(): Promise<PluginRepository[]> {
  const profileId = getActiveProfileId();
  const { data: { session } } = await supabase.auth.getSession();
  const scope = `${session?.user.id ?? "guest"}:${profileId}`;
  const key = deviceStorageKey(LOCAL_KEY, scope, profileId)!;
  const current = () => getLibraryScope() === null || getLibraryScope() === scope;
  if (!current()) return [];
  try {
    if (session) {
      const { data, error } = await supabase
        .from("plugins")
        .select("url, name, enabled, sort_order")
        .eq("user_id", session.user.id)
        .eq("profile_id", profileId)
        .order("sort_order", { ascending: true });
      if (!current()) return [];
      if (!error && data) {
        // Merge cloud rows with any locally-cached manifest details.
        const local = readLocal(key);
        const repos = await Promise.all(data.map(async (row, i) => {
          const cached = local.find((r) => r.url === row.url);
          const isRepoEnabled = row.enabled !== false;
          if (isRepoEnabled && !cached?.scrapers.length) {
            const manifest = await fetchPluginManifest(row.url);
            if (manifest) return repoFromManifest(row.url, manifest, row.sort_order ?? i, cached);
          }
          return {
            url: row.url,
            name: row.name || cached?.name || row.url,
            enabled: isRepoEnabled,
            sort_order: row.sort_order ?? i,
            version: cached?.version,
            description: cached?.description,
            author: cached?.author,
            scraperCount: cached?.scraperCount ?? 0,
            scrapers: (cached?.scrapers ?? []).map((s) => ({
              ...s,
              enabled: isRepoEnabled ? s.enabled : false,
            })),
          } as PluginRepository;
        }));
        if (!current()) return [];
        writeLocal(key, repos);
        return repos;
      }
    }
  } catch (e) {
    console.error("fetchPlugins supabase error", e);
  }
  return current() ? readLocal(key) : [];
}

export async function pushPlugins(repos: PluginRepository[], scope = getLibraryScope()): Promise<boolean> {
  const profileId = getActiveProfileId();
  const key = deviceStorageKey(LOCAL_KEY, scope, profileId);
  if (!key || getLibraryScope() !== scope) return false;
  writeLocal(key, repos);
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session || scope !== `${session.user.id}:${profileId}` || getLibraryScope() !== scope) return false;

    const payload = repos.map((r, index) => ({
      user_id: session.user.id,
      profile_id: profileId,
      url: r.url,
      name: r.name || "",
      enabled: r.enabled !== false,
      sort_order: index,
    }));

    // Try direct delete and insert first. This ensures `enabled` is synced correctly since the
    // database RPC `sync_push_plugins` might default the `enabled` column to true.
    const { error: deleteError } = await supabase
      .from("plugins")
      .delete()
      .eq("user_id", session.user.id)
      .eq("profile_id", profileId);

    if (getLibraryScope() !== scope) return false;

    if (!deleteError) {
      if (payload.length > 0) {
        const { error: insertError } = await supabase
          .from("plugins")
          .insert(payload);

        if (!insertError) {
          return true;
        }
        console.error("Direct insert failed, falling back to RPC", insertError);
      } else {
        return true;
      }
    } else {
      console.error("Direct delete failed, falling back to RPC", deleteError);
    }

    // Fallback to RPC if direct writes fail or are restricted by RLS
    const rpcPayload = repos.map((r, index) => ({
      url: r.url,
      name: r.name || "",
      enabled: r.enabled !== false,
      sort_order: index,
    }));
    if (getLibraryScope() !== scope) return false;
    const { error: rpcError } = await supabase.rpc("sync_push_plugins", {
      p_profile_id: profileId,
      p_plugins: rpcPayload,
    });

    if (rpcError) {
      console.error("sync_push_plugins failed", rpcError);
      return false;
    }
    return true;
  } catch (e) {
    console.error("pushPlugins failed", e);
    return false;
  }
}

function repoFromManifest(
  url: string,
  manifest: PluginManifest,
  sortOrder: number,
  existingRepo?: PluginRepository
): PluginRepository {
  const repoEnabled = existingRepo ? existingRepo.enabled : true;
  return {
    url,
    name: manifest.name || url,
    enabled: repoEnabled,
    sort_order: sortOrder,
    version: manifest.version,
    description: manifest.description,
    author: manifest.author,
    scraperCount: manifest.scrapers.length,
    scrapers: manifest.scrapers.map((s) => {
      const existingScraper = existingRepo?.scrapers.find((x) => x.id === s.id);
      const isEnabled = existingScraper ? existingScraper.enabled : (s.enabled !== false);
      return {
        ...s,
        enabled: repoEnabled ? isEnabled : false,
      };
    }),
  };
}

export async function addPluginRepo(rawUrl: string, existing: PluginRepository[]): Promise<{ ok: boolean; repo?: PluginRepository; error?: string }> {
  const scope = getLibraryScope();
  const url = rawUrl.trim();
  if (existing.some((r) => r.url === url)) {
    return { ok: false, error: "Repository already installed." };
  }
  const manifest = await fetchPluginManifest(url);
  if (getLibraryScope() !== scope) return { ok: false, error: "The active profile changed. Try again." };
  if (!manifest) {
    return { ok: false, error: "Invalid plugin repository. Manifest must list a `scrapers` array." };
  }
  const repo = repoFromManifest(url, manifest, existing.length);
  const next = [...existing, repo];
  await pushPlugins(next, scope);
  return { ok: true, repo };
}

export async function removePluginRepo(url: string, existing: PluginRepository[]): Promise<PluginRepository[]> {
  const next = existing.filter((r) => r.url !== url).map((r, i) => ({ ...r, sort_order: i }));
  await pushPlugins(next);
  return next;
}

export async function togglePluginRepo(url: string, existing: PluginRepository[]): Promise<PluginRepository[]> {
  const next = existing.map((r) => {
    if (r.url === url) {
      const nextEnabled = !r.enabled;
      return {
        ...r,
        enabled: nextEnabled,
        scrapers: r.scrapers.map((s) => ({
          ...s,
          enabled: nextEnabled ? s.enabled : false,
        })),
      };
    }
    return r;
  });
  await pushPlugins(next);
  return next;
}

export async function refreshPluginRepo(url: string, existing: PluginRepository[]): Promise<PluginRepository[]> {
  const scope = getLibraryScope();
  const manifest = await fetchPluginManifest(url);
  const existingRepo = existing.find((r) => r.url === url);
  const next = existing.map((r) =>
    r.url === url
      ? (manifest ? repoFromManifest(url, manifest, r.sort_order, existingRepo) : { ...r, errorMessage: "Failed to refresh repository" })
      : r
  );
  await pushPlugins(next, scope);
  return next;
}

export async function toggleScraper(
  repoUrl: string,
  scraperId: string,
  enabled: boolean,
  existing: PluginRepository[]
): Promise<PluginRepository[]> {
  const next = existing.map((r) => {
    if (r.url === repoUrl) {
      return {
        ...r,
        scrapers: r.scrapers.map((s) => (s.id === scraperId ? { ...s, enabled } : s)),
      };
    }
    return r;
  });
  const key = deviceStorageKey(LOCAL_KEY, getLibraryScope(), getActiveProfileId());
  if (key) writeLocal(key, next);
  return next;
}

export function getPluginsEnabledGlobal(): boolean {
  if (typeof window === "undefined") return true;
  const val = localStorage.getItem("nuvio_plugins_enabled_global");
  return val === null ? true : val === "true";
}

export function setPluginsEnabledGlobal(enabled: boolean): void {
  if (typeof window === "undefined") return;
  localStorage.setItem("nuvio_plugins_enabled_global", enabled ? "true" : "false");
}

export function getGroupPluginsByRepo(): boolean {
  if (typeof window === "undefined") return false;
  const val = localStorage.getItem("nuvio_group_plugins_by_repo");
  return val === "true";
}

export function setGroupPluginsByRepo(enabled: boolean): void {
  if (typeof window === "undefined") return;
  localStorage.setItem("nuvio_group_plugins_by_repo", enabled ? "true" : "false");
}

export type ScraperSettingValue = string | number | boolean;
export type ScraperSettingsMap = Record<string, ScraperSettingValue | undefined>;

export interface ScraperSettingOption {
  label: string;
  value: string;
}

export interface ScraperSettingField {
  type?: string;
  key?: string;
  label?: string;
  description?: string;
  placeholder?: string;
  defaultValue?: ScraperSettingValue;
  isPassword?: boolean;
  options?: ScraperSettingOption[];
}

export function loadScraperSettings(repoUrl: string, scraperId: string): ScraperSettingsMap {
  if (typeof window === "undefined") return {};
  try {
    const key = deviceStorageKey(`nuvio_scraper_settings:${JSON.stringify([repoUrl, scraperId])}`, getLibraryScope(), getActiveProfileId());
    const raw = key ? localStorage.getItem(key) : null;
    return raw ? (JSON.parse(raw) as ScraperSettingsMap) : {};
  } catch {
    return {};
  }
}

export function saveScraperSettings(repoUrl: string, scraperId: string, settings: ScraperSettingsMap): void {
  if (typeof window === "undefined") return;
  try {
    const key = deviceStorageKey(`nuvio_scraper_settings:${JSON.stringify([repoUrl, scraperId])}`, getLibraryScope(), getActiveProfileId());
    if (key) localStorage.setItem(key, JSON.stringify(settings));
  } catch { /* ignore */ }
}

