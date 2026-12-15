// The server's daily plan is the source of truth for goal and progress
// counts; this browser's own activity log only stands in while offline.
import { isRecord } from './background-helpers.js';

export const DAILY_PLAN_KEY = 'linearJobDailyPlanCacheV1';
const PLAN_STALE_MS = 5 * 60_000;
const PLAN_MAX_AGE_MS = 60 * 60_000;

function localDayKey(now) {
  const date = new Date(now);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function count(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : null;
}

export function createDailyPlan(deps) {
  const { extensionApi, getSettings, apiRequest, WEEKLY_GOAL_KEY } = deps;
  let refreshing = null;

  async function readCached(now = Date.now()) {
    const entry = (await extensionApi.storage.local.get(DAILY_PLAN_KEY))?.[DAILY_PLAN_KEY];
    if (!isRecord(entry) || entry.day !== localDayKey(now)) return null;
    const age = now - Number(entry.at || 0);
    return age >= 0 && age <= PLAN_MAX_AGE_MS ? { ...entry, stale: age > PLAN_STALE_MS } : null;
  }

  async function remember(plan, now = Date.now()) {
    const weeklyGoal = count(plan?.weeklyGoal);
    const entry = {
      at: now,
      day: localDayKey(now),
      weeklyGoal: weeklyGoal && weeklyGoal >= 1 && weeklyGoal <= 200 ? weeklyGoal : null,
      appliedThisWeek: count(plan?.appliedThisWeek),
      appliedToday: count(plan?.appliedToday),
      streak: count(plan?.streak),
    };
    await extensionApi.storage.local.set({
      [DAILY_PLAN_KEY]: entry,
      ...(entry.weeklyGoal ? { [WEEKLY_GOAL_KEY]: entry.weeklyGoal } : {}),
    });
    return entry;
  }

  async function getDailyPlan() {
    const settings = await getSettings();
    if (!settings.connectionToken) return { connected: false, plan: null };
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      const query = tz ? `?tz=${encodeURIComponent(tz)}` : '';
      const res = await apiRequest(`/daily-plan${query}`, { method: 'GET' }, settings);
      const plan = res?.plan || res;
      if (isRecord(plan)) await remember(plan);
      return { connected: true, plan };
    } catch (error) {
      if (error?.code === 'connection_changed') throw error;
      return { connected: true, offline: true, plan: null, error: error?.message || '' };
    }
  }

  function refreshInBackground() {
    if (!refreshing) {
      refreshing = getDailyPlan()
        .catch(() => null)
        .finally(() => {
          refreshing = null;
        });
    }
    return refreshing;
  }

  // Counts for the popup's Today card: fetched when stale, cached otherwise.
  async function todayCounts() {
    if (!(await getSettings()).connectionToken) return { source: 'local' };
    let cached = await readCached();
    if (!cached || cached.stale) {
      await refreshInBackground();
      cached = await readCached();
    }
    if (!cached || cached.appliedThisWeek == null) return { source: 'local' };
    return {
      source: 'server',
      weeklyGoal: cached.weeklyGoal,
      appliedThisWeek: cached.appliedThisWeek,
      appliedToday: cached.appliedToday,
      streak: cached.streak,
      at: new Date(cached.at).toISOString(),
    };
  }

  // The bridge's companion summary never waits on the network.
  async function withServerCounts(summary) {
    if (!(await getSettings()).connectionToken) return summary;
    const cached = await readCached();
    if (!cached || cached.stale) void refreshInBackground();
    if (!cached || cached.appliedThisWeek == null) return summary;
    return {
      ...summary,
      weekApplied: cached.appliedThisWeek,
      ...(cached.appliedToday != null ? { appliedToday: cached.appliedToday } : {}),
      ...(cached.weeklyGoal ? { weeklyGoal: cached.weeklyGoal } : {}),
      ...(cached.streak != null ? { streak: cached.streak } : {}),
      countsSource: 'server',
    };
  }

  return { getDailyPlan, todayCounts, withServerCounts };
}
