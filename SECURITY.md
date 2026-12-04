# Security Policy

## Supported Versions

Security fixes are applied to the active default branch (`main`) and deployed builds derived from it.

| Version / Branch | Supported |
| --- | --- |
| `main` | Yes |
| Older commits / forks | No |

## Reporting a Vulnerability

Please report security issues privately rather than opening a public GitHub issue with exploit details.

1. Use **GitHub Private Vulnerability Reporting** (`Security -> Advisories -> Report a vulnerability`) on `Biraj2004/nuvio-web-enhanced`, or contact the repository maintainer directly via GitHub.
2. Include the affected route, file, or component, reproduction steps, and potential impact.
3. **Redact all sensitive material** before submitting reports or logs:
   - `Authorization` and `Cookie` headers
   - Supabase URLs, JWTs, or user identifiers
   - `TRAKT_CLIENT_SECRET`, OAuth codes, or access/refresh tokens
   - TorBox API keys and signed CDN URLs
   - User add-on manifest or stream configuration URLs

Reports are acknowledged as soon as practical, and verified vulnerabilities will be patched directly on `main`.

## Deployment & Operator Security Guidelines

Operators self-hosting Nuvio Web Enhanced should observe the following safeguards (see also [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)):

- **Keep server secrets server-side:** Never prefix secrets such as `TRAKT_CLIENT_SECRET` or Supabase `service_role` keys with `NEXT_PUBLIC_`. Only the Supabase publishable/anon key should be exposed to browser clients, backed by strict Supabase Row-Level Security (RLS) policies on all tables and RPCs.
- **Protect dashboard access to API keys.** Store `TMDB_API_KEY`, `MDBLIST_API_KEY`, and `TRAKT_CLIENT_SECRET` as **Secret** on Vercel. Keep any local copies in the ignored `.env.local` file. [Deployment configuration](docs/DEPLOYMENT.md#deploy-to-vercel)
- **Public host defaults:** Keep `NUVIO_LOCAL_COMPATIBILITY=false` and `NUVIO_NATIVE_HANDOFF=false` on public deployments. HTTP origin checks supplement a loopback-only listener for `/api/proxy`, `/api/proxyBulk`, and `/api/externalPlayer`. See [deployment configuration](docs/DEPLOYMENT.md#trusted-localhost-integrations).
- **Media resolver and relay:** The resolver sends playback URLs in POST bodies. The relay validates HTTPS destinations and DNS results, strips credential headers, allows raster images, excludes active SVG, and sends a sandbox policy on media responses. It retains range requests, a 2 MiB playlist limit, and a 64 GiB per-response stream limit. Token-bearing TorBox CDN URLs travel inside authenticated encrypted tickets that require the browser's `HttpOnly` relay cookie. External handoff continues to require a separately signed CDN URL. Redact resolver bodies, relay cookies, and signed provider URLs from logs. See the [playback guide](docs/PLAYBACK_COMPATIBILITY.md) for client behavior and the [deployment guide](docs/DEPLOYMENT.md#public-media-limits) for edge enforcement.
- **Same-origin OAuth exchange:** `/api/trakt/oauth` enforces same-origin validation on token exchange requests and returns `Cache-Control: no-store`.
- **Add-on trust:** Scrapers and scraper settings run in a sandboxed iframe with an opaque origin. The runtime uses a bounded HTTP bridge for provider requests and has no server-side JavaScript execution path. A plugin still receives its own settings and can return links and metadata. Install manifests and plugins from sources you trust.
- **Shared browser data:** Library, watched state, resume progress, add-ons, and plugins are keyed to an account and profile. TorBox and Trakt connections are keyed to the account. Older unscoped resume data requires explicit recovery, and older integrations require reconnecting. See [Library and watch sync](docs/LIBRARY_SYNC.md#recovering-older-local-data).

Related documentation: [README.md](README.md) · [Playback compatibility](docs/PLAYBACK_COMPATIBILITY.md) · [Deployment configuration](docs/DEPLOYMENT.md) · [Nuvio CORS Unlocker](NuvioCorsExtension/README.md) · [Privacy Policy](PRIVACY.md) · [Terms of Use](TERMS.md)
