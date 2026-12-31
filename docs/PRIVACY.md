# Privacy Policy — 3D Asset Downloader

_Last updated: 31 December 2026_

3D Asset Downloader is a local-only browser extension. It has no backend server,
no analytics, no telemetry, and no user account system. The developer cannot see
anything you scan, configure, or download.

## What the extension accesses

**Active tab 3D asset URLs (Open 3D Page Scanner mode).** When you click **Scan
active tab**, the extension uses Chrome's `activeTab` and `scripting`
permissions to inspect the currently open tab for direct 3D model URLs (`.glb`,
`.gltf`, `.fbx`, `.obj`, `.usdz`, `.stl`, `.ply`). Paywalled preview hosts (such
as `meshy.ai` and `sketchfab.com`) are explicitly excluded from preview scraping.
Nothing is sent off your device; URLs are shown only in the popup so you can
choose which files to download.

**Your Meshy API key or studio session (Library Archiver mode).**
- **Official Meshy API Key mode:** Your optional Meshy API key (`msy_...`) is
  stored locally in `chrome.storage.local` on your device and sent only to
  `https://api.meshy.ai/openapi/...` to list and export your own succeeded tasks.
- **Paid Meshy Session mode:** The extension reads the `Authorization` header
  from requests the Meshy web app already sends to `api.meshy.ai` so paid users
  do not have to copy tokens manually. It is held in service-worker memory only,
  never written to disk, never synced, and discarded when the browser closes.
  Meshy's server-side authorization is always enforced (HTTP 403 stops the run
  immediately).

**Your settings.** Your chosen destination (browser downloads or local bridge),
folder name, formats, and concurrency values are stored locally in
`chrome.storage.local` on your device.

## What is transmitted, and where

| Destination | Data | Why |
| --- | --- | --- |
| Source 3D platform CDN | Standard download requests for URLs you select | Save the 3D model files to your machine |
| Supported studio API (`api.meshy.ai`) | Your existing session token (Library Archiver mode only) | List your accessible models/follows and sign download URLs |
| `localhost` / `127.0.0.1` (optional local bridge) | Model metadata and download URLs | Write files to a custom folder, external drive, or NAS you control |

There are no other network destinations. No data is collected, sold, or
transferred to the developer or to any third party.

## What is stored on your device

- Downloaded 3D model files, in your Downloads folder or configured bridge
  directory.
- A bounded local skip-list in `chrome.storage.local` so re-runs skip already
  downloaded files.
- Your extension settings.

Uninstalling the extension immediately clears all extension storage.

## Permissions and why they exist

| Permission | Purpose |
| --- | --- |
| `activeTab` + `scripting` | Inspect the active tab only when you click **Scan active tab** to find downloadable 3D model files on TripoSR, Tripo3D, Rodin, Luma, Sketchfab, Meshy, and other 3D web sites. |
| `downloads` | Save selected 3D model files to your Downloads folder. Only files you explicitly choose are downloaded. |
| `storage` | Remember your settings and which files were already downloaded so repeat runs skip them. |
| `webRequest` + `api.meshy.ai` host access | Read-only observation of the session token in Library Archiver mode. Requests are never modified or blocked. |
| `www.meshy.ai` / `assets.meshy.ai` host access | Session refresh and model file downloads in Library Archiver mode. |
| `tabs` | Locate or refresh a supported studio tab during long Library Archiver runs, and identify the active tab for Page Scanner. |
| `alarms` | Schedule periodic session refresh during long Library Archiver runs. |
| `localhost` / `127.0.0.1` host access | Communicate with the optional local bridge server running on your own machine. |

## Content licensing

This tool does not grant rights to any 3D model it downloads. You are
responsible for respecting each model's license, creators' rights, and each
platform's Terms of Service.

## Contact

Questions or concerns: open an issue at
https://github.com/BlizzHacker/3d-asset-downloader.
