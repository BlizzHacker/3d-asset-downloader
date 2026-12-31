/**
 * Universal 3D page asset scanner.
 *
 * Runs on demand in the active tab (including child iframes via allFrames: true)
 * via chrome.scripting.executeScript (using activeTab permission — no broad
 * host permissions required). Discovers downloadable 3D assets (.glb, .gltf,
 * .fbx, .obj, .usdz, .stl, .ply) on open 3D web pages (TripoSR, Tripo3D,
 * Hugging Face Spaces, Poly Pizza, modelviewer.dev, and self-hosted WebGL pages).
 *
 * Paywalled / preview-gated platforms (such as Meshy and Sketchfab) are
 * explicitly excluded from preview scraping so the scanner can never bypass
 * login or download restrictions. Meshy users should use the authenticated
 * "Library Archiver" tab with their paid Meshy account or API key.
 */

export const PAYWALLED_PREVIEW_HOSTS = ['meshy.ai', 'sketchfab.com'];

export function isPaywalledPreviewHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return PAYWALLED_PREVIEW_HOSTS.some(
    (domain) => host === domain || host.endsWith(`.${domain}`)
  );
}

/**
 * Executed inside each frame of the active tab's isolated world. Must be
 * self-contained because chrome.scripting.executeScript serializes the body.
 */
