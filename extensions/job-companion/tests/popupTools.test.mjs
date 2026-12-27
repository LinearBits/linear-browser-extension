import test from 'node:test';
import assert from 'node:assert/strict';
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
const settle = async () => {
  for (let turn = 0; turn < 4; turn += 1) await tick();
};
const NOW = Date.now();
const DAY = 86_400_000;
const job = {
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
const visit = (title, company, days, count = 1) => ({
  url: title === job.title ? job.canonicalUrl : `https://jobs.test/${title.toLowerCase().replace(/\W+/g, '-')}`,
  title,
  company,
  host: 'jobs.test',
  firstAt: NOW - (days + 30) * DAY,
  lastAt: NOW - days * DAY,
  count,
});

async function mount(t, { prefs = {}, replies = {} } = {}) {
  const url = 'chrome-extension://job-companion/popup.html';
  const window = new Window({ url });
  t.after(() => window.happyDOM.close());
  const { document } = window;
  document.write(html.replace(/<script[\s\S]*?<\/script>/g, ''));
  const $ = (id) => document.getElementById(id);
  const sent = [];
  const clip = [];
  const kept = {
    prefs,
    history: [visit('Product engineer', 'Acme', 0, 3), visit('Data analyst', 'Birch', 2)],
    later: [],
    stories: [],
    snippets: kit.DEFAULT_SNIPPETS,
    checklists: {},
    copies: [],
    sprint: null,
  };
  const toolPrefs = () => kit.normalizeToolPrefs(kept.prefs);
  const handlers = {
    getSettings: () => ({ settings: { connected: true, appBase: 'https://custom.test/jobs', apiBase: 'https://custom.test' } }),
    inspect: () => ({ job, status: 'untracked' }),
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
    'tools:getState': ({ job: about }) => {
      const history = kit.normalizeHistory(kept.history);
      return {
        prefs: toolPrefs(),
        later: kit.normalizeLater(kept.later),
        stories: kit.normalizeStories(kept.stories),
        snippets: kit.normalizeSnippets(kept.snippets),
        sprint: kit.sprintProgress(kept.sprint, []),
        week: 4,
        counts: { history: history.length, copies: kept.copies.length },
        record: about ? kit.postingRecord(history, about) : null,
        copy: about ? kit.findCopy(kept.copies, about) : null,
        checklist: about ? kit.checklistFor(toolPrefs().steps, kit.normalizeChecklists(kept.checklists), about) : null,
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
      tabs: { create: async () => ({}), query: async () => [], update: async () => {} },
      storage: {
        onChanged: { addListener() {} },
        local: { get: async () => ({}), set: async () => {} },
      },
      permissions: { contains: async () => true },
      runtime: {
        onMessage: { addListener() {} },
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
  return { $, document, window, sent, clip, kept, fire, last, tile, open, text };
}

test('the Tools tab shows a tile for each tool with what it holds', async (t) => {
  const { $, tile, text } = await mount(t);
  $('tab-tools').click();
  assert.equal($('panel-tools').hidden, false);
  assert.equal($('toolGrid').children.length, 14);
  assert.match(text(tile('history')), /^2\s*History/);
  assert.match(text(tile('stats')), /4 this week/);
  assert.match(text(tile('board')), /^Off/);
  assert.match(text(tile('snippets')), /^4/);
});

test('Home shows four numbers and keeps the job on the page for later', async (t) => {
  const { $, last, text } = await mount(t);
  assert.equal($('homeToday').hidden, false);
  assert.deepEqual(
    [...$('homeToday').children].map((node) => text(node)),
    ['4Applied', '0For later', '2Opened', '25mSprint'],
  );
  assert.equal($('homeJobAvatar').textContent, 'A');
  assert.equal($('homeJobLater').hidden, false);
  $('homeJobLater').click();
  await settle();
  assert.equal(last('tools:addLater').items[0].url, job.canonicalUrl);
  assert.equal($('homeJobLater').getAttribute('aria-pressed'), 'true');
  assert.equal($('laterJob').getAttribute('aria-pressed'), 'true');
  assert.match(text($('homeToday')), /1For later/);
  $('laterJob').click();
  await settle();
  assert.equal(last('tools:removeLater').url, job.canonicalUrl);
  assert.equal($('homeJobLater').getAttribute('aria-pressed'), 'false');
});

test('Home says what to check in the posting and that it has been open a while', async (t) => {
  const { $, text } = await mount(t);
  assert.match(text($('homeJobFacts')), /Open 30 days/);
  assert.match(text($('homeJobFacts')), /2 to check · 3 good/);
});

test('Track opens history insights and Tools compares working hours', async (t) => {
  const { $, open, text } = await mount(t);
  $('tab-track').click();
  $('trackInsights').click();
  await settle();
  assert.match(text($('toolSheetBody')), /Jobs opened, last 12 weeks/);
  $('toolSheet').close();
  const body = await open('zones');
  assert.match(text(body), /hours in common/);
});

test('History insights counts jobs a week at a time, and says so when there is nothing to count', async (t) => {
  const { $, document, kept } = await mount(t);
  $('trackInsights').click();
  await settle();
  const bars = document.querySelector('#toolSheetBody .t-bars');
  assert.equal(bars.children.length, 12);
  assert.match(bars.getAttribute('aria-label'), /, 1 week ago: 0, This week: 2$/);
  assert.equal(bars.lastElementChild.querySelector('small').textContent, 'Now');
  $('closeToolSheet').click();
  await settle();

  kept.history = [];
  $('trackInsights').click();
  await settle();
  assert.match($('toolSheetBody').textContent, /Nothing to count yet/);
  assert.equal(document.querySelector('#toolSheetBody .t-stat'), null);
});

test('History lists what was opened, finds a job, and forgets one', async (t) => {
  const { $, open, fire, last, text } = await mount(t);
  const body = await open('history');
  assert.equal($('toolSheet').open, true);
  assert.equal($('toolSheetTitle').textContent, 'History');
  assert.match(text(body), /Today.*Product engineer.*Acme · jobs\.test · 3 visits/);
  assert.match(text(body), /Data analyst/);
  const search = body.querySelector('input[type="search"]');
  search.value = 'birch';
  fire(search, 'input');
  assert.doesNotMatch(text(body.querySelector('.t-list')), /Product engineer/);
  assert.match(text(body.querySelector('.t-list')), /Data analyst/);
  body.querySelector('[aria-label="Remove from history"]').click();
  await settle();
  assert.match(last('tools:clearHistory').url, /data-analyst/);
  assert.match(text(body), /Nothing matches/);

  const clear = [...body.querySelectorAll('button')].find((node) => node.textContent === 'Clear history');
  clear.click();
  fire(clear, 'click', { detail: 2 });
  await settle();
  assert.equal(clear.textContent, 'Clear everything?', 'a double-click only asks');
  assert.ok(last('tools:clearHistory').url);
  clear.click();
  await settle();
  assert.equal(last('tools:clearHistory').url, undefined);
  assert.match(text(body), /No jobs opened yet/);
});

test('the Role tab reads the posting in brief and saves deal-breaker words', async (t) => {
  const { $, fire, last, text } = await mount(t);
  assert.equal($('briefCard').hidden, false);
  assert.equal($('briefSummary').textContent, '2 to check · 3 good');
  assert.match(text($('briefBody')), /What you would do.*Build the checkout flow/);
  assert.match(text($('briefBody')), /5\+ years/);
  assert.match(text($('briefBody')), /Several jobs in one/);
  $('briefWords').value = 'hats, on-call';
  fire($('briefWords').closest('form'), 'submit');
  await settle();
  assert.deepEqual([...last('tools:setPrefs').prefs.words], ['hats', ' on-call']);
  assert.match($('briefSummary').textContent, /1 deal-breaker/);
  assert.equal($('briefSummary').className, 'pill danger');
});

test('the posting record keeps a copy and the checklist ticks off steps', async (t) => {
  const { $, fire, last, text } = await mount(t);
  assert.equal($('recordSummary').textContent, 'Open 30 days');
  assert.match(text($('recordBody')), /Opened 3 times/);
  [...$('recordBody').querySelectorAll('button')].find((node) => /Keep a copy/.test(node.textContent)).click();
  await settle();
  assert.equal(last('tools:keepCopy').job.title, 'Product engineer');
  assert.match(text($('recordBody')), /You kept a copy today\. The posting reads the same today\./);
  assert.equal($('prepSummary').textContent, '0 of 6 done');
  const first = $('prepBody').querySelector('input[type="checkbox"]');
  first.checked = true;
  fire(first, 'change');
  await settle();
  assert.equal(last('tools:setStep').done, true);
  assert.equal($('prepSummary').textContent, '1 of 6 done');
  assert.match(text($('prepBody')), /Why do you want to work at Acme\?/);
});

test('company links and email guesses are worked out in the popup', async (t) => {
  const { $, fire, text } = await mount(t);
  const links = [...$('peopleBody').querySelectorAll('a.t-chip')];
  assert.ok(links.some((link) => /glassdoor\.com/.test(link.href)));
  assert.ok(links.every((link) => link.target === '_blank' && link.rel === 'noopener noreferrer'));
  $('guessName').value = 'Dana Smith';
  $('guessDomain').value = 'acme.com';
  fire($('guessName'), 'input');
  assert.match(text($('peopleBody')), /dana\.smith@acme\.com/);
});

test('the pay converter starts from the posting and snippets copy with the job filled in', async (t) => {
  const { $, open, clip, text } = await mount(t);
  $('payTool').click();
  await settle();
  assert.equal($('toolSheetTitle').textContent, 'Pay converter');
  assert.match(text($('toolSheetBody')), /\$52\.00\s*An hour/);
  assert.match(text($('toolSheetBody')), /108,160\s*A year/);
  $('closeToolSheet').click();
  const body = await open('snippets');
  body.querySelector('[aria-label="Copy"]').click();
  await settle();
  assert.match(clip.at(-1), /Product engineer role at Acme/);
  assert.match(clip.at(-1), /Sam Rivera$/);
});

test('board tidy, a sprint and a story are each saved from their sheet', async (t) => {
  const { $, open, fire, last, text, tile } = await mount(t);
  let body = await open('board');
  body.querySelector('.switch').click();
  await settle();
  assert.equal(last('tools:setPrefs').prefs.board.on, true);
  assert.match(text(tile('board')), /^On/);
  $('closeToolSheet').click();
  body = await open('sprint');
  [...body.querySelectorAll('button')].find((node) => /Start the sprint/.test(node.textContent)).click();
  await settle();
  assert.equal(last('tools:startSprint').minutes, 25);
  assert.equal($('sprintBar').hidden, false);
  assert.match($('sprintLabel').textContent, /0 of 3 sent/);
  $('closeToolSheet').click();
  body = await open('stories');
  body.querySelector('button').click();
  const [title] = body.querySelectorAll('input[type="text"]');
  title.value = 'Fixed the checkout';
  fire(body.querySelector('form'), 'submit');
  await settle();
  assert.equal(last('tools:saveStories').stories[0].title, 'Fixed the checkout');
  assert.match(text(body), /Fixed the checkout/);
});

test('choosing dim or hide keeps the words being typed and the keyboard', async (t) => {
  const { open, last, document } = await mount(t);
  const body = await open('board');
  const words = body.querySelector('textarea');
  words.value = 'unpaid, night shift';
  const [dim, hide] = body.querySelectorAll('.seg-btn');
  hide.focus();
  hide.click();
  await settle();
  assert.equal(last('tools:setPrefs').prefs.board.mode, 'hide');
  assert.equal(body.querySelector('textarea').value, 'unpaid, night shift');
  assert.deepEqual([dim, hide].map((node) => node.getAttribute('aria-pressed')), ['false', 'true']);
  assert.ok(document.activeElement === hide);
});

test('taking a job off the later list moves the keyboard to the next one', async (t) => {
  const { $, open, kept, document } = await mount(t);
  const jobs = ['a', 'b'].map((id) => ({ url: `https://jobs.test/${id}`, title: id }));
  kept.later = kit.addLater([], jobs).later;
  $('tab-tools').click();
  await settle();
  const sheet = await open('later');
  const done = () => [...sheet.querySelectorAll('[aria-label="Done with this one"]')];
  assert.equal(done().length, 2);
  done()[0].focus();
  done()[0].click();
  await settle();
  assert.equal(done().length, 1);
  assert.ok(document.activeElement === done()[0]);
  done()[0].click();
  await settle();
  assert.match(document.activeElement.textContent, /Keep my open job tabs/);
});

test('key 5 opens Tools and the command palette lists every tool', async (t) => {
  const { $, document, fire } = await mount(t);
  fire(document, 'keydown', { key: '5' });
  assert.equal($('tab-tools').getAttribute('aria-selected'), 'true');
  $('openCommandPalette').click();
  await settle();
  const commands = [...$('commandPaletteList').children].map((node) => node.textContent);
  assert.ok(commands.some((label) => /Tools: History/.test(label)));
  assert.ok(commands.some((label) => /Keep this job for later/.test(label)));
});

test('with no tools reply the popup still opens and shows no numbers', async (t) => {
  const { $ } = await mount(t, { replies: { 'tools:getState': () => ({}) } });
  assert.equal($('homeToday').hidden, true);
  assert.equal($('homeJobLater').hidden, true);
  assert.equal($('briefCard').hidden, true);
  assert.equal($('toolGrid').children.length, 14);
});

test('a tool that answers late never lands in the sheet opened after it', async (t) => {
  let answer;
  const { $, open, text } = await mount(t, { replies: { 'tools:getStats': () => new Promise((done) => (answer = done)) } });
  await open('stats');
  $('toolSheet').close();
  await open('pay');
  answer({ ok: true, stats: { empty: true } });
  await settle();
  assert.match(text($('toolSheetBody')), /An hour/);
  assert.doesNotMatch(text($('toolSheetBody')), /No numbers yet/);
});

test('the tiles stay the same buttons when their numbers change, so focus can return to them', async (t) => {
  const { $, document, tile, text } = await mount(t);
  const later = tile('later');
  later.focus();
  $('homeJobLater').click();
  await settle();
  assert.equal(tile('later'), later);
  assert.equal(document.activeElement, later);
  assert.match(text(later), /^1/);
});

test('a switch goes back when its change could not be saved', async (t) => {
  const { open } = await mount(t, { replies: { 'tools:setPrefs': () => ({ ok: false, error: 'Storage is full.' }) } });
  const body = await open('board');
  const control = body.querySelector('[role="switch"]');
  const before = control.textContent;
  control.click();
  await settle();
  assert.equal(control.textContent, before);
});

test('notes are kept when the sheet is opened again', async (t) => {
  const { $, open, last, fire } = await mount(t, { replies: { 'tools:saveScratch': ({ text }) => ({ scratch: text }) } });
  const body = await open('scratch');
  const pad = body.querySelector('textarea');
  pad.value = 'Ask about on-call';
  fire(pad, 'input');
  fire(pad, 'blur');
  await settle();
  assert.equal(last('tools:saveScratch').text, 'Ask about on-call');
  $('toolSheet').close();
  assert.equal((await open('scratch')).querySelector('textarea').value, 'Ask about on-call');
});

test('a snippet needs its text, and a deleted one can be put back', async (t) => {
  const { $, open, last, sent } = await mount(t, { replies: { 'tools:saveSnippets': ({ snippets }) => ({ snippets }) } });
  let body = await open('snippets');
  const saves = () => sent.filter(({ action }) => action === 'tools:saveSnippets').length;
  const press = (label) => [...body.querySelectorAll('button')].find((node) => node.textContent.trim() === label).click();
  press('New snippet');
  body.querySelector('input').value = 'Only a name';
  press('Save');
  await settle();
  assert.equal(saves(), 0);
  assert.match($('status').textContent, /Fill in “Text” first/);
  press('Cancel');
  body.querySelector('.t-row-copy').click();
  press('Delete');
  await settle();
  assert.equal(last('tools:saveSnippets').snippets.length, 3);
  $('toastAction').click();
  await settle();
  assert.equal(last('tools:saveSnippets').snippets.length, 4);
});
