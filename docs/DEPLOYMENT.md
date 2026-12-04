# Configuration and deployment

Use Node.js 24 LTS (`>=22.18.0`) and the committed npm lockfile. Copy [the example environment](../.env.example) to `.env.local` for local development. Set runtime secrets through the deployment host’s secret settings.

Related guides: [README](../README.md) · [Title details and episode search](TITLE_DETAILS.md) · [Playback compatibility](PLAYBACK_COMPATIBILITY.md) · [Library sync](LIBRARY_SYNC.md) · [Nuvio CORS Unlocker](../NuvioCorsExtension/README.md) · [Security Policy](../SECURITY.md)

## Configure services

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` | The compatible Nuvio Supabase instance and its publishable or anon key. Never use a service-role key here. |
| `TMDB_API_KEY` | Server-only key for TMDB lookups, built-in catalogs, and the manual Library title lookup. |
| `MDBLIST_API_KEY` | Optional server-only key for external ratings in title details. |
| `NEXT_PUBLIC_TMDB_ENRICH_ADDON_ARTWORK`, `NEXT_PUBLIC_TMDB_ENRICH_ADDON_EPISODES`, `NEXT_PUBLIC_TMDB_ENRICH_ADDON_SEASON_POSTERS` | Default `false` for add-on titles. TMDB-native titles use their existing metadata. |
| `NEXT_PUBLIC_SIGNED_IN_ADDON_ONLY_SEARCH` | Default `true`. Signed-in Search uses enabled profile add-ons. Existing typo suggestions are used as alternate query text. |
| `NEXT_PUBLIC_SITE_URL` | The canonical public origin used in page metadata. |
| `NEXT_PUBLIC_TRAKT_CLIENT_ID`, `NEXT_PUBLIC_TRAKT_REDIRECT_URI`, and `TRAKT_CLIENT_SECRET` | Optional Trakt OAuth. Register the exact `/trakt/callback` URL. Keep the secret server-side. |
| `NEXT_PUBLIC_STREAM_PROXY` and `NUVIO_MEDIA_HOSTS` | Browser media relay and extra approved HTTPS hosts. See [playback compatibility](PLAYBACK_COMPATIBILITY.md). |
| `NUVIO_NATIVE_HANDOFF` | Optional Windows desktop launcher on a server bound to loopback. |
| `NUVIO_LOCAL_COMPATIBILITY` | Optional public-destination HTTP proxy for legacy scrapers on a loopback-bound server. Leave disabled on public deployments. |

With `MDBLIST_API_KEY` set, title details show available IMDb, TMDB, Metacritic, Trakt, Letterboxd, Rotten Tomatoes, Audience Score, and MyAnimeList ratings. Settings → Integrations identifies both metadata keys as managed on the server. MDBList ratings are independent of the add-on artwork and episode settings. See the [MDBList API documentation](https://api.mdblist.com/docs/).

Variables prefixed with `NEXT_PUBLIC_` are visible in the browser and require a rebuild when changed. If a prior deployment used the legacy public Trakt secret variable, rotate that secret in Trakt and configure the replacement only as `TRAKT_CLIENT_SECRET`.

A blank Supabase project does not provide the profiles, add-ons, plugins, collections, library, playback settings, and watch-history tables and RPCs used by this client. Supply the compatible Nuvio backend before enabling cloud features. Verify account and profile isolation with row-level security, including reads and writes through RPCs. The [library guide](LIBRARY_SYNC.md) describes the profiles and origins to test.

## Start a production build

```bash
npm ci
npm test
npm run build
npm run start
```

Set the production variables before building. Use HTTPS in production. A static export cannot run the relay, provider proxies, or OAuth token handler. Keep the Windows launcher and local compatibility routes disabled on a public host.

## Deploy to Vercel

1. Import the repository into Vercel using the **Next.js** framework preset (also declared in `vercel.json`) and Node.js 22.x or 24.x (`engines.node` in `package.json` requires `>=22.18.0`).
2. Add environment variables in **Vercel → Project Settings → Environment Variables** before deploying (`NEXT_PUBLIC_*` variables are inlined at build time):
   - Required for accounts: `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`. Set `TMDB_API_KEY` for TMDB features and `MDBLIST_API_KEY` for optional external ratings. Enter keys directly in the server environment. Restart development after changing `.env.local` and rebuild after changing any public flag. The server accepts `NEXT_PUBLIC_TMDB_API_KEY` from an older deployment during migration. Move its value to `TMDB_API_KEY`, remove the legacy variable, and rotate any key previously exposed in a browser build. Move older browser-saved MDBList keys to `MDBLIST_API_KEY`.
   - Optional metadata/links: `NEXT_PUBLIC_PARENTAL_GUIDE_API_URL`, `NEXT_PUBLIC_IMDB_RATINGS_API_BASE_URL`, `NEXT_PUBLIC_INTRODB_API_URL`, `NEXT_PUBLIC_YOUTUBE_PROXY_URL`, `NEXT_PUBLIC_AVATAR_PUBLIC_BASE_URL`, `NEXT_PUBLIC_TV_LOGIN_REDIRECT_BASE_URL`.
   - Optional Trakt OAuth: `NEXT_PUBLIC_TRAKT_CLIENT_ID`, `TRAKT_CLIENT_SECRET` (Server-only), `NEXT_PUBLIC_TRAKT_API_URL=https://api.trakt.tv`, and `NEXT_PUBLIC_TRAKT_REDIRECT_URI=https://<your-vercel-domain>/trakt/callback` (register this exact HTTPS URL in your Trakt application; do not use `urn:ietf:wg:oauth:2.0:oob`).
   - Media relay: `NEXT_PUBLIC_STREAM_PROXY=true` and optional `NUVIO_MEDIA_HOSTS`. Built-in defaults include TorBox (`torbox.app`, `tb-cdn.*`), Real-Debrid (`real-debrid.*`, `rdeb.io`), AllDebrid (`alldebrid.com`), Debrid-Link (`debrid-link.*`), Premiumize (`premiumize.me`), EnergyCDN (`energycdn.com`), Offcloud (`offcloud.com`), Put.io (`put.io`), and Easynews (`easynews.com`). `/api/resolve` + `/api/streamProxy` unwrap `http://`/multi-hop add-on redirects cleanly and emit `Cross-Origin-Resource-Policy: cross-origin` (required by `COEP: require-corp` on Safari/iOS/iPadOS and Chromium) while keeping token-bearing TorBox CDN links off browser clients. Note that `/api/streamProxy` runs in Node.js serverless functions subject to Vercel's execution and transfer limits; direct playback (or [NuvioCorsExtension](../NuvioCorsExtension/README.md) on desktop Chromium) is recommended when TorBox returns an isolated signed link.
   - Keep `NUVIO_NATIVE_HANDOFF=false` and `NUVIO_LOCAL_COMPATIBILITY=false` (or unset) on Vercel.
