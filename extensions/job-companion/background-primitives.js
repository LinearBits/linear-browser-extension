// Low-level pure helpers shared across background service-worker modules.
// Concatenated into background.bundle.js before background-helpers.js.

export function uniqueId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function shortHash(value) {
  let hash = 0x811c9dc5;
  for (const char of String(value || '')) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function boundedText(value, maxLength = 160) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return Array.from(String(value).trim()).slice(0, maxLength).join('');
}

export function boundedStringList(value, maxItems = 8, maxLength = 80) {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return [...new Set(values.map((item) => boundedText(item, maxLength)).filter(Boolean))].slice(
    0,
    maxItems,
  );
}

export function boundedNumber(value, min, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(max, Math.max(min, value));
}

export function isoTimestamp(value) {
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

export function originPattern(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return `${url.origin}/*`;
  } catch {
    return '';
  }
}

export function originPatterns(rawUrls) {
  return [
    ...new Set((Array.isArray(rawUrls) ? rawUrls : [rawUrls]).map(originPattern).filter(Boolean)),
  ].sort();
}

export function escapeCsvField(value) {
  let text = String(value ?? '');
  // Titles and companies come from the posting's page: a cell starting with a
  // formula character runs as a formula when the export is opened.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (!/[",\r\n]/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

export function normalizeExportTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  return isoTimestamp(value);
}

export function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** A new tab; a notification can be clicked while the browser has no window, so one is opened then. */
export async function openTabAnywhere(extensionApi, options) {
  try {
    return await extensionApi.tabs.create(options);
  } catch (error) {
    const opened = await extensionApi.windows?.create?.({ url: options.url, focused: true });
    if (!opened) throw error;
    return opened.tabs?.[0];
  }
}

export function parseContentDispositionFilename(header, fallback = 'Resume.pdf') {
  const raw = String(header || '');
  const star = /filename\*\s*=\s*(?:[\w-]*'[\w-]*')?([^;]+)/i.exec(raw);
  if (star) {
    try {
      const clean = decodeURIComponent(star[1].trim()).replace(/["\\/:*?<>|]+/g, '_');
      if (clean) return boundedText(clean, 140);
    } catch {
      // Fall through.
    }
  }
  const plain = /filename\s*=\s*("([^"]+)"|[^;]+)/i.exec(raw);
  const picked = plain
    ? String(plain[2] || plain[1] || '')
        .trim()
        .replace(/["\\/:*?<>|]+/g, '_')
    : '';
  return boundedText(picked, 140) || fallback;
}

export function sameWorkspaceOrigin(left, right) {
  try {
    const normalize = (value) => {
      const url = new URL(value);
      if (url.hostname === 'www.linearbits.com') url.hostname = 'linearbits.com';
      if (url.hostname === '127.0.0.1') url.hostname = 'localhost';
      return url.origin;
    };
    return normalize(left) === normalize(right);
  } catch {
    return false;
  }
}

// Feed badges are inserted into the page's own DOM, where its scripts can read them. A page may
// only ask about links on its own site, never plant links to other boards to read your history.
export function samePageSiteUrls(urls, pageUrl) {
  let page;
  try {
    page = new URL(String(pageUrl || ''));
  } catch {
    return [];
  }
  const site = (url) => url.hostname.toLowerCase().replace(/^www\./, '');
  return (Array.isArray(urls) ? urls : []).filter((raw) => {
    try {
      const url = new URL(String(raw || ''));
      return url.protocol === page.protocol && site(url) === site(page);
    } catch {
      return false;
    }
  });
}

export function escapeOmniboxXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
