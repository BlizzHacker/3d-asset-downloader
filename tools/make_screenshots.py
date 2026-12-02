#!/usr/bin/env python3
"""Build Chrome Web Store screenshots (1280x800) from the extension's real markup.

Loads the actual popup.html / options.html and popup.css, strips script tags,
injects representative state, and frames each view on a 1280x800 canvas.
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXT = ROOT / "extension"
OUT = Path(__file__).resolve().parent

CSS = (EXT / "popup.css").read_text(encoding="utf-8")


def body_of(html: str) -> str:
    body = re.search(r"<body[^>]*>(.*)</body>", html, re.S).group(1)
    return re.sub(r"<script.*?</script>", "", body, flags=re.S)


def inline_styles(html: str) -> str:
    blocks = re.findall(r"<style>(.*?)</style>", html, re.S)
    return "\n".join(blocks)


popup_raw = body_of((EXT / "popup.html").read_text(encoding="utf-8"))
options_html = (EXT / "options.html").read_text(encoding="utf-8")
options_body = body_of(options_html)
options_extra_css = inline_styles(options_html)

# 1) Universal Page Scanner screenshot (TripoSR / Tripo3D / multi-platform)
scanner_body = popup_raw.replace(
    '<span id="bridgeText">Checking destination…</span>',
    '<span id="bridgeText">Saving to Downloads / 3DAssetDownloader</span>'
).replace(
    'id="bridgeStatus" class="banner banner--pending"',
    'id="bridgeStatus" class="banner banner--ok"'
).replace(
    '<p id="scanStatus" class="hint">Open any 3D generator or model page and click Scan.</p>',
    '<p id="scanStatus" class="hint">Found 4 3D assets on Tripo3D / TripoSR.</p>'
).replace(
    '<div id="assetList" class="asset-list" hidden></div>',
    '''<div id="assetList" class="asset-list">
      <div class="asset-row"><label><input type="checkbox" checked /><span class="asset-name">cyberpunk_drone_v2</span></label><span class="asset-badge">GLB</span></div>
      <div class="asset-row"><label><input type="checkbox" checked /><span class="asset-name">cyberpunk_drone_rigged</span></label><span class="asset-badge">FBX</span></div>
      <div class="asset-row"><label><input type="checkbox" checked /><span class="asset-name">stylized_tower_mesh</span></label><span class="asset-badge">OBJ</span></div>
      <div class="asset-row"><label><input type="checkbox" checked /><span class="asset-name">hero_prop_preview</span></label><span class="asset-badge">USDZ</span></div>
    </div>'''
).replace(
    '<button id="downloadScanned" class="button button--primary" disabled>Download selected</button>',
    '<button id="downloadScanned" class="button button--primary">Download selected (4)</button>'
)

# 2) Library Archiver screenshot
library_body = popup_raw.replace(
    '<span id="bridgeText">Checking destination…</span>',
    '<span id="bridgeText">Bridge connected · 3.9T free</span>'
).replace(
    'id="bridgeStatus" class="banner banner--pending"',
    'id="bridgeStatus" class="banner banner--ok"'
).replace(
    'id="tabScanner" class="mode-tab mode-tab--active" role="tab" aria-selected="true"',
    'id="tabScanner" class="mode-tab" role="tab" aria-selected="false"'
).replace(
    'id="tabLibrary" class="mode-tab" role="tab" aria-selected="false"',
    'id="tabLibrary" class="mode-tab mode-tab--active" role="tab" aria-selected="true"'
).replace(
    '<div id="viewScanner" class="tab-view">',
    '<div id="viewScanner" class="tab-view" hidden>'
).replace(
    '<div id="viewLibrary" class="tab-view" hidden>',
    '<div id="viewLibrary" class="tab-view">'
).replace(
    '<span id="tokenText">Waiting for studio session…</span>',
    '<span id="tokenText">Studio session captured (11m left)</span>'
).replace(
    'id="tokenStatus" class="banner banner--pending"',
    'id="tokenStatus" class="banner banner--ok"'
).replace(
    '<span id="phase" class="phase">idle</span>',
    '<span id="phase" class="phase">resolving downloads</span>'
).replace(
    '<p id="sourceLine" class="source-line">No run in progress</p>',
    '<p id="sourceLine" class="source-line">@studio_creator — creator 1/3 · 420 models</p>'
).replace(
    '<div id="progressBar" class="progress-bar"></div>',
    '<div id="progressBar" class="progress-bar" style="width:82%"></div>'
).replace(
    '<button id="stop" class="button button--danger" disabled>',
    '<button id="stop" class="button button--danger">'
).replace(
    '<button id="start" class="button button--primary">',
    '<button id="start" class="button button--primary" disabled>'
).replace(
    '<label class="chip"><input type="checkbox" value="fbx" /><span>FBX</span></label>',
    '<label class="chip"><input type="checkbox" value="fbx" checked /><span>FBX</span></label>'
)
for el_id, value in (("statModels", "420"), ("statResolved", "344"),
                     ("statClips", "48"), ("statFailed", "0")):
    library_body = re.sub(rf'(id="{el_id}" class="stat-value">)0(<)', rf'\g<1>{value}\2', library_body)

# 3) Options screenshot
options_body = options_body.replace(
    '<input type="text" id="downloadFolder" placeholder="3DAssetDownloader" />',
    '<input type="text" id="downloadFolder" value="3DAssetDownloader" />'
).replace(
    '<input type="radio" name="destination" id="destBrowser" value="browser" />',
    '<input type="radio" name="destination" id="destBrowser" value="browser" checked />'
).replace(
    '<div class="sub" id="bridgeOptions">',
    '<div class="sub" id="bridgeOptions" hidden>'
).replace(
    '<input type="number" id="resolveConcurrency" min="1" max="16" />',
    '<input type="number" id="resolveConcurrency" min="1" max="16" value="6" />'
).replace(
    '<input type="number" id="bridgeWorkers" min="1" max="16" />',
    '<input type="number" id="bridgeWorkers" min="1" max="16" value="4" />'
)

FRAME = """<!DOCTYPE html><html><head><meta charset="utf-8"><style>
{css}
{extra}
html,body{{width:1280px;height:800px;margin:0;padding:0;overflow:hidden;
  background:radial-gradient(1200px 600px at 50% -10%, #17233a 0%, #0b0d12 60%);}}
.stage{{width:1280px;height:800px;display:flex;align-items:center;
  justify-content:center;gap:56px;padding:0 64px;box-sizing:border-box;}}
.copy{{max-width:440px;}}
.copy h2{{font:650 34px/1.2 system-ui,'Segoe UI',sans-serif;color:#e8ecf4;
  letter-spacing:-0.02em;margin-bottom:14px;}}
.copy h2 em{{color:#38bdf8;font-style:normal;}}
.copy p{{font:400 16px/1.6 system-ui,'Segoe UI',sans-serif;color:#8a94a8;margin-bottom:10px;}}
.copy ul{{margin:18px 0 0 0;padding:0;list-style:none;}}
.copy li{{font:400 15px/1.5 system-ui,'Segoe UI',sans-serif;color:#c8cfdc;
  margin-bottom:9px;padding-left:24px;position:relative;}}
.copy li:before{{content:'';position:absolute;left:0;top:7px;width:8px;height:8px;
  border-radius:2px;background:linear-gradient(135deg,#38bdf8,#818cf8);}}
.device{{border-radius:14px;overflow:hidden;flex:none;
  box-shadow:0 30px 70px rgba(0,0,0,.6),0 0 0 1px #262d3d;
  zoom:{zoom};}}
.device>body,.panelwrap{{margin:0;}}
.panelwrap{{width:{w}px;background:#0b0d12;padding:14px;box-sizing:border-box;}}
</style></head><body><div class="stage">
<div class="copy">{copy}</div>
<div class="device"><div class="panelwrap">{content}</div></div>
</div></body></html>"""

SCANNER_COPY = """
<h2>Download 3D assets from <em>any</em> web platform</h2>
<p>Scan TripoSR, Tripo3D, Meshy, Rodin, Luma, Sketchfab, and Hugging Face 3D
Spaces in one click — no DevTools hunting.</p>
<ul>
  <li>Detects GLB, GLTF, FBX, OBJ, USDZ, STL &amp; PLY</li>
  <li>Select individual meshes or download all at once</li>
  <li>Runs locally on demand — zero cloud upload</li>
  <li>Organises files cleanly by site and format</li>
</ul>"""

LIBRARY_COPY = """
<h2>Bulk-archive 3D libraries <em>in one click</em></h2>
<p>Whole catalogues, creators you follow, and rigged animation clips — without
clicking through a save dialog for every model.</p>
<ul>
  <li>Full creator libraries, not just the first page</li>
  <li>Rigged animations saved as separate GLB clips</li>
  <li>GLB, FBX and OBJ in any combination</li>
  <li>Resumes cleanly where it left off</li>
</ul>"""

OPTIONS_COPY = """
<h2>Saves where <em>you</em> want it</h2>
<p>Downloads straight to your browser's own folder — no server, no setup,
works on any Chrome device.</p>
<ul>
  <li>Zero-setup browser downloads by default</li>
  <li>Optional local bridge for external drives &amp; NAS</li>
  <li>Files organised by source and format</li>
  <li>100% local — nothing leaves your machine</li>
</ul>"""

(OUT / "shot-scanner.html").write_text(
    FRAME.format(css=CSS, extra="", w=400, zoom="0.88", copy=SCANNER_COPY, content=scanner_body),
    encoding="utf-8",
)
(OUT / "shot-popup.html").write_text(
    FRAME.format(css=CSS, extra="", w=400, zoom="0.72", copy=LIBRARY_COPY, content=library_body),
    encoding="utf-8",
)
(OUT / "shot-options.html").write_text(
    FRAME.format(css=CSS, extra=options_extra_css, w=560, zoom="0.72", copy=OPTIONS_COPY, content=options_body),
    encoding="utf-8",
)
print("wrote shot-scanner.html, shot-popup.html, and shot-options.html")
