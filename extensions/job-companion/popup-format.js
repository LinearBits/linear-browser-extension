const MAX_TEXT_LENGTH = 240;
const POPUP_ELEMENT_IDS = [
  'popupMain',
  'scanProgress',
  'roleOverview',
  'roleIdentity',
  'roleMore',
  'welcomeTitle',
  'findJobs',
  'primaryAction',
  'secondaryActions',
  'stageControl',
  'toggleJobTools',
  'jobTools',
  'workspaceLink',
  'applyTitle',
  'applyCompany',
  'notesCompany',
  'notesPanel',
  'coverLetterPanel',
  'pairHelp',
  'runnerSummary',
  'aiApplyRunnerBar',
  'connectionBadge',
  'connectionBadgeText',
  'appbar',
  'openCommandPalette',
  'paletteShortcutKey',
  'paletteShortcutHelpKey',
  'rescan',
  'themeToggle',
  'dockSidePanel',
  'helpToggle',
  'status',
  'outbox',
  'deadLetterBanner',
  'deadLetterBannerText',
  'deadLetterBannerReview',
  'shortcutHelp',
  'shortcutHelpSummary',
  'workspaceTablist',
  'tab-job',
  'tab-apply',
  'tab-settings',
  'panel-job',
  'panel-apply',
  'panel-settings',
  'companyFavicon',
  'companyAvatar',
  'role',
  'company',
  'location',
  'source',
  'jobStatus',
  'statusSelect',
  'readTimeBadge',
  'complexityBadge',
  'duplicateAlert',
  'postStrip',
  'postAvatar',
  'postAuthor',
  'postHeadline',
  'postOpen',
  'postRoles',
  'catalogMatch',
  'catalogTitle',
  'catalogHint',
  'catalogOpen',
  'catalogFacts',
  'catalogCandidates',
  'catalogMore',
  'catalogMoreSummary',
  'catalogRoles',
  'catalogCapture',
  'deadlineAlert',
  'nextLabel',
  'nextHint',
  'nextAction',
  'importAiApply',
  'save',
  'applied',
  'fill',
  'previewFillBtn',
  'undoFillBtn',
  'highlightJdBtn',
  'editJob',
  'editJobLabel',
  'copySummary',
  'openPitch',
  'jobEditor',
  'editTitle',
  'editCompany',
  'editLocation',
  'applyEdits',
  'cancelEdit',
  'pitchDrawer',
  'pitchInMail',
  'copyInMailPitch',
  'pitchElevator',
  'copyElevatorPitch',
  'pitchSalary',
  'copySalaryPitch',
  'postingHealthCard',
  'postingHealthBadge',
  'postingHealthSummary',
  'postingHealthFlags',
  'refreshPostingRating',
  'policyRadarCard',
  'policyRadarBadge',
  'policyRadarFacts',
  'policyRadarAlert',
  'insightsPanel',
  'insightsSummary',
  'insightFacts',
  'completenessGroup',
  'completeness',
  'completenessText',
  'skillsGroup',
  'skillsMatchBadge',
  'skills',
  'matchedSkillsGroup',
  'matchedSkills',
  'missingSkillsGroup',
  'copyMissingSkills',
  'missingSkills',
  'signalsGroup',
  'signals',
  'feedScannerCard',
  'scanFeedBtn',
  'batchSaveFeedBtn',
  'feedScannerHint',
  'feedCardsList',
  'snapshotCard',
  'saveSnapshotBtn',
  'copySnapshotBtn',
  'snapshotsList',
  'tailorResumeBtn',
  'resumeSelect',
  'resumeFitHint',
  'setActiveResumeBtn',
  'downloadResumePdfBtn',
  'downloadResumeDocxBtn',
  'atsScoreBadge',
  'runAtsScoreBtn',
  'atsScoreSummary',
  'atsMatchedList',
  'atsMissingList',
  'atsSuggestionsList',
  'coverLetterSourceBadge',
  'coverLetterTone',
  'generateCoverLetterBtn',
  'copyCoverLetterBtn',
  'coverLetterOutput',
  'answerSourceBadge',
  'answerQuestionInput',
  'suggestAnswerBtn',
  'copyAnswerBtn',
  'saveAnswerLibraryBtn',
  'answerDraftOutput',
  'inboxUnreadBadge',
  'refreshInboxBtn',
  'inboxAddressText',
  'copyInboxAddressBtn',
  'inboxItemsList',
  'aiApplyToggle',
  'aiApplyState',
  'aiApplyRun',
  'aiApplyQueue',
  'aiApplyRunNowBtn',
  'aiApplyProofToggle',
  'aiApplyOpen',
  'aiApplyTimeline',
  'aiApplyStageMeter',
  'aiApplyStageLabel',
  'aiApplyStageMeta',
  'aiApplyStageBars',
  'aiApplyNeedsJump',
  'aiApplyNeedsText',
  'aiApplyFocusNeedsBtn',
  'salaryCard',
  'salaryTransparency',
  'salaryDisplay',
  'salaryNormalized',
  'marketBenchmarkCard',
  'refreshIntelBtn',
  'marketBenchmarkHint',
  'marketBenchmarkStats',
  'benchP25',
  'benchMedian',
  'benchP75',
  'companyDossierCard',
  'companyOpenRolesBadge',
  'companyDossierSummary',
  'companyDossierFacts',
  'companyPriorList',
  'detectedContactsList',
  'contactNameInput',
  'contactRoleInput',
  'contactEmailInput',
  'contactLinkedinInput',
  'clipContactBtn',
  'savedContactsList',
  'learnPrepCard',
  'learnRoleTrack',
  'learnSeniorityFocus',
  'learnPatternsList',
  'learnTechList',
  'learnRoomsList',
  'openLearnMockBtn',
  'openLearnDojoBtn',
  'openLearnCompanyBtn',
  'pipelineCountBadge',
  'refreshPipelineBtn',
  'pipelineSearchInput',
  'pipelineClearFilters',
  'pipelineStatusFilter',
  'pipelineList',
  'candidateNotes',
  'notesSavedIndicator',
  'tagsList',
  'newTagInput',
  'addTagBtn',
  'quickTags',
  'exportCalendar',
  'activeReminder',
  'reminderDateText',
  'cancelReminder',
  'remind3d',
  'remind7d',
  'remind14d',
  'recentPanel',
  'recentCount',
  'recentSearch',
  'filterAll',
  'filterSaved',
  'filterApplied',
  'filterInterview',
  'filterOffer',
  'recentEmpty',
  'recentJobs',
  'exportCsv',
  'exportJson',
  'clearRecent',
  'openApp',
  'pairFromWebBtn',
  'pendingPairingBanner',
  'pendingPairingText',
  'pendingPairingConnect',
  'pendingPairingCancel',
  'reconnectBanner',
  'reconnectText',
  'reconnectBtn',
  'settingsPanel',
  'apiBase',
  'appBase',
  'connectionToken',
  'connect',
  'clearToken',
  'eraseLocalData',
  'retry',
  'overlayPillToggle',
  'tracking',
  'refreshTrackedJobs',
  'telemetryToggle',
  'telemetryNote',
  'clearSnoozedDomainsBtn',
  'snoozedDomainsNote',
  'customRulesPanel',
  'customRuleSelector',
  'customRuleRole',
  'addCustomRuleBtn',
  'customRulesList',
  'outboxInspectorPanel',
  'outboxItemsList',
  'deadLettersSummary',
  'deadLettersList',
  'exportDeadLetters',
  'clearDeadLetters',
  'notesConflict',
  'notesConflictText',
  'notesConflictTheirs',
  'conflictKeepMine',
  'conflictUseTheirs',
  'conflictCombine',
  'commandPalette',
  'closeCommandPaletteBtn',
  'commandPaletteInput',
  'commandPaletteList',
  'autofillPreviewDialog',
  'closePreviewDialogBtn',
  'autofillPreviewMeta',
  'autofillPreviewList',
  'confirmPreviewFillBtn',
  'selectAllPreviewBtn',
  'aiApplyChip',
  'fitRing',
  'fitRingArc',
  'fitRingValue',
  'fitRingLabel', 'fitSourceCaption', 'handoffMatchNote',
  'heroChips',
  'tab-track',
  'panel-track',
  'applyTabBadge',
  'trackTabBadge',
  'skillMeter',
  'skillMeterFill',
  'skillsProfileHint',
  'payPanel',
  'paySummary',
  'contactsPanel',
  'contactsSummary',
  'resumeSummary',
  'atsPanel',
  'snippetsCount',
  'snippetsEmpty',
  'snippetsList',
  'snippetLabelInput',
  'snippetValueInput',
  'addSnippetBtn',
  'snippetSuggestions',
  'todayCard',
  'goalRingArc',
  'goalRingValue',
  'goalHeadline',
  'goalSubline',
  'weekBars',
  'streakValue',
  'dueFollowUps',
  'dueFollowUpsList',
  'snapshotsCount',
  'connectionSummary',
  'goalSummary',
  'goalInput',
  'goalMinus',
  'goalPlus',
  'customRulesCount',
  'outboxSummary',
  'versionText',
  'roleEmpty',
  'copyLinkBtn',
  'pitchReferral',
  'copyReferralPitch',
  'pitchThanks',
  'copyThanksPitch',
  'whatsNewCard',
  'whatsNewTitle',
  'whatsNewList',
  'dismissWhatsNew',
  'companyResearch',
  'companyResearchLinks',
  'downloadCoverLetterBtn',
  'coverLetterCount',
  'answerCount',
  'snippetsKeyHint',
  'copyRecapBtn',
  'exportActivityBtn',
  'remind1d',
  'appearancePanel',
  'appearanceSummary',
  'themeSeg',
  'accentPicker',
  'toast',
  'toastAction',
  'confettiLayer',
  'personLeadCard',
  'personLeadTitle',
  'personLeadMeta',
  'personLeadName',
  'personLeadCompany',
  'personLeadRole',
  'personLeadRelationship',
  'personLeadFollowUpDays',
  'personLeadNotes',
  'clipPersonLeadBtn',
  'openNetworkCrmBtn',
  'leadOrganizerCard',
  'leadOrgSummary',
  'leadPrioritySelect',
  'leadSourceSelect',
  'leadEmpTypeSelect',
  'leadContractTypeSelect',
  'leadFollowUpDate',
  'leadNextActionInput',
  'saveLeadOrgBtn',
  'leadQuick3dBtn',
  'leadQuick7dBtn',
  'fastTrackCard',
  'fastTrackSpeedBadge',
  'fastTrackSummary',
  'refreshFastTrackBtn',
  'fastTrackLinksGroup',
  'fastTrackLinks',
  'fastTrackWarmGroup',
  'fastTrackWarmList',
  'fastTrackScriptsGroup',
  'fastTrackScriptTabs',
  'fastTrackScriptBody',
  'fastTrackCopyBtn',
  'fastTrackCopyLinkedInBtn',
  'fastTrackPolishBtn',
  'contactRelationshipInput',
  'contactFollowUpInput',
  'openBattlePlanBtn',
  'dailySprintCard',
  'dailySprintTitle',
  'dailySprintDetail',
  'refreshFollowUpsBtn',
  'pipelineTypeFilter',
];
const AVATAR_HUES = ['indigo', 'violet', 'teal', 'sky', 'fuchsia', 'emerald', 'orange', 'cyan'];
const AI_APPLY_OUTCOMES = {
  submitted: 'submitted',
  needs_user: 'needs you',
  failed: 'failed',
  canceled: 'canceled',
  requeued: 'back in the queue',
};

