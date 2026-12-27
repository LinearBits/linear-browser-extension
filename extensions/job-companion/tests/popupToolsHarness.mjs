// The popup with every script it loads, and a background that answers for the Tools tab.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { Window } from 'happy-dom';
import { companionKit as kit } from '../background-kit.js';

const source = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const html = source('popup.html');
const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(([, name]) => ({
  script: new vm.Script(source(name), { filename: name }),
}));
const tick = () => new Promise(setImmediate);
export const settle = async () => {
  for (let turn = 0; turn < 4; turn += 1) await tick();
};
export const NOW = Date.now();
export const DAY = 86_400_000;
export const job = {
  canonicalUrl: 'https://jobs.test/role',
  title: 'Product engineer',
  company: 'Acme',
  location: 'Berlin',
  description: [
    'What you will do',
    'Build the checkout flow with the product team.',
    'Review code from four other engineers every week.',
    'What we are looking for',
    '5+ years of experience shipping web products.',
    'You thrive in a fast-paced environment and wear many hats.',
    'What we offer',
    'Health insurance and a yearly learning budget.',
  ].join('\n'),
  insights: { salary: { min: 52, unit: 'hour', currency: 'USD' }, skills: ['React'] },
};
export const visit = (title, company, days, count = 1) => ({
  url:
    title === job.title
      ? job.canonicalUrl
      : `https://jobs.test/${title.toLowerCase().replace(/\W+/g, '-')}`,
  title,
  company,
  host: 'jobs.test',
  firstAt: NOW - (days + 30) * DAY,
  lastAt: NOW - days * DAY,
  count,
});

