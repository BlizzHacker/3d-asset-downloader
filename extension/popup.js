import { scanPageFor3DAssets, detectPlatformName } from './lib/scanner.js';

const $ = (id) => document.getElementById(id);

const PHASE_LABEL = {
  idle: 'idle',
  authenticating: 'signing in',
  'listing-creators': 'listing creators',
  enumerating: 'enumerating models',
  resolving: 'resolving downloads',
  'waiting-for-token': 'waiting for session',
  stopping: 'stopping',
  stopped: 'stopped',
  done: 'complete',
  error: 'error'
};

const ACTIVE_PHASES = new Set([
  'authenticating', 'listing-creators', 'enumerating', 'resolving',
  'waiting-for-token', 'stopping'
]);

const SETTING_KEYS = {
  destination: 'browser',
  downloadFolder: '3DAssetDownloader',
  authMode: 'session',
  meshyApiKey: '',
  includeFollowing: true,
  includeSubscribed: true,
  includeSelf: true,
  includeAnimations: true,
  includeStaticForAnimated: false,
  usernames: '',
  formats: ['glb'],
  bridgeUrl: 'http://localhost:19950',
  activeTabMode: 'scanner'
};

let scannedAssets = [];
let scannedHost = 'web';

function selectedFormats() {
  return [...document.querySelectorAll('.chip input:checked')].map((el) => el.value);
}

function currentAuthMode() {
  return $('authApiKey').checked ? 'apikey' : 'session';
}

function syncAuthModeUI() {
  const isApiKey = currentAuthMode() === 'apikey';
  $('sessionSection').hidden = isApiKey;
  $('apiKeySection').hidden = !isApiKey;
  $('sessionFormatExtras').hidden = isApiKey;
}

function setBanner(el, textEl, tone, message) {
  el.className = `banner banner--${tone}`;
  textEl.textContent = message;
}

function switchTab(mode) {
  const isScanner = mode === 'scanner';
  $('tabScanner').classList.toggle('mode-tab--active', isScanner);
  $('tabScanner').setAttribute('aria-selected', String(isScanner));
  $('tabLibrary').classList.toggle('mode-tab--active', !isScanner);
  $('tabLibrary').setAttribute('aria-selected', String(!isScanner));
  $('viewScanner').hidden = !isScanner;
  $('viewLibrary').hidden = isScanner;
  chrome.storage.local.set({ activeTabMode: mode }).catch(() => {});
}

function renderToken(token) {
  if (!token?.present) {
    return setBanner($('tokenStatus'), $('tokenText'), 'pending',
      'Meshy session not captured — sign in to your paid Meshy tab, then reconnect.');
  }
  if (token.expired) {
    return setBanner($('tokenStatus'), $('tokenText'), 'pending',
      'Session expired — refreshing automatically.');
  }
  const mins = Math.floor(token.secondsLeft / 60);
  const label = token.secondsLeft == null
    ? 'expiry unknown'
    : mins >= 1 ? mins + 'm' : token.secondsLeft + 's';
  setBanner($('tokenStatus'), $('tokenText'), 'ok', `Meshy session captured (${label} left)`);
}

function renderState(state) {
  if (!state) return;

  $('phase').textContent = PHASE_LABEL[state.phase] ?? state.phase;
  $('statModels').textContent = state.models ?? 0;
  $('statResolved').textContent = state.resolved ?? 0;
  $('statClips').textContent = state.clips ?? 0;
  $('statFailed').textContent = state.failed ?? 0;

  if (state.phase === 'error') {
    $('sourceLine').textContent = state.error || 'Run failed';
  } else if (state.currentSource) {
    const enumerating = state.phase === 'enumerating';
    const label = state.authMode === 'apikey'
      ? `Meshy OpenAPI (my tasks)` + (enumerating ? ` · found ${state.enumerated}` : '')
      : `@${state.currentSource} — creator ${state.sourceIndex}/${state.sourceTotal}` +
        (enumerating ? ` · found ${state.enumerated}` : '');
    $('sourceLine').textContent = label;
  } else if (state.phase === 'done') {
    $('sourceLine').textContent = state.authMode === 'apikey'
      ? `Exported ${state.resolved} models via Meshy OpenAPI`
      : `Archived ${state.resolved} models across ${state.sourceTotal} sources`;
  } else if (state.phase === 'idle') {
    $('sourceLine').textContent = 'No run in progress';
  }

  const denom = state.models || 0;
  const pct = denom > 0 ? Math.min(100, Math.round(((state.resolved + state.failed) / denom) * 100)) : 0;
  $('progressBar').style.width = `${pct}%`;

  const active = ACTIVE_PHASES.has(state.phase);
  $('start').disabled = active;
  $('stop').disabled = !active;
}

