/**
 * Shrink-only ceiling table for production JS/TS files exceeding
 * `MAX_PRODUCTION_FILE_LINES` (600 LOC).
 *
 * Re-seed with: `node scripts/check-arch.mjs --print-ratchet`
 */
export const MAX_PRODUCTION_FILE_LINES = 600;

export const FILE_SIZE_RATCHET = {};
