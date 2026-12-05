import { extensionIds, knownReleases, releaseRepos, selectPublishedRelease, type ReleaseId } from "@/lib/extensionCatalog";

async function loadRelease(id: ReleaseId) {
  const fallback = knownReleases[id];
  try {
    const response = await fetch(`https://api.github.com/repos/${releaseRepos[id]}/releases?per_page=10`, {
      headers: { Accept: "application/vnd.github+json" },
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) {
      const release = selectPublishedRelease(id, await response.json());
      if (release && release.version.localeCompare(fallback.version, "en", { numeric: true }) >= 0) return release;
    }
  } catch { /* Published fallback downloads work if GitHub is unavailable. */ }
  return fallback;
}

export async function GET() {
  const ids = [...extensionIds, "winbuild"] as const;
  const entries = await Promise.all(ids.map(async (id) => [id, await loadRelease(id)] as const));
  const allVerified = entries.every(([, release]) => release.verified);
  return Response.json(Object.fromEntries(entries), {
    headers: { "Cache-Control": allVerified ? "public, s-maxage=900, stale-while-revalidate=1800" : "no-store" },
  });
}