function renderScannedAssets(result) {
  const list = $('assetList');
  scannedAssets = result?.assets ?? [];
  scannedHost = result?.host || 'web';
  const platform = detectPlatformName(scannedHost);

  if (result?.blocked) {
    list.hidden = true;
    list.innerHTML = '';
    $('downloadScanned').disabled = true;
    $('scanStatus').textContent =
      result.blockedReason ||
      `Preview scanning is disabled on ${platform} to respect download permissions. Use Library Archiver with your paid account or API key.`;
    return;
  }

  if (scannedAssets.length === 0) {
    list.hidden = true;
    list.innerHTML = '';
    $('downloadScanned').disabled = true;
    $('scanStatus').textContent =
      `No direct 3D files found on ${platform}. Open a model preview or trigger a model load, then scan again.`;
    return;
  }

  const realCount = scannedAssets.filter((a) => !a.isLikelyUiAsset).length;
  if (realCount === 0) {
    $('scanStatus').textContent =
      `Only site UI/logo 3D file${scannedAssets.length === 1 ? '' : 's'} detected on ${platform} (unchecked below). Open or click a 3D model on the page to load it, then click Scan again.`;
  } else {
    $('scanStatus').textContent =
      `Found ${realCount} 3D model${realCount === 1 ? '' : 's'} on ${platform}` +
      (scannedAssets.length > realCount ? ` (+${scannedAssets.length - realCount} site UI/logo skipped).` : '.');
  }
  list.hidden = false;
  list.innerHTML = '';

  scannedAssets.forEach((asset, idx) => {
    const row = document.createElement('div');
    row.className = 'asset-row';

    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !asset.isLikelyUiAsset;
    cb.dataset.index = String(idx);
    cb.addEventListener('change', syncDownloadSelectedState);

    const name = document.createElement('span');
    name.className = 'asset-name';
    name.textContent = asset.isLikelyUiAsset ? `${asset.name} (site UI/logo)` : asset.name;
    name.title = asset.url;

    const badge = document.createElement('span');
    badge.className = 'asset-badge';
    badge.textContent = asset.format;

    label.append(cb, name);
    row.append(label, badge);
    list.append(row);
  });

  syncDownloadSelectedState();
}

function selectedScannedAssets() {
  const checked = [...$('assetList').querySelectorAll('input[type="checkbox"]:checked')];
  return checked
    .map((el) => scannedAssets[Number(el.dataset.index)])
    .filter(Boolean);
}

function syncDownloadSelectedState() {
  const count = selectedScannedAssets().length;
  $('downloadScanned').disabled = count === 0;
  $('downloadScanned').textContent = count > 0
    ? `Download selected (${count})`
    : 'Download selected';
}

async function runPageScan() {
  $('scanStatus').textContent = 'Scanning active tab…';
  $('downloadScanned').disabled = true;

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url || !/^https?:\/\//i.test(tab.url)) {
      $('scanStatus').textContent = 'Open a standard http:// or https:// 3D platform tab to scan.';
      return;
    }

    const frameResults = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: scanPageFor3DAssets
    });

    const topResult = frameResults.find((r) => r?.result)?.result;
    const blockedFrame = frameResults.find((r) => r?.result?.blocked)?.result;
    if (blockedFrame) {
      renderScannedAssets(blockedFrame);
      return;
    }

    const deduped = new Map();
    for (const frame of frameResults) {
      for (const asset of frame?.result?.assets ?? []) {
        const key = String(asset.url || '').split('#')[0];
        if (key && !deduped.has(key)) deduped.set(key, asset);
      }
    }
    const mergedAssets = [...deduped.values()].sort(
      (a, b) => Number(Boolean(a.isLikelyUiAsset)) - Number(Boolean(b.isLikelyUiAsset))
    );

    renderScannedAssets({
      host: topResult?.host || new URL(tab.url).hostname,
      title: topResult?.title || tab.title || '',
      url: topResult?.url || tab.url,
      blocked: false,
      assets: mergedAssets
    });
  } catch (err) {
    $('scanStatus').textContent = `Could not scan this page: ${err.message}`;
  }
}

