// Shared HTTP, tab navigation, state-event, and file-transfer helpers for ai-apply.js.
// scripts/build.mjs concatenates this file before ai-apply.js into the classic
// service-worker bundle, so exported names keep the AiApply / AI_APPLY prefix.

export const AI_APPLY_STATE_STORAGE_KEY = 'linearJobAiApply';
export const AI_APPLY_HOST_PERMISSION_ORIGIN = 'https://*/*';
export const AI_APPLY_NOTIF_PREFIX = 'linear-job-ai-apply-';
export const AI_APPLY_ALARM_NAME = 'linear-job-ai-apply';
export const AI_APPLY_API_PREFIX = '/api/extension/v1';
export const AI_APPLY_MAX_RESUME_BYTES = 10 * 1024 * 1024;
export const AI_APPLY_MAX_PHOTO_BYTES = 2 * 1024 * 1024;
export const AI_APPLY_RUN_ID = /^[A-Za-z0-9_-]{1,80}$/;

export const AI_APPLY_PROVIDER_LABELS = Object.freeze({
  platform: 'LinearBits AI',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Gemini',
  xai: 'xAI',
  mistral: 'Mistral',
  groq: 'Groq',
  openrouter: 'OpenRouter',
});

export const AI_APPLY_DEFAULT_TIMING_VALUES = Object.freeze({
  settleIdleMs: 800,
  settleMaxMs: 15_000,
  runTimeoutMs: 8 * 60 * 1000,
  heartbeatMs: 45_000,
  heartbeatCheckMs: 15_000,
  verificationPollMs: 5_000,
  verificationTimeoutMs: 3 * 60 * 1000,
  verificationSkewMs: 30_000,
  tabPollMs: 250,
  tabLoadTimeoutMs: 30_000,
  navigationChangeMs: 5_000,
  progressWaitMs: 20_000,
  progressPollMs: 3_000,
  unknownRetryMs: 2_000,
  retryShortMs: 300,
  retryLongMs: 1_000,
  finishRetryMs: 1_000,
  requestTimeoutMs: 30_000,
  requestRetries: 2,
  resumeTimeoutMs: 60_000,
  creditPauseMs: 60 * 60 * 1000,
  pacingPauseMinMs: 30_000,
  pacingPauseMaxMs: 15 * 60 * 1000,
  maxRunsPerTick: 2,
  maxTickMs: 3 * 60 * 1000,
});

export class AiApplyHttpError extends Error {
  constructor(message, status = 0, code = '') {
    super(message);
    this.name = 'AiApplyHttpError';
    this.status = status;
    this.code = code;
  }
}

export const AI_APPLY_SCOPE = 'apply:run';
export const AI_APPLY_SCOPE_MESSAGE =
  "This browser's Linear Job connection doesn't allow AI Apply. Re-pair from Linear Job → AI Apply → Setup.";
// Tokens minted before scopes were enforced carry the column default and keep full access.
const AI_APPLY_LEGACY_TOKEN_SCOPES = ['applications:read', 'applications:write', 'vault:read'];

export function aiApplyIsScopeError(error) {
  return Number(error?.status) === 403 && error?.code === 'insufficient_scope';
}

export const AI_APPLY_UPDATE_MESSAGE = 'Update Job Companion to keep using AI Apply.';
export const AI_APPLY_REVIEW_REASON = 'review-before-submit';

export function aiApplyIsUpgradeError(error) {
  return Number(error?.status) === 426 || error?.code === 'upgrade_required';
}

/**
 * true when the bootstrap's scopes grant AI Apply, false when they rule it out,
 * null when unknown. A token minted before scopes were enforced may report the
 * old default set; the server's answer (403 insufficient_scope) decides those.
 */
export function aiApplyScopeAllows(scopes) {
  if (!Array.isArray(scopes)) return null;
  const granted = new Set(scopes.map((scope) => String(scope)));
  if (granted.has(AI_APPLY_SCOPE)) return true;
  const legacy =
    granted.size === AI_APPLY_LEGACY_TOKEN_SCOPES.length &&
    AI_APPLY_LEGACY_TOKEN_SCOPES.every((scope) => granted.has(scope));
  return legacy ? null : false;
}

/** Control-flow signal: the run ended (or must end) for the given reason. */
export class AiApplyStop extends Error {
  constructor(kind) {
    super(`AI Apply stopped: ${kind}`);
    this.name = 'AiApplyStop';
    this.kind = kind;
  }
}

export function aiApplyIsRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function aiApplyText(value, max = 200) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return Array.from(String(value).replace(/\s+/g, ' ').trim()).slice(0, max).join('');
}

export function aiApplyClampInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

export function aiApplyUuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

function isBlockedAiApplyIPv4(parts) {
  if (!parts) return false;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && (b === 0 || b === 168)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  return false;
}

function parseDottedIPv4(host) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const octets = match.slice(1).map((part) => Number(part));
  return octets.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? octets : null;
}