function cleanText(value, maxLength = MAX_TEXT_LENGTH) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function stringList(value, maxItems = 12) {
  const values = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[,|]/)
      : [];
  return [...new Set(values.map((item) => cleanText(item, 80)).filter(Boolean))].slice(0, maxItems);
}

function safeNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value)))
    return Number(value);
  return null;
}

function formatMoney(value, currency) {
  const number = safeNumber(value);
  if (number === null) return '';
  const normalizedCurrency = cleanText(currency, 3).toUpperCase();
  if (!normalizedCurrency) {
    return new Intl.NumberFormat(undefined, {
      maximumFractionDigits: number >= 1000 ? 0 : 2,
    }).format(number);
  }
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: normalizedCurrency,
      maximumFractionDigits: number >= 1000 ? 0 : 2,
    }).format(number);
  } catch {
    return `${normalizedCurrency} ${number.toLocaleString()}`;
  }
}

function salaryLabel(value) {
  if (typeof value === 'string') return cleanText(value, 100);
  if (!value || typeof value !== 'object') return '';
  const formatted = cleanText(value.display || value.formatted || value.text, 100);
  if (formatted) return formatted;
  const minimum = formatMoney(value.min ?? value.minimum, value.currency);
  const maximum = formatMoney(value.max ?? value.maximum, value.currency);
  const exactValue =
    minimum || maximum
      ? ''
      : safeNumber(value.value) !== null
        ? formatMoney(value.value, value.currency)
        : cleanText(value.value, 80);
  const range = minimum && maximum ? `${minimum}–${maximum}` : minimum || maximum || exactValue;
  const period = cleanText(value.unit || value.period, 24).replace(/^\/+\s*/, '');
  return range ? `${range}${period ? ` / ${period}` : ''}` : '';
}

