/**
 * Shrink-only ceiling table for production JS/TS files exceeding
 * `MAX_PRODUCTION_FILE_LINES` (600 LOC).
 *
 * Re-seed with: `node scripts/check-arch.mjs --print-ratchet`
 */
export const MAX_PRODUCTION_FILE_LINES = 600;

export const FILE_SIZE_RATCHET = {
  'extensions/creators/src/teleprompter/promptTranscript.ts': 899,
  'extensions/creators/src/teleprompter/TeleprompterHeaderBar.tsx': 723,
  'extensions/creators/src/teleprompter/TeleprompterStudioDeck.tsx': 701,
  'extensions/creators/src/teleprompter/TeleprompterViewport.tsx': 712,
  'extensions/job-companion/ai-apply.js': 679,
  'extensions/job-companion/background-helpers.js': 634,
  'extensions/job-companion/background-outbox.js': 673,
  'extensions/job-companion/background-surfaces.js': 790,
  'extensions/job-companion/background.js': 1017,
  'extensions/job-companion/job-overlay.js': 667,
  'extensions/job-companion/popup-apply.js': 987,
  'extensions/job-companion/popup-format.js': 944,
  'extensions/job-companion/popup-insights.js': 722,
  'extensions/job-companion/popup.js': 1141,
  'services/ai-apply-worker/worker.mjs': 781,
};
