/**
 * Meshy API client — strictly enforces Meshy's server-side authorization.
 *
 * Supports two authorized workflows:
 *   1. Official Meshy OpenAPI (API Key): authenticates with the user's own
 *      Meshy API key (https://www.meshy.ai/settings/api) to bulk-export their
 *      own succeeded Text-to-3D and Image-to-3D tasks.
 *   2. Paid Account Session (Library Archiver): authenticates with the user's
 *      own active Meshy browser session to bulk-download assets their paid
 *      account is authorized to download (own models, followed/subscribed
 *      creators, or explicit links) via Meshy's authorized asset-url endpoint.
 *
 * Server-side authorization is ALWAYS respected:
 *   - Every download in session mode requires an authorized signAssetUrl()
 *     response from Meshy's server first.
 *   - HTTP 403 (plan/paywall restriction) stops the download immediately and
 *     is never bypassed.
 *   - Animation clips are NEVER downloaded unless Meshy's server first
 *     authorizes the model via signAssetUrl().
 *
 * Credentials never leave the machine except to api.meshy.ai (and optionally
 * the user's own local bridge). See docs/PRIVACY.md.
 */

export const API = 'https://api.meshy.ai';
export const PAGE_SIZE = 50;

/** Deep pagination is capped server-side (~3000 rows per sort order). */
export const OFFSET_CAP_STATUS = 400;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function authHeader(token) {
  if (!token) return null;
  const trimmed = String(token).trim();
  if (!trimmed) return null;
  return trimmed.startsWith('Bearer ') ? trimmed : `Bearer ${trimmed}`;
}

async function request(url, { token, retries = 4, signal } = {}) {
  const headers = { Accept: 'application/json' };
  const auth = authHeader(token);
  if (auth) headers.Authorization = auth;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    let resp;
    try {
      resp = await fetch(url, { headers, credentials: 'omit', signal });
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      if (attempt === retries) throw err;
      await sleep(1000 * (attempt + 1));
      continue;
    }

    if (resp.ok) return resp.json();
    // Caller decides what these mean; don't burn retries on them.
    if (resp.status === 400 || resp.status === 401 || resp.status === 403 || resp.status === 404) {
      const error = new Error(`HTTP ${resp.status}`);
      error.status = resp.status;
      throw error;
    }
    if (attempt === retries) {
      const error = new Error(`HTTP ${resp.status}`);
      error.status = resp.status;
      throw error;
    }
    await sleep(Math.min(2 ** attempt, 15) * 1000);
  }
}

// ------------------------------------------------ Official Meshy OpenAPI v2

function extractTaskArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.result)) return payload.result;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.tasks)) return payload.tasks;
  return [];
}

function normalizeOpenApiTask(task, fallbackType = 'model') {
  if (!task || typeof task !== 'object') return null;
  const status = String(task.status || '').toUpperCase();
  if (status && status !== 'SUCCEEDED') return null;

  const modelUrls = task.model_urls ?? task.output?.model_urls ?? null;
  if (!modelUrls || typeof modelUrls !== 'object') return null;

  const urls = {};
  for (const [fmt, url] of Object.entries(modelUrls)) {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      urls[fmt.toLowerCase()] = url;
    }
  }
  if (Object.keys(urls).length === 0) return null;

  const id = String(task.id || '').trim();
  if (!id) return null;

  const rawName = (task.prompt || task.name || task.art_style || '').trim();
  const name = rawName ? rawName.slice(0, 80) : `${fallbackType}_${id.slice(0, 8)}`;

  return {
    taskId: id,
    name,
    type: task.type || fallbackType,
    license: 'own-account',
    modelUrls: urls
  };
}

/**
 * Verify that a Meshy API key is valid and authorized.
 */
