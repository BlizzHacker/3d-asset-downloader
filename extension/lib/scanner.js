/**
 * Universal 3D page asset scanner.
 *
 * Runs on demand in the active tab via chrome.scripting.executeScript (using
 * activeTab permission — no broad host permissions required). Discovers
 * downloadable 3D assets (.glb, .gltf, .fbx, .obj, .usdz, .stl, .ply) across
 * TripoSR / Tripo3D, Hugging Face Spaces, Hyper3D Rodin, Luma, Sketchfab,
 * Meshy, Poly Pizza, and general 3D web pages.
 */

/**
 * Executed inside the active tab's isolated world. Must be self-contained
 * because chrome.scripting.executeScript serializes the function body.
 */
export function scanPageFor3DAssets() {
  const EXT_RE = /\.(glb|gltf|fbx|obj|usdz|stl|ply)(?:$|[?#])/i;
  const URL_IN_TEXT_RE = /https?:\/\/[^\s"'<>\\)]+\.(?:glb|gltf|fbx|obj|usdz|stl|ply)(?:\?[^\s"'<>\\)]*)?/gi;

  const found = new Map();

  function inferFormat(url) {
    try {
      const pathname = new URL(url, location.href).pathname;
      const m = pathname.match(/\.([a-z0-9]+)$/i);
      return m ? m[1].toLowerCase() : 'glb';
    } catch {
      const m = String(url).match(EXT_RE);
      return m ? m[1].toLowerCase() : 'glb';
    }
  }

  function inferName(url, fallback) {
    if (fallback && fallback.trim().length > 1) return fallback.trim().slice(0, 80);
    try {
      const pathname = new URL(url, location.href).pathname;
      const base = decodeURIComponent(pathname.split('/').pop() || '');
      const clean = base.replace(/\.[a-z0-9]+$/i, '').trim();
      if (clean && clean.length > 1) return clean.slice(0, 80);
    } catch {
      /* ignore */
    }
    return (document.title || location.hostname || 'model').trim().slice(0, 60);
  }

  function addUrl(rawUrl, label, source) {
    if (!rawUrl || typeof rawUrl !== 'string') return;
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('javascript:')) return;
    if (trimmed.startsWith('blob:')) return; // blob URLs cannot be fetched by chrome.downloads

    let absolute;
    try {
      absolute = new URL(trimmed, location.href).href;
    } catch {
      return;
    }
    if (!/^https?:\/\//i.test(absolute)) return;
    if (!EXT_RE.test(absolute)) return;

    const dedupeKey = absolute.split('#')[0];
    if (found.has(dedupeKey)) return;

    const format = inferFormat(absolute);
    const name = inferName(absolute, label);
    found.set(dedupeKey, {
      id: `page_${found.size + 1}`,
      url: absolute,
      name,
      format,
      kind: 'model',
      source,
      host: location.hostname
    });
  }

  // 1. <model-viewer> and standard media/link elements
  for (const el of document.querySelectorAll('model-viewer[src], a[href], source[src], [data-model-url], [data-glb], [data-src]')) {
    const label = el.getAttribute('alt') || el.getAttribute('download') || el.getAttribute('title') || el.textContent?.trim();
    for (const attr of ['src', 'href', 'ios-src', 'data-model-url', 'data-glb', 'data-src']) {
      const val = el.getAttribute(attr);
      if (val) addUrl(val, label, 'dom');
    }
  }

  // 2. Network-loaded 3D resources via PerformanceResourceTiming (catches Three.js / WebGL / Gradio / TripoSR / Tripo3D loads)
  try {
    for (const entry of performance.getEntriesByType('resource')) {
      if (entry?.name && EXT_RE.test(entry.name)) {
        addUrl(entry.name, '', 'network');
      }
    }
  } catch {
    /* restricted timing API */
  }

  // 3. Embedded JSON payloads (Next.js __NEXT_DATA__, Gradio config, inline state scripts)
  for (const script of document.querySelectorAll('script[type="application/json"], script#__NEXT_DATA__, script:not([src])')) {
    const text = script.textContent;
    if (!text || text.length > 2_000_000) continue;
    let match;
    URL_IN_TEXT_RE.lastIndex = 0;
    while ((match = URL_IN_TEXT_RE.exec(text)) !== null) {
      addUrl(match[0], '', 'state');
      if (found.size >= 200) break;
    }
    if (found.size >= 200) break;
  }

  return {
    host: location.hostname,
    title: document.title || location.hostname,
    url: location.href,
    assets: [...found.values()]
  };
}

/**
 * Detect a friendly platform label from the active tab's hostname.
 */
export function detectPlatformName(hostname) {
  const host = String(hostname || '').toLowerCase();
  if (host.includes('tripo3d.ai') || host.includes('triposr')) return 'Tripo3D / TripoSR';
  if (host.includes('hf.space') || host.includes('huggingface.co')) return 'Hugging Face (TripoSR / 3D Space)';
  if (host.includes('meshy.ai')) return 'Meshy';
  if (host.includes('hyper3d.ai') || host.includes('deemos.com')) return 'Hyper3D Rodin';
  if (host.includes('lumalabs.ai')) return 'Luma AI';
  if (host.includes('sketchfab.com')) return 'Sketchfab';
  if (host.includes('poly.pizza')) return 'Poly Pizza';
  if (host.includes('hunyuan')) return 'Hunyuan3D';
  return host || 'Web Page';
}
