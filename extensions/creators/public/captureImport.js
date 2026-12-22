export const SCRIPT_PREFIX = 'captureScriptV2:';
export const SELECTED_KEY = 'captureSelectedScriptV2';

const MAX_TRANSCRIPT_BYTES = 2_000_000;
const CATEGORIES = new Set([
  'flagship',
  'merged',
  'patterns',
  'problems',
  'methods',
  'curriculum',
  'origin',
  'platform',
  'founder',
  'campaigns',
  'shorts',
  'archive',
]);
const STATUSES = new Set(['draft', 'review', 'ready', 'recorded', 'published']);

function normalizeMetadata(value) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object') return null;
  const fields = {
    series: 160,
    pattern: 160,
    keyConcept: 500,
    thumbnailIdea: 500,
    youtubeDesc: 4000,
  };
  for (const [key, max] of Object.entries(fields)) {
    if (typeof value[key] !== 'string' || value[key].length > max) return null;
  }
  const validList = (items, maxItems, maxLength) =>
    Array.isArray(items) &&
    items.length <= maxItems &&
    items.every((item) => typeof item === 'string' && item.length <= maxLength);
  if (
    !CATEGORIES.has(value.categoryId) ||
    !STATUSES.has(value.productionStatus) ||
    !validList(value.tags, 24, 64) ||
    !validList(value.visualCues, 24, 300)
  )
    return null;
  return {
    categoryId: value.categoryId,
    series: value.series,
    pattern: value.pattern,
    productionStatus: value.productionStatus,
    keyConcept: value.keyConcept,
    thumbnailIdea: value.thumbnailIdea,
    youtubeDesc: value.youtubeDesc,
    tags: value.tags,
    visualCues: value.visualCues,
  };
}

export function normalizeCaptureTransfer(value, senderOrigin) {
  if (!value || typeof value !== 'object' || value.schema !== 1) return null;
  const source = value.source;
  if (!source || typeof source !== 'object') return null;
  const metadata = normalizeMetadata(value.metadata);
  if (metadata === null) return null;
  if (
    typeof value.title !== 'string' ||
    !value.title.trim() ||
    value.title.length > 160 ||
    typeof value.transcript !== 'string' ||
    !value.transcript.trim() ||
    new TextEncoder().encode(value.transcript).byteLength > MAX_TRANSCRIPT_BYTES ||
    source.origin !== senderOrigin ||
    !['accountId', 'scriptId', 'versionId', 'versionLabel', 'updatedAt'].every(
      (key) =>
        typeof source[key] === 'string' &&
        source[key].trim().length > 0 &&
        source[key].length <= 200,
    )
  )
    return null;
  return {
    title: value.title.trim(),
    transcript: value.transcript,
    ...(metadata ? { metadata } : {}),
    source: {
      origin: source.origin,
      accountId: source.accountId,
      scriptId: source.scriptId,
      versionId: source.versionId,
      versionLabel: source.versionLabel,
      updatedAt: source.updatedAt,
    },
  };
}

export function captureSourceKey(source) {
  return JSON.stringify([source.origin, source.accountId, source.scriptId, source.versionId]);
}

export function mergeCaptureImport(existing, transfer, id, now) {
  const sameSource = existing?.source?.key === captureSourceKey(transfer.source);
  const previousTime = sameSource ? Date.parse(existing.updatedAt) : NaN;
  const updatedAt = Number.isFinite(previousTime)
    ? new Date(Math.max(Date.parse(now), previousTime + 1)).toISOString()
    : now;
  return {
    id,
    title: transfer.title,
    transcript: transfer.transcript,
    createdAt: sameSource && typeof existing.createdAt === 'string' ? existing.createdAt : now,
    updatedAt,
    bookmarks: sameSource && Array.isArray(existing.bookmarks) ? existing.bookmarks : [],
    retakes: sameSource && Array.isArray(existing.retakes) ? existing.retakes : [],
    // Edited talking points are the creator's own; a new version of the text does not replace them.
    ...(sameSource && typeof existing.points === 'string' ? { points: existing.points } : {}),
    ...(transfer.metadata || (sameSource && existing?.metadata)
      ? { metadata: transfer.metadata || existing.metadata }
      : {}),
    source: {
      ...transfer.source,
      key: captureSourceKey(transfer.source),
      importedAt: updatedAt,
    },
  };
}
