// Portal credentials, saved site accounts, explicit login fill, and full
// Apply Inbox thread reader for Job Companion. Passwords are NEVER written
// to chrome.storage.local or chrome.storage.session and are kept in memory
// strictly for the active user gesture.
import { fillPortalCredentials } from './portal-fill.js';

function cleanPortalUrl(raw) {
  try {
    const url = new URL(String(raw || ''));
    const loopback = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return '';
    url.search = '';
    url.hash = '';
    url.username = '';
    url.password = '';
    return url.href;
  } catch {
    return '';
  }
}

function hostOf(raw) {
  try {
    return new URL(String(raw || '')).hostname.toLowerCase();
  } catch {
    return '';
  }
}

const MAX_RESUME_UPLOAD_BYTES = 25 * 1024 * 1024;
const ALLOWED_RESUME_EXTENSIONS = /\.(pdf|docx|txt)$/i;

function decodeBase64Bytes(raw) {
  const cleaned = String(raw || '').replace(/\s+/g, '');
  if (!cleaned) throw new Error('The selected résumé file is empty.');
  const estimated = Math.floor((cleaned.length * 3) / 4);
  if (estimated > MAX_RESUME_UPLOAD_BYTES + 4) {
    throw new Error('Résumé files must be 25 MB or smaller.');
  }
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  if (bytes.byteLength === 0) throw new Error('The selected résumé file is empty.');
  if (bytes.byteLength > MAX_RESUME_UPLOAD_BYTES) {
    throw new Error('Résumé files must be 25 MB or smaller.');
  }
  return bytes;
}