function normalizeSalaryBreakdown(salaryObj) {
  if (!salaryObj || typeof salaryObj !== 'object') return null;
  const min = safeNumber(salaryObj.min ?? salaryObj.minimum);
  const max = safeNumber(salaryObj.max ?? salaryObj.maximum);
  const val = safeNumber(salaryObj.value);
  const currency = cleanText(salaryObj.currency, 3).toUpperCase() || 'USD';
  const unit = cleanText(salaryObj.unit || salaryObj.period, 20).toLowerCase();

  const low = min ?? val;
  const high = max ?? val;
  if (low === null && high === null) return null;

  let annualMin = null;
  let annualMax = null;
  let hourlyMin = null;
  let hourlyMax = null;

  if (unit.includes('hour') || unit === 'hr') {
    hourlyMin = low;
    hourlyMax = high;
    annualMin = low !== null ? low * 2080 : null;
    annualMax = high !== null ? high * 2080 : null;
  } else if (unit.includes('month') || unit === 'mo') {
    annualMin = low !== null ? low * 12 : null;
    annualMax = high !== null ? high * 12 : null;
    hourlyMin = annualMin !== null ? Math.round(annualMin / 2080) : null;
    hourlyMax = annualMax !== null ? Math.round(annualMax / 2080) : null;
  } else if (unit.includes('week') || unit === 'wk') {
    annualMin = low !== null ? low * 52 : null;
    annualMax = high !== null ? high * 52 : null;
    hourlyMin = annualMin !== null ? Math.round(annualMin / 2080) : null;
    hourlyMax = annualMax !== null ? Math.round(annualMax / 2080) : null;
  } else if (unit.includes('day')) {
    annualMin = low !== null ? low * 260 : null;
    annualMax = high !== null ? high * 260 : null;
    hourlyMin = low !== null ? Math.round(low / 8) : null;
    hourlyMax = high !== null ? Math.round(high / 8) : null;
  } else {
    annualMin = low;
    annualMax = high;
    hourlyMin = low !== null ? Math.round(low / 2080) : null;
    hourlyMax = high !== null ? Math.round(high / 2080) : null;
  }

  const formatRange = (lo, hi, cur, suffix) => {
    const fLo = lo !== null ? formatMoney(lo, cur) : '';
    const fHi = hi !== null ? formatMoney(hi, cur) : '';
    if (fLo && fHi && fLo !== fHi) return `${fLo}–${fHi}${suffix}`;
    if (fLo || fHi) return `${fLo || fHi}${suffix}`;
    return '';
  };

  const annualStr = formatRange(annualMin, annualMax, currency, ' / yr');
  const hourlyStr = formatRange(hourlyMin, hourlyMax, currency, ' / hr');

  let normalizedDetail = '';
  if (unit.includes('hour') || unit === 'hr') {
    if (annualStr) normalizedDetail = `Est. ${annualStr} (full-time)`;
  } else if (hourlyStr) {
    normalizedDetail = `Est. ${hourlyStr}`;
  }

  return {
    raw: salaryLabel(salaryObj),
    annual: annualStr,
    hourly: hourlyStr,
    normalizedDetail,
    isDisclosed: Boolean(low || high),
  };
}

