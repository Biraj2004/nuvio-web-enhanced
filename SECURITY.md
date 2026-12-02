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
- **Public host defaults:** Keep `NUVIO_LOCAL_COMPATIBILITY=false` and `NUVIO_NATIVE_HANDOFF=false` (or unset) on public deployments such as Vercel. These routes (`/api/proxy`, `/api/proxyBulk`, `/api/scraperRun`, `/api/externalPlayer`) are strictly gated for trusted loopback (`127.0.0.1` / `localhost`) usage only.
- **Media relay scope:** `/api/streamProxy` validates HTTPS destinations against trusted hosts (`NUVIO_MEDIA_HOSTS` plus built-in defaults), blocks loopback/private network SSRF targets, bounds redirects and payload sizes, and strips credential headers (`Authorization`, `Cookie`, etc.). Only add hostnames you explicitly trust to `NUVIO_MEDIA_HOSTS`.
- **Same-origin OAuth exchange:** `/api/trakt/oauth` enforces same-origin validation on token exchange requests and returns `Cache-Control: no-store`.
- **Add-on trust:** Add-ons and external stream providers are configured at your own risk. Only install manifests and plugins from sources you trust.