function isBlockedAiApplyIPv6(host) {
  const unbracketed =
    host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host.includes(':') ? host : '';
  if (!unbracketed) return false;
  const raw = unbracketed.split('%')[0].toLowerCase();
  if (!raw) return true;
  const halves = raw.split('::');
  if (halves.length > 2) return true;
  const parsePart = (part) => (part ? part.split(':') : []);
  const head = parsePart(halves[0]);
  const tail = halves.length === 2 ? parsePart(halves[1]) : [];
  const ipv4Tail = tail[tail.length - 1]?.includes('.')
    ? tail.pop()
    : halves.length === 1 && head[head.length - 1]?.includes('.')
      ? head.pop()
      : null;
  const v4 = ipv4Tail ? parseDottedIPv4(ipv4Tail) : null;
  if (ipv4Tail && !v4) return true;
  const words = [];
  for (const hex of head) {
    if (!/^[0-9a-f]{1,4}$/.test(hex)) return true;
    words.push(parseInt(hex, 16));
  }
  const tailWords = [];
  for (const hex of tail) {
    if (!/^[0-9a-f]{1,4}$/.test(hex)) return true;
    tailWords.push(parseInt(hex, 16));
  }
  const v4Words = v4 ? [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]] : [];
  const totalWords = words.length + tailWords.length + v4Words.length;
  if (halves.length === 1 ? totalWords !== 8 : totalWords >= 8) return true;
  const expanded =
    halves.length === 2
      ? [...words, ...Array(8 - totalWords).fill(0), ...tailWords, ...v4Words]
      : [...words, ...v4Words];
  if (expanded.every((w) => w === 0)) return true; // ::
  if (expanded.slice(0, 7).every((w) => w === 0) && expanded[7] === 1) return true; // ::1
  if ((expanded[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((expanded[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((expanded[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
  if (
    expanded[0] === 0x0064 &&
    expanded[1] === 0xff9b &&
    ((expanded[2] === 0 && expanded[3] === 0 && expanded[4] === 0 && expanded[5] === 0) ||
      expanded[2] === 0x0001)
  ) {
    return true;
  }
  // Teredo (2001:0000::/32)
  if (expanded[0] === 0x2001 && expanded[1] === 0) return true;
  // 6to4 (2002::/16) embedding a non-public IPv4
  if (expanded[0] === 0x2002) {
    return isBlockedAiApplyIPv4([
      expanded[1] >> 8,
      expanded[1] & 0xff,
      expanded[2] >> 8,
      expanded[2] & 0xff,
    ]);
  }
  // IPv4-mapped (::ffff:a.b.c.d), IPv4-compatible (::a.b.c.d), or IPv4-translated (::ffff:0:a.b.c.d)
  const isV4Mapped =
    (expanded.slice(0, 5).every((w) => w === 0) && (expanded[5] === 0xffff || expanded[5] === 0)) ||
    (expanded.slice(0, 4).every((w) => w === 0) && expanded[4] === 0xffff && expanded[5] === 0);
  if (isV4Mapped) {
    return isBlockedAiApplyIPv4([
      expanded[6] >> 8,
      expanded[6] & 0xff,
      expanded[7] >> 8,
      expanded[7] & 0xff,
    ]);
  }
  return false;
}

export function aiApplyIsLoopbackHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.+$/, '');
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

export function aiApplyIsLoopbackUrl(raw) {
  try {
    const url = new URL(String(raw || ''));
    return (url.protocol === 'http:' || url.protocol === 'https:') && aiApplyIsLoopbackHost(url.hostname);
  } catch {
    return false;
  }
}

export function aiApplyIsPublicHost(hostname, { allowLoopback = false } = {}) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!host) return false;
  if (allowLoopback && aiApplyIsLoopbackHost(host)) return true;
  if (host === 'localhost' || host.endsWith('.localhost')) return false;
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localdomain')) {
    return false;
  }
  if (host.includes(':')) return !isBlockedAiApplyIPv6(host);
  const ipv4 = parseDottedIPv4(host);
  if (ipv4) return !isBlockedAiApplyIPv4(ipv4);
  if (!host.includes('.')) return false;
  return true;
}

const AI_APPLY_MULTI_PART_TLDS = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.au',
  'net.au',
  'org.au',
  'co.nz',
  'co.jp',
  'ne.jp',
  'or.jp',
  'com.br',
  'com.mx',
  'co.in',
  'com.sg',
  'com.hk',
  'co.kr',
  'co.za',
  'co.il',
  'com.cn',
  'com.tw',
  'com.tr',
  'com.ar',
]);

const AI_APPLY_RECOGNIZED_ATS_HOST =
  /(^|\.)(greenhouse\.io|grnh\.se|lever\.co|myworkdayjobs\.com|myworkdaysite\.com|workday\.com|ashbyhq\.com|smartrecruiters\.com|workable\.com|icims\.com|taleo\.net|breezy\.hr|bamboohr\.com|rippling\.com|gem\.com|jobvite\.com|applytojob\.com|recruitee\.com|personio\.(de|com)|pinpointhq\.com|dover\.(com|io)|successfactors\.(com|eu)|sapsf\.(com|eu)|eightfold\.ai|oraclecloud\.com|ultipro\.com|dayforcehcm\.com|paylocity\.com|paycomonline\.net|adp\.com|jazz\.co|brassring\.com|avature\.net|phenompeople\.com)$/i;

export function aiApplyRegistrableDomain(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!host || host.includes(':') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return host;
  const labels = host.split('.').filter(Boolean);
  if (labels.length <= 2) return host;
  const lastTwo = labels.slice(-2).join('.');
  if (AI_APPLY_MULTI_PART_TLDS.has(lastTwo) && labels.length >= 3) {
    return labels.slice(-3).join('.');
  }
  return lastTwo;
}

// Job boards apply inside the candidate's own signed-in board account (Easy
// Apply and the like), so the runner never automates them.
const AI_APPLY_JOB_BOARD_DOMAINS = [
  'linkedin.com',
  'seek.com.au',
  'seek.co.nz',
  'xing.com',
];
// Brands with a site per country (indeed.co.uk, glassdoor.com.au, ca.indeed.com, …).
const AI_APPLY_JOB_BOARD_BRANDS = new Set(['indeed', 'glassdoor', 'ziprecruiter']);
const AI_APPLY_SUFFIX_LABELS = new Set(['com', 'co', 'net', 'org', 'ac', 'gov', 'ne', 'or']);

export function aiApplyIsJobBoardHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!host) return false;
  if (AI_APPLY_JOB_BOARD_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
    return true;
  }
  const labels = host.split('.');
  return labels.some((label, index) => {
    if (!AI_APPLY_JOB_BOARD_BRANDS.has(label)) return false;
    const suffix = labels.slice(index + 1);
    return (
      suffix.length >= 1 &&
      suffix.length <= 2 &&
      suffix.every((part) => part.length === 2 || AI_APPLY_SUFFIX_LABELS.has(part))
    );
  });
}