function signalLabel(value) {
  if (typeof value === 'string') return cleanText(value, 140);
  if (!value || typeof value !== 'object') return '';
  const label = cleanText(value.label, 70);
  const message = cleanText(value.message, 140);
  if (label && message && label.toLowerCase() !== message.toLowerCase())
    return `${label}: ${message}`;
  return label || message;
}

function deadlineInfo(value, now = new Date()) {
  const raw = cleanText(value, 80);
  if (!raw) return null;
  let deadline;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]) - 1;
    const day = Number(dateOnly[3]);
    deadline = new Date(year, month, day, 23, 59, 59, 999);
    if (
      deadline.getFullYear() !== year ||
      deadline.getMonth() !== month ||
      deadline.getDate() !== day
    ) {
      return null;
    }
  } else {
    deadline = new Date(raw);
  }
  if (Number.isNaN(deadline.getTime())) return null;
  const current = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(current.getTime())) return null;
  const dayMs = 86_400_000;
  const days = dateOnly
    ? Math.round(
        (new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])).getTime() -
          new Date(current.getFullYear(), current.getMonth(), current.getDate()).getTime()) /
          dayMs,
      )
    : deadline.getTime() < current.getTime()
      ? Math.min(
          -1,
          Math.round(
            (new Date(deadline.getFullYear(), deadline.getMonth(), deadline.getDate()).getTime() -
              new Date(current.getFullYear(), current.getMonth(), current.getDate()).getTime()) /
              dayMs,
          ),
        )
      : Math.round(
          (new Date(deadline.getFullYear(), deadline.getMonth(), deadline.getDate()).getTime() -
            new Date(current.getFullYear(), current.getMonth(), current.getDate()).getTime()) /
            dayMs,
        );
  const dateLabel = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(deadline);
  if (days < 0) {
    return {
      days,
      dateLabel,
      tone: 'danger',
      warning: `Deadline passed ${Math.abs(days)} day${days === -1 ? '' : 's'} ago. Verify the posting before acting.`,
    };
  }
  if (days === 0)
    return { days, dateLabel, tone: 'warning', warning: 'Application deadline is today.' };
  if (days <= 3) {
    return {
      days,
      dateLabel,
      tone: 'warning',
      warning: `Application deadline is in ${days} day${days === 1 ? '' : 's'}.`,
    };
  }
  if (days <= 14)
    return {
      days,
      dateLabel,
      tone: 'warning',
      warning: `Apply by ${dateLabel} · ${days} days left.`,
    };
  return { days, dateLabel, tone: '', warning: '' };
}

function sanitizeJobUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    url.username = '';
    url.password = '';
    url.hash = '';
    const trackingKeys = new Set([
      'dclid',
      'fbclid',
      'gclid',
      'gh_src',
      'lever-source',
      'mc_cid',
      'mc_eid',
      'msclkid',
    ]);
    const sensitiveKeys = new Set([
      'access_token',
      'api_key',
      'apikey',
      'auth',
      'authorization',
      'candidate',
      'candidate_id',
      'code',
      'cv',
      'email',
      'id_token',
      'invite_token',
      'jwt',
      'refresh_token',
      'resume',
      'secret',
      'session',
      'session_id',
      'sessionid',
      'signature',
      'token',
    ]);
    for (const [key, value] of [...url.searchParams.entries()]) {
      const lower = key.toLowerCase();
      const publicGreenhouseToken =
        lower === 'token' &&
        /(^|\.)(greenhouse\.io|grnh\.se)$/.test(url.hostname.toLowerCase()) &&
        /\/(embed|jobs?)(\/|$)/i.test(url.pathname);
      if (
        !publicGreenhouseToken &&
        (lower.startsWith('utm_') ||
          lower.includes('token') ||
          trackingKeys.has(lower) ||
          sensitiveKeys.has(lower) ||
          value.length > 240)
      ) {
        url.searchParams.delete(key);
      }
    }
    return url.toString();
  } catch {
    return '';
  }
}