export async function mount(
  t,
  { prefs = {}, replies = {}, kept: start = {}, access = true, grants = true, hold = null } = {},
) {
  const url = 'chrome-extension://job-companion/popup.html';
  const window = new Window({ url });
  t.after(() => window.happyDOM.close());
  const { document } = window;
  document.write(html.replace(/<script[\s\S]*?<\/script>/g, ''));
  const $ = (id) => document.getElementById(id);
  const sent = [];
  const clip = [];
  const listeners = [];
  const asked = [];
  let onTab = job;
  const kept = {
    prefs,
    history: [visit('Product engineer', 'Acme', 0, 3), visit('Data analyst', 'Birch', 2)],
    later: [],
    stories: [],
    snippets: kit.DEFAULT_SNIPPETS,
    templates: {},
    checklists: {},
    copies: [],
    sprint: null,
    ...start,
  };
  const toolPrefs = () => kit.normalizeToolPrefs(kept.prefs);
  const handlers = {
    getSettings: () => ({
      settings: {
        connected: true,
        appBase: 'https://custom.test/jobs',
        apiBase: 'https://custom.test',
      },
    }),
    inspect: () => ({ job: onTab, status: 'untracked' }),
    getCompanionBootstrap: () => ({ profileSummary: { fullName: 'Sam Rivera' } }),
    'sites:getHome': () => ({
      sites: kit.normalizeSites({ order: ['linkedin'] }),
      rounds: kit.normalizeRounds(null),
      skipped: [],
      compare: [],
      search: { set: true, current: kit.normalizeSearch({ role: 'Nurse' }), saved: [] },
      reminder: kit.normalizeReminder(null),
      openJobCount: 0,
    }),
    'tools:getState': async ({ job: about }) => {
      await hold;
      const history = kit.normalizeHistory(kept.history);
      return {
        prefs: toolPrefs(),
        later: kit.normalizeLater(kept.later),
        stories: kit.normalizeStories(kept.stories),
        snippets: kit.normalizeSnippets(kept.snippets),
        templates: kit.normalizeShelf(kept.templates),
        sprint: kit.sprintProgress(kept.sprint, []),
        week: 4,
        counts: { history: history.length, copies: kept.copies.length },
        record: about ? kit.postingRecord(history, about) : null,
        copy: about ? kit.findCopy(kept.copies, about) : null,
        checklist: about
          ? kit.checklistFor(toolPrefs().steps, kit.normalizeChecklists(kept.checklists), about)
          : null,
      };
    },
    'tools:getHistory': () => ({ history: kit.normalizeHistory(kept.history) }),
    'tools:clearHistory': ({ url: gone }) => {
      kept.history = gone ? kept.history.filter((entry) => entry.url !== gone) : [];
      return { history: kit.normalizeHistory(kept.history) };
    },
    'tools:setPrefs': ({ prefs: next }) => {
      kept.prefs = { ...kept.prefs, ...next, board: { ...kept.prefs.board, ...next.board } };
      return { prefs: toolPrefs() };
    },
    'tools:addLater': ({ items }) => {
      const result = kit.addLater(kept.later, items);
      kept.later = result.later;
      return result;
    },
    'tools:removeLater': ({ url: gone }) => {
      kept.later = kit.removeLater(kept.later, gone);
      return { later: kept.later };
    },
    'tools:setStep': ({ job: about, id, done }) => {
      kept.checklists = kit.setStepDone(kept.checklists, about, id, done);
      return { checklist: kit.checklistFor(toolPrefs().steps, kept.checklists, about) };
    },
    'tools:keepCopy': ({ job: about }) => {
      const copy = kit.makeCopy(about);
      kept.copies = kit.putCopy(kept.copies, copy);
      return { copy };
    },
    'tools:saveStories': ({ stories }) => {
      kept.stories = kit.normalizeStories(stories);
      return { stories: kept.stories };
    },
    'tools:saveSnippets': ({ snippets }) => {
      kept.snippets = kit.normalizeSnippets(snippets);
      return { snippets: kept.snippets };
    },
    'tools:setShelf': (change) => {
      kept.templates = kit.changeShelf(kept.templates, change);
      return { templates: kept.templates };
    },
    'tools:readField': () => ({ field: null }),
    'tools:startSprint': (message) => {
      kept.sprint = kit.startSprint(message);
      return { sprint: kit.sprintProgress(kept.sprint, []) };
    },
    'tools:stopSprint': () => {
      kept.sprint = null;
      return { sprint: kit.sprintProgress(null, []) };
    },
    ...replies,
  };
  const context = vm.createContext({
    document,
    location: { href: url },
    URL,
    URLSearchParams,
    Blob,
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    navigator: { clipboard: { writeText: async (text) => clip.push(text) } },
    matchMedia: () => ({ matches: true }),
    chrome: {
      tabs: {
        create: async () => ({}),
        query: async () => [{ id: 9, url: 'https://mail.test/inbox' }],
        update: async () => {},
      },
      storage: {
        onChanged: { addListener() {} },
        local: { get: async () => ({}), set: async () => {} },
      },
      permissions: {
        contains: async ({ origins }) => access || !origins.includes('https://mail.test/*'),
        request: async ({ origins }) => {
          asked.push(...origins);
          access = grants;
          return grants;
        },
      },
      runtime: {
        onMessage: { addListener: (listener) => listeners.push(listener) },
        async sendMessage(message) {
          sent.push(message);
          return { ok: true, ...(await handlers[message.action]?.(message)) };
        },
      },
    },
  });
  for (const { script } of scripts) script.runInContext(context);
  await settle();
  const fire = (node, type, init = {}) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, init);
    node.dispatchEvent(event);
    return event;
  };
  const last = (action) => sent.filter((message) => message.action === action).at(-1);
  const tile = (id) => $('toolGrid').querySelector(`[data-tool="${id}"]`);
  const open = async (id) => {
    tile(id).click();
    await settle();
    return $('toolSheetBody');
  };
  const text = (node) => node.textContent.replace(/\s+/g, ' ').trim();
  /** Another tab comes to the front, as the side panel sees it: a posting, or null. */
  const moveTo = async (next) => {
    onTab = next;
    const scans = () => sent.filter(({ action }) => action === 'inspect').length;
    const before = scans();
    for (const listener of listeners) listener({ action: 'companion:tabUpdated' });
    while (scans() === before) await new Promise((done) => setTimeout(done, 20));
    await settle();
  };
  return { $, document, window, sent, clip, asked, kept, fire, last, tile, open, text, moveTo };
}
