// Shared storage-key, TTL, and limit constants for background.js.
// Concatenated into background.bundle.js before background.js.

import { AI_APPLY_STATE_KEY } from './ai-apply.js';
import { DAILY_PLAN_KEY } from './background-daily-plan.js';
import { CAPTURE_STATE_KEY } from './background-capture.js';
import {
  COMPARE_KEY,
  SITES_KEY,
  SITE_REMINDED_KEY,
  SITE_REMINDER_KEY,
  SITE_ROUNDS_KEY,
  SITE_SEARCH_KEY,
  SKIPPED_KEY,
} from './background-sites.js';
import { JOURNAL_KEY, JOURNAL_PAUSED_KEY, NUDGES_KEY } from './background-journal.js';
import {
  CHECKLISTS_KEY,
  SCRATCH_KEY,
  SESSIONS_KEY,
  SNIPPETS_KEY,
  SPRINT_KEY,
  TOOL_PREFS_KEY,
} from './background-tools.js';

export const SETTINGS_KEY = 'linearJobSettings';
export const OUTBOX_KEY = 'linearJobOutbox';
export const OUTBOX_LOCK_KEY = 'linearJobOutboxLock';
export const DEAD_LETTER_KEY = 'linearJobDeadLetters';
export const STATUS_KEY = 'linearJobStatusCache';
export const NOTES_TAGS_KEY = 'linearJobNotesTags';
export const PENDING_KEY = 'linearJobPendingSubmissions';
export const SYNC_KEY = 'linearJobLastSync';
export const BOOTSTRAP_CACHE_KEY = 'linearJobBootstrapCache';
export const SNAPSHOTS_KEY = 'linearJobSnapshotsV1';
export const OVERLAY_PREFS_KEY = 'linearJobOverlayPrefsV1';
export const ACTIVITY_KEY = 'linearJobActivityV1';
export const MAX_ACTIVITY_ENTRIES = 500;
export const ACTIVITY_TTL_MS = 180 * 24 * 60 * 60 * 1000;
export const ACTIVITY_STATUSES = new Set(['saved', 'applied', 'interviewing', 'offer']);
export const ACCOUNT_ID_KEY = 'linearJobAccountIdV1';
export const ACCOUNT_DATA_KEY = 'linearJobAccountDataV1';
export const ACCOUNT_SCOPED_KEYS = [
  OUTBOX_KEY,
  DEAD_LETTER_KEY,
  STATUS_KEY,
  PENDING_KEY,
  SYNC_KEY,
  BOOTSTRAP_CACHE_KEY,
  SNAPSHOTS_KEY,
  'linearJobNotesTags',
  'linearJobCustomRules',
  'linearJobReminders',
  'linearJobRecentJobsV1',
  SNIPPETS_KEY,
  ACTIVITY_KEY,
  AI_APPLY_STATE_KEY,
  DAILY_PLAN_KEY,
  CAPTURE_STATE_KEY,
  SITE_SEARCH_KEY,
  SKIPPED_KEY,
  COMPARE_KEY,
  JOURNAL_KEY,
  NUDGES_KEY,
  SESSIONS_KEY,
  CHECKLISTS_KEY,
  SCRATCH_KEY,
];
// Can be filled in before the first connection, and then belongs to that account.
export const ADOPTED_KEYS = [
  SITE_SEARCH_KEY,
  SKIPPED_KEY,
  COMPARE_KEY,
  SNIPPETS_KEY,
  JOURNAL_KEY,
  NUDGES_KEY,
  SESSIONS_KEY,
  CHECKLISTS_KEY,
  SCRATCH_KEY,
];
// This browser's own layout, whichever account is connected.
export const DEVICE_SITE_KEYS = [
  SITES_KEY,
  SITE_ROUNDS_KEY,
  SITE_REMINDER_KEY,
  SITE_REMINDED_KEY,
  JOURNAL_PAUSED_KEY,
  SPRINT_KEY,
  TOOL_PREFS_KEY,
];
export const ARCHIVE_SCOPED_KEYS = ACCOUNT_SCOPED_KEYS.filter(
  (key) => key !== STATUS_KEY && key !== BOOTSTRAP_CACHE_KEY && key !== DAILY_PLAN_KEY,
);
export const MAX_ARCHIVED_ACCOUNTS = 5;
export const RETRY_ALARM = 'linear-job-outbox';
export const TRACKING_SCRIPT_PREFIX = 'linear-job-';
export const MAX_OUTBOX_ITEMS = 100;
export const MAX_DEAD_LETTER_ITEMS = 100;
export const MAX_STATUS_CACHE_ENTRIES = 500;
export const MAX_SNAPSHOTS = 25;
export const STATUS_CACHE_TTL_MS = 14 * 24 * 60 * 60 * 1000;
export const PENDING_TTL_MS = 30 * 60 * 1000;
export const RETRY_BASE_MS = 15 * 1000;
export const RETRY_MAX_MS = 60 * 60 * 1000;
export const MAX_RETRY_ATTEMPTS = 12;
export const RETRY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const BY_URL_STATUSES = new Set(['saved', 'in_progress', 'applied']);
export const API_FETCH_TIMEOUT_MS = 30_000;
export const OUTBOX_LOCK_TTL_MS = 30_000;
export const OUTBOX_LOCK_WAIT_MS = 5_000;
export const CUSTOM_RULES_KEY = 'linearJobCustomRules';
export const REMINDERS_KEY = 'linearJobReminders';
export const REMINDER_ALARM_PREFIX = 'linear-job-reminder-';
export const APP_THEME_KEY = 'linearJobAppTheme';
export const WEEKLY_GOAL_KEY = 'linearJobWeeklyGoal';