async function refresh() {
  const reply = await chrome.runtime.sendMessage({ type: 'GET_STATE' }).catch(() => null);
  if (!reply) return;
  renderState(reply.state);
  renderToken(reply.token);
}

async function checkDestination() {
  const { destination, downloadFolder, bridgeUrl } = await chrome.storage.local.get({
    destination: SETTING_KEYS.destination,
    downloadFolder: SETTING_KEYS.downloadFolder,
    bridgeUrl: SETTING_KEYS.bridgeUrl
  });

  if (destination !== 'bridge') {
    return setBanner($('bridgeStatus'), $('bridgeText'), 'ok',
      `Saving to Downloads / ${downloadFolder}`);
  }

  const reply = await chrome.runtime
    .sendMessage({ type: 'CHECK_BRIDGE', bridgeUrl })
    .catch(() => null);

  if (reply?.online) {
    const free = reply.info?.freeSpace ? ` · ${reply.info.freeSpace} free` : '';
    setBanner($('bridgeStatus'), $('bridgeText'), 'ok', `Bridge connected${free}`);
  } else {
    setBanner($('bridgeStatus'), $('bridgeText'), 'error',
      'Bridge offline — start it, or switch to browser downloads in Settings');
  }
}

async function restoreSettings() {
  const stored = await chrome.storage.local.get(SETTING_KEYS);
  $('authSession').checked = stored.authMode !== 'apikey';
  $('authApiKey').checked = stored.authMode === 'apikey';
  $('meshyApiKey').value = stored.meshyApiKey || '';
  $('includeFollowing').checked = stored.includeFollowing;
  $('includeSubscribed').checked = stored.includeSubscribed;
  $('includeSelf').checked = stored.includeSelf;
  $('includeAnimations').checked = stored.includeAnimations;
  $('includeStaticForAnimated').checked = stored.includeStaticForAnimated;
  $('usernames').value = stored.usernames;
  for (const input of document.querySelectorAll('.chip input')) {
    input.checked = stored.formats.includes(input.value);
  }
  syncAuthModeUI();
  return stored;
}

function currentOptions() {
  return {
    authMode: currentAuthMode(),
    meshyApiKey: $('meshyApiKey').value.trim(),
    includeFollowing: $('includeFollowing').checked,
    includeSubscribed: $('includeSubscribed').checked,
    includeSelf: $('includeSelf').checked,
    includeAnimations: $('includeAnimations').checked,
    includeStaticForAnimated: $('includeStaticForAnimated').checked,
    formats: selectedFormats(),
    usernames: $('usernames').value.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
  };
}

