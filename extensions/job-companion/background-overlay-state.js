// What the in-page companion shows for the job on a tab, and how messages
// reach the overlay in that tab.
import { deriveSkillBuckets, localAtsFallback } from './background-helpers.js';
import { aiApplyIsJobBoardUrl } from './ai-apply-helpers.js';
import { JOB_STAGE_LABELS } from './background-lookup.js';

const OVERLAY_FILES = ['job-overlay-ui.js', 'job-overlay-tools.js', 'job-overlay.js'];

/** Whether the user hid Companion on the page's site. */
export function siteSnoozed(prefs, pageUrl) {
  try {
    const domain = new URL(pageUrl || '').hostname.toLowerCase();
    return prefs.snoozedDomains.some((d) => domain === d || domain.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

/** Sends a message to the overlay of a tab, loading the overlay there first when it is missing. */
export async function messageOverlay(extensionApi, tabId, message, { files = OVERLAY_FILES, allFrames = false } = {}) {
  const send = () =>
    Promise.resolve(extensionApi.tabs?.sendMessage?.(tabId, message)).catch(() => null);
  const first = await send();
  if (first?.ok) return first;
  try {
    await extensionApi.scripting.executeScript({ target: { tabId, ...(allFrames ? { allFrames } : {}) }, files });
  } catch {
    return null;
  }
  return send();
}

export function createOverlayState(deps) {
  const {
    companionKit,
    getAiApplyRunner,
    getSettings,
    readBootstrapCache,
    readOverlayPrefs,
    extractFromTab,
    probeApplicationFrames,
    lookupStatus,
    maybeRefreshTrackedJob,
    catalogMatch,
    fetchExtensionJobFit,
  } = deps;

  return async function readOverlayState(tabId, tabUrl) {
    const prefs = await readOverlayPrefs();
    const snoozed = siteSnoozed(prefs, tabUrl);
    const aiApplyRunner = getAiApplyRunner?.();
    const [job, frameIds, cachedBoot, aiApplyHud] = await Promise.all([
      extractFromTab(tabId, tabUrl).catch(() => null),
      probeApplicationFrames(tabId).catch(() => []),
      readBootstrapCache(),
      aiApplyRunner?.hudForTab?.(tabId).catch(() => null) || null,
    ]);
    if (!job && !frameIds.length) {
      return {
        ok: true,
        pillEnabled: prefs.pillEnabled,
        snoozed,
        hasJob: false,
        hasApplyForm: false,
        aiApplyHud,
        canQueueAiApply: false,
      };
    }
    const refreshSettings = await getSettings();
    const [statusInfo, catalog, fit] = job
      ? await Promise.all([
          lookupStatus(job),
          catalogMatch(job).catch(() => ({ offline: true })),
          fetchExtensionJobFit(job).catch(() => null),
        ])
      : [{ status: 'untracked' }, null, null];
    if (job) await maybeRefreshTrackedJob(job, statusInfo, refreshSettings).catch(() => {});
    const buckets = deriveSkillBuckets(job || {}, cachedBoot);
    const rating = job ? companionKit.ratePosting(job, catalog) : null;
    const policy = job?.insights?.policySignals || null;
    const riskLevel =
      rating?.level === 'high' ? 'high' : rating?.level === 'caution' ? 'warn' : 'unknown';
    let riskSummary = rating
      ? `${rating.label}. ${rating.summary} Evidence rating, not proof of safety.`
      : 'Posting not assessed';
    if (
      (policy?.sponsorship === 'no' || fit?.sponsorship === 'no') &&
      cachedBoot?.profileSummary?.requiresSponsorship === true
    ) {
      riskSummary += ' Eligibility: posting states visa sponsorship is not offered.';
    }
    // A Linear Jobs score and this browser's estimate are never shown as one.
    const serverMatch =
      fit?.matched && typeof fit.score === 'number'
        ? fit.score
        : typeof statusInfo.matchScore === 'number'
          ? statusInfo.matchScore
          : null;
    const localMainMatch =
      serverMatch === null && job && cachedBoot?.mainResume
        ? companionKit.matchJobToMainResume?.(job, cachedBoot.mainResume) : null;
    const estimate =
      serverMatch === null && job ? (localMainMatch?.score ?? localAtsFallback(job, cachedBoot).overallScore) : null;
    const matchSource = companionKit.fitScoreSource(
      serverMatch === null ? { source: localMainMatch ? 'main-resume-local' : 'local-fallback' } : fit?.matched ? fit : {},
    );
    const aiApplySummary = aiApplyRunner?.getState
      ? await aiApplyRunner.getState({ refresh: false }).catch(() => null)
      : null;
    const jobStatus = statusInfo.status || 'untracked';
    const canQueueAiApply = Boolean(
      job &&
      refreshSettings?.connectionToken &&
      aiApplySummary?.status?.entitled !== false &&
      (jobStatus === 'untracked' || jobStatus === 'saved') &&
      !aiApplyIsJobBoardUrl(job.applyUrl || job.url || tabUrl || ''),
    );
    return {
      ok: true,
      pillEnabled: prefs.pillEnabled,
      snoozed,
      hasJob: Boolean(job),
      hasApplyForm: frameIds.length > 0,
      aiApplyHud,
      canQueueAiApply,
      status: jobStatus,
      statusLabel: JOB_STAGE_LABELS[jobStatus] || 'Untracked',
      known: statusInfo.known || null,
      possibleDuplicate: statusInfo.possibleDuplicate
        ? { text: statusInfo.possibleDuplicate.text }
        : null,
      matchScore: serverMatch,
      matchEstimate: estimate,
      matchTitle: serverMatch === null && estimate === null ? '' : matchSource.title,
      riskLevel,
      riskSummary,
      postingRating: rating
        ? { score: rating.score, label: rating.label, level: rating.level }
        : null,
      matchedSkills:
        Array.isArray(fit?.matchedSkills) && fit.matchedSkills.length
          ? fit.matchedSkills
          : Array.isArray(localMainMatch?.matchedSkills) && localMainMatch.matchedSkills.length
            ? localMainMatch.matchedSkills
          : buckets.matched,
      missingSkills:
        Array.isArray(fit?.missingSkills) && fit.missingSkills.length
          ? fit.missingSkills
          : buckets.missing,
      riskTerms: buckets.risks,
      warmContactsCount: typeof fit?.warmContactsCount === 'number' ? fit.warmContactsCount : 0,
      warmContacts: Array.isArray(fit?.warmContacts) ? fit.warmContacts : [],
      reapplyConflict: fit?.reapplyConflict || null,
      ghostScore: typeof fit?.ghostScore === 'number' ? fit.ghostScore : null,
      sponsorship: fit?.sponsorship || '',
      recommendedResumeTitle: fit?.recommendedResumeTitle || '',
    };
  };
}
