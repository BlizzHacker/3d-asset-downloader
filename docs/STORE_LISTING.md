# Chrome Web Store Listing — 3D Asset Downloader

Copy for the Chrome Web Store Developer Dashboard (new non-infringing package).

---

## Name

3D Asset Downloader

## Short description (132 char max)

Bulk-download authorized 3D models (GLB, FBX, OBJ, USDZ, STL) for paid Meshy accounts, Meshy API, and open 3D web platforms.

## Category

Developer Tools

## Detailed description

Downloading 3D models from web-based AI generators and model galleries one file
at a time through repeated save dialogs slows down every 3D workflow.

3D Asset Downloader is an independent, local-first Chrome extension that helps
authorized users organize and bulk-download 3D assets directly to their computer.
It does NOT bypass paywalls, login gates, or subscription restrictions.

TWO WAYS TO DOWNLOAD

1. Open 3D Page Scanner
• Scans the active tab on demand to find downloadable 3D model files (such as
  GLB, FBX, and OBJ) on open 3D web pages (TripoSR, Hugging Face Spaces,
  modelviewer.dev, Poly Pizza, and self-hosted WebGL pages).
• Paywalled preview players (such as Meshy and Sketchfab) are explicitly
  excluded from preview scraping to respect platform download permissions.

2. Meshy Library Archiver (For Paid Meshy Subscribers & API Users)
• Paid Meshy subscribers are entitled to download community showcase models and
  their own assets, but Meshy's web UI only allows downloading one file at a
  time. Library Archiver batches those authorized downloads cleanly.
• Supports both Official Meshy OpenAPI (using your own Meshy API key to export
  your own tasks) and Paid Meshy Session mode (for your own models, followed/
  subscribed creators, and links your paid account is authorized to download).
• Server-side authorization is always enforced: if Meshy's server returns
  HTTP 403 (free/unpaid account or restricted asset), the extension immediately
  stops and never bypasses the restriction.
• Resumes cleanly on repeat runs by skipping files already downloaded.

LOCAL-FIRST AND PRIVATE

• Zero setup required: saves directly to your browser's Downloads folder,
  organized by source and format.
• Optional open-source local bridge (Node.js) for archiving directly to an
  external drive or network share.
• No cloud server, no account, and no telemetry. Files transfer directly from
  the source website to your device.

IMPORTANT

This tool does not grant you rights to any 3D model. Always respect creators'
rights, check each model's license, and follow each website's Terms of Service.
Use this extension only with accounts and assets you legitimately have access
to.

Open source (MIT): https://github.com/BlizzHacker/3d-asset-downloader
3D Asset Downloader is an independent tool and is not affiliated with, endorsed
by, or sponsored by any third-party 3D platform. All trademarks belong to their
respective owners.

---

## Privacy practices tab

**Single purpose**

Detect and bulk-download user-selected 3D model files (GLB, GLTF, FBX, OBJ,
USDZ, STL, PLY) from 3D web platforms to local storage controlled by the user.

**Permission justifications**

| Permission | Justification |
| --- | --- |
| `activeTab` | Grants temporary access to the active tab only when the user clicks "Scan active tab" in Page Scanner mode, avoiding broad host permissions. |
| `scripting` | Injects the on-demand 3D asset scanner into the active tab when the user clicks "Scan active tab" to find GLB/GLTF/FBX/OBJ/USDZ/STL/PLY URLs. |
| `downloads` | Saves user-selected 3D model files to the user's Downloads folder. Only URLs explicitly chosen by the user are downloaded. |
| `storage` | Stores user preferences (destination, folder name, formats) and a local skip-list so repeat runs skip already-downloaded files. |
| `tabs` | Identifies the active tab for Page Scanner and locates/refreshes a signed-in studio tab during long Library Archiver runs. |
| `alarms` | Schedules periodic session refresh during long Library Archiver runs so multi-hour archives do not stall. |
| `webRequest` | Read-only observation of the Authorization header on supported studio API requests in Library Archiver mode so users do not have to copy tokens manually. Requests are never modified, redirected, or blocked. |
| Host: `*.meshy.ai` | Required for the optional Library Archiver bulk connector when archiving a user's accessible models and follows. |
| Host: `localhost` / `127.0.0.1` | Communicates with the optional local bridge server the user runs on their own machine for custom folders or NAS storage. |

**Remote code:** No. All logic ships in the extension package; no remote code is
fetched or evaluated at runtime.

**Data usage disclosures**

- Personally identifiable information: **not collected**
- Authentication information: **not collected** — session tokens (when used in
  Library Archiver mode) stay in service-worker memory only and are never sent
  to the developer or any third party
- Location, health, financial, personal communications, web history, user
  activity: **not collected**
- Website content: **not collected** — Page Scanner runs locally on demand and
  only displays detected 3D model URLs in the popup for the user to download
- Data is not sold, not transferred to third parties, and not used for anything
  beyond the single purpose above

Privacy policy URL:
https://github.com/BlizzHacker/3d-asset-downloader/blob/main/docs/PRIVACY.md

---

## Assets checklist

- [x] Icon 128×128 — `extension/icons/icon128.png`
- [x] Small promo tile 440×280 — `docs/promo-440x280.png`
- [x] Screenshot 1 (1280×800) — `docs/screenshots/screenshot-scanner.png`
- [x] Screenshot 2 (1280×800) — `docs/screenshots/screenshot-popup.png`
- [x] Screenshot 3 (1280×800) — `docs/screenshots/screenshot-options.png`

## Review notes

Suggested note for the "testing instructions" field:

> Two modes can be tested with zero extra software:
> 1. Page Scanner (no account needed): Open any web page displaying a 3D model
>    (for example, a public TripoSR Hugging Face Space, modelviewer.dev, or any
>    page loading a .glb/.obj file), click the extension icon, click "Scan
>    active tab", and click "Download selected". Files save to
>    Downloads/3DAssetDownloader/<hostname>/<format>/.
> 2. Library Archiver: Sign in to a supported 3D studio account, switch to the
>    "Library Archiver" tab, choose sources/formats, and click "Start archive".
>
> The optional "Local bridge" destination is a local Node.js server from the
> open-source repository for archiving to external drives or NAS and is not
> needed to review the extension.
> Source: https://github.com/BlizzHacker/3d-asset-downloader