function relativeVisitTime(value) {
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - Number(value || 0)) / 60_000));
  if (elapsedMinutes < 1) return 'now';
  if (elapsedMinutes < 60) return `${elapsedMinutes}m`;
  const hours = Math.floor(elapsedMinutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function isTypingTarget(target) {
  if (!target) return false;
  const tagName = String(target.tagName || '').toUpperCase();
  return (
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(tagName) ||
    Boolean(target.isContentEditable) ||
    Boolean(target.closest?.('[contenteditable="true"]'))
  );
}

function clickIfEnabled(element) {
  if (element && !element.disabled && !element.hidden) element.click();
}

function escapeIcsText(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function generateIcsCalendar(job, notes, hostOrigin = '') {
  const pad = (n) => String(n).padStart(2, '0');
  const formatUtcDate = (d) =>
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;

  const now = new Date();
  const validThrough = job?.insights?.validThrough || job?.validThrough;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleanText(validThrough, 20));
  // A date-only deadline means that local day, not UTC midnight (the evening
  // before in the Americas); schedule it for 9:00 local time.
  let eventDate = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]), 9)
    : validThrough
      ? new Date(validThrough)
      : null;
  if (!eventDate || Number.isNaN(eventDate.getTime())) {
    eventDate = new Date(now.getTime() + 7 * 86_400_000);
  }
  const startDate = formatUtcDate(eventDate);
  const endDate = formatUtcDate(new Date(eventDate.getTime() + 3600_000));
  const createdDate = formatUtcDate(now);
  const hostname =
    hostOrigin || (typeof learnOrigin === 'function' ? new URL(learnOrigin()).hostname : 'linearbits.com');
  const uid = `linear-job-${Date.now()}-${Math.random().toString(36).slice(2, 9)}@${hostname}`;
  const summary = escapeIcsText(
    `Follow up: ${cleanText(job?.title, 80) || 'Job'} at ${cleanText(job?.company, 80) || 'Company'}`,
  );
  const description = [
    escapeIcsText(`Role: ${cleanText(job?.title, 120)}`),
    escapeIcsText(`Company: ${cleanText(job?.company, 120)}`),
    escapeIcsText(`Location: ${cleanText(job?.location, 120)}`),
    escapeIcsText(`URL: ${job?.canonicalUrl || job?.url || ''}`),
    notes ? `Notes:\\n${escapeIcsText(cleanText(notes, 500))}` : '',
  ]
    .filter(Boolean)
    .join('\\n');

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Job Companion//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${createdDate}`,
    `DTSTART:${startDate}`,
    `DTEND:${endDate}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${description}`,
    `URL:${job?.canonicalUrl || job?.url || ''}`,
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

function downloadFile(filename, content, mimeType = 'text/plain') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadBase64File(filename, base64, mimeType = 'application/pdf') {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  downloadFile(filename, bytes, mimeType);
}

function themeName(theme) {
  return theme === 'dark' ? 'Dark' : theme === 'light' ? 'Light' : 'Auto';
}

// A stable, bright initials avatar color per company name.
function companyHue(company) {
  let hash = 0;
  for (const char of cleanText(company, 60).toLowerCase())
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AVATAR_HUES[hash % AVATAR_HUES.length];
}

// Words for the server's pacing hold codes (backend ai_apply_pacing.go).
function aiApplyPacingCopy(hold) {
  switch (hold) {
    case 'personal_daily':
      return 'Reached your daily limit.';
    case 'daily':
      return "Reached today's limit for this mode.";
    case 'hourly':
      return "Reached this hour's limit.";
    case 'mode_paused':
      return 'This mode is paused.';
    case 'site_daily':
      return 'Spacing out applications to the same employer.';
    case 'site_cooldown':
      return 'The employer site asked for a break.';
    case 'site_busy':
    case 'provider_busy':
    case 'site_pacing':
      return 'Waiting for the employer site to be free.';
    default:
      return 'Pacing applications so employers do not see a burst.';
  }
}

