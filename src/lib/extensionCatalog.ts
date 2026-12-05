export const extensionIds = ["cors", "mpv", "search"] as const;
export const corsSetupPath = "/extensions#cors-unlocker";
export type ExtensionId = typeof extensionIds[number];
export type ReleaseId = ExtensionId | "winbuild";

export const releaseRepos: Record<ReleaseId, string> = {
  mpv: "Biraj2004/biraj-mpv-conf",
  cors: "Biraj2004/nuvio-web-enhanced",
  search: "Biraj2004/nuvio-google-search",
  winbuild: "zhongfly/mpv-winbuild",
};

export const releasePages = {
  mpv: "https://github.com/Biraj2004/biraj-mpv-conf/releases",
  cors: "https://github.com/Biraj2004/nuvio-web-enhanced/releases",
  search: "https://github.com/Biraj2004/nuvio-google-search/releases",
  winbuild: "https://github.com/zhongfly/mpv-winbuild/releases",
};

export const configGuide = "https://biraj2004.github.io/biraj-mpv-conf/";
export const configZip = "https://github.com/Biraj2004/biraj-mpv-conf/archive/refs/heads/main.zip";
export const profileLinks = {
  portfolio: "https://iambiraj.vercel.app/",
  github: "https://github.com/Biraj2004",
  avatar: "https://avatars.githubusercontent.com/u/121051989?s=160&v=4",
};

export interface ToolRelease {
  version: string;
  releaseUrl: string;
  download: string;
  alternate?: string;
  verified: boolean;
}

export type ExtensionReleases = Record<ReleaseId, ToolRelease>;

function releaseLinks(id: ReleaseId, tag: string, version: string, files: string[], verified: boolean): ToolRelease {
  const base = releasePages[id];
  const asset = (name: string) => `${base}/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
  return {
    version, verified,
    releaseUrl: `${base}/tag/${encodeURIComponent(tag)}`,
    download: asset(files[0]),
    alternate: files[1] ? asset(files[1]) : undefined,
  };
}

export const knownReleases: ExtensionReleases = {
  mpv: releaseLinks("mpv", "v1.1.0", "1.1.0", ["play-in-mpv-v1.1.0.zip"], false),
  cors: releaseLinks("cors", "extension-v1.2.3", "1.2.3", ["nuvio-cors-extension-v1.2.3.zip"], false),
  search: releaseLinks("search", "v1.1.0", "1.1.0", [
    "nuvio-google-search-chromium-v1.1.0.zip", "nuvio-google-search-firefox-v1.1.0.zip",
  ], false),
  winbuild: releaseLinks("winbuild", "2026-12-05-fada47d158", "2026-12-05", [
    "mpv-x86_64-20261205-git-fada47d158.7z", "mpv-aarch64-20261205-git-fada47d158.7z",
  ], false),
};

export function normalizeExtensionVersion(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const version = value.trim().replace(/^v/i, "");
  return /^\d{1,5}(?:\.\d{1,5}){1,3}$/.test(version) ? version : undefined;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function selectPublishedRelease(id: ReleaseId, payload: unknown): ToolRelease | undefined {
  if (!Array.isArray(payload)) return undefined;
  for (const entry of payload) {
    const release = object(entry);
    if (release.draft !== false || release.prerelease !== false || typeof release.tag_name !== "string" || !Array.isArray(release.assets)) continue;
    const tag = release.tag_name;
    const assets = new Set(release.assets.map((asset: unknown) => object(asset).name));
    if (id === "winbuild") {
      const match = /^(\d{4}-\d{2}-\d{2})-([a-f0-9]{7,40})$/.exec(tag);
      if (!match) continue;
      const [, date, hash] = match;
      const suffix = `${date.replaceAll("-", "")}-git-${hash}.7z`;
      const primary = `mpv-x86_64-${suffix}`;
      const alternate = `mpv-aarch64-${suffix}`;
      if (assets.has(primary)) return releaseLinks(id, tag, date, assets.has(alternate) ? [primary, alternate] : [primary], true);
      continue;
    }

    const version = normalizeExtensionVersion(tag.replace(/^extension-/, ""));
    if (!version || tag !== (id === "cors" ? `extension-v${version}` : `v${version}`)) continue;
    const primary = {
      mpv: `play-in-mpv-v${version}.zip`,
      cors: `nuvio-cors-extension-v${version}.zip`,
      search: `nuvio-google-search-chromium-v${version}.zip`,
    }[id];
    const alternate = `nuvio-google-search-firefox-v${version}.zip`;
    if (assets.has(primary) && (id !== "search" || assets.has(alternate))) {
      return releaseLinks(id, tag, version, id === "search" ? [primary, alternate] : [primary], true);
    }
  }
  return undefined;
}
