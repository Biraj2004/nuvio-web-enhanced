# Nuvio CORS Unlocker

Version 1.1.2 is an optional direct-playback companion for Chromium browsers. Nuvio Web also offers direct playback and a configured same-origin relay without this extension.

## Install or update on Chromium

1. Open the browser’s Extensions page, then enable Developer mode.
2. Select **Load unpacked** and choose this directory, or extract the versioned ZIP and load the extracted directory that contains `manifest.json`. Reload an existing unpacked copy after updating its files.
3. Open Nuvio and test the same authorized media URL with the extension enabled and disabled. A browser can request site access for the Nuvio and media hosts.

The bundled rules recognize Nuvio's default deployment and `localhost` or `127.0.0.1`. For a self-hosted deployment, add its hostname to the initiator list and its URL pattern to `host_permissions`. Review the modified permissions before loading the new build.

## What the permissions cover

Rules apply to GET and HEAD media or fetch requests initiated by Nuvio. They cover media and subtitle extensions on supported TorBox and Real-Debrid hosts, extensionless paths on known TorBox CDN domains, and exact TorBox playback-ticket routes. They expose byte-range headers used for seeking. For other provider paths, see the [configured media relay](../docs/PLAYBACK_COMPATIBILITY.md#configure-the-relay).

Windows and macOS Chromium use this unpacked build. Firefox desktop and Android need separate qualification and signing. Safari on macOS, iPhone, and iPad needs a separately packaged extension. Mobile users can use Nuvio Web without installing a browser extension. See [playback compatibility](../docs/PLAYBACK_COMPATIBILITY.md) for verification status.

## When a cached source is still downloading

A 4K stream can be labeled cached and still return a short status video while the provider prepares the file. Nuvio checks for this response on Torrentio resolver links and offers **Switch stream** or **Retry source**. Switch to another source for immediate playback, or retry after the provider finishes preparing the file. The extension adjusts transport headers. File availability is determined by the provider.

## Build the ZIP

From the repository root in PowerShell, including PowerShell on macOS or Linux:

```powershell
$version = (Get-Content NuvioCorsExtension/manifest.json -Raw | ConvertFrom-Json).version
New-Item -ItemType Directory -Force releases | Out-Null
Compress-Archive -Path NuvioCorsExtension/manifest.json,NuvioCorsExtension/rules.json,NuvioCorsExtension/icons -DestinationPath "releases/nuvio-cors-extension-v$version.zip"
```

The ZIP root contains `manifest.json`, `rules.json`, and `icons/`. Run `npm test` from the repository root to check the manifest's rule and icon files. Keep generated ZIPs in `releases/`.