export async function verifyOpenApiKey(apiKey, { signal } = {}) {
  const cleanKey = String(apiKey ?? '').trim();
  if (!cleanKey) throw new Error('Enter your Meshy API key first.');

  const endpoints = [
    `${API}/openapi/v2/text-to-3d?page_num=1&page_size=1`,
    `${API}/openapi/v2/tasks?page_num=1&page_size=1`
  ];
  let lastErr = null;
  for (const url of endpoints) {
    try {
      await request(url, { token: cleanKey, retries: 1, signal });
      return { ok: true };
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        throw new Error(`Meshy API key was rejected (HTTP ${err.status}). Check your paid Meshy API key.`);
      }
      lastErr = err;
    }
  }
  throw lastErr ?? new Error('Could not reach Meshy OpenAPI.');
}

/**
 * Enumerate the authenticated API key owner's own SUCCEEDED 3D tasks from
 * Meshy's official OpenAPI.
 */
export async function listOpenApiTasks(apiKey, { signal, onProgress } = {}) {
  const cleanKey = String(apiKey ?? '').trim();
  if (!cleanKey) throw new Error('Meshy API key is required.');

  const found = new Map();
  const endpoints = [
    { path: '/openapi/v2/text-to-3d', label: 'text-to-3d' },
    { path: '/openapi/v1/image-to-3d', label: 'image-to-3d' },
    { path: '/openapi/v2/tasks', label: 'task' }
  ];

  let anyEndpointSucceeded = false;

  for (const ep of endpoints) {
    for (let pageNum = 1; pageNum <= 100; pageNum++) {
      const url = `${API}${ep.path}?page_num=${pageNum}&page_size=${PAGE_SIZE}`;
      let payload;
      try {
        payload = await request(url, { token: cleanKey, retries: 2, signal });
        anyEndpointSucceeded = true;
      } catch (err) {
        if (err.status === 401 || err.status === 403) {
          throw new Error(`Meshy API key unauthorized (HTTP ${err.status}). Verify your paid Meshy API key.`);
        }
        if (err.status === 404 || err.status === OFFSET_CAP_STATUS) break;
        throw err;
      }

      const rows = extractTaskArray(payload);
      if (rows.length === 0) break;

      let addedThisPage = 0;
      for (const row of rows) {
        const normalized = normalizeOpenApiTask(row, ep.label);
        if (normalized && !found.has(normalized.taskId)) {
          found.set(normalized.taskId, normalized);
          addedThisPage++;
        }
      }
      onProgress?.(found.size);

      if (rows.length < PAGE_SIZE || addedThisPage === 0) break;
      await sleep(150);
    }
  }

  if (!anyEndpointSucceeded) {
    throw new Error('Could not query Meshy OpenAPI task endpoints.');
  }

  return [...found.values()];
}

// ------------------------------------------------ Paid Account Session Mode

/**
 * Identify the signed-in account. Anchors follow/subscription and own-model lookups.
 */
export async function getMe(token) {
  const data = await request(`${API}/web/v1/me/info`, { token });
  const result = data.result ?? data;
  const id = result?.id ?? result?.userId ?? result?.uid;
  if (!id) throw new Error('Could not identify the signed-in Meshy account');
  return { id, username: result.username ?? result.name ?? 'me' };
}

/**
 * Resolve a username to its stable user id (requires an authenticated session).
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function resolveUserId(username, token) {
  const clean = String(username).replace(/^@/, '').trim();
  if (UUID_RE.test(clean)) return { id: clean, username: clean };

  let lastError;
  for (const byUid of [true, false]) {
    try {
      const data = await request(
        `${API}/web/v1/users/${encodeURIComponent(clean)}/info?byUid=${byUid}`,
        { token }
      );
      const result = data.result ?? data;
      if (result?.id) return { id: result.id, username: result.username ?? clean };
    } catch (err) {
      if (err.status === 401 || err.status === 403) throw err;
      lastError = err;
    }
  }
  if (lastError && !lastError.status) throw lastError;
  throw new Error(`Could not resolve user "${clean}"`);
}

async function relationshipList(userId, kind, token, signal) {
  const seen = new Map();
  for (let pageNum = 1; ; pageNum++) {
    let data;
    try {
      data = await request(
        `${API}/web/v1/users/${encodeURIComponent(userId)}/${kind}?pageSize=${PAGE_SIZE}&pageNum=${pageNum}`,
        { token, signal }
      );
    } catch (err) {
      if (err.status === OFFSET_CAP_STATUS) break;
      throw err;
    }
    const rows = data.result;
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const row of rows) {
      const user = row.user ?? row.followingUser ?? row.targetUser ?? row;
      const id = user.id ?? user.userId ?? user.uid;
      if (id && !seen.has(id)) {
        seen.set(id, { id, username: user.username ?? user.name ?? id });
      }
    }
    if (rows.length < PAGE_SIZE) break;
    await sleep(120);
  }
  return [...seen.values()];
}

export const listFollowing = (userId, token, signal) =>
  relationshipList(userId, 'following', token, signal);

export const listSubscribed = (userId, token, signal) =>
  relationshipList(userId, 'subscribed', token, signal);

/**
 * Enumerate published showcases for a user.
 * Note: listing only returns metadata; actual file downloads MUST be authorized
 * individually by Meshy's server via signAssetUrl().
 */