function accountHost(account, siteKey) {
  const fromUrl = hostOf(account?.loginUrl);
  if (fromUrl) return fromUrl;
  const key = String(account?.siteKey || siteKey || '').trim();
  if (!key) return '';
  if (/^https?:\/\//i.test(key)) return hostOf(key);
  const target = key.includes(':') ? key.slice(key.indexOf(':') + 1) : key;
  if (!target) return '';
  const cleaned = target.replace(/^\/+/, '');
  return hostOf(`https://${cleaned}`);
}

export function createPortalController({
  apiRequest,
  getSettings,
  getActiveTab,
  executeWithDeps,
  boundedText,
  isRecord,
  API_PREFIX = '/api/extension/v1',
  API_FETCH_TIMEOUT_MS = 30_000,
  companionHeaders = {},
  requireCurrentConnection = null,
  onAuthFailure = null,
  fetchImpl = null,
}) {
  async function getPortalCredentials(message = {}) {
    const settings = await getSettings();
    if (!settings.connectionToken) {
      return {
        connected: false,
        identity: null,
        portalAccount: null,
        accountsCount: 0,
        siteKey: '',
        siteLabel: '',
        portalUrl: '',
        tabUrl: '',
        tabHost: '',
        activeHost: '',
      };
    }
    const tab = await getActiveTab().catch(() => null);
    const tabUrl = cleanPortalUrl(tab?.url || '');
    const tabHost = hostOf(tabUrl);
    const activeUrl = cleanPortalUrl(message.url || tab?.url || '');
    const params = new URLSearchParams();
    if (activeUrl) params.set('url', activeUrl);
    if (message.ats) params.set('ats', boundedText(message.ats, 40));
    if (message.company) params.set('company', boundedText(message.company, 140));
    if (message.applicationId) params.set('applicationId', boundedText(message.applicationId, 80));
    const query = params.toString();
    const res = await apiRequest(`/credentials${query ? `?${query}` : ''}`, { method: 'GET' }, settings);
    const rawId = isRecord(res?.identity) ? res.identity : {};
    const identity = {
      email: boundedText(rawId.email, 180),
      username: boundedText(rawId.username, 120),
      inboxStatus: boundedText(rawId.inboxStatus, 40),
      secretsReady: rawId.secretsReady === true,
      hasCustomPassword: rawId.hasCustomPassword === true,
      sharedPasswordWeak: rawId.sharedPasswordWeak === true,
    };
    const acct = isRecord(res?.portalAccount)
      ? {
          id: boundedText(res.portalAccount.id, 80),
          siteKey: boundedText(res.portalAccount.siteKey, 300),
          siteLabel: boundedText(res.portalAccount.siteLabel, 200),
          loginUrl: cleanPortalUrl(res.portalAccount.loginUrl),
          username: boundedText(res.portalAccount.username, 160),
          loginEmail: boundedText(res.portalAccount.loginEmail, 180),
          status: boundedText(res.portalAccount.status, 40),
          createdBy: boundedText(res.portalAccount.createdBy, 20),
        }
      : null;
    return {
      connected: true,
      identity,
      siteKey: boundedText(res?.siteKey, 300),
      siteLabel: boundedText(res?.siteLabel, 200),
      portalUrl: cleanPortalUrl(res?.portalUrl || activeUrl),
      portalAccount: acct,
      tabUrl,
      tabHost,
      activeHost: hostOf(activeUrl),
      accountsCount: Math.max(0, Number(res?.accountsCount || 0)),
    };
  }

  async function revealPortalPassword(message = {}) {
    const settings = await getSettings();
    if (!settings.connectionToken) throw new Error('Connect Linear Job first.');
    const target = message.target === 'account' ? 'account' : 'shared';
    const body = target === 'account' ? { target, accountId: boundedText(message.accountId, 80) } : { target };
    const res = await apiRequest('/credentials/reveal', { method: 'POST', body }, settings);
    return {
      password: String(res?.password || ''),
      email: boundedText(res?.email, 180),
      username: boundedText(res?.username, 160),
      siteKey: boundedText(res?.siteKey, 300),
      siteLabel: boundedText(res?.siteLabel, 200),
      loginUrl: cleanPortalUrl(res?.loginUrl),
    };
  }

  async function savePortalAccount(message = {}) {
    const settings = await getSettings();
    if (!settings.connectionToken) throw new Error('Connect Linear Job first.');
    const tab = await getActiveTab().catch(() => null);
    const loginUrl = cleanPortalUrl(message.loginUrl || tab?.url || '');
    if (!loginUrl) {
      throw new Error('Enter an HTTPS portal login URL (or loopback HTTP for local development).');
    }
    const username = boundedText(message.username, 160);
    if (!username) throw new Error('Enter the username or email used on this site.');
    const useSharedPassword = message.useSharedPassword === true;
    const password = String(message.password || '');
    if (!useSharedPassword && (password.length < 6 || password.length > 200)) {
      throw new Error('Password must be 6–200 characters.');
    }
    const payload = {
      loginUrl,
      ...(message.siteKey ? { siteKey: boundedText(message.siteKey, 300) } : {}),
      ...(message.siteLabel ? { siteLabel: boundedText(message.siteLabel, 200) } : {}),
      username,
      ...(message.loginEmail ? { loginEmail: boundedText(message.loginEmail, 180) } : {}),
      ...(useSharedPassword ? { useSharedPassword: true } : { password }),
    };
    const res = await apiRequest('/accounts', { method: 'POST', body: payload }, settings);
    const acct = isRecord(res?.account) ? res.account : {};
    return {
      account: {
        id: boundedText(acct.id, 80),
        siteKey: boundedText(acct.siteKey, 300),
        siteLabel: boundedText(acct.siteLabel, 200),
        loginUrl: cleanPortalUrl(acct.loginUrl),
        username: boundedText(acct.username, 160),
        loginEmail: boundedText(acct.loginEmail, 180),
        status: boundedText(acct.status, 40),
        createdBy: boundedText(acct.createdBy, 20),
      },
    };
  }

  async function fillPortalLogin(message = {}) {
    const tab = await getActiveTab();
    if (!tab?.id) throw new Error('No active browser tab is available.');
    const tabUrl = cleanPortalUrl(tab.url || '');
    const tabHost = hostOf(tabUrl);
    if (!tabUrl || !tabHost) {
      throw new Error('Open an HTTPS employer login or sign-up page first.');
    }
    const target = message.target === 'account' ? 'account' : 'shared';
    const confirmHost = String(message.confirmHost || '').trim().toLowerCase();
    if (target === 'shared' && confirmHost !== tabHost) {
      throw new Error(`Confirm filling your shared password on ${tabHost} first.`);
    }
    const revealed = await revealPortalPassword({ target, accountId: message.accountId });
    if (target === 'account') {
      const expected = accountHost(revealed, revealed.siteKey);
      if (!expected) {
        throw new Error(`This saved login has no verified host for ${tabHost}.`);
      }
      if (expected !== tabHost) {
        throw new Error(`This saved login belongs to ${expected}, not ${tabHost}.`);
      }
    }
    const results = await executeWithDeps({
      target: { tabId: tab.id },
      func: fillPortalCredentials,
      args: [
        {
          email: revealed.email,
          username: revealed.username,
          password: revealed.password,
          expectedHost: tabHost,
        },
      ],
    });
    const out = results?.[0]?.result || { filled: [], host: tabHost };
    return { filled: Array.isArray(out.filled) ? out.filled : [], host: tabHost };
  }

  async function listInboxThreads(message = {}) {
    const settings = await getSettings();
    if (!settings.connectionToken) {
      return { connected: false, address: '', unreadCount: 0, total: 0, threads: [] };
    }
    const params = new URLSearchParams();
    params.set('folder', boundedText(message.folder || 'inbox', 20) || 'inbox');
    params.set('limit', String(Math.min(50, Math.max(1, Number(message.limit) || 15))));
    if (message.q) params.set('q', boundedText(message.q, 160));
    if (message.unread) params.set('unread', '1');
    if (message.applicationId) params.set('application', boundedText(message.applicationId, 80));
    const res = await apiRequest(`/inbox/threads?${params.toString()}`, { method: 'GET' }, settings);
    const threads = (Array.isArray(res?.threads) ? res.threads : [])
      .filter(isRecord)
      .map((t) => ({
        id: boundedText(t.id, 80),
        applicationId: boundedText(t.applicationId, 80),
        subject: boundedText(t.subject, 240),
        counterpart: boundedText(t.counterpart, 180),
        counterpartName: boundedText(t.counterpartName, 120),
        preview: boundedText(t.preview, 240),
        label: boundedText(t.label, 40),
        unreadCount: Math.max(0, Number(t.unreadCount || 0)),
        lastDirection: boundedText(t.lastDirection, 20),
        lastMessageAt: t.lastMessageAt || null,
        jobTitle: boundedText(t.jobTitle, 140),
        jobCompany: boundedText(t.jobCompany, 120),
      }));
    return {
      connected: true,
      address: boundedText(res?.address, 180),
      unreadCount: Math.max(0, Number(res?.unreadCount || 0)),
      total: Math.max(0, Number(res?.total || threads.length)),
      threads,
    };
  }

  async function getInboxThread(message = {}) {
    const settings = await getSettings();
    if (!settings.connectionToken) throw new Error('Connect Linear Job first.');
    const id = boundedText(message.id, 80);
    if (!id) throw new Error('Missing thread id.');
    const res = await apiRequest(`/inbox/threads/${encodeURIComponent(id)}`, { method: 'GET' }, settings);
    const messages = (Array.isArray(res?.messages) ? res.messages : [])
      .filter(isRecord)
      .map((m) => ({
        id: m.id,
        direction: boundedText(m.direction, 20),
        fromAddress: boundedText(m.fromAddress, 180),
        fromName: boundedText(m.fromName, 120),
        subject: boundedText(m.subject, 240),
        bodyText: String(m.bodyText || '').slice(0, 20_000),
        receivedAt: m.receivedAt || null,
        senderVerified: m.senderVerified === true,
      }));
    const t = isRecord(res?.thread) ? res.thread : {};
    return {
      thread: {
        id: boundedText(t.id, 80),
        applicationId: boundedText(t.applicationId, 80),
        subject: boundedText(t.subject, 240),
        counterpart: boundedText(t.counterpart, 180),
        label: boundedText(t.label, 40),
        unreadCount: Math.max(0, Number(t.unreadCount || 0)),
      },
      messages,
    };
  }

  async function markInboxThreadRead(message = {}) {
    const settings = await getSettings();
    if (!settings.connectionToken) throw new Error('Connect Linear Job first.');
    const id = boundedText(message.id, 80);
    if (!id) throw new Error('Missing thread id.');
    const res = await apiRequest(`/inbox/threads/${encodeURIComponent(id)}/read`, { method: 'POST' }, settings);
    return { ok: true, updated: Number(res?.updated || 0), unreadCount: Math.max(0, Number(res?.unreadCount || 0)) };
  }

  async function uploadResume(message = {}) {
    const settings = await getSettings();
    if (!settings.connectionToken) throw new Error('Connect Linear Job first.');
    const rawName = boundedText(message.filename, 180).replace(/[\\/]/g, '_');
    if (!rawName || !ALLOWED_RESUME_EXTENSIONS.test(rawName)) {
      throw new Error('Upload a PDF, DOCX, or TXT résumé file.');
    }
    const bytes = decodeBase64Bytes(message.base64);
    const mimeType =
      boundedText(message.mimeType, 120) ||
      (/\.pdf$/i.test(rawName)
        ? 'application/pdf'
        : /\.docx$/i.test(rawName)
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'text/plain');
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: mimeType }), rawName);
    const title = boundedText(message.title, 160);
    if (title) form.append('title', title);

    const doFetch = fetchImpl || globalThis.fetch;
    let response;
    try {
      response = await doFetch(`${settings.apiBase}${API_PREFIX}/resumes`, {
        method: 'POST',
        credentials: 'omit',
        headers: {
          Accept: 'application/json',
          ...companionHeaders,
          Authorization: `Bearer ${settings.connectionToken}`,
        },
        body: form,
        signal: AbortSignal.timeout(Math.max(API_FETCH_TIMEOUT_MS, 60_000)),
      });
    } catch (error) {
      if (error?.name === 'AbortError' || error?.name === 'TimeoutError') {
        throw new Error('Résumé upload timed out. Try again.');
      }
      throw new Error(error?.message || 'Résumé upload failed.');
    }
    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (requireCurrentConnection) await requireCurrentConnection(settings);
    if (!response.ok) {
      const code = typeof body?.code === 'string' ? boundedText(body.code, 40) : '';
      if (response.status === 401 && onAuthFailure) {
        await Promise.resolve(onAuthFailure(settings, code)).catch(() => {});
      }
      const err = new Error(
        body?.error ||
          body?.message ||
          (response.status === 401
            ? 'Connect the extension with a fresh token from Linear Job.'
            : `Could not upload résumé (HTTP ${response.status}).`),
      );
      err.status = response.status;
      if (code) err.code = code;
      throw err;
    }
    const resumeObj = isRecord(body?.resume) ? body.resume : isRecord(body) ? body : {};
    const id = boundedText(body?.id || resumeObj.id, 80);
    return {
      id,
      ...(isRecord(body?.resume) ? { resume: body.resume } : {}),
    };
  }

  return {
    getPortalCredentials,
    revealPortalPassword,
    savePortalAccount,
    fillPortalLogin,
    uploadResume,
    listInboxThreads,
    getInboxThread,
    markInboxThreadRead,
  };
}
