/**
 * 3D Asset Downloader — background orchestrator.
 *
 * Supports two compliant workflows:
 *   1. Universal Page Scanner: downloads detected 3D assets (GLB, GLTF, FBX,
 *      OBJ, USDZ, STL, PLY) from open 3D web pages (TripoSR, Tripo3D, Rodin,
 *      Luma, Hugging Face Spaces, Poly Pizza, etc.). Paywalled preview hosts
 *      (Meshy, Sketchfab) are explicitly excluded from preview scraping so
 *      login/subscription gates can never be bypassed.
 *   2. Library Archiver (Meshy — Paid / Authorized Accounts):
 *        - Official Meshy OpenAPI mode: bulk-exports the user's own succeeded
 *          tasks using their own Meshy API key.
 *        - Paid Account Session mode: bulk-downloads models the signed-in paid
 *          user is authorized to download (own models, followed/subscribed
 *          creators, or explicit links). Every model is authorized server-side
 *          via Meshy's signed asset-url endpoint first; HTTP 403 stops the run
 *          and is never bypassed.
 */

import {
  API,
  getMe,
  listAuthorizedAnimationClips,
  listFollowing,
  listOpenApiTasks,
  listShowcases,
  listSubscribed,
  resolveUserId,
  signAssetUrl,
  sleep,
  verifyOpenApiKey
} from './lib/api.js';
import { isPaywalledPreviewHost } from './lib/scanner.js';
import * as tokenStore from './lib/token.js';
import { createSink } from './lib/sink.js';

const DEFAULTS = {
  destination: 'browser',
  downloadFolder: '3DAssetDownloader',
  bridgeUrl: 'http://localhost:19950',
  authMode: 'session',
  meshyApiKey: '',
  formats: ['glb'],
  includeAnimations: true,
  includeStaticForAnimated: false,
  resolveConcurrency: 6,
  bridgeWorkers: 4,
  batchSize: 100
};

const ALARM_KEEP_TOKEN_FRESH = 'asset-downloader-token-refresh';
const ALARM_POLL_COMMAND = 'asset-downloader-command-poll';

let job = null;
let aborter = null;

// ---------------------------------------------------------------- run state

function blankState() {
  return {
    phase: 'idle',
    authMode: 'session',
    sources: [],
    currentSource: null,
    sourceIndex: 0,
    sourceTotal: 0,
    enumerated: 0,
    models: 0,
    resolved: 0,
    failed: 0,
    clips: 0,
    delivered: 0,
    error: '',
    startedAt: 0,
    finishedAt: 0
  };
}

let state = blankState();
let lastMirror = 0;

function patch(changes) {
  state = { ...state, ...changes };
  chrome.storage.local.set({ runState: state }).catch(() => {});
  chrome.runtime.sendMessage({ type: 'STATE', state }).catch(() => {});

  const terminal = ['done', 'error', 'stopped'].includes(state.phase);
  const now = Date.now();
  if (terminal || now - lastMirror > 3000) {
    lastMirror = now;
    bridge('/api/state', { method: 'POST', body: { ...state, token: tokenStore.status() } })
      .catch(() => {});
  }
}

async function settings() {
  const stored = await chrome.storage.local.get(DEFAULTS);
  return { ...DEFAULTS, ...stored };
}

// ------------------------------------------------------------------ bridge