export async function listShowcases(userId, token, { signal, onProgress } = {}) {
  const found = new Map();
  for (const sortBy of ['-created_at', '+created_at']) {
    for (let pageNum = 1; ; pageNum++) {
      const url =
        `${API}/web/public/v2/showcases?pageSize=${PAGE_SIZE}&pageNum=${pageNum}` +
        `&publishedByUser=${encodeURIComponent(userId)}&sortBy=${encodeURIComponent(sortBy)}`;
      let data;
      try {
        data = await request(url, { token, signal });
      } catch (err) {
        if (err.status === OFFSET_CAP_STATUS) break;
        throw err;
      }
      const rows = data.result;
      if (!Array.isArray(rows) || rows.length === 0) break;
      for (const row of rows) {
        if (row?.id && !found.has(row.id)) {
          found.set(row.id, {
            showcaseId: row.id,
            taskId: row.resultId ?? row.id,
            name: row.name?.trim() || 'untitled',
            license: row.license ?? 'unknown',
            mode: row.mode ?? '',
            animationId: row.animationId ?? '',
            triangleCount: row.triangleCount ?? null
          });
        }
      }
      onProgress?.(found.size);
      if (rows.length < PAGE_SIZE) break;
      await sleep(120);
    }
  }
  return [...found.values()];
}

/**
 * Request an authorized download URL from Meshy's server for one model in one
 * format. Meshy's server enforces subscription/plan permissions; HTTP 401/403
 * responses are propagated and never bypassed.
 */
export async function signAssetUrl(taskId, format, token, { type = 'Showcase', signal } = {}) {
  if (!token) {
    const error = new Error('Authentication required');
    error.status = 401;
    throw error;
  }
  const data = await request(
    `${API}/web/v2/tasks/${encodeURIComponent(taskId)}/asset-url?type=${encodeURIComponent(type)}&format=${encodeURIComponent(format)}`,
    { token, signal, retries: 2 }
  );
  const url = data.result;
  if (typeof url !== 'string' || !url.startsWith('http')) {
    throw new Error('No signed URL in response');
  }
  return url;
}

/**
 * Fetch rigged animation clip metadata for a model ONLY AFTER Meshy's server
 * has already authorized downloading this model via signAssetUrl().
 */
export async function listAuthorizedAnimationClips(taskId, token, { signal } = {}) {
  if (!token) return [];
  const data = await request(
    `${API}/web/public/v2/tasks/${encodeURIComponent(taskId)}`,
    { token, signal, retries: 2 }
  );
  const result = data.result ?? data;
  const actions = result?.result?.animate?.actions;
  if (!Array.isArray(actions)) return [];

  const clips = [];
  actions.forEach((action, index) => {
    if (!action || typeof action !== 'object') return;
    const label = action.actionType || `action${index}`;
    if (action.animationGlbUrl) {
      clips.push({ action: label, kind: 'animation', url: action.animationGlbUrl });
    }
    if (action.armatureGlbUrl) {
      clips.push({ action: label, kind: 'armature', url: action.armatureGlbUrl });
    }
  });
  return clips;
}
