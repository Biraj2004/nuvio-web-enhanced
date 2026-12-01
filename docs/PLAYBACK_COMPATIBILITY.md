# Playback compatibility

The web players try direct browser playback first for ordinary media URLs. A configured provider may also use the same-origin relay. Browser codec and container support, signed URL validity, subtitles, DRM, and provider restrictions still determine what can play. The extension only changes response headers for matching media requests.

## Configure the relay

- Set `NUVIO_MEDIA_HOSTS` to a comma-separated list of trusted media or CDN hostnames. TorBox and Real-Debrid domains are included by default. Include every required redirect, playlist, and segment host. HTTPS URLs with credentials or an explicit custom port are rejected.
- The relay checks redirects and DNS addresses, bounds redirects and transfer sizes, forwards a single byte range, and rewrites approved HLS playlist resources. It forwards a small set of non-credential headers and serves responses without caching. Sources that require cookies or authorization headers at the relay need a separately designed provider integration.
- Set `NEXT_PUBLIC_STREAM_PROXY=false` and rebuild to disable the relay. Direct links still go to the browser. Generic proxy and server-side plugin routes have a separate, localhost-only opt-in. See [deployment configuration](DEPLOYMENT.md).
- Sign-in and Library sync use Supabase directly. The extension has no sign-in role.
- TorBox Web Download, Torrent, and Usenet tickets resolve to a short-lived signed CDN link. The relay uses a one-byte GET probe when HEAD is unavailable and normalizes a partial response into full-file metadata. Native handoff uses the signed CDN URL, so the TorBox account API token stays out of exported commands and playlists. [TorBox authentication and download URLs](https://api-docs.torbox.app/docs/authentication) · [TorBox CDN hostnames](https://support.torbox.app/en/articles/13181686-accessing-torbox-with-nextdns)

## Direct external handoff

- Select the app under **Settings → Playback → External player**. The single external-player icon in Now Playing opens that selection. Nuvio pauses and mutes browser playback before handing off the current position. The browser stays paused and muted when you return.
- On Windows, set `NUVIO_NATIVE_HANDOFF=true` only on a Nuvio server bound to `127.0.0.1`. The local launcher opens installed mpv or VLC with the title, current position, and supported source headers and subtitles. It uses each player’s existing configuration. When **System Default** is selected, it opens a playlist through the Windows file association.
- Without the local launcher, the browser uses the selected player's registered protocol where available. An mpv protocol link can carry only the stream URL. Windows VLC needs the local launcher for direct opening. [mpv manual](https://mpv.io/manual/stable/)
- VLC and mpv choose embedded audio and subtitle tracks using their own configuration. Nuvio passes the selected external caption URL when one exists.

## In-browser diagnostics and recovery

- Open **Stats for nerds** with the info button or **I** in Now Playing or Quick Play. The panel scrolls independently of the title and playback controls. Use **Esc** or the close button to dismiss it.
- When a Torrentio resolver returns a short provider status video instead of the title, use **Switch stream** to select another source or **Retry source** once the provider has finished preparing the file.
- Playback settings take effect immediately in the browser. Profile preferences sync when signed in. The player engine and core source stay in the browser.

## Verification record

In @Browser, the AAC variant of **Romeo Akbar Walter** returned HTTP 500 from TorBox. Nuvio now shows that provider error and offers **Switch Stream**. The DDP variant resolved to a signed TorBox CDN URL and the playback clock advanced. Both generated native commands carried the title and the resume position without the TorBox account token. The installed mpv and VLC decoded the DDP stream. mpv exited normally after its short headless check. VLC returned a Windows access-violation exit on headless shutdown after decoding.

**The Hunger Games** played at 3840 × 2160 in @Browser. Quick Play and Now Playing both reported the live video diagnostics. The handoff check confirmed the web player remained paused and muted. Native app launch from @Browser and platform-specific fullscreen behavior still need device verification.

## Platform verification

| Target | Expected path | Evidence |
| --- | --- | --- |
| Windows Chromium | Direct browser playback, optional Chromium extension or relay | @Browser played a public MP4 through Quick Play. The updated extension and provider relay still need live provider tests. |
| macOS Chromium | Direct playback, optional Chromium extension or relay | Physical-device playback and extension test pending. |
| Android phone and tablet | Direct playback or relay | Physical playback and seek tests pending. Qualify a Firefox Android add-on separately. |
| Safari on macOS, iPhone, and iPad | Browser-supported direct playback or relay | Physical tests pending. A Safari extension needs separate packaging, signing, and device tests. |
| Firefox desktop | Direct playback or relay | Browser test and signed add-on qualification pending. |

For each release, test direct MP4, seek/range, an approved HLS playlist and segment, text subtitles, one failure case, and the extension enabled and disabled on browsers that support it. Record browser and OS versions and the exact behavior observed. An unpacked Chromium build is not a Firefox or Safari distribution package.
