# Nuvio CORS Unlocker

Nuvio CORS Unlocker is the recommended Manifest V3 companion for direct media playback and seeking in desktop Chromium. It adjusts response headers for supported media requests. Sources with compatible headers or a working relay can still play without it. [Nuvio Web Enhanced](../README.md)

- **Pre-built ZIP Releases:** [GitHub Releases](https://github.com/Biraj2004/nuvio-web-enhanced/releases)
- **Download and status:** [Nuvio Extensions page](https://nuvio-web-enhanced-rho.vercel.app/extensions#cors-unlocker)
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

1. Use **Get CORS Unlocker** on the [Extensions page](https://nuvio-web-enhanced-rho.vercel.app/extensions#cors-unlocker) or download `nuvio-cors-extension-vX.Y.Z.zip` from [GitHub Releases](https://github.com/Biraj2004/nuvio-web-enhanced/releases). You can verify it with the published `.sha256` file. Extract the ZIP into a permanent folder containing `manifest.json`, `rules.json`, `status.js`, and `icons/`.
2. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted folder. To update an existing unpacked installation, replace the extracted files in that folder and use **Reload** on the extension’s card.
4. Reload the Nuvio tab. The Extensions card shows **Installed · vX.Y.Z** when the status script responds. **Latest** shows the published or last known download version. If the card says **Unverified**, check that the extension is enabled and allowed on the site. Older versions without the status script can still apply media rules while showing **Unverified**. Test playback and seeking with a supported source.

---

## Supported Domains & Self-Hosting

By default, [manifest.json](manifest.json) and [rules.json](rules.json) authorize:

- **Initiator Nuvio Origins:** `nuvio-web-enhanced-rho.vercel.app`, `nuvio-web.vercel.app`, `localhost`, and `127.0.0.1`
- **Target Provider Domains:** Supported TorBox (`*.torbox.app`, `tb-cdn.*`), Real-Debrid (`*.real-debrid.com`, `*.real-debrid.net`, `*.rdeb.io`), AllDebrid (`*.alldebrid.com`), Premiumize (`*.premiumize.me`), and EnergyCDN (`*.energycdn.com`) media/ticket routes

For a custom deployment, add the origin pattern to `host_permissions` in [manifest.json](manifest.json) and its hostname to the `initiatorDomains` arrays in [rules.json](rules.json). To display the installed version on the custom deployment, also add the pattern to `content_scripts[].matches` and allow the origin in `canCheckCorsExtension` in the [web app’s detection code](../src/lib/extensionDetection.ts). Rebuild the web app after changing the detection code. Reload the unpacked extension and the tab. [Deployment guide](../docs/DEPLOYMENT.md)

---

## Automated Releases & Packaging

The [extension release workflow](../.github/workflows/extension-release.yml) runs automatically when a push to `main` changes `manifest.json`, `rules.json`, `status.js`, or a PNG in `icons/`. Documentation-only pushes leave the extension version and release unchanged. Maintainers can also run the workflow manually with the **dry_run** option to preview the package and notes before publishing.

- **Tag format:** `extension-v<MAJOR>.<MINOR>.<PATCH>` (for example, `extension-v1.2.3`)
- **Version sync:** Set the intended version in `manifest.json` when changing packaged files. Use `npm run extension:bump` to calculate a bump and `npm run extension:check` to check alignment with tags. The pre-push hook, enabled with `git config core.hooksPath .githooks`, checks the manifest and whether the branch is current.
- **CI versioning:** When CI derives a bump, it uses commits that touched package files since the previous extension release. Breaking changes bump major, `feat:` bumps minor, and other changes bump patch. Pull with `git pull --rebase` if CI writes the version back to `main`.
- **Release assets:** The ZIP contains the manifest, rules, status script, and PNG icons. The workflow also publishes a `.sha256` checksum and commit-based summary on the GitHub release and in the workflow run. [GitHub Releases](https://github.com/Biraj2004/nuvio-web-enhanced/releases)

To package a clean ZIP locally for testing:

```bash
python3 .github/scripts/package_extension.py --out-dir releases --sha256
```

Run `npm test` from the repository root to validate manifest structure, PNG icons, rule ID uniqueness, and release automation logic.