export function aiApplyIsJobBoardUrl(raw) {
  try {
    return aiApplyIsJobBoardHost(new URL(String(raw || '')).hostname);
  } catch {
    return false;
  }
}

export function aiApplyIsRecognizedAtsHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.+$/, '');
  return Boolean(host && AI_APPLY_RECOGNIZED_ATS_HOST.test(host));
}

export function aiApplySameRegistrableDomain(hostname, allowedOrigins) {
  const targetDomain = aiApplyRegistrableDomain(hostname);
  if (!targetDomain) return false;
  for (const origin of allowedOrigins || []) {
    try {
      const allowedHost = new URL(origin).hostname;
      if (aiApplyRegistrableDomain(allowedHost) === targetDomain) return true;
    } catch {
      // Ignore malformed origin entries.
    }
  }
  return false;
}

export function aiApplyHttpsUrl(raw, { allowLoopback = false } = {}) {
  try {
    const url = new URL(String(raw || ''));
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return aiApplyIsPublicHost(url.hostname, { allowLoopback }) ? url : null;
  } catch {
    return null;
  }
}

/** Page URL for events: origin + path, never the query string or fragment. */
export function aiApplyPageUrl(raw) {
  try {
    const url = new URL(String(raw || ''));
    if (!/^https?:$/.test(url.protocol)) return '';
    return `${url.origin}${url.pathname}`;
  } catch {
    return '';
  }
}

export function aiApplySafeMessage(value) {
  return aiApplyText(String(value || '').replace(/https?:\/\/\S+/g, '[url]'), 160);
}

