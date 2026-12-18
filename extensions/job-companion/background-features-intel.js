// Cover letters, screening Q&A suggestions, market/company intel, contacts,
// overlay preferences, feed scanning, JD highlight, and offline snapshots.
import { executeScriptWithDeps } from './page-deps.js';
import { canonicalizeJobUrl, deriveAtsIdentity } from './extract.js';
import {
  batchLookupUrls,
  boundedStringList,
  boundedText,
  deriveSkillBuckets,
  deterministicCoverLetter,
  isRecord,
  isoTimestamp,
  shortHash,
  withSentUrlKeys,
} from './background-helpers.js';

export function createBackgroundIntelFeatures(deps) {
  const {
    extensionApi,
    SNAPSHOTS_KEY,
    OVERLAY_PREFS_KEY,
    MAX_SNAPSHOTS,
    extractFeedJobCards,
    getSettings,
    connectionIsCurrent,
    apiRequest,
    readStatusCache,
    withOutboxLock,
    withStorageKeyLock,
    getActiveTab,
    extractFromTab,
    readBootstrapCache,
    savedAnswersForLookup,
    overlayFiles = ['job-overlay-ui.js', 'job-overlay-tools.js', 'job-overlay.js'],
  } = deps;

  async function listCoverLetters() {
    const res = await apiRequest('/cover-letters');
    const items = Array.isArray(res?.items)
      ? res.items
      : Array.isArray(res?.coverLetters)
        ? res.coverLetters
        : [];
    return { items };
  }

  async function generateCoverLetterForJob(payload = {}) {
    const job = isRecord(payload.job) ? payload.job : {};
    const title = boundedText(payload.jobTitle || job.title, 240);
    const company = boundedText(payload.company || job.company, 200);
    const description = boundedText(payload.jobDescription || job.description, 20000);
    const tone = boundedText(payload.tone || 'confident', 40);
    const settings = await getSettings();
    if (settings.connectionToken && (description || title)) {
      try {
        const rawResume = boundedText(payload.resumeId, 170);
        const [resumeIdPart, variantIdPart] = rawResume.includes('::')
          ? rawResume.split('::', 2)
          : [rawResume, boundedText(payload.variantId, 80)];
        const res = await apiRequest(
          '/cover-letters/generate',
          {
            method: 'POST',
            body: {
              jobTitle: title,
              company,
              jobDescription: description,
              tone,
              save: payload.saveToVault !== false,
              ...(resumeIdPart ? { resumeId: resumeIdPart } : {}),
              ...(variantIdPart ? { variantId: variantIdPart } : {}),
            },
          },
          settings,
        );
        const resolvedContent =
          res?.content ||
          res?.body ||
          res?.letter?.content ||
          res?.coverLetter?.body ||
          res?.coverLetter?.content ||
          '';
        if (resolvedContent) {
          return {
            content: resolvedContent,
            letter: res?.letter || res?.coverLetter || null,
            source: res?.source || 'server',
          };
        }
      } catch {
        // Fall back to deterministic vault template.
      }
    }
    return {
      content: deterministicCoverLetter({ ...job, title, company }, tone),
      letter: null,
      source: 'template-fallback',
    };
  }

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
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
    const optsKey = Array.isArray(payload.options) ? payload.options.slice(0, 12).join('|') : '';
    return `${tokenKey}::${jobKey}::${boundedText(payload.type, 24)}::${qKey}::${optsKey}`;
  }

  async function suggestFieldAnswer(payload = {}) {
    const unfinishedTemplateField = /\[\[|\]\]|\{\{|\}\}/;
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
          const unfinished = unfinishedTemplateField.test(answer);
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
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    const normalizedQuestion = normalizeQuestion(question);
    const saved = savedAnswers.find(
      (a) => a.question && normalizeQuestion(a.question) === normalizedQuestion,
    );
    if (saved?.answer && !unfinishedTemplateField.test(saved.answer)) {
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
    const answer = boundedText(payload.answer, 4000);
    if (!question || !answer) throw new Error('Both question and answer are required.');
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

  async function getMarketAndCompanyIntel(payload = {}) {
    const job = isRecord(payload.job) ? payload.job : {};
    const title = boundedText(payload.title || job.title, 200);
    const company = boundedText(payload.company || job.company, 200);
    const location = boundedText(payload.location || job.location, 160);

    const settings = await getSettings();
    const cache = await readStatusCache();
    const companyLower = company.toLowerCase();
    const localMatches = [];
    const seenUrls = new Set();
    if (companyLower) {
      for (const item of Object.values(cache)) {
        if (!isRecord(item) || !item.canonicalUrl || seenUrls.has(item.canonicalUrl)) continue;
        if (String(item.company || '').toLowerCase() === companyLower) {
          seenUrls.add(item.canonicalUrl);
          localMatches.push({
            title: item.title || 'Tracked Role',
            status: item.status || 'saved',
            canonicalUrl: item.canonicalUrl,
            updatedAt: item.updatedAt || null,
          });
        }
      }
    }

    if (!(await connectionIsCurrent(settings))) {
      throw new Error(
        'The connection changed while loading company insights. Refresh and try again.',
      );
    }
    if (!settings.connectionToken) {
      return { connected: false, salaryBenchmark: null, companyIntel: null, localMatches };
    }
    const params = new URLSearchParams();
    if (title) params.set('title', title);
    if (company) params.set('company', company);
    if (location) params.set('location', location);
    try {
      const res = await apiRequest(`/intel?${params.toString()}`, { method: 'GET' }, settings);
      return {
        connected: true,
        salaryBenchmark: res?.salaryBenchmark || res?.salary || null,
        companyIntel: res?.companyIntel || res?.company || null,
        priorApplications: Array.isArray(res?.priorApplications)
          ? res.priorApplications
          : Array.isArray(res?.relatedApplications)
            ? res.relatedApplications
            : [],
        localMatches,
      };
    } catch (error) {
      if (error?.code === 'connection_changed') throw error;
      return {
        connected: true,
        offline: true,
        salaryBenchmark: null,
        companyIntel: null,
        localMatches,
        error: error?.message || '',
      };
    }
  }

  async function listContacts(payload = {}) {
    const params = new URLSearchParams();
    if (payload.company) params.set('company', boundedText(payload.company, 160));
    if (payload.q) params.set('q', boundedText(payload.q, 160));
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await apiRequest(`/contacts${qs}`);
    const items = Array.isArray(res?.items)
      ? res.items
      : Array.isArray(res?.contacts)
        ? res.contacts
        : [];
    return { items };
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
          : current.snoozedDomains,
      };
      await extensionApi.storage.local.set({ [OVERLAY_PREFS_KEY]: next });
      return next;
    });
  }

  async function batchStatusLookup(urls = []) {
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
      try {
        const remote = await apiRequest(
          '/applications/batch-status',
          {
            method: 'POST',
            body: {
              urls: cleanUrls,
              items: cleanUrls.map((u) => {
                const { ats, externalId } = deriveAtsIdentity(u);
                return { key: u, url: u, ats, externalJobId: externalId };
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

  async function readSnapshots() {
    const stored = await extensionApi.storage.local.get(SNAPSHOTS_KEY);
    return Array.isArray(stored?.[SNAPSHOTS_KEY]) ? stored[SNAPSHOTS_KEY] : [];
  }

  async function saveJobSnapshot(job = {}) {
    const canonicalUrl = canonicalizeJobUrl(job.canonicalUrl || job.url || '');
    if (!canonicalUrl || !job.title)
      throw new Error('Inspect a valid job page before saving a snapshot.');
    const markdown = boundedText(
      job.snapshotMarkdown ||
        `# ${job.title}\n\n**Company:** ${job.company || 'Unknown'}  \n**Location:** ${job.location || 'Unspecified'}  \n**URL:** ${canonicalUrl}\n\n---\n\n${job.description || ''}`,
      30000,
    );
    const settings = await getSettings();
    return withOutboxLock(async () => {
      if (!(await connectionIsCurrent(settings))) {
        throw new Error('The connection changed while saving snapshot. Refresh and try again.');
      }
      return withStorageKeyLock(SNAPSHOTS_KEY, async () => {
        const snapshots = await readSnapshots();
        const id = job.fingerprint || shortHash(canonicalUrl);
        const entry = {
          id,
          title: boundedText(job.title, 240),
          company: boundedText(job.company, 200),
          location: boundedText(job.location, 160),
          canonicalUrl,
          markdown,
          savedAt: new Date().toISOString(),
        };
        const next = [
          entry,
          ...snapshots.filter((item) => item?.id !== id && item?.canonicalUrl !== canonicalUrl),
        ].slice(0, MAX_SNAPSHOTS);
        await extensionApi.storage.local.set({ [SNAPSHOTS_KEY]: next });
        return { snapshot: entry, count: next.length };
      });
    });
  }

  async function deleteJobSnapshot(id) {
    const settings = await getSettings();
    return withOutboxLock(async () => {
      if (!(await connectionIsCurrent(settings))) {
        throw new Error('The connection changed while deleting snapshot. Refresh and try again.');
      }
      return withStorageKeyLock(SNAPSHOTS_KEY, async () => {
        const snapshots = await readSnapshots();
        const next = snapshots.filter((item) => item?.id !== id && item?.canonicalUrl !== id);
        await extensionApi.storage.local.set({ [SNAPSHOTS_KEY]: next });
        return { count: next.length };
      });
    });
  }

  return {
    listCoverLetters,
    generateCoverLetterForJob,
    suggestFieldAnswer,
    saveLibraryAnswer,
    getMarketAndCompanyIntel,
    listContacts,
    clipContact,
    readOverlayPrefs,
    writeOverlayPrefs,
    batchStatusLookup,
    scanFeedCardsInActiveTab,
    toggleHighlightInActiveTab,
    readSnapshots,
    saveJobSnapshot,
    deleteJobSnapshot,
  };
}
