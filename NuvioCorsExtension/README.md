# Nuvio CORS Unlocker

`Nuvio CORS Unlocker` is an optional Manifest V3 Chromium companion extension for [Nuvio Web Enhanced](../README.md) that enables direct, zero-relay media playback in supported desktop browsers.

- **Pre-built ZIP Releases:** [GitHub Releases](https://github.com/Biraj2004/nuvio-web-enhanced/releases)
- **Main Project Documentation:** [README.md](../README.md)
- **Playback & Relay Architecture:** [docs/PLAYBACK_COMPATIBILITY.md](../docs/PLAYBACK_COMPATIBILITY.md)
- **Deployment & Custom Domains:** [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md)
- **Security Policy:** [SECURITY.md](../SECURITY.md)
- **Add-ons after sign-out:** The extension does not load the account or add-on list. Nuvio Web loads signed-in and guest add-ons from separate [account and profile caches](../docs/LIBRARY_SYNC.md#recovering-older-local-data).

The CORS Unlocker supports in-browser playback. For the separate Play in MPV extension, Windows localhost launcher, or hosted VLC playlist, see the [external playback guide](../docs/PLAYBACK_COMPATIBILITY.md#direct-external-handoff). Extra hosts in `NUVIO_MEDIA_HOSTS` apply to the server relay. The extension uses its own provider rules.

---

## What It Does

`Nuvio CORS Unlocker` uses Chromium's declarative `declarativeNetRequestWithHostAccess` rule engine (defined in [rules.json](rules.json)) with no background scripts or credential inspection. The status script runs only on the supported Nuvio sites and localhost. It replies to Nuvio's installation check with the extension version and sends no data to a server.

When a configured Nuvio Web origin initiates a `GET`, `HEAD`, or `OPTIONS` media/fetch request to an approved provider host, the extension adjusts only CORS and cross-origin isolation response headers in transit:

| Response Header | Applied Value | Purpose |
| --- | --- | --- |
| `Access-Control-Allow-Origin` | `*` | Allows browser video engines on Nuvio Web to read the cross-origin response |
| `Access-Control-Allow-Methods` | `GET, HEAD, OPTIONS` | Permits range requests, metadata probes, and CORS preflights |
| `Access-Control-Allow-Headers` | `*` | Allows `Range` and standard player request headers during preflight checks |
| `Access-Control-Expose-Headers` | `Content-Range, Accept-Ranges, Content-Length, Content-Type` (plus `Content-Disposition` and `Location` where applicable) | Exposes file size, byte-range bounds, redirect target, and filename metadata to JavaScript players |
| `Cross-Origin-Resource-Policy` | `cross-origin` | Permits loading cross-origin media inside cross-origin-isolated (`COEP`) tabs |

All rules strictly exclude account, dashboard, authentication, and non-media endpoints (`api.real-debrid.com`, `app.torbox.app`, `auth.torbox.app`) and do not read cookies, tokens, or page DOM.

---

## Why It Is Needed (Why Streams Fail Without It)

In-browser players in Nuvio Web (`movi-player` WASM, `shaka-player`, `hls.js`, and byte-range HTML5 pipelines) execute under strict browser security policies that native desktop apps (`mpv`, `VLC`) do not enforce:

1. **Cross-Origin Resource Sharing (CORS) Blocks:** Most debrid and direct CDN servers either omit `Access-Control-Allow-Origin` headers or restrict them. Without matching CORS headers, Chromium blocks `fetch`, `XHR`, and Media Source Extensions (MSE) from reading media segments or subtitles, causing streams to fail immediately with network/CORS errors.
2. **Broken Seeking, Duration, and Container Probing:** Even when raw bytes start downloading, players require HTTP `206 Partial Content` headers (`Content-Range`, `Accept-Ranges`) and `Content-Disposition` exposed via `Access-Control-Expose-Headers`. Without them, scrubbing/seeking fails, total duration cannot be resolved, and MKV/MP4/HLS/DASH initialization stalls.
3. **Cross-Origin Isolation (`COEP` / `CORP`) Rejections:** Nuvio Web enables cross-origin isolation (`coi-serviceworker.js`) so multi-threaded WASM decoding works cleanly. Inside an isolated tab, browsers block cross-origin responses that do not explicitly opt in with `Cross-Origin-Resource-Policy: cross-origin`.
4. **Preflight & Redirect Chains (`OPTIONS` / `Location`):** Players sending custom `Range` headers trigger CORS `OPTIONS` preflight requests, and ticket endpoints use HTTP `302`/`307` `Location` redirects. Missing `OPTIONS` or `Location` exposure breaks resolution before a single frame decodes.
5. **Safari and protected playback:** Safari uses the web app's [playback compatibility paths](../docs/PLAYBACK_COMPATIBILITY.md). The resolver can unwrap HTTP add-on redirects to HTTPS, and the relay uses browser-bound encrypted tickets for TorBox links containing account tokens. On supported desktop Chromium browsers, the extension still supports direct playback of separately signed CDN URLs.

---

## Download & Install (Chromium)

Download the latest release ZIP instead of checking out raw source metadata (`_metadata/` is excluded from release packages):

1. Download the latest `nuvio-cors-extension-vX.Y.Z.zip` from [GitHub Releases](https://github.com/Biraj2004/nuvio-web-enhanced/releases) (optionally verify with its `.sha256` file) and extract the archive into a permanent folder containing `manifest.json`, `rules.json`, and `icons/`.
2. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder (or reload the existing extension entry after replacing files on an update).
4. Open Nuvio Web and test playback on a supported source. You can return to developer or production Nuvio docs anytime via [README.md](../README.md).

---

## Supported Domains & Self-Hosting

By default, [manifest.json](manifest.json) and [rules.json](rules.json) authorize:

- **Initiator Nuvio Origins:** `nuvio-web-enhanced-rho.vercel.app`, `nuvio-web.vercel.app`, `localhost`, and `127.0.0.1`
- **Target Provider Domains:** Supported TorBox (`*.torbox.app`, `tb-cdn.*`), Real-Debrid (`*.real-debrid.com`, `*.real-debrid.net`, `*.rdeb.io`), AllDebrid (`*.alldebrid.com`), Premiumize (`*.premiumize.me`), and EnergyCDN (`*.energycdn.com`) media/ticket routes

If you deploy Nuvio Web on a custom domain, add its origin pattern to `host_permissions` in [manifest.json](manifest.json) and its hostname to every `initiatorDomains` array in [rules.json](rules.json), then reload the unpacked extension. See [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md) for deployment details.

---

## Automated Releases & Packaging

Code and rule changes pushed to `main` inside `NuvioCorsExtension/` (excluding documentation-only `README.md` edits and local `_metadata/`) are packaged and published automatically by [the extension release workflow](../.github/workflows/extension-release.yml):

- **Tag format:** `extension-v<MAJOR>.<MINOR>.<PATCH>` (for example, `extension-v1.2.3`)
- **Version sync (preventing local vs. GitHub drift):** Run `npm run extension:bump` before committing changes under `NuvioCorsExtension/` (or `npm run extension:check` anytime) so `manifest.json` matches the tagged GitHub release without requiring a follow-up CI version-bump commit. Enable the repository pre-push hook once with `git config core.hooksPath .githooks` to block pushing stale versions or unpulled remote release commits automatically.
- **Auto-increment fallback:** If `manifest.json` was not bumped manually before pushing package changes, CI derives the bump from commits touching `NuvioCorsExtension/` since the previous extension release (`BREAKING CHANGE` / `!:` bumps major, `feat:` bumps minor, other changes bump patch) and pushes a release commit to `main` (run `git pull --rebase` afterward to sync locally).
- **Release assets:** Produces `nuvio-cors-extension-v<version>.zip` containing only `manifest.json`, `rules.json`, and `icons/`, plus a `.sha256` checksum and commit-based changelog summary on [GitHub Releases](https://github.com/Biraj2004/nuvio-web-enhanced/releases).

To package a clean ZIP locally for testing:

```bash
python3 .github/scripts/package_extension.py --out-dir releases --sha256
```

Run `npm test` from the repository root to validate manifest structure, PNG icons, rule ID uniqueness, and release automation logic.
