<div align="center">

<img src="public/icon-192.png" alt="Nuvio Web Enhanced Logo" width="96" height="96" />

<h1>Nuvio Web Enhanced</h1>

<p>
  <strong>Artwork-led media library, catalog discovery, add-on stream resolver, and multi-engine browser player built with Next.js.</strong>
</p>

<p>
  <a href="https://nuvio-web-enhanced-rho.vercel.app/"><img src="https://img.shields.io/badge/Live_Demo-Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white" alt="Live Demo on Vercel" /></a>
  <a href="https://nextjs.org/"><img src="https://img.shields.io/badge/Next.js-16.4-111111?style=for-the-badge&logo=nextdotjs&logoColor=white" alt="Next.js 16.4" /></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19.2-20232A?style=for-the-badge&logo=react&logoColor=61DAFB" alt="React 19.2" /></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript 5" /></a>
  <a href="https://tailwindcss.com/"><img src="https://img.shields.io/badge/Tailwind_CSS-4-0F172A?style=for-the-badge&logo=tailwindcss&logoColor=38BDF8" alt="Tailwind CSS 4" /></a>
  <a href="https://supabase.com/"><img src="https://img.shields.io/badge/Supabase-Auth_%26_Sync-1C1C1C?style=for-the-badge&logo=supabase&logoColor=3ECF8E" alt="Supabase" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-E11D48?style=for-the-badge" alt="MIT License" /></a>
</p>

<p>
  <a href="https://nuvio-web-enhanced-rho.vercel.app/">Live App</a>
  &nbsp;&middot;&nbsp;
  <a href="#features">Features</a>
  &nbsp;&middot;&nbsp;
  <a href="#paired-ecosystem">Ecosystem</a>
  &nbsp;&middot;&nbsp;
  <a href="#extensions-and-mpv-setup">Extensions &amp; MPV Setup</a>
  &nbsp;&middot;&nbsp;
  <a href="#quick-start">Quick Start</a>
  &nbsp;&middot;&nbsp;
  <a href="#deployment">Deployment</a>
  &nbsp;&middot;&nbsp;
  <a href="#architecture">Architecture</a>
  &nbsp;&middot;&nbsp;
  <a href="NuvioCorsExtension/README.md">CORS Extension</a>
  &nbsp;&middot;&nbsp;
  <a href="docs/PLAYBACK_COMPATIBILITY.md">Playback Guide</a>
  &nbsp;&middot;&nbsp;
  <a href="docs/DEPLOYMENT.md">Deployment Guide</a>
  &nbsp;&middot;&nbsp;
  <a href="SECURITY.md">Security</a>
  &nbsp;&middot;&nbsp;
  <a href="PRIVACY.md">Privacy</a>
  &nbsp;&middot;&nbsp;
  <a href="TERMS.md">Terms</a>
</p>

<br />

<img src="public/og-image.png" alt="Nuvio Web Enhanced Branding" width="760" />

</div>

---

## Overview

**Nuvio Web Enhanced** is a full-featured Next.js web client and media player designed to pair with a compatible Nuvio Supabase backend and user-configured streaming add-ons or direct URLs.