export function scanPageFor3DAssets() {
  const BLOCKED_PREVIEW_HOSTS = ['meshy.ai', 'sketchfab.com'];
  const currentHost = String(location.hostname || '').toLowerCase();
  const isBlocked = BLOCKED_PREVIEW_HOSTS.some(
    (domain) => currentHost === domain || currentHost.endsWith(`.${domain}`)
  );

  if (isBlocked) {
    return {
      host: location.hostname,
      title: document.title || location.hostname,
      url: location.href,
      blocked: true,
      blockedReason:
        'Preview scanning is disabled on this site to respect download permissions. For Meshy, use the "Library Archiver" tab with your paid Meshy account or API key.',
      assets: []
    };
  }

  // Matches direct file extensions in the pathname OR in signed-URL query params
  // (e.g. response-content-disposition=attachment;filename=model.glb).
  const EXT_PATH_RE = /\.(glb|gltf|fbx|obj|usdz|stl|ply)(?:$|[?#])/i;
  const EXT_QUERY_RE = /(?:filename(?:%2A|\*)?(?:=|%3D)|file(?:=|%3D)|format(?:=|%3D))[^&#\s"']*?\.(glb|gltf|fbx|obj|usdz|stl|ply)(?:$|[^a-z0-9])/i;
  const URL_IN_TEXT_RE = /https?:\/\/[^\s"'<>\\)]+\.(?:glb|gltf|fbx|obj|usdz|stl|ply)(?:\?[^\s"'<>\\)]*)?/gi;
  const UI_ASSET_RE = /(?:^|[-_/])(logo|brand|icon|favicon|splash|loader|loading|spinner|banner|hero|watermark|placeholder|mascot|demo[-_]?logo)(?:[-_/.]|$)/i;

  // Heavy SPAs (like Tripo3D) can fill Chrome's default 250-entry resource
  // timing buffer during page boot before the user opens a 3D model. Raise the
  // buffer cap and attach a persistent PerformanceObserver for subsequent scans.
  try {
    if (typeof performance?.setResourceTimingBufferSize === 'function') {
      performance.setResourceTimingBufferSize(2000);
    }
    if (!window.__assetDownloader3dResources) {
      window.__assetDownloader3dResources = new Set();
      if (typeof PerformanceObserver === 'function') {
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (entry?.name) window.__assetDownloader3dResources.add(entry.name);
          }
        });
        observer.observe({ type: 'resource', buffered: true });
      }
    }
  } catch {
    /* restricted timing API */
  }

  const found = new Map();

  function matches3DUrl(url) {
    if (EXT_PATH_RE.test(url)) return true;
    try {
      const decoded = decodeURIComponent(url);
      if (EXT_PATH_RE.test(decoded) || EXT_QUERY_RE.test(url) || EXT_QUERY_RE.test(decoded)) {
        return true;
      }
    } catch {
      if (EXT_QUERY_RE.test(url)) return true;
    }
    return false;
  }

  function inferFormat(url) {
    try {
      const parsed = new URL(url, location.href);
      const pathMatch = parsed.pathname.match(/\.(glb|gltf|fbx|obj|usdz|stl|ply)$/i);
      if (pathMatch) return pathMatch[1].toLowerCase();
      const decoded = decodeURIComponent(parsed.href);
      const qMatch = decoded.match(EXT_QUERY_RE) || decoded.match(EXT_PATH_RE);
      if (qMatch) return qMatch[1].toLowerCase();
    } catch {
      const m = String(url).match(EXT_PATH_RE) || String(url).match(EXT_QUERY_RE);
      if (m) return m[1].toLowerCase();
    }
    return 'glb';
  }

  function inferName(url, fallback) {
    if (fallback && fallback.trim().length > 1) return fallback.trim().slice(0, 80);
    try {
      const parsed = new URL(url, location.href);
      // Check signed-URL filename query param first if present
      const decodedSearch = decodeURIComponent(parsed.search || '');
      const dispMatch = decodedSearch.match(/filename\*?=(?:UTF-8'')?["']?([^;"'&]+)["']?/i);
      if (dispMatch?.[1]) {
        const cleanDisp = dispMatch[1].replace(/\.[a-z0-9]+$/i, '').trim();
        if (cleanDisp.length > 1) return cleanDisp.slice(0, 80);
      }
      const base = decodeURIComponent(parsed.pathname.split('/').pop() || '');
      const clean = base.replace(/\.[a-z0-9]+$/i, '').trim();
      if (clean && clean.length > 1) return clean.slice(0, 80);
    } catch {
      /* ignore */
    }
    return (document.title || location.hostname || 'model').trim().slice(0, 60);
  }

  function isLikelyUiAsset(url, name) {
    try {
      const pathname = new URL(url, location.href).pathname;
      if (UI_ASSET_RE.test(pathname) || UI_ASSET_RE.test(name)) return true;
    } catch {
      if (UI_ASSET_RE.test(url) || UI_ASSET_RE.test(name)) return true;
    }
    return false;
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
    if (!matches3DUrl(absolute)) return;

    // Never return preview asset URLs hosted on paywalled platforms.
    try {
      const assetHost = new URL(absolute).hostname.toLowerCase();
      if (
        BLOCKED_PREVIEW_HOSTS.some(
          (domain) => assetHost === domain || assetHost.endsWith(`.${domain}`)
        )
      ) {
        return;
      }
    } catch {
      return;
    }

    const dedupeKey = absolute.split('#')[0];
    if (found.has(dedupeKey)) return;

    const format = inferFormat(absolute);
    const name = inferName(absolute, label);
    const uiAsset = isLikelyUiAsset(absolute, name);
    found.set(dedupeKey, {
      id: `page_${found.size + 1}`,
      url: absolute,
      name,
      format,
      kind: 'model',
      source,
      host: location.hostname,
      isLikelyUiAsset: uiAsset
    });
  }

  // 1. Network-loaded 3D resources in reverse order (most recently loaded model first)
  try {
    const perfEntries = performance.getEntriesByType('resource').map((e) => e?.name).filter(Boolean);
    const observed = window.__assetDownloader3dResources
      ? [...window.__assetDownloader3dResources]
      : [];
    const combined = [...perfEntries, ...observed];
    for (let i = combined.length - 1; i >= 0; i--) {
      if (matches3DUrl(combined[i])) {
        addUrl(combined[i], '', 'network');
      }
    }
  } catch {
    /* restricted timing API */
  }

  // 2. <model-viewer> and standard media/link elements
  for (const el of document.querySelectorAll('model-viewer[src], a[href], source[src], [data-model-url], [data-glb], [data-src]')) {
    const label = el.getAttribute('alt') || el.getAttribute('download') || el.getAttribute('title') || el.textContent?.trim();
    for (const attr of ['src', 'href', 'ios-src', 'data-model-url', 'data-glb', 'data-src']) {
      const val = el.getAttribute(attr);
      if (val) addUrl(val, label, 'dom');
    }
  }

  // 3. Embedded JSON payloads (Gradio config, Next.js state, inline scripts)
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

  // Sort real 3D models ahead of decorative site UI/logo meshes.
  const assets = [...found.values()].sort(
    (a, b) => Number(Boolean(a.isLikelyUiAsset)) - Number(Boolean(b.isLikelyUiAsset))
  );

  return {
    host: location.hostname,
    title: document.title || location.hostname,
    url: location.href,
    blocked: false,
    assets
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