async function bridge(path, { method = 'GET', body, bridgeUrl } = {}) {
  const base = bridgeUrl ?? (await settings()).bridgeUrl;
  const resp = await fetch(`${base}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000)
  });
  if (!resp.ok) throw new Error(`Bridge ${path} → HTTP ${resp.status}`);
  return resp.json();
}

export async function checkBridge(bridgeUrl) {
  try {
    return { online: true, info: await bridge('/health', { bridgeUrl }) };
  } catch (err) {
    return { online: false, error: err.message };
  }
}

// ------------------------------------------------------------- source build

const SHARE_LINK = /meshy\.ai\/s\/([A-Za-z0-9]+)/i;
const MODEL_LINK = /meshy\.ai\/3d-models\/[^\s"']*?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const BARE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeCreatorInput(value) {
  const input = String(value ?? '').trim();
  const profile = input.match(/^(?:https?:\/\/)?(?:www\.)?meshy\.ai\/@([^/?#]+)/i);
  if (!profile) return input.replace(/^@/, '');
  try {
    return decodeURIComponent(profile[1]);
  } catch {
    return profile[1];
  }
}

async function resolveShareLinks(entries, signal) {
  const models = [];
  const seen = new Set();

  for (const raw of entries) {
    const entry = String(raw).trim();
    if (!entry) continue;

    let taskId = null;
    const modelMatch = entry.match(MODEL_LINK);
    if (modelMatch) {
      taskId = modelMatch[1];
    } else if (BARE_UUID.test(entry)) {
      taskId = entry;
    } else if (SHARE_LINK.test(entry)) {
      try {
        const resp = await fetch(entry, { redirect: 'follow', signal });
        const found = (resp.url || '').match(MODEL_LINK);
        if (found) taskId = found[1];
      } catch {
        /* unreachable link: skipped below */
      }
    }
    if (!taskId || seen.has(taskId)) continue;
    seen.add(taskId);

    let name = `model_${taskId.slice(0, 8)}`;
    let license = 'unknown';
    let mode = '';
    try {
      const resp = await fetch(`${API}/web/public/v2/tasks/${encodeURIComponent(taskId)}`, { signal });
      if (resp.ok) {
        const body = await resp.json();
        const result = body.result ?? body;
        name = (result.name || '').trim() || name;
        license = result.license || license;
        mode = result.mode || '';
      }
    } catch {
      /* keep fallback metadata */
    }
    models.push({ showcaseId: taskId, taskId, name, license, mode, animationId: '' });
  }
  return models;
}

async function buildSources(options, token, signal) {
  const sources = new Map();
  const add = (user, origin) => {
    if (user?.id && !sources.has(user.id)) {
      sources.set(user.id, { ...user, origin });
    }
  };

  const unresolved = [];
  for (const rawInput of options.usernames ?? []) {
    const username = normalizeCreatorInput(rawInput);
    if (SHARE_LINK.test(rawInput) || MODEL_LINK.test(rawInput) || BARE_UUID.test(rawInput)) continue;
    try {
      add(await resolveUserId(username, token), 'manual');
    } catch (err) {
      if (err.status === 401 || err.status === 403) throw err;
      unresolved.push(rawInput);
    }
  }
  if (unresolved.length) patch({ error: `Skipped unknown creators: ${unresolved.join(', ')}` });

  if (options.includeFollowing || options.includeSubscribed || options.includeSelf) {
    const me = await getMe(token);
    if (options.includeSelf) add(me, 'self');
    if (options.includeFollowing) {
      for (const user of await listFollowing(me.id, token, signal)) add(user, 'following');
    }
    if (options.includeSubscribed) {
      try {
        for (const user of await listSubscribed(me.id, token, signal)) add(user, 'subscribed');
      } catch {
        /* endpoint unavailable for this account */
      }
    }
  }

  const all = [...sources.values()];
  const cap = Number(options.maxCreators);
  return Number.isFinite(cap) && cap > 0 ? all.slice(0, cap) : all;
}

// ----------------------------------------------------------------- resolve

/**
 * Resolve one model into downloadable records.
 *
 * Authorization invariant: Meshy's server MUST authorize this model via
 * signAssetUrl() first. If Meshy returns HTTP 403 (subscription/plan
 * restriction), the error propagates immediately and ZERO files or animation
 * clips are downloaded.
 */
async function resolveModel(model, config, signal) {
  const token = tokenStore.getToken();
  const signedByFormat = new Map();
  let authorized = false;

  // Always authorize through Meshy's signed download endpoint first.
  const probeFormats = config.formats.length > 0 ? config.formats : ['glb'];
  for (const format of probeFormats) {
    try {
      const url = await signAssetUrl(model.taskId, format, token, { signal });
      signedByFormat.set(format, url);
      authorized = true;
    } catch (err) {
      if (err.status === 401 || err.status === 403) throw err;
      // 400/404 means "this model has no such format" — normal, not a failure.
    }
  }

  // Never fetch animation clips unless Meshy's server authorized this model.
  if (!authorized) return [];

  let clips = [];
  if (config.includeAnimations && model.mode?.toLowerCase() === 'animate') {
    try {
      clips = await listAuthorizedAnimationClips(model.taskId, token, { signal });
    } catch {
      clips = [];
    }
  }

  const records = [];
  const hasAnimationClip = clips.some((clip) => clip.kind === 'animation');

  for (const format of config.formats) {
    const url = signedByFormat.get(format);
    if (!url) continue;
    if (format === 'glb' && hasAnimationClip && !config.includeStaticForAnimated) continue;
    records.push({
      id: model.taskId,
      name: model.name,
      format,
      kind: 'model',
      url,
      license: model.license,
      author: config.author,
      authorUid: config.authorUid
    });
  }

  for (const clip of clips) {
    records.push({
      id: model.taskId,
      name: model.name + '__' + clip.action + (clip.kind === 'armature' ? '_armature' : ''),
      format: 'glb',
      kind: 'animated',
      url: clip.url,
      license: model.license,
      author: config.author,
      authorUid: config.authorUid
    });
  }

  return records;
}

async function deliverBatched(records, ctx, batchSize) {
  let delivered = 0;
  for (let i = 0; i < records.length && !ctx.signal?.aborted; i += batchSize) {
    const batch = records.slice(i, i + batchSize);
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const outcome = await ctx.sink.deliver(batch, {
          author: ctx.author,
          authorUid: ctx.authorUid,
          bridgeUrl: ctx.bridgeUrl,
          rootFolder: ctx.downloadFolder,
          signal: ctx.signal
        });
        if (outcome) {
          delivered += outcome.delivered ?? 0;
          patch({ delivered });
        }
        break;
      } catch (err) {
        if (ctx.signal?.aborted) return delivered;
        if (attempt === 3) {
          patch({ error: `Delivery failing: ${err.message}` });
          throw err;
        }
        await sleep(2000 * (attempt + 1));
      }
    }
  }
  return delivered;
}

async function resolveAll(models, config, signal) {
  let cursor = 0;
  let buffer = [];
  let resolved = 0;
  let failed = 0;
  let clips = 0;
  let delivered = 0;
  let forbiddenError = null;

  const flush = async () => {
    if (buffer.length === 0) return;
    const batch = buffer;
    buffer = [];

    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const outcome = await config.sink.deliver(batch, {
          author: config.author,
          authorUid: config.authorUid,
          bridgeUrl: config.bridgeUrl,
          rootFolder: config.downloadFolder,
          signal
        });
        if (outcome) {
          delivered += outcome.delivered ?? 0;
          patch({ delivered });
        }
        return;
      } catch (err) {
        if (signal.aborted) return;
        if (attempt === 3) {
          buffer.unshift(...batch);
          patch({ error: `Delivery failing: ${err.message}` });
          return;
        }
        await sleep(2000 * (attempt + 1));
      }
    }
  };

  const worker = async () => {
    while (!signal.aborted && !forbiddenError) {
      const index = cursor++;
      if (index >= models.length) break;

      let records = null;
      for (let attempt = 0; attempt < 6 && !signal.aborted; attempt++) {
        try {
          records = await resolveModel(models[index], config, signal);
          break;
        } catch (err) {
          if (err.name === 'AbortError') return;
          if (err.status === 403) {
            // Respect Meshy's subscription/plan restriction immediately.
            forbiddenError = new Error(
              'Meshy denied download access (HTTP 403). An active paid Meshy subscription is required to bulk-download assets.'
            );
            return;
          }
          if (err.status === 401) {
            patch({ phase: 'waiting-for-token' });
            await tokenStore.waitForToken(90_000);
            if (state.phase === 'waiting-for-token') patch({ phase: 'resolving' });
            continue;
          }
          break;
        }
      }

      if (forbiddenError) return;

      if (records?.length) {
        resolved++;
        clips += records.filter((r) => r.kind === 'animated').length;
        buffer.push(...records);
      } else {
        failed++;
      }

      if (buffer.length >= config.batchSize) await flush();
      if ((resolved + failed) % 10 === 0) patch({ resolved, failed, clips });
    }
  };

  await Promise.all(
    Array.from({ length: config.resolveConcurrency }, () => worker())
  );
  if (forbiddenError) throw forbiddenError;
  await flush();
  return { resolved, failed, clips, delivered };
}

// --------------------------------------------------------------- main flow

async function run(options) {
  aborter = new AbortController();
  const { signal } = aborter;
  const config = await settings();
  const authMode = options.authMode ?? config.authMode ?? 'session';
  const formats = (options.formats?.length ? options.formats : config.formats) ?? ['glb'];

  try {
    patch({ ...blankState(), authMode, phase: 'authenticating', startedAt: Date.now() });

    const destination = options.destination ?? config.destination;
    const sink = createSink(destination);
    patch({ destination: sink.mode });

    if (sink.needsBridge) {
      const health = await checkBridge(config.bridgeUrl);
      if (!health.online) {
        throw new Error(
          `Bridge offline at ${config.bridgeUrl}. Start it, or switch the destination to browser downloads.`
        );
      }
    }

    // ---- Mode 1: Official Meshy OpenAPI (API Key) ----
    if (authMode === 'apikey') {
      const apiKey = String(options.meshyApiKey ?? config.meshyApiKey ?? '').trim();
      if (!apiKey) {
        throw new Error('Enter your Meshy API key (from meshy.ai/settings/api) to export your models.');
      }

      patch({
        sources: ['my-meshy-api'],
        sourceIndex: 1,
        sourceTotal: 1,
        currentSource: 'my-meshy-api',
        phase: 'enumerating',
        enumerated: 0
      });

      const tasks = await listOpenApiTasks(apiKey, {
        signal,
        onProgress: (n) => patch({ enumerated: n })
      });

      const records = [];
      let resolved = 0;
      let failed = 0;

      for (const task of tasks) {
        let matched = 0;
        for (const format of formats) {
          const url = task.modelUrls[format];
          if (!url) continue;
          records.push({
            id: task.taskId,
            name: task.name,
            format,
            kind: 'model',
            url,
            license: 'own-account',
            author: 'my-meshy-library',
            authorUid: 'meshy-api'
          });
          matched++;
        }
        if (matched > 0) resolved++;
        else failed++;
      }

      patch({ phase: 'resolving', models: tasks.length, resolved, failed });

      const delivered = await deliverBatched(
        records,
        {
          sink,
          author: 'my-meshy-library',
          authorUid: 'meshy-api',
          bridgeUrl: config.bridgeUrl,
          downloadFolder: options.downloadFolder ?? config.downloadFolder,
          signal
        },
        config.batchSize
      );

      if (sink.needsBridge) {
        await bridge('/api/start-download', {
          method: 'POST',
          body: { author: 'my-meshy-library', workers: config.bridgeWorkers },
          bridgeUrl: config.bridgeUrl
        }).catch(() => {});
      }

      patch({
        phase: signal.aborted ? 'stopped' : 'done',
        models: tasks.length,
        resolved,
        failed,
        delivered,
        finishedAt: Date.now()
      });
      return;
    }

    // ---- Mode 2: Paid Account Session (Library Archiver) ----
    const token = await tokenStore.waitForToken(90_000);
    if (!token) {
      throw new Error('No Meshy session found. Sign in to your paid Meshy account in a browser tab and retry.');
    }

    patch({ phase: 'listing-creators' });
    const sources = await buildSources(options, token, signal);

    const linkEntries = (options.usernames ?? []).filter(
      (u) => SHARE_LINK.test(u) || MODEL_LINK.test(u) || BARE_UUID.test(u)
    );
    const directModels = linkEntries.length
      ? await resolveShareLinks(linkEntries, signal)
      : [];

    if (sources.length === 0 && directModels.length === 0) {
      throw new Error('No creators or links selected.');
    }

    const directSource = directModels.length
      ? { id: 'shared-links', username: 'shared-links', origin: 'link', models: directModels }
      : null;
    const allSources = directSource ? [...sources, directSource] : sources;

    patch({
      sources: allSources.map((s) => s.username),
      sourceTotal: allSources.length,
      phase: 'enumerating'
    });

    let totals = { resolved: 0, failed: 0, clips: 0, models: 0 };

    for (const [index, source] of allSources.entries()) {
      if (signal.aborted) break;
      patch({
        currentSource: source.username,
        sourceIndex: index + 1,
        phase: 'enumerating',
        enumerated: 0
      });

      const models = source.models
        ? source.models
        : await listShowcases(source.id, token, {
            signal,
            onProgress: (n) => patch({ enumerated: n })
          });
      if (source.models) patch({ enumerated: models.length });

      patch({ phase: 'resolving', models: models.length, resolved: 0, failed: 0 });

      const result = await resolveAll(
        models,
        {
          ...config,
          sink,
          downloadFolder: options.downloadFolder ?? config.downloadFolder,
          formats,
          includeAnimations: options.includeAnimations ?? config.includeAnimations,
          includeStaticForAnimated:
            options.includeStaticForAnimated ?? config.includeStaticForAnimated,
          author: source.username,
          authorUid: source.id
        },
        signal
      );

      totals = {
        models: totals.models + models.length,
        resolved: totals.resolved + result.resolved,
        failed: totals.failed + result.failed,
        clips: totals.clips + result.clips
      };

      if (sink.needsBridge) {
        await bridge('/api/start-download', {
          method: 'POST',
          body: { author: source.username, workers: config.bridgeWorkers },
          bridgeUrl: config.bridgeUrl
        }).catch(() => {});
      }
    }

    patch({
      phase: signal.aborted ? 'stopped' : 'done',
      models: totals.models,
      resolved: totals.resolved,
      failed: totals.failed,
      clips: totals.clips,
      finishedAt: Date.now()
    });
  } catch (err) {
    patch({ phase: 'error', error: err.message, finishedAt: Date.now() });
  } finally {
    job = null;
    aborter = null;
  }
}

// ------------------------------------------------------------------ wiring

tokenStore.installCapture();

function installAlarms() {
  chrome.alarms.create(ALARM_KEEP_TOKEN_FRESH, { periodInMinutes: 4 });
  chrome.alarms.create(ALARM_POLL_COMMAND, { periodInMinutes: 0.5 });
}
chrome.runtime.onInstalled.addListener(installAlarms);
chrome.runtime.onStartup.addListener(installAlarms);

async function pollCommand() {
  let reply;
  try {
    reply = await bridge('/api/command');
  } catch {
    return;
  }
  const command = reply?.command;
  if (!command) return;

  if (command.action === 'start' && !job) {
    job = run(command.options ?? {});
  } else if (command.action === 'stop') {
    aborter?.abort();
    patch({ phase: 'stopping' });
  }
}

function pushTokenToBridge(token) {
  bridge('/api/token', { method: 'POST', body: { token } }).catch(() => {});
}

let lastOpportunisticPoll = 0;
tokenStore.onChange(() => {
  const token = tokenStore.getToken();
  if (token) pushTokenToBridge(token);

  const now = Date.now();
  if (now - lastOpportunisticPoll < 5000) return;
  lastOpportunisticPoll = now;
  pollCommand().catch(() => {});
});

pollCommand().catch(() => {});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_POLL_COMMAND) {
    pollCommand().catch(() => {});
    return;
  }
  if (alarm.name !== ALARM_KEEP_TOKEN_FRESH) return;
  if (job !== null && state.authMode === 'session' && tokenStore.isStale()) {
    tokenStore.primeToken({ allowOpen: true }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case 'TOKEN_HINT':
        tokenStore.setToken(message.token);
        return sendResponse({ ok: true });

      case 'GET_STATE':
        return sendResponse({
          state,
          token: tokenStore.status(),
          running: job !== null
        });

      case 'CHECK_BRIDGE':
        return sendResponse(await checkBridge(message.bridgeUrl));

      case 'VERIFY_API_KEY':
        try {
          await verifyOpenApiKey(message.apiKey);
          return sendResponse({ ok: true });
        } catch (err) {
          return sendResponse({ ok: false, error: err.message });
        }

      case 'PRIME_TOKEN':
        await tokenStore.primeToken({ allowOpen: true }).catch(() => {});
        return sendResponse({ ok: true, token: tokenStore.status() });

      case 'DOWNLOAD_PAGE_ASSETS': {
        try {
          const host = String(message.host || 'web').replace(/^www\./, '');
          if (isPaywalledPreviewHost(host)) {
            return sendResponse({
              ok: false,
              error: 'Page Scanner is disabled on this site to respect download permissions. Use Library Archiver with your paid Meshy account or API key.'
            });
          }

          const assets = (Array.isArray(message.assets) ? message.assets : []).filter((asset) => {
            try {
              const urlHost = new URL(asset.url).hostname;
              return !isPaywalledPreviewHost(urlHost);
            } catch {
              return false;
            }
          });
          if (assets.length === 0) {
            return sendResponse({ ok: false, error: 'No eligible assets selected.' });
          }

          const config = await settings();
          const sink = createSink(config.destination);
          const records = assets.map((asset, idx) => ({
            id: asset.id || `asset_${idx + 1}`,
            name: asset.name || `model_${idx + 1}`,
            format: asset.format || 'glb',
            kind: 'model',
            url: asset.url,
            license: 'see-source',
            author: host,
            authorUid: host
          }));
          const result = await sink.deliver(records, {
            author: host,
            authorUid: host,
            bridgeUrl: config.bridgeUrl,
            rootFolder: config.downloadFolder
          });
          if (sink.needsBridge) {
            await bridge('/api/start-download', {
              method: 'POST',
              body: { author: host, workers: config.bridgeWorkers },
              bridgeUrl: config.bridgeUrl
            }).catch(() => {});
          }
          return sendResponse({ ok: true, result });
        } catch (err) {
          return sendResponse({ ok: false, error: err.message });
        }
      }

      case 'LIST_CREATORS': {
        try {
          const token = await tokenStore.waitForToken(60_000);
          if (!token) throw new Error('No Meshy session found.');
          const me = await getMe(token);
          const [following, subscribed] = await Promise.all([
            listFollowing(me.id, token),
            listSubscribed(me.id, token).catch(() => [])
          ]);
          return sendResponse({ ok: true, me, following, subscribed });
        } catch (err) {
          return sendResponse({ ok: false, error: err.message });
        }
      }

      case 'START':
        if (job) return sendResponse({ ok: false, error: 'A run is already active.' });
        job = run(message.options ?? {});
        return sendResponse({ ok: true });

      case 'STOP':
        aborter?.abort();
        patch({ phase: 'stopping' });
        return sendResponse({ ok: true });

      default:
        return sendResponse({ ok: false, error: 'Unknown message' });
    }
  })();
  return true;
});
