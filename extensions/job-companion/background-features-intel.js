// Screening Q&A suggestions, context-menu contact clip, overlay preferences,
// feed scanning (used by tab-import bridge), and JD skill highlighter.
import { executeScriptWithDeps } from './page-deps.js';
import { companionKit } from './background-kit.js';
import { canonicalizeJobUrl, deriveAtsIdentity } from './extract.js';
import {
  batchLookupUrls,
  boundedStringList,
  boundedText,
  deriveSkillBuckets,
  isRecord,
  isoTimestamp,
  withSentUrlKeys,
} from './background-helpers.js';

export function createBackgroundIntelFeatures(deps) {
  const {
    extensionApi,
    OVERLAY_PREFS_KEY,
    extractFeedJobCards,
    getSettings,
    connectionIsCurrent,
    apiRequest,
    readStatusCache,
    withStorageKeyLock,
    getActiveTab,
    extractFromTab,
    readBootstrapCache,
    savedAnswersForLookup,
    overlayFiles = ['job-overlay-ui.js', 'job-overlay-filter.js', 'job-overlay-tools.js', 'job-overlay-render.js', 'job-overlay.js'],
  } = deps;

  const suggestCache = new Map();
  const SUGGEST_CACHE_TTL_MS = 10 * 60_000;
  const SUGGEST_CACHE_MAX = 64;

  function suggestCacheKey(settings, payload, question) {
    const job = isRecord(payload.job) ? payload.job : {};
    const tokenKey = String(settings?.connectionToken || '').slice(-12);
    const jobKey =
      canonicalizeJobUrl(job.canonicalUrl || job.url || '') ||
      boundedText(payload.company || job.company, 80);
    const qKey = String(question || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .trim();
    const optsKey = Array.isArray(payload.options) ? payload.options.join('|').slice(0, 2000) : '';
    return `${tokenKey}::${jobKey}::${boundedText(payload.type, 24)}::${qKey}::${optsKey}`;
  }

  async function suggestFieldAnswer(payload = {}) {
    const question = boundedText(payload.question, 2000);
    if (!question) throw new Error('Enter or focus a screening question first.');
    const requiresPersonalResponse =
      /\b(?:do not|don t|dont|never) use (?:ai|artificial intelligence|chatgpt)\b|\b(?:answer|respond|write).{0,60}\bwithout (?:using )?(?:ai|artificial intelligence|chatgpt)\b|\bif you (?:re|are) (?:an? )?(?:ai tool|ai assistant|language model)\b|\bcompleted by a person\b|\bcompleting this application myself\b/.test(
        String(payload.question || '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ')
          .trim(),
      );
    const job = isRecord(payload.job) ? payload.job : {};
    const settings = await getSettings();
    const cacheKey = suggestCacheKey(settings, payload, question);
    const cachedHit = suggestCache.get(cacheKey);
    if (
      cachedHit &&
      Date.now() - cachedHit.storedAt < SUGGEST_CACHE_TTL_MS &&
      !requiresPersonalResponse
    ) {
      if (await connectionIsCurrent(settings)) {
        return { ...cachedHit.value, cached: true };
      }
      suggestCache.delete(cacheKey);
    }
    if (settings.connectionToken && !requiresPersonalResponse) {
      try {
        const res = await apiRequest(
          '/answers/suggest',
          {
            method: 'POST',
            body: {
              question,
              type: boundedText(payload.type, 30),
              options: Array.isArray(payload.options)
                ? payload.options
                    .slice(0, 30)
                    .map((o) => boundedText(o, 160))
                    .filter(Boolean)
                : undefined,
              jobTitle: boundedText(payload.jobTitle || job.title, 240),
              company: boundedText(payload.company || job.company, 200),
              jobDescription: boundedText(payload.jobDescription || job.description, 12000),
            },
          },
          settings,
        );
        if (res && Object.hasOwn(res, 'answer')) {
          const answer = String(res.answer || '');
          const unfinished = Boolean(companionKit.unfinishedField(answer));
          const result = {
            answer: unfinished ? '' : answer,
            source: unfinished ? 'none' : res.source || 'none',
            matchedQuestion: res.matchedQuestion || '',
          };
          if (result.answer && result.source !== 'none') {
            if (suggestCache.size >= SUGGEST_CACHE_MAX) {
              suggestCache.delete(suggestCache.keys().next().value);
            }
            suggestCache.set(cacheKey, { storedAt: Date.now(), value: result });
          }
          return result;
        }
      } catch (error) {
        if (error?.code === 'connection_changed') {
          return { answer: '', source: 'none', matchedQuestion: '' };
        }
        // Fall back to cached answer library.
      }
    }
    if (!(await connectionIsCurrent(settings))) {
      return { answer: '', source: 'none', matchedQuestion: '' };
    }
    const savedAnswers = await savedAnswersForLookup();
    const normalizeQuestion = (value) =>
      String(value || '')
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
        .trim();
    const normalizedQuestion = normalizeQuestion(question);
    const saved = savedAnswers.find(
      (a) => a.question && normalizeQuestion(a.question) === normalizedQuestion,
    );
    if (saved?.answer && !companionKit.unfinishedField(saved.answer)) {
      return { answer: saved.answer, source: 'vault-cache', matchedQuestion: saved.question };
    }
    if (requiresPersonalResponse) return { answer: '', source: 'none' };
    const motivation = [
      /^why do you want to work (at|for|with) /,
      /^why do you want to work here$/,
      /^why do you want to join /,
      /^why do you want to apply for (this|the) (role|position|opening)/,
      /^why are you interested in (this|the|our) (role|position|opening)/,
      /^why this role$/,
      /^what (interests|motivates) you about (this|the|our) (role|position|opening|company|team)/,
    ].some((pattern) => pattern.test(normalizedQuestion));
    if (!motivation) return { answer: '', source: 'none' };
    const company = boundedText(payload.company || job.company, 120) || 'your team';
    const title = boundedText(payload.jobTitle || job.title, 140);
    const opportunity = title ? `the ${title} role` : 'this opportunity';
    return {
      answer: `I am interested in ${opportunity} at ${company} and would welcome a conversation about its responsibilities and goals.`,
      source: 'template-fallback',
    };
  }

  async function saveLibraryAnswer(payload = {}) {
    const question = boundedText(payload.question, 2000);
    const answer = String(payload.answer || '').trim();
    if (!question || !answer) throw new Error('Both question and answer are required.');
    // Linear Jobs refuses both of these. Cutting an answer short would lose its ending unseen.
    const { max } = companionKit.TEMPLATE_LIMITS.answer;
    const over = companionKit.charCount(answer) - max;
    if (over > 0) {
      throw Object.assign(
        new Error(`Keep the answer under ${max.toLocaleString('en-US')} characters (${over.toLocaleString('en-US')} over).`),
        { code: 'answer_too_long' },
      );
    }
    const left = companionKit.unfinishedField(answer);
    if (left) {
      throw Object.assign(new Error(`Replace ${left} with your own words before saving.`), {
        code: 'answer_unfinished',
      });
    }
    const res = await apiRequest('/answers', {
      method: 'POST',
      body: {
        question,
        answer,
        category: boundedText(payload.category || 'general', 60),
      },
    });
    return { item: res?.item || res?.answer || { question, answer } };
  }

  async function clipContact(payload = {}) {
    const name = boundedText(payload.name || payload.fullName, 160);
    if (!name) throw new Error('Contact name is required.');
    const company = boundedText(payload.company || payload.companyName, 160);
    const touchSummary = boundedText(payload.touchSummary, 400);
    const followUpDays = Number(payload.followUpDays);
    const body = {
      fullName: name,
      name,
      role: boundedText(payload.role, 160),
      companyName: company,
      company,
      email: boundedText(payload.email, 180),
      linkedinUrl: boundedText(payload.linkedinUrl, 300),
      notes: boundedText(payload.notes, 1500),
      logTouch: Boolean(touchSummary || payload.logTouch),
      touchChannel: boundedText(payload.touchChannel, 40),
      touchSummary,
    };
    if (typeof payload.relationship === 'string' && payload.relationship.trim()) {
      body.relationship = boundedText(payload.relationship, 40).toLowerCase();
    }
    if (
      typeof payload.source === 'string' &&
      ['manual', 'extension', 'linkedin'].includes(payload.source.trim().toLowerCase())
    ) {
      body.source = payload.source.trim().toLowerCase();
    }
    if (typeof payload.leadStatus === 'string' && payload.leadStatus.trim()) {
      body.leadStatus = boundedText(payload.leadStatus, 40).toLowerCase();
    }
    if (payload.nextFollowUpAt) {
      const iso = isoTimestamp(payload.nextFollowUpAt);
      if (iso) body.nextFollowUpAt = iso;
    } else if (Number.isFinite(followUpDays) && followUpDays >= 1 && followUpDays <= 90) {
      body.followUpDays = Math.round(followUpDays);
    }
    if (Array.isArray(payload.tags) && payload.tags.length) {
      body.tags = boundedStringList(payload.tags, 12, 40);
    }
    if (typeof payload.applicationId === 'string' && payload.applicationId.trim()) {
      body.applicationId = boundedText(payload.applicationId, 80);
    }
    const res = await apiRequest('/contacts', {
      method: 'POST',
      body,
    });
    return { contact: res?.contact || res, deduped: Boolean(res?.deduped) };
  }

  async function readOverlayPrefs() {
    const stored = await extensionApi.storage.local.get(OVERLAY_PREFS_KEY);
    const raw = isRecord(stored?.[OVERLAY_PREFS_KEY]) ? stored[OVERLAY_PREFS_KEY] : {};
    return {
      pillEnabled: raw.pillEnabled !== false,
      snoozedDomains: boundedStringList(raw.snoozedDomains, 100, 120),
    };
  }

  async function writeOverlayPrefs(patch = {}) {
    return withStorageKeyLock(OVERLAY_PREFS_KEY, async () => {
      const current = await readOverlayPrefs();
      const next = {
        pillEnabled:
          typeof patch.pillEnabled === 'boolean' ? patch.pillEnabled : current.pillEnabled,
        snoozedDomains: Array.isArray(patch.snoozedDomains)
          ? boundedStringList(patch.snoozedDomains, 100, 120)
          : patch.snoozeDomain
            ? [...new Set([...current.snoozedDomains, patch.snoozeDomain])].slice(-100)
            : current.snoozedDomains,
      };
      await extensionApi.storage.local.set({ [OVERLAY_PREFS_KEY]: next });
      return next;
    });
  }

  // Title, company and place of each listed job, by link: the server needs them
  // to recognize a job that was saved from another website.
  async function readFeedCards(tabId, pageUrl) {
    const results = await executeScriptWithDeps(extensionApi.scripting, {
      target: { tabId },
      func: extractFeedJobCards,
      args: [pageUrl || ''],
    }).catch(() => []);
    const cards = Array.isArray(results?.[0]?.result) ? results[0].result : [];
    // Boards word the link for screen readers, e.g. "full details of Nurse".
    const spokenTitle = (title) =>
      boundedText(title, 300)
        .replace(/^(?:full details of|view (?:job|details)(?: for)?)\s+/i, '')
        .replace(/\s+with verification$/i, '');
    return new Map(
      cards.map((card) => [
        canonicalizeJobUrl(card?.canonicalUrl || card?.url),
        { ...card, title: spokenTitle(card?.title) },
      ]),
    );
  }

  async function batchStatusLookup(urls = [], cards = new Map()) {
    const pairs = batchLookupUrls(urls);
    const cleanUrls = pairs.map(([, canonical]) => canonical);
    const statuses = {};
    const settings = await getSettings();
    const cache = await readStatusCache();
    if (!(await connectionIsCurrent(settings))) return {};
    for (const url of cleanUrls) {
      const entry = cache[url];
      if (isRecord(entry) && entry.status && entry.status !== 'untracked') {
        statuses[url] = {
          status: entry.status,
          title: entry.title || '',
          company: entry.company || '',
        };
      }
    }
    if (settings.connectionToken && cleanUrls.length) {
      const share = settings.shareListings;
      try {
        const remote = await apiRequest(
          '/applications/batch-status',
          {
            method: 'POST',
            body: {
              ...(share ? { share } : {}),
              urls: cleanUrls,
              items: cleanUrls.map((u) => {
                const { ats, externalId } = deriveAtsIdentity(u);
                const { title, company, location } = cards.get(u) || {};
                return {
                  key: u,
                  url: u,
                  ats,
                  externalJobId: externalId,
                  // An employer's own careers page rarely repeats its name on each job.
                  ...(title && (company || share)
                    ? {
                        title: boundedText(title, 300),
                        company: boundedText(company, 300),
                        location: boundedText(location, 300),
                      }
                    : {}),
                };
              }),
            },
          },
          settings,
        );
        const mapObj = isRecord(remote?.statuses)
          ? remote.statuses
          : isRecord(remote?.matches)
            ? remote.matches
            : null;
        if (mapObj) {
          for (const [rawKey, val] of Object.entries(mapObj)) {
            const canon = canonicalizeJobUrl(rawKey) || rawKey;
            if (isRecord(val) && val.status && val.status !== 'untracked') {
              statuses[canon] = val;
              statuses[rawKey] = val;
            }
          }
        }
      } catch (error) {
        if (error?.code === 'connection_changed') return {};
        // Offline cache still serves feed duplicate badges.
      }
    }
    return withSentUrlKeys(statuses, pairs);
  }

  async function scanFeedCardsInActiveTab() {
    const tab = await getActiveTab();
    const results = await executeScriptWithDeps(extensionApi.scripting, {
      target: { tabId: tab.id },
      func: extractFeedJobCards,
      args: [tab.url || ''],
    });
    const rawCards = Array.isArray(results?.[0]?.result) ? results[0].result : [];
    const statuses = await batchStatusLookup(rawCards.map((c) => c.canonicalUrl || c.url));
    const cards = rawCards.map((card) => {
      const canon = canonicalizeJobUrl(card.canonicalUrl || card.url);
      const hit = statuses[canon] || statuses[card.url] || null;
      return {
        ...card,
        canonicalUrl: canon,
        status: hit?.status || 'untracked',
      };
    });
    return { cards };
  }

  async function toggleHighlightInActiveTab(payload = {}) {
    const tab = payload.tabId
      ? { id: payload.tabId, url: payload.tabUrl || '' }
      : await getActiveTab();
    const job = isRecord(payload.job)
      ? payload.job
      : await extractFromTab(tab.id, tab.url).catch(() => null);
    const cached = await readBootstrapCache();
    const buckets = deriveSkillBuckets(job || {}, cached);

    if (extensionApi.tabs?.sendMessage) {
      const firstTry = await Promise.resolve(
        extensionApi.tabs.sendMessage(tab.id, {
          action: 'overlay:toggleHighlight',
          ...buckets,
          ...(typeof payload.force === 'boolean' ? { force: payload.force } : {}),
        }),
      ).catch(() => null);
      if (firstTry?.ok) return firstTry;
    }

    // Inject job-overlay on-demand into the active tab when activeTab/host permission allows.
    await extensionApi.scripting.executeScript({
      target: { tabId: tab.id },
      files: overlayFiles,
    });
    if (extensionApi.tabs?.sendMessage) {
      const secondTry = await Promise.resolve(
        extensionApi.tabs.sendMessage(tab.id, {
          action: 'overlay:toggleHighlight',
          ...buckets,
          force: payload.force !== false,
        }),
      ).catch(() => null);
      if (secondTry?.ok) return secondTry;
    }
    return { highlighted: false, count: 0 };
  }

  return {
    suggestFieldAnswer,
    saveLibraryAnswer,
    clipContact,
    readOverlayPrefs,
    writeOverlayPrefs,
    batchStatusLookup,
    readFeedCards,
    scanFeedCardsInActiveTab,
    toggleHighlightInActiveTab,
  };
}
