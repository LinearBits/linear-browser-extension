// AI Apply controls shared by the extension and the self-hosted worker:
// version pauses, emailed-link trust, approved answers, proof screenshots
// and the hand-off text each surface shows. Self-contained (no background imports).
import {
  AI_APPLY_REVIEW_REASON,
  AI_APPLY_UPDATE_MESSAGE,
  aiApplyIsRecognizedAtsHost,
  aiApplyIsRecord,
  aiApplyRegistrableDomain,
  aiApplyText,
} from './ai-apply-helpers.js';

export const AI_APPLY_PROOF_MAX_BYTES = 1.5 * 1024 * 1024;

// Hosts that serve many unrelated customers: sharing one proves nothing.
const AI_APPLY_MULTI_TENANT_DOMAINS = new Set([
  'google.com',
  'googleusercontent.com',
  'forms.gle',
  'goo.gl',
  'office.com',
  'office365.com',
  'microsoft.com',
  'microsoftonline.com',
  'live.com',
  'outlook.com',
  'sharepoint.com',
  'typeform.com',
  'notion.site',
  'notion.so',
  'airtable.com',
  'jotform.com',
  'surveymonkey.com',
  'wufoo.com',
  'formstack.com',
  'dropbox.com',
  'box.com',
  'bit.ly',
  'linktr.ee',
  'github.io',
  'gitlab.io',
  'herokuapp.com',
  'vercel.app',
  'netlify.app',
  'pages.dev',
  'workers.dev',
  'web.app',
  'firebaseapp.com',
  'appspot.com',
  'azurewebsites.net',
  'cloudfront.net',
  'amazonaws.com',
  'wixsite.com',
  'squarespace.com',
  'webflow.io',
  'carrd.co',
  'framer.website',
]);

export function aiApplyIsMultiTenantHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!host) return true;
  const labels = host.split('.');
  for (let index = 0; index < labels.length - 1; index += 1) {
    if (AI_APPLY_MULTI_TENANT_DOMAINS.has(labels.slice(index).join('.'))) return true;
  }
  return false;
}

const AI_APPLY_GENERIC_ATS_LABELS = new Set([
  'www',
  'boards',
  'job-boards',
  'jobs',
  'apply',
  'careers',
  'app',
  'api',
  'my',
  'secure',
  'login',
  'auth',
  'account',
  'accounts',
  'hire',
  'recruiting',
  'embed',
]);

/** The employer tenant on a shared ATS domain: `acme` in acme.bamboohr.com or boards.greenhouse.io/acme. */
export function aiApplyAtsTenant(rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl || ''));
  } catch {
    return '';
  }
  const host = url.hostname.toLowerCase().replace(/\.+$/, '');
  if (!aiApplyIsRecognizedAtsHost(host)) return '';
  const domain = aiApplyRegistrableDomain(host);
  const sub = host.slice(0, Math.max(0, host.length - domain.length - 1));
  const first = sub.split('.')[0] || '';
  if (first && !AI_APPLY_GENERIC_ATS_LABELS.has(first)) {
    return first.replace(/^careers-/, '');
  }
  let segment = '';
  try {
    segment = decodeURIComponent(url.pathname.split('/')[1] || '').toLowerCase();
  } catch {
    return '';
  }
  if (segment === 'embed') return String(url.searchParams.get('for') || '').toLowerCase();
  return /^[a-z0-9][a-z0-9_.-]{0,80}$/.test(segment) ? segment : '';
}

function siteKeyTenant(siteKey) {
  const value = aiApplyText(siteKey, 300).toLowerCase();
  const separator = value.indexOf(':');
  if (separator < 1) return '';
  const [host, tenant] = value.slice(separator + 1).split('/');
  if (tenant) return tenant;
  return aiApplyAtsTenant(`https://${host}/`);
}

/**
 * Emailed verification links open only on the employer's own domain, or on
 * the same ATS tenant as the application; never on a multi-tenant host.
 */
export function aiApplyVerificationLinkTrusted(link, { applyUrls = [], allowedOrigins = [], siteKey = '' } = {}) {
  if (!link?.hostname || aiApplyIsMultiTenantHost(link.hostname)) return false;
  const linkDomain = aiApplyRegistrableDomain(link.hostname);
  const linkIsAts = aiApplyIsRecognizedAtsHost(link.hostname);
  const tenants = new Set(
    [siteKeyTenant(siteKey), ...applyUrls.map((raw) => aiApplyAtsTenant(raw))].filter(Boolean),
  );
  for (const raw of [...applyUrls, ...allowedOrigins]) {
    let site;
    try {
      site = new URL(String(raw || ''));
    } catch {
      continue;
    }
    if (aiApplyIsMultiTenantHost(site.hostname)) continue;
    if (aiApplyRegistrableDomain(site.hostname) !== linkDomain) continue;
    if (!linkIsAts && !aiApplyIsRecognizedAtsHost(site.hostname)) return true;
    const tenant = aiApplyAtsTenant(link.href);
    if (tenant && tenants.has(tenant)) return true;
  }
  return false;
}

export function aiApplyQuestionKey(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/\(required\)|\*/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .slice(0, 300);
}

