# 3D Asset Downloader

Bulk-download and archive authorized 3D models (GLB, GLTF, FBX, OBJ, USDZ, STL,
PLY) from **Meshy** (paid accounts & official Meshy OpenAPI), **TripoSR**,
**Tripo3D**, **Hyper3D Rodin**, **Luma**, **Hugging Face 3D Spaces**, and open
3D web platforms — to local storage you control.

Most 3D web platforms force you to click through a save dialog one model and one
format at a time. **3D Asset Downloader** turns authorized bulk downloading into
a single, resumable workflow with two built-in modes:

1. **Open 3D Page Scanner** — Works on open 3D web pages (TripoSR, Tripo3D,
   Hyper3D Rodin, Luma, Hunyuan3D, Poly Pizza, Hugging Face Spaces, and custom
   WebGL / `<model-viewer>` sites). Detects direct 3D assets on the active tab
   and downloads selected files in one click. Paywalled preview players (such as
   Meshy and Sketchfab) are explicitly excluded from preview scraping so login
   and subscription gates are never bypassed.
2. **Library Archiver (Meshy — Paid / Authorized Accounts)** — Bulk-downloading
   connector supporting both:
   - **Paid Meshy Session:** Bulk-downloads models your paid Meshy subscription
     already authorizes (your own models, followed/subscribed creators, or
     explicit links). Every download is authorized server-side by Meshy's signed
     asset-url endpoint first; HTTP 403 stops the run immediately and is never
     bypassed.
   - **Official Meshy API Key:** Bulk-exports your own succeeded Text-to-3D and
     Image-to-3D tasks via Meshy's official OpenAPI (`api.meshy.ai/openapi/v2`).

```
Extension (your browser)                    Destination (your machine)
  ├── Page Scanner (any 3D site)   ──────►  Chrome Downloads folder (default)
  └── Library Archiver (studios)   ──────►  OR optional Local Bridge ──► NAS / external drive
```

## Features

- **Multi-platform 3D support** — Works with TripoSR, Tripo3D, Meshy, Hyper3D
  Rodin, Luma, Sketchfab, Hugging Face 3D Spaces, and general 3D web sites.
- **Broad format support** — GLB, GLTF, FBX, OBJ, USDZ, STL, and PLY.
- **Whole-library archiving** — For supported studio connectors, archives every
  published model for a creator, everyone you follow or subscribe to, and rigged
  animation clips as separate GLB files.
- **Resumable** — Re-running skips files already downloaded and verified.
- **Local only** — Files go directly from the platform CDN to your disk. No
  cloud backend, no account, and no telemetry.

## Where files go

Two destinations, chosen in **Settings**:

| | Browser downloads *(default)* | Local bridge |
| --- | --- | --- |
| Setup | None | Node.js server you run |
| Saves to | Your Downloads folder | Any folder, drive, or network share |
| Works on | Any Chrome device, including Chromebooks | Machines where you can run Node |
| Best for | Most people | Very large archives, NAS, external drives |

Browser mode defaults to `Downloads/3DAssetDownloader/<source>/<format>/` and
skips anything it has already fetched, so re-running only picks up what is new.

## Requirements

- Chrome, Brave, Edge, or another Chromium browser (v116+)
- *(Bridge mode only)* [Node.js](https://nodejs.org) 18 or newer

## Install

1. Open `chrome://extensions`
2. Turn on **Developer mode**
3. **Load unpacked** → select the `extension/` folder

That's it for browser downloads. Open **Settings** (gear icon) to pick a folder
name, destination, and concurrency.

### Optional: the local bridge

Use this when you want files somewhere other than your Downloads folder, or you
are archiving hundreds of gigabytes.

```bash
cd bridge
npm install
cp .env.example .env      # optional; the folder is also settable from Settings
npm start
```

Then in **Settings**, choose **Local bridge**, confirm the URL, and set the
storage folder — the **Apply folder to bridge** button configures the running
server for you. The bridge listens on `127.0.0.1` only.

## Usage

### Page Scanner (TripoSR, Tripo3D, Rodin, Luma, Sketchfab, any 3D site)

1. Open any 3D generator, gallery, or model preview page in Chrome.
2. Click the **3D Asset Downloader** icon and select **Page Scanner**.
3. Click **Scan active tab** to detect GLB, GLTF, FBX, OBJ, USDZ, STL, and PLY
   assets on the page.
4. Select the assets you want and click **Download selected**.

### Library Archiver (Supported studio connector)

1. Sign in to your supported 3D studio account in a browser tab.
2. Open **3D Asset Downloader** and switch to **Library Archiver**.
3. Choose sources (follows, subscriptions, your own models, usernames, or
   profile/model links) and formats (GLB, FBX, OBJ, rigged animations).
4. Click **Start archive**.

Files land under your storage directory, organised per source and format:

```
3DAssetDownloader/
└── <source>/
    ├── glb/
    ├── fbx/
    ├── animated/
    └── _manifest/   records.jsonl  (bridge mode)
```

## Licensing and fair use

**This tool does not grant you rights to any model.** Every 3D asset carries a
license set by its creator or platform. Check and honour each model's license,
credit creators when required, and follow each platform's Terms of Service. Use
this tool only with accounts and assets you legitimately have access to.

## Development

```
extension/
├── manifest.json
├── background.js      orchestration, download sink dispatch, run state
├── lib/scanner.js     universal on-demand 3D page scanner (activeTab)
├── lib/api.js         studio library connector endpoints
├── lib/token.js       in-memory session capture for studio connector
├── lib/sink.js        browser downloads & local bridge delivery sinks
├── content.js         session fallback for supported studio tabs
├── popup.*            main UI (Page Scanner + Library Archiver)
└── options.*          settings
bridge/
└── server.js          local download queue, validation, manifests
```

## License

MIT — see [LICENSE](LICENSE).

---

*3D Asset Downloader is an independent, open-source project and is not
affiliated with, endorsed by, or sponsored by Tripo, Meshy, Hyper3D, Luma,
Sketchfab, Hugging Face, or any other 3D platform. All product names and
trademarks belong to their respective owners.*
