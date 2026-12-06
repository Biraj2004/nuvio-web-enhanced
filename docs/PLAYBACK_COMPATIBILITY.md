# Playback compatibility

The web players try direct browser playback first for ordinary HTTPS media URLs. When supported, Nuvio resolves blocked or plaintext `http://` add-on URLs through `/api/resolve` and uses the same-origin `/api/streamProxy` relay as needed. Browser codec and container support, signed URL validity, subtitles, DRM, and provider restrictions still determine what can play.

Related documentation: [README](../README.md) · [Title details and episode search](TITLE_DETAILS.md) · [Deployment configuration](DEPLOYMENT.md) · [Nuvio CORS Unlocker](../NuvioCorsExtension/README.md) · [Security Policy](../SECURITY.md)

## Set up direct browser playback

Install **Nuvio CORS Unlocker** on desktop Chromium for direct playback and seeking on supported media hosts. The app can still play sources that already supply compatible response headers or that work through the relay. Some sources may fail without the extension. Reload Nuvio after installation to refresh its status. **Dismiss** hides the dashboard reminder in the current browser. [Extensions page](https://nuvio-web-enhanced-rho.vercel.app/extensions#cors-unlocker) · [Install guide](../NuvioCorsExtension/README.md)

## Configure the relay

- The built-in allowlist covers TorBox (`torbox.app`, supported `tb-cdn.*` domains), Real-Debrid (`real-debrid.com`, `real-debrid.net`, `rdeb.io`), AllDebrid (`alldebrid.com`), Debrid-Link (`debrid-link.com`, `debrid-link.fr`), Premiumize (`premiumize.me`), EnergyCDN (`energycdn.com`), Offcloud (`offcloud.com`), Put.io (`put.io`), and Easynews (`easynews.com`). A blank or unset `NUVIO_MEDIA_HOSTS` adds zero hosts to this list.
- Add `NUVIO_MEDIA_HOSTS` to the server environment only if the relay needs another trusted media host. Use comma-separated hostnames, for example `NUVIO_MEDIA_HOSTS=cdn.example.com,video.example.org`. Each hostname also allows its subdomains. Relay targets require HTTPS and a public address. Credentials in URLs and custom ports are rejected.
- The playback client uses `POST /api/resolve` to unwrap multi-hop HTTPS and `http://` add-on redirects. The resolver validates public DNS destinations and requires HTTPS for the final target.
- **TorBox account-token isolation:** When a TorBox download link (`/v1/api/*/requestdl`) resolves to a CDN URL that still embeds the account token:
  - **In-browser playback (`POST /api/resolve`):** The request body contains the provider URL. The response returns an encrypted relay URL plus an `HttpOnly` cookie scoped to `/api/streamProxy`. Playback and range requests use both. Copying the relay URL alone does not grant access. The app's player page keeps source URLs and provider headers in the current tab instead of sending them in page requests.
  - **External link copy & native handoff (`POST /api/resolve`):** Continues to reject any TorBox CDN link that embeds the account token (`HTTP 502`) so raw account keys never reach the clipboard, DOM `<a>` links, browser history, or MPV/VLC command-line arguments.
- `/api/streamProxy` validates approved destinations (`approvedMediaUrl`), strips credential headers (`Authorization`, `Cookie`, etc.), avoids rejecting valid 4K media (`HEAD 200`, `GET 206`) on >8 GiB `Content-Length` headers (bounding buffered `.m3u8` playlists at `2 MiB` and per-request streaming bodies at `64 GiB`), and sets `Cross-Origin-Resource-Policy: cross-origin` + `Cache-Control: no-store` so `COEP: require-corp` tabs—including Safari on macOS, iOS, and iPadOS—can decode media cleanly.
- **What cannot be proxied or bypassed safely:** Disabling the relay (`NEXT_PUBLIC_STREAM_PROXY=false`) blocks streams whose upstream TorBox CDN URL embeds an account token (instead of leaking credentials); arbitrary non-debrid hosts outside `providerHosts` / `NUVIO_MEDIA_HOSTS` cannot use `/api/streamProxy` as an open proxy; and plaintext `http://` sources cannot play directly inside HTTPS browsers without server-side HTTPS unwrapping due to browser mixed-content rules.
- Set `NEXT_PUBLIC_STREAM_PROXY=false` and rebuild to disable the relay. The legacy HTTP proxy has a separate loopback-only opt-in. See [deployment configuration](DEPLOYMENT.md).
- Sign-in and Library sync use Supabase directly. The extension has no sign-in role.
- For signed external TorBox tickets where TorBox returns an isolated CDN URL (without embedding the account token), **Prepare link** resolves the short-lived CDN URL for **Copy link** and **Play in MPV** without exposing the account token. [TorBox authentication and download URLs](https://api-docs.torbox.app/docs/authentication) · [TorBox CDN hostnames](https://support.torbox.app/en/articles/13181686-accessing-torbox-with-nextdns)

## Direct external handoff

- Select the app under **Settings → Playback → External player**. The external-player icon in Now Playing opens that selection. Nuvio saves the position, mutes the browser player, and releases its media connection before handoff.
- With **Always Open in External Player** enabled, a new stream selection initiates one handoff. Reload or Back and Forward shows the existing external playback screen. Use its primary button, such as **Open in MPV**, to retry or **Play in browser** to switch back. The lower row offers the stream link and **Download .m3u** where the source supports them.
- On Windows, set `NUVIO_NATIVE_HANDOFF=true` only on a Nuvio server bound to `127.0.0.1`. The local launcher opens installed mpv or VLC with the title, current position, and supported source headers and subtitles. It uses each player’s existing configuration. When **System Default** is selected, it opens a playlist through the Windows file association.
- Select **mpv** explicitly to use its immediate startup window on localhost. The window can stay open even if the media fails to load. An explicit retry replaces the mpv instance that Nuvio opened for that handoff. The browser reports the launch separately from playback. [mpv window options](https://mpv.io/manual/stable/#options-force-window)
- On hosted Nuvio in Windows, install MPV and set up the Play in MPV extension and its native host. Use **Open in MPV** for site handoff or right-click **Play in MPV link** and choose the extension’s command. For VLC, use **Download .m3u** and open the playlist in VLC. PotPlayer on Windows and IINA on macOS use their installed protocol handlers. [MPV setup and Windows builds](https://nuvio-web-enhanced-rho.vercel.app/extensions#mpv-setup) · [Windows localhost setup](DEPLOYMENT.md#trusted-localhost-integrations)
- VLC and mpv choose embedded audio and subtitle tracks using their own configuration. Nuvio passes the selected external caption URL when one exists.
- In the stream picker, click **Copy link** to copy the URL or right-click the same icon and choose **Play in MPV**. For TorBox, select **Prepare link** first. It sends the account ticket in a same-origin request body and exposes only the short-lived media URL. Sources that need request headers can use Nuvio’s external-player action.

## In-browser diagnostics and recovery

- Open **Stats for nerds** with the info button or **I** in Now Playing or Quick Play. The panel scrolls independently of the title and playback controls. Use **Esc** or the close button to dismiss it.
- When a Torrentio resolver returns a short provider status video instead of the title, use **Switch stream** to select another source or **Retry source** once the provider has finished preparing the file.
- The browser failure screen offers **Retry source** and **Open in external player**. For catalog titles it also offers **Switch stream**.
- In the stream picker, use **Reload stream add-ons** after the initial load to fetch fresh results for the selected title or episode. Repeated clicks during a reload leave the active request running.
- Hiding or leaving the playback page releases the browser media connection. An active Picture-in-Picture session can continue while the tab is hidden. Returning to a browser playback history entry requires **Resume in browser**. An external app controls its own connection after handoff and can keep playing after the browser closes.
- Playback settings take effect immediately in the browser. Profile preferences sync when signed in. The player engine and core source stay in the browser.

## Verification record

In @Browser, the AAC variant of **Romeo Akbar Walter** returned HTTP 500 from TorBox. Nuvio now shows that provider error and offers **Switch Stream**. The DDP variant resolved to a signed TorBox CDN URL and the playback clock advanced. Both generated native commands carried the title and the resume position without the TorBox account token. The installed mpv and VLC decoded the DDP stream. mpv exited normally after its short headless check. VLC returned a Windows access-violation exit on headless shutdown after decoding.

**The Hunger Games** rendered 3840 × 2160 HEVC frames in @Browser. A corrupt local MP4 exposed both recovery actions and released the browser player. A separate local fixture verified one automatic mpv window, no mounted web decoder, and no second launch on reload. Closing a loading tab cancelled its transfer. Back and Forward restored a resume prompt with zero active fixture transfers and stable byte counts. The in-app browser kept its document visible when switching its internal tabs, so a real browser tab's hidden transition still needs manual verification.

## Platform verification

| Target | Expected path | Evidence |
| --- | --- | --- |
| Windows Chromium | Direct browser playback, optional Chromium extension (`NuvioCorsExtension`), or `/api/resolve` and `/api/streamProxy` | A prior live pass covered direct AIOStreams and forced relay playback with `HEAD 200` and `GET 206`, plus Torrentio, HdHub, and MediaFusion. The current regression suite covers POST resolution, encrypted tickets, byte-range metadata, and provider error handling. |
| macOS Chromium | Direct playback, optional Chromium extension, or same-origin relay | Uses identical resolver/relay code path; physical-device playback and extension test pending. |
| Android phone and tablet | Direct playback or same-origin relay | Uses identical resolver/relay code path; physical playback and seek tests pending. Qualify a Firefox Android add-on separately. |
| Safari on macOS, iPhone, and iPad | Server-side `/api/resolve` + `/api/streamProxy` (`Cross-Origin-Resource-Policy: cross-origin` + `fallback="native"`) | Chromium MV3 extensions are unsupported on Safari and mixed-content `http://` add-ons require server unwrapping; `COEP: require-corp` and >8 GiB `HEAD`/`206` relay fixes are verified, physical Apple device tests pending (Safari extension would require separate packaging and signing). |
| Firefox desktop | Direct playback or same-origin relay | Browser test and signed add-on qualification pending. |

For each release, test direct MP4, seek/range, an approved HLS playlist and segment, text subtitles, one failure case, and the extension enabled and disabled on browsers that support it. Record browser and OS versions and the exact behavior observed. An unpacked Chromium build is not a Firefox or Safari distribution package.