export function aiApplyBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export function aiApplyFilename(header, fallback) {
  const clean = (value) =>
    aiApplyText(
      String(value || '')
        .replace(/^["']|["']$/g, '')
        .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_'),
      120,
    );
  const raw = String(header || '');
  const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(raw);
  if (star) {
    try {
      const decoded = clean(decodeURIComponent(star[1].trim()));
      if (decoded) return decoded;
    } catch {
      // Fall through to the plain parameter.
    }
  }
  const plain = /filename\s*=\s*("([^"]+)"|[^;]+)/i.exec(raw);
  const name = plain ? clean(plain[2] || plain[1]) : '';
  return name || clean(fallback) || 'Resume.pdf';
}

export function aiApplyRetryableStatus(status) {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

export function aiApplyStageInfo(stepKind) {
  const s = String(stepKind || '').toLowerCase();
  if (s === 'confirm' || s === 'submitted') return { index: 5, label: 'Submitted' };
  if (s === 'submit' || s === 'review' || s === 'proof') return { index: 4, label: 'Review' };
  if (s === 'fill' || s === 'resume' || s === 'answer' || s === 'questions' || s === 'next') {
    return { index: 3, label: 'Fill' };
  }
  if (s === 'account' || s === 'signin' || s === 'signup' || s === 'verify' || s === 'verification') {
    return { index: 2, label: 'Sign in' };
  }
  return { index: 1, label: 'Open' };
}

export function createAiApplyTransport({
  api,
  timing,
  now,
  sleep,
  getSettings,
  readState,
  writeState,
  runnerId,
  onSubmitted,
  clientHeaders = {},
  onAuthFailure = null,
  captureTab = null,
}) {
  const jobTitle = (ctx) => aiApplyText(ctx.packet.job?.title, 120) || 'this job';
  const jobCompany = (ctx) => aiApplyText(ctx.packet.job?.company, 120) || 'the employer';
  const siteLabel = (ctx) => aiApplyText(ctx.packet.account?.siteLabel, 80) || 'the employer site';
  const profileOf = (ctx) => (aiApplyIsRecord(ctx.packet.profile) ? ctx.packet.profile : {});
  const coverLetterOf = (ctx) =>
    typeof ctx.packet.coverLetter === 'string' ? ctx.packet.coverLetter.trim() : '';

  // The connection lacks apply:run: stop until the user re-pairs.
  async function pauseForScope() {
    await writeState({ enabled: false, pauseReason: 'scope', pausedUntil: 0 }).catch(() => {});
    await Promise.resolve(api.alarms?.clear?.(AI_APPLY_ALARM_NAME)).catch(() => {});
  }

  // The server needs a newer runner: stop until the extension is updated.
  async function pauseForUpdate(minVersion) {
    const previous = await readState().catch(() => ({}));
    await writeState({
      enabled: false,
      pauseReason: 'update',
      pausedUntil: 0,
      requiredVersion: aiApplyText(minVersion, 32),
      // Turned back on by itself once the update lands, if the server stopped it.
      resumeAfterUpdate:
        previous?.enabled === true ||
        (previous?.pauseReason === 'update' && previous?.resumeAfterUpdate === true),
    }).catch(() => {});
    await Promise.resolve(api.alarms?.clear?.(AI_APPLY_ALARM_NAME)).catch(() => {});
  }

  async function failedResponse(response, data, settings) {
    const error = new AiApplyHttpError(
      aiApplyText(data?.error || data?.message, 200) ||
        `Linear Job API returned HTTP ${response.status}.`,
      response.status,
      aiApplyText(data?.code, 40),
    );
    if (aiApplyIsScopeError(error)) {
      await pauseForScope();
      error.message = AI_APPLY_SCOPE_MESSAGE;
    } else if (aiApplyIsUpgradeError(error)) {
      await pauseForUpdate(data?.minExtensionVersion);
      error.code = 'upgrade_required';
      error.message = AI_APPLY_UPDATE_MESSAGE;
    } else if (response.status === 401 && onAuthFailure) {
      await Promise.resolve(onAuthFailure(settings, error.code)).catch(() => {});
    }
    return error;
  }

  async function request(
    path,
    { method = 'GET', body, allow = [], runnerId: scopedRunnerId } = {},
  ) {
    const settings = await getSettings();
    if (!settings?.connectionToken) {
      throw new AiApplyHttpError('Connect the extension with a token from Linear Job.', 401);
    }
    const headers = {
      Accept: 'application/json',
      ...clientHeaders,
      Authorization: `Bearer ${settings.connectionToken}`,
    };
    if (scopedRunnerId) headers['X-AI-Apply-Runner-Id'] = scopedRunnerId;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetch(`${settings.apiBase}${AI_APPLY_API_PREFIX}${path}`, {
        method,
        credentials: 'omit',
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timing.requestTimeoutMs),
      });
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      throw new AiApplyHttpError(
        timedOut ? 'Linear Job API request timed out.' : 'Linear Job API request failed.',
        timedOut ? 408 : 0,
      );
    }
    const data = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok && !allow.includes(response.status)) {
      throw await failedResponse(response, data, settings);
    }
    return { status: response.status, data };
  }

  /**
   * Run-scoped call. POST bodies carry this install's runner id, which must
   * still hold the run's lease. 409 means the run was canceled in the web app
   * or another runner took it over; a dropped or 5xx call is retried.
   */
  async function runRequest(ctx, path, options = {}) {
    const scopedRunnerId = ctx.runnerId || (await runnerId());
    const body =
      options.method === 'POST' && aiApplyIsRecord(options.body)
        ? { ...options.body, runnerId: scopedRunnerId }
        : options.body;
    for (let attempt = 0; ; attempt += 1) {
      try {
        const result = await request(`/ai-apply/runs/${encodeURIComponent(ctx.runId)}${path}`, {
          ...options,
          body,
          runnerId: scopedRunnerId,
          allow: [...(options.allow || []), 409],
        });
        if (result.status === 409 && result.data?.code === 'review_required') {
          // Review before submit: the server holds the run until the user approves its answers.
          ctx.reviewRequired = true;
          throw new AiApplyStop('review');
        }
        if (result.status === 409) {
          ctx.canceled = true;
          throw new AiApplyStop('canceled');
        }
        return result;
      } catch (error) {
        if (error instanceof AiApplyStop || attempt >= timing.requestRetries) throw error;
        if (!aiApplyRetryableStatus(Number(error?.status ?? -1))) throw error;
        await sleep(timing.retryLongMs * (attempt + 1));
      }
    }
  }

  async function fetchStatus() {
    const { data } = await request('/ai-apply/status');
    const body = aiApplyIsRecord(data) ? data : {};
    const mode = body.mode === 'auto' || body.mode === 'hybrid' ? body.mode : 'manual';
    const status = {
      entitled: body.entitled !== false,
      enabled: body.enabled === true,
      mode,
      queued: Math.max(0, Number(body.queued) || 0),
      needsUser: Math.max(0, Number(body.needsUser) || 0),
      checkedAt: new Date(now()).toISOString(),
    };
    await writeState({ lastStatus: status });
    return status;
  }

  /**
   * Resolves to a settled answer (`{ status, run }`, truthy) once the server
   * answered, or `false` while the report is still pending for the next tick.
   * `status` 409 means the server refused it (canceled or taken over).
   */
  async function postFinish(runId, finishBody, last) {
    const body = { ...finishBody, runnerId: finishBody.runnerId || (await runnerId()) };
    await writeState({ pendingFinish: { runId, body }, ...(last ? { last } : {}) });
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const { status, data } = await request(`/ai-apply/runs/${encodeURIComponent(runId)}/finish`, {
          method: 'POST',
          body,
          allow: [409],
        });
        const state = await readState();
        if (state.pendingFinish?.runId === runId) await writeState({ pendingFinish: null });
        const run = aiApplyIsRecord(data?.run) ? data.run : null;
        // The server requeues an interrupted run that never reached Submit.
        if (last && run?.status === 'queued') await writeState({ last: { ...last, outcome: 'requeued' } });
        return { status, run };
      } catch (error) {
        const status = Number(error?.status || 0);
        // No 4xx answer (a revoked token's 401, any 403, a gone run) can ever be
        // delivered: the server lease expires instead, and Disconnect stays possible.
        if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
          const state = await readState();
          if (state.pendingFinish?.runId === runId) await writeState({ pendingFinish: null });
          return { status, run: null };
        }
        if (attempt < 2) await sleep(timing.finishRetryMs * (attempt + 1));
      }
    }
    // Delivered on the next tick so the server is never left with a dangling lease.
    await writeState({ pendingFinish: { runId, body } });
    return false;
  }

  function publicActive(ctx) {
    return {
      runId: ctx.runId,
      title: jobTitle(ctx),
      company: jobCompany(ctx),
      step: ctx.stepText,
      stepKind: ctx.lastStep || 'open',
      submitClicked: ctx.submitClicked === true,
      pages: ctx.pages || 0,
      filledCount: ctx.filled?.size || 0,
      url: aiApplyPageUrl(ctx.inspectedHref || ctx.applyUrl),
      startedAt: new Date(ctx.startedAt).toISOString(),
    };
  }

  function buildHud(ctx, hudState, reason = '') {
    const stage = aiApplyStageInfo(ctx.lastStep || 'open');
    return {
      state: hudState,
      runId: String(ctx.runId || ''),
      title: jobTitle(ctx),
      company: jobCompany(ctx),
      step: aiApplyText(ctx.stepText, 140) || stage.label,
      stepKind: aiApplyText(ctx.lastStep, 32) || 'open',
      stageIndex: stage.index,
      stageLabel: stage.label,
      totalStages: 5,
      filledCount: ctx.filled?.size || 0,
      ...(reason ? { reason: aiApplyText(reason, 60) } : {}),
    };
  }

  function notifyTabHud(tabId, hud) {
    if (!tabId || typeof api.tabs?.sendMessage !== 'function') return;
    try {
      Promise.resolve(api.tabs.sendMessage(tabId, { action: 'overlay:aiApplyHud', hud })).catch(
        () => {},
      );
    } catch {
      // Tab may not have the overlay script attached.
    }
  }

  async function persistActive(ctx) {
    // Never persists the packet: it carries the site password.
    await writeState({
      active: {
        ...publicActive(ctx),
        tabId: ctx.tabId || 0,
        windowId: ctx.windowId || 0,
        allowedOrigins: [...(ctx.allowedOrigins || [])],
      },
    }).catch(() => {});
    if (ctx.tabId && !ctx.stopRequested && !ctx.takenOverByUser && !ctx.finished) {
      notifyTabHud(ctx.tabId, buildHud(ctx, 'running'));
    }
  }

  async function keepAlive() {
    try {
      if (typeof api.runtime?.getPlatformInfo === 'function') {
        await api.runtime.getPlatformInfo();
        return;
      }
    } catch {
      // Ignore keepalive failures.
    }
    try {
      if (typeof api.storage?.session?.get === 'function') {
        await api.storage.session.get(AI_APPLY_STATE_STORAGE_KEY);
      }
    } catch {
      // Ignore keepalive failures.
    }
  }

  async function setRunBadge(ctx, active) {
    const action = api.action;
    if (!action?.setBadgeText) return;
    try {
      if (active) {
        await action.setBadgeText({ text: 'AI' });
        await action.setBadgeBackgroundColor?.({ color: '#7257d8' });
        await action.setTitle?.({ title: `AI Apply: ${jobTitle(ctx)} at ${jobCompany(ctx)}` });
      } else {
        await action.setBadgeText({ text: '' });
        await action.setTitle?.({ title: 'Job Companion' });
      }
    } catch {
      // Badge updates are cosmetic.
    }
  }

  function assertLive(ctx) {
    if (ctx.scopeDenied) throw ctx.scopeDenied;
    if (ctx.canceled) throw new AiApplyStop('canceled');
    if (ctx.closedByUser) throw new AiApplyStop('closed');
    if (ctx.stopRequested) throw new AiApplyStop('stopped');
    if (now() > ctx.deadline) throw new AiApplyStop('timeout');
  }

  async function tabMissing(ctx) {
    if (!ctx.tabId) return true;
    try {
      await api.tabs.get(ctx.tabId);
      return false;
    } catch {
      return true;
    }
  }

  function markClosed(ctx) {
    if (!ctx.closingSelf) ctx.closedByUser = true;
    return new AiApplyStop('closed');
  }

  async function currentTab(ctx) {
    try {
      return await api.tabs.get(ctx.tabId);
    } catch {
      return null;
    }
  }

  async function waitForTab(ctx, previousUrl = '') {
    const until = now() + timing.tabLoadTimeoutMs;
    const changeBy = now() + timing.navigationChangeMs;
    for (;;) {
      assertLive(ctx);
      const tab = await currentTab(ctx);
      if (!tab) throw markClosed(ctx);
      const nonBlank = Boolean(tab.url && tab.url !== 'about:blank');
      const changed = !previousUrl ? nonBlank : tab.url !== previousUrl && nonBlank;
      if ((changed || now() >= changeBy) && tab.status !== 'loading' && nonBlank) return tab;
      if (now() >= until) return tab;
      await sleep(timing.tabPollMs);
    }
  }

  async function navigate(ctx, url) {
    const tab = await currentTab(ctx);
    if (!tab) throw markClosed(ctx);
    await api.tabs.update(ctx.tabId, { url });
    await waitForTab(ctx, tab.url || '');
  }

  async function closeTab(ctx) {
    if (!ctx.tabId) return;
    ctx.closingSelf = true;
    try {
      await api.tabs.remove(ctx.tabId);
    } catch {
      // Already closed.
    }
  }

  async function focusTab(ctx) {
    try {
      const tab = await api.tabs.update(ctx.tabId, { active: true });
      const windowId = tab?.windowId || ctx.windowId;
      if (windowId && api.windows?.update) await api.windows.update(windowId, { focused: true });
    } catch {
      // The notification still points the user at the tab.
    }
  }

  async function focusTabTarget(target) {
    if (!target?.tabId) return false;
    try {
      await api.tabs.update(target.tabId, { active: true });
      if (target.windowId && api.windows?.update) {
        await api.windows.update(target.windowId, { focused: true });
      }
      return true;
    } catch {
      return false;
    }
  }

  async function notifyNeedsUser(ctx, message = '', reason = '') {
    const id = `${AI_APPLY_NOTIF_PREFIX}${ctx.runId}`;
    try {
      const state = await readState();
      const needsUser = aiApplyIsRecord(state.needsUser) ? state.needsUser : {};
      const entries = Object.entries(needsUser)
        .filter(([key]) => key !== id)
        .slice(-19);
      const needsUserHud = aiApplyIsRecord(state.needsUserHud) ? state.needsUserHud : {};
      const hudEntries = Object.entries(needsUserHud)
        .filter(([key]) => key !== String(ctx.runId))
        .slice(-19);
      const hudSnapshot = {
        ...buildHud(ctx, 'needs_user', reason),
        tabId: ctx.tabId,
      };
      await writeState({
        needsUser: Object.fromEntries([
          ...entries,
          [id, { tabId: ctx.tabId, windowId: ctx.windowId || 0, allowedOrigins: [...(ctx.allowedOrigins || [])] }],
        ]),
        needsUserHud: Object.fromEntries([
          ...hudEntries,
          [String(ctx.runId), hudSnapshot],
        ]),
      });
      await api.notifications?.create?.(id, {
        type: 'basic',
        iconUrl: api.runtime?.getURL?.('icons/icon128.png') || '',
        title: 'Linear Job AI Apply',
        message: message || `AI Apply needs you to finish ${jobTitle(ctx)} at ${jobCompany(ctx)}`,
        priority: 2,
        requireInteraction: true,
      });
    } catch {
      // Focusing the tab already happened.
    }
  }

  async function clearNeedsUser({ runId = '', tabId = 0 } = {}) {
    const cleanRunId = String(runId || '');
    const notifKey = cleanRunId ? `${AI_APPLY_NOTIF_PREFIX}${cleanRunId}` : '';
    try {
      const state = await readState();
      const prevNeedsUser = aiApplyIsRecord(state.needsUser) ? state.needsUser : {};
      const prevNeedsUserHud = aiApplyIsRecord(state.needsUserHud) ? state.needsUserHud : {};
      const removedNotifs = [];
      const nextNeedsUser = Object.fromEntries(
        Object.entries(prevNeedsUser).filter(([key, target]) => {
          const drop =
            (notifKey && key === notifKey) ||
            (tabId > 0 && target && Number(target.tabId) === Number(tabId));
          if (drop) removedNotifs.push(key);
          return !drop;
        }),
      );
      const nextNeedsUserHud = Object.fromEntries(
        Object.entries(prevNeedsUserHud).filter(([key, entry]) => {
          const drop =
            (cleanRunId && key === cleanRunId) ||
            (tabId > 0 && entry && Number(entry.tabId) === Number(tabId));
          return !drop;
        }),
      );
      const changed =
        Object.keys(nextNeedsUser).length !== Object.keys(prevNeedsUser).length ||
        Object.keys(nextNeedsUserHud).length !== Object.keys(prevNeedsUserHud).length;
      if (changed) {
        await writeState({
          needsUser: nextNeedsUser,
          needsUserHud: nextNeedsUserHud,
        });
      }
      for (const id of removedNotifs) {
        await api.notifications?.clear?.(id).catch?.(() => {});
      }
    } catch {
      // Clearing stale handoff state is best-effort.
    }
  }

  async function recordRecentEvent(ctx, step, detail, pageUrl = '') {
    try {
      const prev = await readState();
      const list = Array.isArray(prev.recentEvents) ? prev.recentEvents.slice(-11) : [];
      list.push({
        runId: ctx.runId,
        title: jobTitle(ctx),
        company: jobCompany(ctx),
        step: aiApplyText(step, 40),
        detail: aiApplyText(detail, 160),
        url: pageUrl || '',
        at: new Date(now()).toISOString(),
      });
      await writeState({ recentEvents: list });
    } catch {
      // Event timeline is non-critical.
    }
  }

  async function sendEvent(ctx, step, detail, providers = [], required = false) {
    ctx.eventInFlight = (ctx.eventInFlight || 0) + 1;
    const tab = ctx.tabId ? await currentTab(ctx) : null;
    const cleanUrl = aiApplyPageUrl(tab?.url);
    ctx.stepText = aiApplyText(detail, 160);
    ctx.lastStep = step;
    ctx.lastEventAt = now();
    try {
      try {
        const { data } = await runRequest(ctx, '/events', {
          method: 'POST',
          body: {
            step,
            detail: aiApplyText(detail, 200),
            url: cleanUrl,
            ...(providers.length ? { providers } : {}),
          },
        });
        ctx.lastEventAt = now();
        ctx.lastStep = step;
        if (typeof data?.leaseExpiresAt === 'string') ctx.leaseExpiresAt = data.leaseExpiresAt;
      } catch (error) {
        // A token without apply:run must stop the run at once, even from the
        // background heartbeat whose own error nobody awaits.
        if (aiApplyIsScopeError(error)) ctx.scopeDenied = error;
        if (error instanceof AiApplyStop || required || ctx.scopeDenied) throw error;
        // A missed event costs one heartbeat; the next event or heartbeat catches up.
      }
      await recordRecentEvent(ctx, step, detail, cleanUrl);
      await persistActive(ctx);
    } finally {
      ctx.eventInFlight = Math.max(0, (ctx.eventInFlight || 1) - 1);
    }
  }

  async function heartbeat(ctx) {
    if (
      ctx.finished ||
      ctx.canceled ||
      ctx.closedByUser ||
      ctx.stopRequested ||
      now() > ctx.deadline ||
      ctx.heartbeatBusy ||
      ctx.eventInFlight > 0
    )
      return;
    await keepAlive();
    if (
      ctx.finished ||
      ctx.canceled ||
      ctx.closedByUser ||
      ctx.stopRequested ||
      now() > ctx.deadline ||
      now() - ctx.lastEventAt < timing.heartbeatMs
    )
      return;
    ctx.heartbeatBusy = true;
    try {
      await sendEvent(
        ctx,
        ctx.lastStep || 'open',
        ctx.stepText || 'Still working on this application',
      );
    } finally {
      ctx.heartbeatBusy = false;
    }
  }

  async function checkpoint(ctx) {
    assertLive(ctx);
    await heartbeat(ctx);
  }

  async function finish(ctx, rawOutcome, rawReason = '', confirmation = '', meta = {}) {
    if (ctx.finished) return;
    ctx.finished = true;
    // Once Submit was clicked, only a confirmed submission is certain: anything
    // else may have gone through, so the user checks before anything is retried.
    const uncertain = ctx.submitClicked === true && rawOutcome !== 'submitted';
    const outcome = uncertain ? 'needs_user' : rawOutcome;
    const reason = uncertain ? 'uncertain-submit' : rawReason;
    const confirmationUrl = aiApplyPageUrl(meta?.url || ctx.inspectedHref || '');
    const confirmationSnippet = aiApplyText(meta?.snippet || confirmation, 500);
    const body = {
      outcome,
      reason: aiApplyText(reason, 200),
      confirmation: aiApplyText(confirmation, 500),
      ...(outcome === 'submitted' && confirmationUrl ? { confirmationUrl } : {}),
      ...(outcome === 'submitted' && confirmationSnippet ? { confirmationSnippet } : {}),
    };
    const answer = await postFinish(ctx.runId, body, {
      runId: ctx.runId,
      title: jobTitle(ctx),
      company: jobCompany(ctx),
      outcome,
      reason: body.reason,
      at: new Date(now()).toISOString(),
    });
    await recordRecentEvent(ctx, outcome, body.reason || `Run finished: ${outcome}`);
    if (outcome !== 'needs_user') {
      await clearNeedsUser({ runId: ctx.runId });
    }
    if (ctx.tabId) {
      const hudReason = outcome === 'needs_user' && ctx.takenOverByUser ? 'taken-over' : body.reason;
      notifyTabHud(
        ctx.tabId,
        buildHud(ctx, outcome === 'needs_user' ? 'needs_user' : 'done', hudReason),
      );
    }
    return answer;
  }

  async function handOff(ctx, reason, step, detail) {
    await sendEvent(ctx, step, detail);
    await finish(ctx, 'needs_user', reason, '');
    await focusTab(ctx);
    await notifyNeedsUser(ctx, '', reason);
    throw new AiApplyStop('handoff');
  }

  // The tab stays as it is, unsubmitted, while the user reviews in Linear Jobs.
  async function holdForReview(ctx, message) {
    await recordRecentEvent(ctx, 'review', 'Waiting for you to approve the answers in Linear Jobs');
    await finish(ctx, 'needs_user', AI_APPLY_REVIEW_REASON, '').catch(() => {});
    await notifyNeedsUser(ctx, message, AI_APPLY_REVIEW_REASON);
    throw new AiApplyStop('handoff');
  }

  // Best effort: a missing screenshot never holds up or fails a run.
  async function captureProof(ctx, kind) {
    if (!captureTab || !['review', 'confirmation'].includes(kind)) return false;
    const image = await Promise.resolve(captureTab(ctx)).catch(() => null);
    return image ? uploadProof(ctx, kind, image) : false;
  }

  async function uploadProof(ctx, kind, image) {
    try {
      const settings = await getSettings();
      if (!settings?.connectionToken) return false;
      const form = new FormData();
      form.append('kind', kind);
      form.append('image', image, `${kind}.${image.type === 'image/png' ? 'png' : 'jpg'}`);
      const response = await fetch(
        `${settings.apiBase}${AI_APPLY_API_PREFIX}/ai-apply/runs/${encodeURIComponent(ctx.runId)}/proof`,
        {
          method: 'POST',
          credentials: 'omit',
          headers: {
            Accept: 'application/json',
            ...clientHeaders,
            Authorization: `Bearer ${settings.connectionToken}`,
            'X-AI-Apply-Runner-Id': ctx.runnerId || (await runnerId()),
          },
          body: form,
          signal: AbortSignal.timeout(timing.requestTimeoutMs),
        },
      );
      return response.ok;
    } catch {
      return false;
    }
  }

  async function finishFailed(ctx, reason, detail) {
    if (ctx.submitClicked) await handOff(ctx, 'uncertain-submit', 'error', detail);
    await sendEvent(ctx, 'error', detail);
    await finish(ctx, 'failed', reason, '');
    await closeTab(ctx);
    throw new AiApplyStop('finished');
  }

  async function finishSubmitted(ctx, confirmation, meta = {}) {
    // A lapsed lease (409 on the confirm event) must not lose a confirmed
    // submission: the server still accepts a late `submitted` finish from this
    // runner and charges it once. Only a refused finish means canceled.
    let lateConfirm = false;
    try {
      await sendEvent(ctx, 'confirm', 'Application submitted');
    } catch (error) {
      if (!(error instanceof AiApplyStop && error.kind === 'canceled')) throw error;
      lateConfirm = true;
      ctx.canceled = false;
    }
    await captureProof(ctx, 'confirmation');
    const answer = await finish(ctx, 'submitted', '', confirmation || 'Application submitted', meta);
    if (lateConfirm && answer?.status === 409) {
      ctx.canceled = true;
      throw new AiApplyStop('canceled');
    }
    if (onSubmitted) {
      await Promise.resolve(
        onSubmitted({ runId: ctx.runId, title: jobTitle(ctx), company: jobCompany(ctx) }),
      ).catch(() => {});
    }
    await closeTab(ctx);
    throw new AiApplyStop('finished');
  }

  async function beginTransition(ctx) {
    if (ctx.pages >= ctx.maxPages) {
      await finishFailed(ctx, 'max-pages', `Stopped after ${ctx.maxPages} pages`);
    }
    ctx.pages += 1;
    ctx.lastActionAt = now();
  }

  async function downloadBinaryAttachment(ctx, { path, accept, maxBytes, tooLargeMessage, errorPrefix }) {
    const settings = await getSettings();
    let response;
    try {
      response = await fetch(`${settings.apiBase}${AI_APPLY_API_PREFIX}${path}`, {
        method: 'GET',
        credentials: 'omit',
        headers: {
          Accept: accept,
          ...clientHeaders,
          Authorization: `Bearer ${settings.connectionToken}`,
          'X-AI-Apply-Runner-Id': ctx.runnerId || (await runnerId()),
        },
        signal: AbortSignal.timeout(timing.resumeTimeoutMs),
      });
    } catch {
      throw new AiApplyHttpError(`${errorPrefix} download failed.`, 0);
    }
    if (response.status === 409) {
      ctx.canceled = true;
      throw new AiApplyStop('canceled');
    }
    if (!response.ok) {
      const code =
        response.status === 403
          ? aiApplyText((await response.json?.().catch(() => null))?.code, 40)
          : '';
      if (code === 'insufficient_scope') {
        await pauseForScope();
        throw new AiApplyHttpError(AI_APPLY_SCOPE_MESSAGE, 403, code);
      }
      if (response.status === 426) {
        await pauseForUpdate((await response.json?.().catch(() => null))?.minExtensionVersion);
        throw new AiApplyHttpError(AI_APPLY_UPDATE_MESSAGE, 426, 'upgrade_required');
      }
      throw new AiApplyHttpError(`${errorPrefix} download failed (HTTP ${response.status}).`, response.status);
    }
    const contentLengthHeader = response.headers?.get?.('content-length');
    if (contentLengthHeader != null && contentLengthHeader !== '') {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > maxBytes) {
        await response.body?.cancel?.().catch(() => {});
        throw new AiApplyHttpError(tooLargeMessage, 413);
      }
    }
    let bytes;
    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || !value.byteLength) continue;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new AiApplyHttpError(tooLargeMessage, 413);
          }
          chunks.push(value);
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // Already released.
        }
      }
      bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
    } else {
      bytes = new Uint8Array(await response.arrayBuffer());
    }
    if (!bytes.byteLength || bytes.byteLength > maxBytes) {
      throw new AiApplyHttpError(tooLargeMessage, 413);
    }
    return { response, bytes };
  }

  async function photoFile(ctx) {
    if (ctx.photoFile) return ctx.photoFile;
    const { response, bytes } = await downloadBinaryAttachment(ctx, {
      path: `/ai-apply/runs/${encodeURIComponent(ctx.runId)}/photo`,
      accept: 'image/*',
      maxBytes: AI_APPLY_MAX_PHOTO_BYTES,
      tooLargeMessage: 'The photo is empty or too large.',
      errorPrefix: 'Photo',
    });
    const type =
      aiApplyText(String(response.headers.get('content-type') || '').split(';')[0], 100) ||
      'image/jpeg';
    ctx.photoFile = {
      role: 'photo',
      name: aiApplyFilename(response.headers.get('content-disposition'), 'Photo.jpg'),
      type,
      base64: aiApplyBase64(bytes),
    };
    return ctx.photoFile;
  }

  async function resumeFile(ctx) {
    if (ctx.resumeFile) return ctx.resumeFile;
    const meta = aiApplyIsRecord(ctx.packet.resume) ? ctx.packet.resume : {};
    const expectedPath = `/ai-apply/runs/${encodeURIComponent(ctx.runId)}/resume`;
    const path = meta.path === expectedPath ? meta.path : expectedPath;
    const { response, bytes } = await downloadBinaryAttachment(ctx, {
      path,
      accept: '*/*',
      maxBytes: AI_APPLY_MAX_RESUME_BYTES,
      tooLargeMessage: 'The résumé file is empty or too large.',
      errorPrefix: 'Résumé',
    });
    ctx.resumeFile = {
      role: 'resume',
      name: aiApplyFilename(
        response.headers.get('content-disposition'),
        meta.filename || 'Resume.pdf',
      ),
      type:
        aiApplyText(String(response.headers.get('content-type') || '').split(';')[0], 100) ||
        aiApplyText(meta.contentType, 100) ||
        'application/pdf',
      base64: aiApplyBase64(bytes),
    };
    return ctx.resumeFile;
  }

  return {
    jobTitle,
    jobCompany,
    siteLabel,
    profileOf,
    coverLetterOf,
    request,
    runRequest,
    fetchStatus,
    postFinish,
    publicActive,
    persistActive,
    buildHud,
    notifyTabHud,
    keepAlive,
    setRunBadge,
    assertLive,
    checkpoint,
    tabMissing,
    markClosed,
    currentTab,
    waitForTab,
    navigate,
    closeTab,
    focusTab,
    focusTabTarget,
    notifyNeedsUser,
    clearNeedsUser,
    sendEvent,
    heartbeat,
    finish,
    handOff,
    finishFailed,
    finishSubmitted,
    holdForReview,
    captureProof,
    beginTransition,
    photoFile,
    resumeFile,
  };
}
