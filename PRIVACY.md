# Privacy Policy

**Effective Date:** December 2, 2026  
**Project:** Nuvio Web Enhanced (`https://nuvio-web-enhanced-rho.vercel.app/`)

Nuvio Web Enhanced is a web-based media library and player interface. This policy explains what data is processed in the browser, by a connected deployment backend, and by third-party services when you use the application.

## 1. Data Stored Locally in Your Browser

The application uses browser storage (`IndexedDB`, `localStorage`, and `sessionStorage`) to provide fast, offline-resilient functionality on your device:

- **Saved Library & Sync Queue:** Guest library items, local category overrides, last acknowledged cloud snapshots, and pending account-sync operations are stored per profile in browser `IndexedDB`.
- **Player & App Preferences:** Selected player engine, `movi-player` core source, subtitle appearance and timing delay, playback settings, active profile state, and temporary current add-on playback context. Player navigation normally stores the source URL and provider headers in the current tab for up to 12 hours. If tab storage is unavailable, the player uses a URL fragment, which the browser does not send with the page request.
- **Resume positions and provider connections:** Resume positions are scoped to the Nuvio account and profile. TorBox and Trakt connections are scoped to the account on this browser. See [recovery for older local data](docs/LIBRARY_SYNC.md#recovering-older-local-data).
- **Session Control:** You can remove all locally stored data at any time by clearing site storage in your browser settings.
- **Episode Finder:** Number jumps and title filters use episodes already loaded in the open dialog. The query stays in memory until you close the details or change seasons. Nuvio sends no episode query to a provider or analytics service. [Episode search](docs/TITLE_DETAILS.md)
- **Playback setup reminder:** Dismissing the CORS Unlocker reminder stores a browser preference.

## 2. Account & Sync Data (Optional Supabase Backend)

If you sign in using an operator-configured Supabase backend:

- Account credentials, authentication sessions, profiles, saved library items, collections, installed add-on URLs, playback settings, and watch progress are stored in that Supabase project under its Row-Level Security (RLS) policies.
- The deployment operator (not the upstream source repository maintainers) controls and administers the configured Supabase instance. Self-hosters operate against their own Supabase project.

## 3. Telemetry & Performance Metrics

When served from Vercel (including `https://nuvio-web-enhanced-rho.vercel.app/`), the application loads `@vercel/analytics` and `@vercel/speed-insights`, which collect aggregated, cookie-less page performance and Core Web Vitals metrics in accordance with Vercel's privacy practices. No personal media watchlists or add-on streams are intentionally included in analytics events.

## 4. Media Relay & Server Route Handling

- **Media Relay (`/api/resolve`, `/api/streamProxy`, `/api/streamProbe`):** When enabled, media requests to approved HTTPS hosts are relayed without persistent server storage. Responses use `Cache-Control: no-store`. The resolver sends provider links in POST bodies. A TorBox link containing an account token stays encrypted in the relay URL and can only be opened with the browser's `HttpOnly` relay cookie. The relay strips app credential headers before forwarding media requests.
- **Trakt OAuth (`/api/trakt/oauth`):** If configured and initiated by you, authorization codes are exchanged server-side with Trakt (`api.trakt.tv`) using `Cache-Control: no-store`. Tokens are returned to your session and not persisted in application logs.
- **TorBox Proxy (`/api/torbox`):** Proxies requests solely to `api.torbox.app/v1/api/` on your behalf when you supply your TorBox credentials in-app; tokens are not stored in browser-exposed server environment files.

## 5. Third-Party Services & User-Configured Add-ons

Depending on the features you use and the environment configuration, your browser or server may send requests (including IP address and query parameters) directly to independent third-party services:

- **Metadata & Ratings:** TMDB, Cinemeta, MDBList, IntroDB, AniSkip, parental guide / IMDb ratings services, and configured avatar or YouTube proxy endpoints.
- **User-Configured Integrations:** Trakt, TorBox, and any third-party add-on manifests or direct media URLs you choose to add.

Each external provider operates under its own privacy policy. Review those policies before supplying personal tokens or connecting accounts.

## 6. Chromium Companion Extension (`NuvioCorsExtension`)

Nuvio CORS Unlocker modifies response headers locally in Chromium for supported media hosts. On supported Nuvio origins, the extension can reply to an in-page installation check with its version. It handles no account sign-in, browsing history, or extension telemetry. Separately, the Extensions page asks Nuvio’s server for public GitHub release metadata to show available downloads. [Extension documentation](NuvioCorsExtension/README.md)

## 7. Your Choices

- Use **Guest** mode to keep library state strictly on your device without cloud sync.
- Avoid connecting optional Trakt or TorBox accounts if you do not wish to interact with those services.
- Revoke Trakt access from your Trakt account settings or delete site data / account records via your Supabase deployment administrator.
