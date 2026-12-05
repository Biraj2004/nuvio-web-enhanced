import { extensionIds, knownReleases, releaseRepos, selectPublishedRelease, type ReleaseId } from "@/lib/extensionCatalog";

async function loadRelease(id: ReleaseId) {
  try {
    const response = await fetch(`https://api.github.com/repos/${releaseRepos[id]}/releases?per_page=10`, {
      headers: { Accept: "application/vnd.github+json" },
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) return selectPublishedRelease(id, await response.json()) ?? knownReleases[id];
  } catch { /* Published fallback downloads work if GitHub is unavailable. */ }
  return knownReleases[id];
}

export async function GET() {
  const ids = [...extensionIds, "winbuild"] as const;
  const entries = await Promise.all(ids.map(async (id) => [id, await loadRelease(id)] as const));
  const allVerified = entries.every(([, release]) => release.verified);
  return Response.json(Object.fromEntries(entries), {
    headers: { "Cache-Control": allVerified ? "public, s-maxage=900, stale-while-revalidate=1800" : "no-store" },
  });
}
