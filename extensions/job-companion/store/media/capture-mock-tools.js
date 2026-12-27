// Fictional answers for the Tools tab in the store screenshots. Loaded before
// capture-mock.js, which hands it every message it does not answer itself.
(() => {
  const DAY = 86_400_000;
  const ago = (days, hours = 0) => Date.now() - days * DAY - hours * 3_600_000;
  const visit = (title, company, host, days, count = 1, pay = '') => ({
    url: `https://${host}/jobs/${title.toLowerCase().replace(/[^a-z]+/g, '-')}`,
    title,
    company,
    host,
    pay,
    firstAt: ago(days + (count > 1 ? 9 : 0)),
    lastAt: ago(days, 2),
    count,
  });
  const kept = {
    prefs: { words: ['unpaid', 'commission only'], board: { on: true, mode: 'dim' } },
    history: [
      visit('Senior Product Engineer', 'Northstar Labs', 'jobs.northstarlabs.example', 0, 3, '$165,000–$205,000'),
      visit('Staff Frontend Engineer', 'Harbor Health', 'careers.harborhealth.example', 0),
      visit('Design Engineer', 'Brightline Studio', 'careers.brightline.example', 1, 2),
      visit('Product Engineer, Growth', 'Cobalt Freight', 'cobalt.example', 1),
      visit('Full Stack Engineer', 'Lumen Grid', 'jobs.lumengrid.example', 3, 4, '$140,000–$170,000'),
      visit('Platform Engineer', 'Tidewater Bank', 'tidewater.example', 6),
    ],
    later: [
      { url: 'https://careers.harborhealth.example/jobs/staff-frontend-engineer', title: 'Staff Frontend Engineer', company: 'Harbor Health', host: 'careers.harborhealth.example', addedAt: ago(0, 3) },
      { url: 'https://jobs.lumengrid.example/jobs/full-stack-engineer', title: 'Full Stack Engineer', company: 'Lumen Grid', host: 'jobs.lumengrid.example', addedAt: ago(2) },
    ],
    stories: [
      {
        id: 'story-1',
        title: 'Cut checkout errors by a third',
        situation: 'Checkout failed for one in twelve customers on slow phones.',
        task: 'Find the cause and fix it before the holiday sale.',
        action: 'Traced the failures to a retry storm, added backoff, and tested on real low-end devices.',
        result: 'Errors fell 34% and the sale ran without a single page.',
      },
    ],
    snippets: null,
    templates: { starred: ['follow-week', 'thanks-detail'], recent: ['referral-friend'] },
    sprint: null,
    copies: [],
    checklists: {},
  };
  const quiet = [
    { id: 'q1', title: 'Frontend Engineer', company: 'Quarry Systems', url: 'https://quarry.example/jobs/frontend', status: 'applied', at: new Date(ago(34)).toISOString() },
    { id: 'q2', title: 'Product Engineer', company: 'Open Ledger', url: 'https://openledger.example/jobs/product', status: 'applied', at: new Date(ago(27)).toISOString() },
  ];

  globalThis.__captureTools = (message, { storage, job }) => {
    const kit = globalThis.LinearJobKit;
    const action = String(message?.action || '');
    if (!kit?.postingBrief || !action.startsWith('tools:')) return null;
    const prefs = () => kit.normalizeToolPrefs(kept.prefs);
    const activity = storage.linearJobActivityV1 || [];
    const snippets = () => kit.normalizeSnippets(kept.snippets || kit.DEFAULT_SNIPPETS);
    const sprint = () => kit.sprintProgress(kept.sprint, activity);
    switch (action) {
      case 'tools:getState': {
        const about = message.job || null;
        const history = kit.normalizeHistory(
          kept.history.map((entry) => (about && entry.title === about.title ? { ...entry, url: kit.jobUrl(about) } : entry)),
        );
        return {
          ok: true,
          prefs: prefs(),
          later: kit.normalizeLater(kept.later),
          stories: kit.normalizeStories(kept.stories),
          snippets: snippets(),
          templates: kit.normalizeShelf(kept.templates),
          sprint: sprint(),
          week: kit.searchStats(activity).weeks.find((week) => week.current)?.count || 0,
          counts: { history: history.length, copies: kept.copies.length },
          record: about ? kit.postingRecord(history, about) : null,
          copy: about ? kit.findCopy(kept.copies, about) : null,
          checklist: about ? kit.checklistFor(prefs().steps, kit.normalizeChecklists(kept.checklists), about) : null,
        };
      }
      case 'tools:getHistory':
        return { ok: true, history: kit.normalizeHistory(kept.history) };
      case 'tools:clearHistory':
        kept.history = message.url ? kept.history.filter((entry) => entry.url !== message.url) : [];
        return { ok: true, history: kit.normalizeHistory(kept.history) };
      case 'tools:setPrefs':
        kept.prefs = { ...kept.prefs, ...message.prefs, board: { ...kept.prefs.board, ...message.prefs?.board } };
        return { ok: true, prefs: prefs() };
      case 'tools:addLater': {
        const result = kit.addLater(kept.later, message.items);
        kept.later = result.later;
        return { ok: true, ...result };
      }
      case 'tools:removeLater':
        kept.later = kit.removeLater(kept.later, message.url);
        return { ok: true, later: kept.later };
      case 'tools:parkTabs':
        return { ok: true, later: kit.normalizeLater(kept.later), added: 0, closed: 0 };
      case 'tools:keepCopy': {
        const copy = kit.makeCopy(message.job || job);
        kept.copies = kit.putCopy(kept.copies, copy);
        return { ok: true, copy };
      }
      case 'tools:dropCopy':
        kept.copies = [];
        return { ok: true, copy: null };
      case 'tools:setStep':
        kept.checklists = kit.setStepDone(kept.checklists, message.job, message.id, message.done === true);
        return { ok: true, checklist: kit.checklistFor(prefs().steps, kept.checklists, message.job) };
      case 'tools:saveStories':
        kept.stories = kit.normalizeStories(message.stories);
        return { ok: true, stories: kept.stories };
      case 'tools:saveSnippets':
        kept.snippets = kit.normalizeSnippets(message.snippets);
        return { ok: true, snippets: kept.snippets };
      case 'tools:setShelf':
        kept.templates = kit.changeShelf(kept.templates, message);
        return { ok: true, templates: kept.templates };
      case 'tools:readField':
        return { ok: true, field: null };
      case 'tools:startSprint':
        kept.sprint = kit.startSprint(message);
        return { ok: true, sprint: sprint() };
      case 'tools:stopSprint':
        kept.sprint = null;
        return { ok: true, sprint: sprint() };
      case 'tools:getStats':
        return { ok: true, stats: kit.searchStats(activity) };
      case 'tools:getQuiet':
        return { ok: true, connected: true, days: prefs().quietDays, items: kit.quietApplications(quiet, { days: prefs().quietDays }) };
      case 'tools:markQuiet':
        return { ok: true, marked: message.items?.length || 0, queued: false };
      case 'tools:makeBackup':
        return { ok: true, name: 'job-companion-backup.json', text: kit.makeBackup({}, { keys: [] }) };
      default:
        return { ok: true };
    }
  };
})();