3. `NEXT_PUBLIC_SITE_URL` is optional on Vercel: when unset, metadata automatically resolves from `VERCEL_PROJECT_PRODUCTION_URL` or `VERCEL_URL`.
4. If using the optional `NuvioCorsExtension` on a custom Vercel domain, add that domain to `host_permissions` in [`NuvioCorsExtension/manifest.json`](../NuvioCorsExtension/manifest.json) and `initiatorDomains` in [`NuvioCorsExtension/rules.json`](../NuvioCorsExtension/rules.json), then follow the install guide in [Nuvio CORS Unlocker](../NuvioCorsExtension/README.md).

## Trusted localhost integrations

For the Windows launcher, set `NUVIO_NATIVE_HANDOFF=true` and run `npx next dev --hostname 127.0.0.1`. Open the app using that loopback address. The local launcher uses installed mpv or VLC and their existing configuration. If you use Trakt on this origin, register the exact loopback callback address in Trakt.

Scrapers run in a browser sandbox. Legacy scrapers that need cross-origin HTTP requests can use `/api/proxy` and `/api/proxyBulk` with `NUVIO_LOCAL_COMPATIBILITY=true`. Keep the listener bound to loopback and avoid forwarding these routes through a reverse proxy. The HTTP checks supplement listener binding. The proxy limits request sizes, validates public destinations through DNS, and requires HTTPS for redirects. The server-side scraper executor was removed.

## Public media limits

The app caps concurrent playback resolutions at 32 and relay requests at 48 per running instance. It returns HTTP 429 with `Retry-After` when those limits are reached. The media relay continues to support byte-range playback. On a public deployment, apply edge request limits and an aggregate egress budget for `/api/resolve` and `/api/streamProxy`. Set thresholds using normal seek and HLS segment traffic so viewers behind a shared IP can still play streams. Exclude resolver bodies, cookies, and signed URLs from request logging.

When reporting a problem, include the app, browser, and OS version, the feature affected, and reproducible steps. Redact authorization headers, tokens, account identifiers, signed stream URLs, and add-on configuration URLs.