/** The user's approved answers from the claim packet, by question key, kept verbatim. */
export function aiApplyApprovedAnswers(packet) {
  const source = Array.isArray(packet?.approvedAnswers)
    ? packet.approvedAnswers
    : Array.isArray(packet?.approved?.answers)
      ? packet.approved.answers
      : [];
  const byQuestion = new Map();
  for (const item of source.slice(0, 100)) {
    if (!aiApplyIsRecord(item) || typeof item.answer !== 'string' || !item.answer) continue;
    const key = aiApplyQuestionKey(item.question);
    if (key && !byQuestion.has(key)) byQuestion.set(key, item.answer.slice(0, 20_000));
  }
  return byQuestion;
}

export function aiApplyApprovedAnswerFor(approved, question) {
  if (!approved?.size) return null;
  for (const candidate of [question?.label, question?.key]) {
    const key = aiApplyQuestionKey(candidate);
    if (key && approved.has(key)) return approved.get(key);
  }
  return null;
}

function aiApplyDataUrlBlob(dataUrl) {
  const match = /^data:(image\/(?:png|jpeg));base64,(.+)$/.exec(String(dataUrl || ''));
  if (!match) return null;
  const bytes = Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0));
  return new Blob([bytes], { type: match[1] });
}

/**
 * A screenshot of the run's tab, only while that tab is active in a focused
 * window (captureVisibleTab shows whatever is in front). null otherwise.
 */
/** Whether dotted `version` is at least `required` ("0.9.10" > "0.9.9"); false when either is missing. */
export function aiApplyVersionAtLeast(version, required) {
  const parts = (value) =>
    String(value || '')
      .split(/[.+-]/)
      .slice(0, 3)
      .map((part) => Number.parseInt(part, 10) || 0);
  if (!String(version || '').trim() || !String(required || '').trim()) return false;
  const have = parts(version);
  const need = parts(required);
  for (let index = 0; index < 3; index += 1) {
    if ((have[index] || 0) !== (need[index] || 0)) return (have[index] || 0) > (need[index] || 0);
  }
  return true;
}

// Chrome lets captureVisibleTab capture a tab only with <all_urls> (or an
// activeTab grant, which a background run tab never has).
export const AI_APPLY_PROOF_ORIGIN = '<all_urls>';

export async function aiApplyProofPermission(api) {
  if (!api?.permissions?.contains) return false;
  try {
    return Boolean(await api.permissions.contains({ origins: [AI_APPLY_PROOF_ORIGIN] }));
  } catch {
    return false;
  }
}

/** Proof screenshots are opt-in: the user's switch and Chrome's permission must both be on. */
export async function aiApplyProofAllowed(api, state) {
  return aiApplyIsRecord(state) && state.proofScreenshots === true && (await aiApplyProofPermission(api));
}

// The run's window when its tab is the active tab of a focused window, else 0.
async function aiApplyRunTabWindow(api, tabId) {
  const tab = await api.tabs.get(tabId);
  if (!tab?.active || !tab.windowId) return 0;
  const window = await api.windows.get(tab.windowId);
  return window?.focused ? tab.windowId : 0;
}

export async function aiApplyCaptureRunTab(api, ctx) {
  if (!ctx?.tabId || !api?.tabs?.captureVisibleTab || !api.tabs?.get || !api.tabs?.query || !api.windows?.get) {
    return null;
  }
  try {
    for (const quality of [70, 45]) {
      // Checked before and after every capture: the user may switch tabs in between.
      const windowId = await aiApplyRunTabWindow(api, ctx.tabId);
      if (!windowId) return null;
      const image = await api.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality });
      const [active] = (await api.tabs.query({ active: true, windowId })) || [];
      if (active?.id !== ctx.tabId) return null;
      const blob = aiApplyDataUrlBlob(image);
      if (blob && blob.size <= AI_APPLY_PROOF_MAX_BYTES) return blob;
    }
  } catch {
    // No proof is better than a failed run.
  }
  return null;
}

/** Status text for a needs_user ending or a pause, written for where the user is. */
export function aiApplyHandOffText(reason, { surface = 'extension', title = 'this job', company = 'the employer' } = {}) {
  const job = `${title} at ${company}`;
  const value = String(reason || '');
  if (value === 'update') {
    return surface === 'worker'
      ? 'This worker runs an outdated AI Apply runner. Update the worker checkout and restart it.'
      : AI_APPLY_UPDATE_MESSAGE;
  }
  if (value === 'scope') {
    return surface === 'worker'
      ? "This worker's token doesn't allow AI Apply. Create a token with AI Apply in Linear Jobs → AI Apply → Setup, set AI_APPLY_PROFILE_DIR to a new directory and restart the worker."
      : "This browser's connection doesn't allow AI Apply. Re-pair from Linear Jobs → AI Apply → Setup.";
  }
  if (value === 'reconnect') {
    return surface === 'worker'
      ? "This worker's token was revoked or expired. Create a new token in Linear Jobs, set AI_APPLY_PROFILE_DIR to a new directory and restart the worker."
      : 'Reconnect Job Companion to Linear Jobs to keep using AI Apply.';
  }
  if (value === AI_APPLY_REVIEW_REASON) {
    return `Review the answers AI Apply wrote for ${job} in Linear Jobs → AI Apply. The run continues once you approve them.`;
  }
  if (value === 'uncertain-submit') {
    return surface === 'worker'
      ? `Submit may have gone through for ${job}. Check the employer's email or site before retrying it from Linear Jobs, then restart the worker with --resume.`
      : `Submit may have gone through for ${job}. Check the open tab before retrying.`;
  }
  return surface === 'worker'
    ? `${job} needs you. This worker's browser is not visible: finish the application yourself from Linear Jobs → AI Apply, then restart the worker with --resume.`
    : `AI Apply needs you to finish ${job}`;
}
