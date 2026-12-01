# Nuvio Web Enhanced

Nuvio Web Enhanced is a Next.js media library and web player. It connects to a compatible Nuvio Supabase backend and plays streams from installed add-ons or URLs you provide.

## Run locally

Use Node.js 24 LTS and npm. The minimum supported Node.js version is 22.18.

```bash
git clone https://github.com/anilabhadatta/NuvioWebEnhanced.git
cd NuvioWebEnhanced
npm ci
cp .env.example .env.local
npm run dev
```

On Windows PowerShell, use `Copy-Item .env.example .env.local`. Set the Supabase URL, publishable or anon key, and TMDB API key in `.env.local` before starting the server. Sign-in and account sync require an existing, compatible Nuvio schema and row-level security policies. This repo contains the web client and route handlers. [Configuration and deployment](docs/DEPLOYMENT.md)

Open [http://localhost:3000](http://localhost:3000). Use **Search** to find titles, **Play** to open the stream picker, and **Quick Play** to test a stream URL or a local file.

## Using the app

- **Streams** shows the active profile’s enabled streaming add-ons in saved order. Results arrive progressively, with a loading indicator on each pending source.
- **Saved library** writes title changes to the browser immediately and queues signed-in edits for account sync. TorBox Cloud browses provider files separately. [Library sync](docs/LIBRARY_SYNC.md)
- **Playback** includes live **Stats for nerds**, local player settings, and optional external-player handoff. The browser pauses and mutes before handoff. [Playback and device compatibility](docs/PLAYBACK_COMPATIBILITY.md)
- **Settings** keeps navigation in view while the details pane scrolls. Playback profile preferences are cached locally and synced to the account. Player engine and core source are browser preferences. [Design conventions](DESIGN.md)
- **CORS extension** is an optional Chromium companion for supported media hosts. [Install or package the extension](NuvioCorsExtension/README.md)

## Develop and verify

```bash
npm test
npm run typecheck
npm run build
```

GitHub Actions installs the lockfile dependencies, runs the unit tests, and builds with placeholder public configuration. Use a real compatible backend for integration checks.

| Path | Purpose |
| --- | --- |
| `src/app/` | Pages, layouts, and route handlers |
| `src/components/` | App UI, library, players, and settings |
| `src/lib/` | Provider integrations, sync, and playback logic |
| `public/` and `patches/` | Runtime assets and player compatibility files |
| `NuvioCorsExtension/` | Chromium extension source |
| `docs/` and `tests/` | Contributor guides and regression tests |

## Credits and distribution

Maintained by [Biraj2004](https://github.com/Biraj2004) and [anilabhadatta](https://github.com/anilabhadatta). Inspired by the [Nuvio team’s mobile app](https://github.com/NuvioMedia/NuvioMobile). Use media and add-ons you’re authorized to access.

This checkout has no project-level license file. The maintainers need to confirm the project license and the distribution terms of the bundled player before publishing a licensed release. [Third-party notices](THIRD_PARTY_NOTICES.md)