document.addEventListener('DOMContentLoaded', async () => {
  const stored = await restoreSettings();

  switchTab(stored.activeTabMode === 'library' ? 'library' : 'scanner');

  $('tabScanner').addEventListener('click', () => switchTab('scanner'));
  $('tabLibrary').addEventListener('click', () => switchTab('library'));
  $('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());

  for (const radio of document.querySelectorAll('input[name="authMode"]')) {
    radio.addEventListener('change', () => {
      syncAuthModeUI();
      chrome.storage.local.set({ authMode: currentAuthMode() }).catch(() => {});
    });
  }

  $('verifyApiKey').addEventListener('click', async () => {
    const apiKey = $('meshyApiKey').value.trim();
    if (!apiKey) {
      $('apiKeyStatus').textContent = 'Enter your Meshy API key first.';
      return;
    }
    $('apiKeyStatus').textContent = 'Verifying Meshy API key…';
    const reply = await chrome.runtime
      .sendMessage({ type: 'VERIFY_API_KEY', apiKey })
      .catch((err) => ({ ok: false, error: err.message }));
    if (reply?.ok) {
      await chrome.storage.local.set({ meshyApiKey: apiKey });
      $('apiKeyStatus').textContent = 'Meshy API key verified and saved locally.';
    } else {
      $('apiKeyStatus').textContent = reply?.error ?? 'Could not verify API key.';
    }
  });

  $('scanPage').addEventListener('click', runPageScan);

  $('downloadScanned').addEventListener('click', async () => {
    const assets = selectedScannedAssets();
    if (assets.length === 0) return;

    $('downloadScanned').disabled = true;
    $('scanStatus').textContent = `Downloading ${assets.length} asset${assets.length === 1 ? '' : 's'}…`;

    const reply = await chrome.runtime
      .sendMessage({ type: 'DOWNLOAD_PAGE_ASSETS', assets, host: scannedHost })
      .catch((err) => ({ ok: false, error: err.message }));

    if (reply?.ok) {
      const { delivered = 0, skipped = 0, failed = 0 } = reply.result ?? {};
      $('scanStatus').textContent =
        `Done: ${delivered} saved` +
        (skipped ? `, ${skipped} skipped` : '') +
        (failed ? `, ${failed} failed` : '') + '.';
    } else {
      $('scanStatus').textContent = reply?.error ?? 'Download failed.';
    }
    syncDownloadSelectedState();
  });

  $('primeSession').addEventListener('click', async () => {
    setBanner($('tokenStatus'), $('tokenText'), 'pending', 'Reconnecting to Meshy session…');
    await chrome.runtime.sendMessage({ type: 'PRIME_TOKEN' }).catch(() => null);
    refresh();
  });

  $('preview').addEventListener('click', async () => {
    const list = $('creatorList');
    list.hidden = false;
    list.textContent = 'Loading creator list…';

    const reply = await chrome.runtime
      .sendMessage({ type: 'LIST_CREATORS' })
      .catch(() => null);

    if (!reply?.ok) {
      list.textContent = reply?.error ?? 'Could not load creators.';
      return;
    }

    const rows = [
      ...reply.following.map((u) => ({ ...u, origin: 'following' })),
      ...reply.subscribed.map((u) => ({ ...u, origin: 'subscribed' }))
    ];
    list.innerHTML = '';
    if (rows.length === 0) {
      list.textContent = 'No creators found.';
      return;
    }
    for (const row of rows) {
      const el = document.createElement('div');
      el.className = 'creator-row';
      const name = document.createElement('span');
      name.textContent = `@${row.username}`;
      const origin = document.createElement('span');
      origin.className = 'origin';
      origin.textContent = row.origin;
      el.append(name, origin);
      list.append(el);
    }
  });

  $('start').addEventListener('click', async () => {
    const options = currentOptions();
    if (options.authMode === 'apikey' && !options.meshyApiKey) {
      $('sourceLine').textContent = 'Enter your Meshy API key first.';
      return;
    }
    if (options.formats.length === 0 && (options.authMode === 'apikey' || !options.includeAnimations)) {
      $('sourceLine').textContent = 'Pick at least one format.';
      return;
    }
    await chrome.storage.local.set({
      authMode: options.authMode,
      meshyApiKey: options.meshyApiKey,
      includeFollowing: options.includeFollowing,
      includeSubscribed: options.includeSubscribed,
      includeSelf: options.includeSelf,
      includeAnimations: options.includeAnimations,
      includeStaticForAnimated: options.includeStaticForAnimated,
      formats: options.formats,
      usernames: $('usernames').value
    });
    await chrome.runtime.sendMessage({ type: 'START', options });
    refresh();
  });

  $('stop').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'STOP' });
    refresh();
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'STATE') renderState(message.state);
  });

  await Promise.all([refresh(), checkDestination()]);
  setInterval(refresh, 2000);
  setInterval(checkDestination, 10000);
});