- **Web app version:** 2.0.0, based on NuvioTV v1.1.1.
- **Production Deployment:** [https://nuvio-web-enhanced-rho.vercel.app/](https://nuvio-web-enhanced-rho.vercel.app/)
- **Source Repository:** [https://github.com/Biraj2004/nuvio-web-enhanced](https://github.com/Biraj2004/nuvio-web-enhanced)

### Client Interface, No Built-In Add-ons & Public Data Disclaimer

- **No Built-In Add-ons, Plugins, or Media:** Nuvio Web Enhanced is strictly a bring-your-own-source client interface. It does **not** provide, bundle, host, distribute, or maintain any Stremio add-ons, scraper repositories, media files, or streams.
- **Public & User-Supplied Metadata Only:** All titles, release details, episode stills, ratings, and catalogs displayed come exclusively from publicly available sources (TMDB, AniZip, IntroDB, AniSkip) or external add-ons and URLs you configure—none of that media data is owned, created, or claimed by the developer. See [TERMS.md](TERMS.md) and [PRIVACY.md](PRIVACY.md).

---

## Features

- **Artwork-Led Discovery & Search:** Browse profile catalogs and collections with stale-while-revalidate (SWR) manifest and catalog warm reads backed by live upstream refreshes. Search queries each enabled add-on catalog in parallel as it responds, so slow or subtitle/sync-only add-ons never block visible results.
- **Title Details & Episode Finder:** View color-coded release status badges (**Released** / **Not Released** for movies; **Completed** / **Ongoing** / **Not Released** for series), age ratings, runtimes, external ratings, and up to seven cast members. Resolves Library/IMDb-only series IDs cleanly, strips fake `missing_thumbnail.png` / `/missing/` URLs, swaps repeated add-on show backdrops bidirectionally between aligned TMDB stills and installed meta add-ons (including `tvdb:` lookup), supplements missing anime episode stills via air-date-aligned AniZip/Kitsu lookups, shows subtle `S# E#` backdrop placeholders when no upstream still exists, and keeps UTC-shifted upcoming schedules capped at **+1 TBA** (with `0` fake TBA slots on completed shows). [Title details guide](docs/TITLE_DETAILS.md)
- **Continue Watching:** Resume at the saved position with prioritized visible thumbnails, open title details with the info button, or clear progress after confirmation. The web app can recover episode titles and thumbnails for synced Kitsu progress from compatible add-ons. [Profile and progress guide](docs/LIBRARY_SYNC.md#continue-watching)
- **Progressive Add-on Stream Picker:** See stream results as providers respond, in the active profile’s saved add-on order. Use **Reload stream add-ons** to retry after the first load completes.
- **Multi-Engine Web Player:** Supports in-browser playback via `movi-player` (local WASM/bundle or CDN), `shaka-player`, `hls.js`, and native HTML5 video with custom external subtitle styling, delay adjustment, IntroDB/AniSkip skip segments, and **Stats for nerds** (`I`).
- **External Player Handoff:** Saves playback position and releases the browser stream before opening your chosen player. Use **Open in MPV** with the Play in MPV bridge on hosted Windows, or the opt-in Windows localhost launcher for mpv and VLC. **Play in browser** and **Download .m3u** remain available from the playback card. [External player setup](docs/PLAYBACK_COMPATIBILITY.md#direct-external-handoff)
- **Offline-First Library Sync:** Writes library updates immediately to browser `IndexedDB` (`dexie`) per account/profile and queues signed-in edits for transactional Supabase sync; TorBox Cloud files are browsed separately.
- **Media Relay & CORS Unlocker:** CORS Unlocker is the recommended setup for direct playback and seeking on supported desktop Chromium sources. Nuvio can use its same-origin relay where supported, including encrypted browser-bound tickets for TorBox links with an account token. [Playback guide](docs/PLAYBACK_COMPATIBILITY.md)
- **Isolated scraper runtime:** Installed scraper code and settings layouts run in a browser sandbox. See the [security policy](SECURITY.md) and [local compatibility setup](docs/DEPLOYMENT.md#trusted-localhost-integrations).
- **Optional Trakt OAuth Integration:** Server-side OAuth code exchange via `/api/trakt/oauth` keeping `TRAKT_CLIENT_SECRET` out of browser bundles.

---

## Extensions and MPV setup

Open **Extensions** in Nuvio for browser-specific downloads, setup instructions, and status. On phones, look under **More**. [Open Extensions](https://nuvio-web-enhanced-rho.vercel.app/extensions)

| Tool | When to use it |
| --- | --- |
| **Nuvio CORS Unlocker** | Install first for direct playback and seeking on supported desktop Chromium sources. [Download releases](https://github.com/Biraj2004/nuvio-web-enhanced/releases) · [Install and troubleshoot](NuvioCorsExtension/README.md) |
| **Play in MPV** | Use for external playback from Nuvio on Windows with Chrome, Brave, or Edge. MPV is the recommended option for the widest playback compatibility. [Extension releases](https://github.com/Biraj2004/biraj-mpv-conf/releases) · [MPV Windows builds](https://github.com/zhongfly/mpv-winbuild/releases) · [Biraj’s MPV configuration](https://biraj2004.github.io/biraj-mpv-conf/) |
| **Nuvio for Google Search** | Adds an optional **Watch on Nuvio** shortcut to supported movie and series results on Google, DuckDuckGo, and Brave Search. [Chromium and Firefox releases](https://github.com/Biraj2004/nuvio-google-search/releases) |

The Extensions page shows the installed extension and version when **Nuvio CORS Unlocker** or **Nuvio for Google Search** responds, confirms when **Play in MPV**'s desktop bridge is active, marks confirmed-absent add-ons as **Not installed**, and shows **Unverified** when browser detection is unavailable (check your browser’s extensions manager). **Latest** refers to the published release version or the last known download if the release lookup is unavailable.

---

## Paired Ecosystem

<p align="center">
  <img src="docs/diagrams/ecosystem-flow.svg" alt="Nuvio Web Enhanced Connected Ecosystem Diagram" width="880" />
</p>

<p align="center">
  <img src="docs/diagrams/title-status-and-episodes.svg" alt="Movie and Series Status Badges and Episode Still Pipeline" width="880" />
</p>

| Companion Project | Purpose | How it pairs with Nuvio Web Enhanced |
| --- | --- | --- |
| [**UNI-Metadata-Sync (`UnifiedMeta`)**](https://github.com/Biraj2004/UNI-Metadata-Sync) | Combined AIOMetadata + AniSync Cloudflare Worker | Add as your single metadata addon URL for unified catalogs, anime filler tags, cleaned placeholder thumbnails, and UTC-safe `+1 TBA` episode rosters ([live](https://uni-metadata-sync.newkid.workers.dev/)). |
| [**Dupur Matinee**](https://github.com/Biraj2004/Dupur-Matinee) | Rule-based Bengali cinema archive (`Dupur Bengali Movies`) | Serves a curated 21-card daily 70/30 IST Bengali shelf directly or bundled inside UnifiedMeta ([live](https://dupur-matinee.newkid.workers.dev/)). |
| [**Torbox Library Sync Addon**](https://github.com/Biraj2004/torbox-library-sync-addon) | Stateless TorBox Torrent / WebDL / Usenet streamer | Connects personal TorBox cloud media cleanly via HKDF + AES-256-GCM tokens and key-free `/play/` redirects ([live](https://torbox-library-sync-addon.vercel.app/)). |
| [**Nuvio for Google Search (`v1.2.2`)**](https://github.com/Biraj2004/nuvio-google-search) | Floating **Watch on Nuvio** search button | Launches verified IMDb/TMDB/AniZip matches straight into Nuvio `/search` and reports its live version to the `/extensions` status view. |

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Framework | Next.js `16.4.6` (App Router, Turbopack), React `19.2.4`, TypeScript `5` |
| Styling | Tailwind CSS `4`, `lucide-react` |
| Backend & Local State | `@supabase/ssr`, `@supabase/supabase-js`, `dexie` (IndexedDB) |
| Media Playback | `movi-player`, `shaka-player`, `hls.js`, `playsvideo` |
| Parsing & Requests | `axios`, `cheerio`, `crypto-js` |
| Observability | `@vercel/analytics`, `@vercel/speed-insights` |
| Companion | Manifest V3 Chromium Extension ([NuvioCorsExtension](NuvioCorsExtension/README.md)) |

---

## Quick Start

### Prerequisites

- **Node.js:** `>=22.18.0` (Node.js 24 LTS recommended) and `npm`
- A compatible Nuvio **Supabase** project (with Nuvio schema and Row-Level Security policies) and a **TMDB API key**

### Local Setup

```bash
git clone https://github.com/Biraj2004/nuvio-web-enhanced.git
cd nuvio-web-enhanced
npm ci
cp .env.example .env.local
npm run dev
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env.local
```

Configure `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in `.env.local` for account features. Fill in the server-only `TMDB_API_KEY` and optional `MDBLIST_API_KEY` to enable their metadata features, then open [localhost:3000](http://localhost:3000). Choose **Launch Dashboard** when signed in or **Launch as Guest** to browse without an account.

- Use **Search** to find titles, **Play** to resolve streams, and **Quick Play** to test a direct URL or local media file.
- For optional Windows native handoff (`NUVIO_NATIVE_HANDOFF=true`) or legacy localhost compatibility routes (`NUVIO_LOCAL_COMPATIBILITY=true`), bind the dev server to loopback (`127.0.0.1`) only. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## Scripts & Verification

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the local Next.js development server |
| `npm run build` | Build the production Next.js bundle |
| `npm run start` | Start the production server |
| `npm test` | Run unit and readiness tests via Node's native test runner |
| `npm run typecheck` | Run `next typegen` and `tsc --noEmit` |
| `npm run lint` | Run ESLint checks across the codebase |

```bash
npm test && npm run typecheck && npm run lint && npm run build
```

---

## Deployment

Set environment variables in your hosting provider before building, since `NEXT_PUBLIC_*` values are compiled into the client bundle at build time:

1. Set account and metadata variables in the server environment. On Vercel, save `TMDB_API_KEY` and `MDBLIST_API_KEY` as **Secret**. Signed-in Search defaults to enabled add-on catalogs with typo recovery. See the [deployment guide](docs/DEPLOYMENT.md#configure-services) for all flags and keys.
2. Optional Trakt OAuth: `NEXT_PUBLIC_TRAKT_CLIENT_ID`, `TRAKT_CLIENT_SECRET` (server-only), `NEXT_PUBLIC_TRAKT_API_URL=https://api.trakt.tv`, and `NEXT_PUBLIC_TRAKT_REDIRECT_URI=https://<your-domain>/trakt/callback`.
3. Public host security: keep `NUVIO_LOCAL_COMPATIBILITY=false` and `NUVIO_NATIVE_HANDOFF=false` (or unset).
4. The media relay is enabled by default and includes TorBox, Real-Debrid, and other common providers. Add `NUVIO_MEDIA_HOSTS` only if the relay needs extra trusted HTTPS CDN hostnames. [Relay setup](docs/PLAYBACK_COMPATIBILITY.md#configure-the-relay)

Full setup instructions are documented in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## Architecture

| Path | Purpose |
| --- | --- |
| `src/app/` | App Router pages, metadata, and API route handlers |
| `src/components/` | UI views, modals, stream picker, player engines, and settings |
| `src/lib/` | Supabase, TMDB, Trakt, TorBox, sync queue, relay policy, and playback logic |
| `public/` | Static icons, `coi-serviceworker.js`, and local `element.js` player bundle |
| `patches/` | Compatibility patches applied by `patch-playsvideo.js` on install |
| `NuvioCorsExtension/` | Manifest V3 Chromium CORS companion and install guide |
| `docs/` | Deployment, library sync, title details, and playback compatibility guides |
| `tests/` | Automated Node test suite (`tests/*.test.mjs`) |
| `licenses/` | Upstream third-party license texts |

---

## Documentation & Legal

| Document | Description |
| --- | --- |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Environment variables, Vercel deployment, and localhost integrations |
| [docs/LIBRARY_SYNC.md](docs/LIBRARY_SYNC.md) | IndexedDB snapshots, sync queue, and Supabase RLS requirements |
| [docs/PLAYBACK_COMPATIBILITY.md](docs/PLAYBACK_COMPATIBILITY.md) | Media relay policy, external player handoff, and browser matrix |
| [docs/TITLE_DETAILS.md](docs/TITLE_DETAILS.md) | Metadata sources, cast, season and arc selection, and episode navigation |
| [DESIGN.md](DESIGN.md) | Visual tokens, responsive navigation, accessibility, and diagnostics specs |
| [NuvioCorsExtension/README.md](NuvioCorsExtension/README.md) | Why direct streams fail without CORS headers, cross-OS/Safari relay fallback, extension install, and ZIP release guide |
| [Nuvio Fusion Badges](nuvio-fusion-badges/README.md) | Stream badge pack, import steps, and credits. [Raw JSON for Fusion Badge URLs](https://raw.githubusercontent.com/Biraj2004/nuvio-web-enhanced/main/nuvio-fusion-badges/badges.json) |
| [LICENSE](LICENSE) | Project MIT License |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) | Attribution and notices for bundled third-party components |
| [SECURITY.md](SECURITY.md) | Vulnerability reporting and deployment security posture |
| [PRIVACY.md](PRIVACY.md) | Local storage, optional backend sync, analytics, and proxy data handling |
| [TERMS.md](TERMS.md) | Terms of use, acceptable use, DMCA clarification, and liability disclaimer |

---

## Credits & License

- Nuvio Web Enhanced builds on the public work of the original Nuvio Web developers and contributors and is part of the wider [Nuvio ecosystem](https://github.com/NuvioMedia/NuvioMobile).
- Maintained by [Biraj2004](https://github.com/Biraj2004) and [anilabhadatta](https://github.com/anilabhadatta). Biraj’s contributions include refinements to the web interface, MPV playback integration, and the Watch on Nuvio shortcut. [Biraj’s portfolio](https://iambiraj.vercel.app/)
- Original repository source is licensed under the [MIT License](LICENSE). Bundled and patched third-party materials remain governed by their respective licenses as detailed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [licenses/](licenses/).