function aiApplyStateLabel(ai) {
  if (!ai || ai.connected === false) {
    return { text: ai ? 'Connect the extension to use AI Apply.' : 'Off', tone: ai ? 'warn' : '' };
  }
  if (ai.pauseReason === 'scope') {
    return {
      text: "This browser's Linear Job connection doesn't allow AI Apply. Re-pair from Linear Job → AI Apply → Setup.",
      tone: 'warn',
    };
  }
  if (ai.pauseReason === 'update') {
    const version = cleanText(ai.requiredVersion, 32);
    return {
      text: `Update Job Companion${version ? ` to ${version} or later` : ''} to keep using AI Apply. Chrome updates extensions automatically; restart Chrome to update now.`,
      tone: 'warn',
    };
  }
  if (ai.status?.entitled === false || ai.pauseReason === 'pro') {
    return { text: 'AI Apply requires LinearBits Pro.', tone: 'warn' };
  }
  if (!ai.enabled) return { text: 'Off', tone: '' };
  if (!ai.permission)
    return { text: 'Needs access to HTTPS sites. Turn it off and on again.', tone: 'warn' };
  if (ai.pausedUntil) {
    const until = new Date(ai.pausedUntil);
    const time = Number.isNaN(until.getTime())
      ? 'later'
      : until.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (ai.pauseReason === 'pacing') {
      return {
        text: `${aiApplyPacingCopy(ai.pauseHold)} Next try at ${time}.`,
        tone: '',
      };
    }
    return { text: `Out of application credits. Checking again at ${time}.`, tone: 'warn' };
  }
  if (ai.status && ai.status.enabled === false)
    return { text: 'Paused in Linear Job.', tone: 'warn' };
  if (ai.active) return { text: 'Applying now', tone: 'on' };
  return { text: 'On. Waiting for queued jobs.', tone: 'on' };
}

function compactMoney(value, currency) {
  const number = safeNumber(value);
  if (number === null) return '';
  const code = cleanText(currency, 3).toUpperCase();
  try {
    return new Intl.NumberFormat(undefined, {
      ...(code ? { style: 'currency', currency: code } : {}),
      notation: number >= 10000 ? 'compact' : 'standard',
      minimumFractionDigits: 0,
      maximumFractionDigits: number >= 1000 || Number.isInteger(number) ? 0 : 2,
    }).format(number);
  } catch {
    return `${code ? `${code} ` : ''}${Math.round(number).toLocaleString()}`;
  }
}

function compactSalary(job) {
  const salary = job?.insights?.salary || job?.salary;
  if (!salary || typeof salary !== 'object') return '';
  const currency = salary.currency || '';
  const unit = cleanText(salary.unit, 12).toLowerCase();
  const suffix = { year: '/yr', month: '/mo', week: '/wk', day: '/day', hour: '/hr' }[unit] || '';
  const min = compactMoney(salary.min, currency);
  const max = compactMoney(salary.max, currency);
  const single = compactMoney(salary.value, currency);
  const range = min && max && min !== max ? `${min}–${max}` : min || max || single;
  return range ? `${range}${suffix}` : '';
}

// Chrome's own wording for pages extensions can't read (chrome://, the Web
// Store, other extensions, blocked sites) means nothing to a job seeker.
function friendlyInspectError(error) {
  const message = String(error?.message || error || '');
  if (
    /cannot access|cannot be scripted|extensions gallery|chrome:\/\/|permission to access this host/i.test(
      message,
    )
  ) {
    return 'Chrome doesn’t let extensions read this page. Open a job posting in this tab.';
  }
  return message || 'Open a job posting to use the Companion.';
}

function fileSlug(value) {
  return cleanText(value, 60)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function prefersReducedMotion() {
  try {
    return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch {
    return false;
  }
}
