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
const job = {
  canonicalUrl: 'https://jobs.test/role',
  title: 'Product engineer',
  company: 'Acme',
  location: 'Berlin',
  insights: {},
};
const ORDER = ['linkedin', 'indeed', 'dice', 'wellfound'];

async function mount(t, { replies = {}, home = {}, settings = {}, bootstrap = {} } = {}) {
  const url = 'chrome-extension://job-companion/popup.html';
  const window = new Window({ url });
  t.after(() => window.happyDOM.close());
  const { document } = window;
  document.write(html.replace(/<script[\s\S]*?<\/script>/g, ''));
  const $ = (id) => document.getElementById(id);
  const sent = [];
  const opened = [];
  const updated = [];
  const tabs = [];
  const clip = [];
  const listeners = [];
  let store = {
    sites: kit.normalizeSites({ order: ORDER }),
    rounds: kit.normalizeRounds(null),
    skipped: [],
    compare: [],
    search: { set: true, current: kit.normalizeSearch({ role: 'Nurse' }), saved: [] },
    reminder: kit.normalizeReminder(null),
    openJobCount: 0,
    ...home,
  };
  const keep = (next) => {
    store = { ...store, ...next };
    return structuredClone(next);
  };
  const handlers = {
    getSettings: () => ({
      settings: {
        connected: true,
        appBase: 'https://custom.test/jobs',
        apiBase: 'https://custom.test',
        ...settings,
      },
    }),
    inspect: () => ({ job, status: 'untracked' }),
    getCompanionBootstrap: () => bootstrap,
    'sites:getHome': () => structuredClone(store),
    'sites:save': ({ sites }) => keep({ sites: kit.normalizeSites(sites) }),
    'sites:saveSearch': ({ search }) => keep({ search: { ...store.search, ...search, set: true } }),
    'sites:open': ({ ids }) => ({
      ...keep({ rounds: kit.markOpened(store.rounds, ids) }),
      opened: ids,
      left: 0,
    }),
    'sites:markOpened': ({ ids }) => keep({ rounds: kit.markOpened(store.rounds, ids) }),
    'sites:setCompare': ({ compare }) => keep({ compare: kit.normalizeCompare(compare) }),
    'sites:setSkipped': ({ company, skip }) => ({
      ...keep({ skipped: kit.setSkipped(store.skipped, company, skip) }),
      synced: true,
    }),
    'sites:setReminder': ({ reminder }) => keep({ reminder: kit.normalizeReminder(reminder) }),
    ...replies,
  };
  const context = vm.createContext({
    document,
    location: { href: url },
    URL,
    URLSearchParams,
    console,
    setTimeout,
    clearTimeout,
    navigator: { clipboard: { writeText: async (text) => clip.push(text) } },
    matchMedia: () => ({ matches: true }),
    chrome: {
      tabs: {
        create: async (options) => opened.push(options.url),
        query: async () => tabs,
        update: async (id) => updated.push(id),
      },
      storage: {
        onChanged: { addListener: (listener) => listeners.push(listener) },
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
  await tick();
  await tick();
  const names = () =>
    [...$('siteList').querySelectorAll('.site-name')].map((node) => node.textContent);
  const tile = (name) =>
    [...$('siteList').querySelectorAll('.site-tile')].find(
      (node) => node.querySelector('.site-name').textContent === name,
    );
  const fire = (node, type, init = {}) => {
    const event = new window.Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, init);
    node.dispatchEvent(event);
    return event;
  };
  const last = (action) => sent.filter((message) => message.action === action).at(-1);
  const changed = (changes, area = 'local') =>
    listeners.forEach((listener) => listener(changes, area));
  return {
    $,
    changed,
    handlers,
    window,
    document,
    sent,
    opened,
    updated,
    tabs,
    clip,
    names,
    tile,
    fire,
    last,
    store: () => store,
  };
}

/** happy-dom does no layout, so the tiles get one: rows of `columns`, 100 by 80. */
function layOut({ $ }, columns = 2) {
  const list = $('siteList');
  list.getBoundingClientRect = () => ({ left: 0, top: 0 });
  [...list.children].forEach((item, index) => {
    const at = {
      offsetLeft: (index % columns) * 100,
      offsetTop: Math.floor(index / columns) * 80,
      offsetWidth: 100,
      offsetHeight: 80,
    };
    for (const [key, value] of Object.entries(at))
      Object.defineProperty(item, key, { value, configurable: true });
  });
}

test('Companion opens on Home with the job, one search and the sites, and nothing else unfolded', async (t) => {
  const { $, names, tile, opened } = await mount(t);
  assert.equal($('panel-home').hidden, false);
  assert.deepEqual(names(), ['LinkedIn', 'Indeed', 'Dice', 'Wellfound']);
  assert.equal($('homeJobTitle').textContent, 'Product engineer');
  assert.equal($('homeJobMeta').textContent, 'Acme · Berlin');
  for (const id of ['siteFilters', 'siteEditor', 'homeCompare', 'homeOpenJobs', 'quickSearches'])
    assert.equal($(id).hidden, true, id);
  assert.match(tile('LinkedIn').href, /keywords=Nurse/);
  assert.match(tile('Wellfound').title, /Type your search there/);
  assert.equal(opened.length, 0);
});

test('a site opens with the search and counts toward today', async (t) => {
  const { $, tile, fire, last } = await mount(t);
  assert.equal($('openNextSite').textContent, 'Open LinkedIn');
  assert.equal($('openLeftSites').textContent, 'Open all 4');
  const click = fire(tile('LinkedIn'), 'click', { button: 0 });
  await tick();
  assert.equal(click.defaultPrevented, true);
  assert.deepEqual([...last('sites:open').ids], ['linkedin']);
  assert.equal(last('sites:open').search.role, 'Nurse');
  assert.equal($('siteProgress').textContent, '1 of 4 opened today');
  assert.equal($('openNextSite').textContent, 'Open Indeed');
  const modified = fire(tile('Dice'), 'click', { button: 0, metaKey: true });
  await tick();
  assert.equal(modified.defaultPrevented, false);
  assert.deepEqual([...last('sites:markOpened').ids], ['dice']);
  $('openLeftSites').click();
  await tick();
  assert.deepEqual([...last('sites:open').ids], ['indeed', 'wellfound']);
  assert.equal($('restartRounds').hidden, false);
});

test('dragging a site moves it, does not open it, and Escape puts it back', async (t) => {
  const page = await mount(t);
  const { document, names, tile, fire, sent, last } = page;
  layOut(page);
  const drag = (name, from, to) => {
    fire(tile(name), 'pointerdown', {
      button: 0,
      pointerId: 1,
      pointerType: 'mouse',
      clientX: from[0],
      clientY: from[1],
    });
    fire(document, 'pointermove', { pointerId: 1, clientX: from[0] + 10, clientY: from[1] });
    fire(document, 'pointermove', { pointerId: 1, clientX: to[0], clientY: to[1] });
  };
  drag('LinkedIn', [50, 40], [150, 120]);
  fire(document, 'keydown', { key: 'Escape' });
  assert.deepEqual(names(), ['LinkedIn', 'Indeed', 'Dice', 'Wellfound']);
  assert.equal(last('sites:save'), undefined);
  await new Promise((resolve) => setTimeout(resolve, 70));

  drag('LinkedIn', [50, 40], [150, 120]);
  fire(document, 'pointerup', { pointerId: 1 });
  const click = fire(tile('LinkedIn'), 'click', { button: 0 });
  await tick();
  assert.equal(click.defaultPrevented, true);
  assert.deepEqual(names(), ['Indeed', 'Dice', 'Wellfound', 'LinkedIn']);
  assert.deepEqual(
    [...last('sites:save').sites.order],
    ['indeed', 'dice', 'wellfound', 'linkedin'],
  );
  assert.equal(
    sent.some(({ action }) => action === 'sites:open'),
    false,
  );
  assert.match(page.$('siteAnnounce').textContent, /LinkedIn moved to position 4 of 4/);
});

test('sites move by keyboard and by button, for anyone who cannot drag', async (t) => {
  const page = await mount(t);
  const { $, document, names, tile, fire } = page;
  tile('LinkedIn').focus();
  layOut(page);
  fire(tile('LinkedIn'), 'keydown', { key: 'ArrowRight', altKey: true });
  assert.deepEqual(names(), ['Indeed', 'LinkedIn', 'Dice', 'Wellfound']);
  assert.ok(document.activeElement === tile('LinkedIn'));
  layOut(page);
  fire(tile('LinkedIn'), 'keydown', { key: 'ArrowDown', altKey: true });
  assert.deepEqual(names(), ['Indeed', 'Dice', 'Wellfound', 'LinkedIn']);
  $('editSites').click();
  const later = $('siteList').querySelector('[aria-label="Move Indeed later"]');
  later.click();
  assert.deepEqual(names(), ['Dice', 'Indeed', 'Wellfound', 'LinkedIn']);
  assert.equal(document.activeElement.getAttribute('aria-label'), 'Move Indeed later');
});

test('a redraw after saving keeps the keyboard where it was', async (t) => {
  const page = await mount(t, { home: { skipped: ['Acme', 'Globex', 'Hooli'] } });
  const { $, document, names, tile, fire, changed } = page;
  const label = () => document.activeElement.getAttribute('aria-label');
  const redraw = async () => {
    changed({ linearJobSitesV1: {} });
    await tick();
  };
  layOut(page);
  tile('LinkedIn').focus();
  for (const place of [1, 2, 3]) {
    fire(tile('LinkedIn'), 'keydown', { key: 'ArrowRight', altKey: true });
    await redraw();
    assert.equal(names().indexOf('LinkedIn'), place);
    assert.ok(document.activeElement === tile('LinkedIn'));
    layOut(page);
  }
  $('editSites').click();
  const removeDice = $('siteList').querySelector('[aria-label="Remove Dice"]');
  removeDice.focus();
  removeDice.click();
  await redraw();
  assert.equal(label(), 'Remove Wellfound');
  const stop = $('skipList').querySelector('[aria-label="Stop skipping Acme"]');
  stop.focus();
  stop.click();
  await redraw();
  assert.equal(label(), 'Stop skipping Globex');
});

test('quick moves are kept in order while their saves are still on the way', async (t) => {
  const waiting = [];
  const page = await mount(t);
  const { names, tile, fire, handlers, changed, sent } = page;
  handlers['sites:save'] = ({ sites }) =>
    new Promise((resolve) => waiting.push(() => resolve({ sites: structuredClone(sites) })));
  const right = () => {
    layOut(page);
    fire(tile('LinkedIn'), 'keydown', { key: 'ArrowRight', altKey: true });
  };
  right();
  right();
  waiting.shift()();
  changed({ linearJobSitesV1: {} });
  await tick();
  assert.deepEqual(names(), ['Indeed', 'Dice', 'LinkedIn', 'Wellfound']);
  right();
  waiting.splice(0).forEach((finish) => finish());
  await tick();
  assert.deepEqual(names(), ['Indeed', 'Dice', 'Wellfound', 'LinkedIn']);
  assert.deepEqual(sent.at(-1).sites?.order || [], ['indeed', 'dice', 'wellfound', 'linkedin']);
});

test('a typed search is saved before the popup closes behind the site it opens', async (t) => {
  const { $, fire, sent } = await mount(t);
  $('siteRole').value = 'Welder';
  fire($('siteRole'), 'input');
  fire($('siteSearch'), 'submit');
  const actions = sent.map(({ action }) => action).slice(-2);
  assert.deepEqual(actions, ['sites:saveSearch', 'sites:open']);
  assert.equal(sent.at(-2).search.current.role, 'Welder');
});

test('a list changed on another surface shows here, even while the first read is on its way', async (t) => {
  const { $, handlers, changed } = await mount(t, { home: { skipped: ['Acme'] } });
  let answer;
  handlers['sites:getHome'] = () => new Promise((resolve) => (answer = resolve));
  const { sites, search, rounds, reminder } = {
    sites: kit.normalizeSites(null),
    search: { set: false, current: kit.normalizeSearch(null), saved: [] },
    rounds: kit.normalizeRounds(null),
    reminder: kit.normalizeReminder(null),
  };
  const read = (skipped) => ({ sites, search, rounds, reminder, skipped, compare: [] });
  changed({ linearJobBootstrapCache: {} });
  await tick();
  changed({ linearJobSkippedCompaniesV1: {} });
  answer(read(['Acme']));
  await tick();
  answer(read(['Globex']));
  await tick();
  assert.doesNotMatch($('skipList').textContent, /Acme/);
  assert.match($('skipList').textContent, /Globex/);
});

test('the layout switches between grid and list, and the list explains each site', async (t) => {
  const { $, last } = await mount(t);
  $('siteViewList').click();
  await tick();
  assert.equal(last('sites:save').sites.view, 'list');
  assert.equal($('siteList').dataset.view, 'list');
  assert.equal($('siteViewList').getAttribute('aria-pressed'), 'true');
  assert.match($('siteList').textContent, /Opens its jobs page\. Type your search there\./);
});

test('sites are added from the list, by address, and removed with undo', async (t) => {
  const page = await mount(t);
  const { $, names, tile, fire, sent } = page;
  $('editSites').click();
  $('siteFind').value = 'usajobs';
  fire($('siteFind'), 'input');
  $('siteChoices').querySelector('button').click();
  await tick();
  assert.equal(names().at(-1), 'USAJOBS');
  $('ownSiteUrl').value = 'https://careers.example.com/find?q=nurse';
  $('ownSiteName').value = 'Example';
  fire($('ownSite'), 'submit');
  await tick();
  assert.equal(names().at(-1), 'Example');
  assert.match(tile('Example').href, /q=Nurse/);
  $('ownSiteUrl').value = 'javascript:alert(1)';
  fire($('ownSite'), 'submit');
  assert.match($('status').textContent, /Enter the address/);
  fire(tile('LinkedIn'), 'click', { button: 0 });
  assert.equal(
    sent.some(({ action }) => action === 'sites:open'),
    false,
  );
  $('siteList').querySelector('[aria-label="Remove LinkedIn"]').click();
  await tick();
  assert.equal(names().includes('LinkedIn'), false);
  $('siteFind').value = 'reed';
  fire($('siteFind'), 'input');
  $('siteChoices').querySelector('button').click();
  await tick();
  $('toastAction').click();
  await tick();
  assert.equal(names()[0], 'LinkedIn');
  assert.ok(names().includes('Reed (UK)'), 'what was added since stays');
});

test('the search starts from the role in Linear Jobs, and saved ones are one click away', async (t) => {
  const bootstrap = {
    searchRoles: [
      { id: '1', name: 'Backend', titles: ['Backend engineer'], locations: ['Oslo'], jobTypes: [] },
      {
        id: '2',
        name: 'Data',
        isDefault: true,
        titles: ['Data engineer'],
        locations: [],
        remotePref: 'remote',
        jobTypes: ['contract'],
      },
    ],
  };
  const { $, tile, last, fire } = await mount(t, {
    bootstrap,
    home: { search: { set: false, current: kit.normalizeSearch(null), saved: [] } },
  });
  assert.equal($('siteRole').value, 'Data engineer');
  assert.equal($('siteRemote').getAttribute('aria-checked'), 'true');
  assert.equal($('siteFilterCount').textContent, '2');
  assert.match(tile('LinkedIn').href, /f_WT=2/);
  const [, backend] = $('quickSearches').querySelectorAll('button');
  assert.equal(backend.textContent, 'Backend');
  backend.click();
  assert.equal($('siteRole').value, 'Backend engineer');
  assert.equal($('sitePlace').value, 'Oslo');
  $('saveSiteSearch').click();
  await tick();
  assert.equal(last('sites:saveSearch').search.saved[0].role, 'Backend engineer');
  assert.equal($('saveSiteSearch').textContent, 'Remove saved search');
  $('siteRole').value = 'Rust engineer';
  fire($('siteRole'), 'input');
  assert.match(tile('LinkedIn').href, /Rust/);
});

test('must-haves, skipping and comparing act on the job on this page', async (t) => {
  const bootstrap = {
    preferences: { remotePref: 'remote', minSalary: 100000, salaryCurrency: 'USD' },
  };
  const onSite = { ...job, insights: { workplaceType: 'On-site' } };
  const { $, last, clip } = await mount(t, {
    bootstrap,
    replies: { inspect: () => ({ job: onSite, status: 'untracked' }) },
  });
  assert.match($('homeJobFacts').textContent, /1 must-have not met/);
  assert.equal($('needsCard').hidden, false);
  assert.deepEqual(
    [...$('needsList').querySelectorAll('.pill')].map((node) => node.textContent),
    ['No', 'Not stated'],
  );
  $('copyNeedsQuestions').click();
  await tick();
  assert.match(clip[0], /pay range/);
  $('skipCompany').click();
  await tick();
  assert.deepEqual(
    [last('sites:setSkipped').company, last('sites:setSkipped').skip],
    ['Acme', true],
  );
  assert.equal($('skippedAlert').hidden, false);
  assert.match($('homeJobFacts').textContent, /You skip this company/);
  assert.match($('skipList').textContent, /Acme/);
  $('compareJob').click();
  await tick();
  await tick();
  assert.equal($('homeCompareText').textContent, '1 job to compare');
  assert.equal(last('sites:setCompare').compare[0].needs.total, 2);
  $('homeCompare').click();
  assert.match($('compareRows').textContent, /On-site/);
});

test('a comparison shows closing dates in the member’s own time', async (t) => {
  const entry = (id, deadline) =>
    kit.compareEntry({ url: `https://jobs.test/${id}`, title: `Job ${id}`, deadline });
  const late = '2027-01-04T23:59:59-08:00';
  const { $ } = await mount(t, { home: { compare: [entry(1, '2027-01-04'), entry(2, late)] } });
  $('homeCompare').click();
  const shown = [...$('compareRows').querySelectorAll('td')].map((node) => node.textContent);
  const day = (date) =>
    date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  assert.deepEqual(shown, [day(new Date(2027, 0, 4)), day(new Date(late))]);
});

test('open job pages are reviewed before any is saved', async (t) => {
  const jobs = [
    { id: 4, title: 'Nurse', host: 'a.test', url: 'https://a.test/jobs/1', status: 'untracked' },
    { id: 5, title: 'Medic', host: 'b.test', url: 'https://b.test/jobs/2', status: 'applied' },
  ];
  const { $, sent, last } = await mount(t, {
    home: { openJobCount: 2 },
    replies: {
      'sites:getOpenJobs': () => ({ jobs }),
      'sites:saveOpenJobs': () => ({ savedCount: 1, unread: [] }),
    },
  });
  assert.equal($('homeOpenJobsText').textContent, '2 job pages open');
  assert.equal(
    sent.some(({ action }) => action === 'sites:getOpenJobs'),
    false,
  );
  $('homeOpenJobs').click();
  await tick();
  assert.equal($('saveOpenJobs').textContent, 'Save 1 job');
  $('saveOpenJobs').click();
  await tick();
  await tick();
  await tick();
  assert.deepEqual([...last('sites:saveOpenJobs').tabIds], [4]);
  assert.match($('status').textContent, /1 saved/);
});

test('a message, and its button, moves into the dialog on top and back out', async (t) => {
  const { $, document } = await mount(t, {
    home: { openJobCount: 1 },
    replies: {
      getSettings: () => ({
        settings: {
          connected: false,
          appBase: 'https://custom.test/jobs',
          apiBase: 'https://custom.test',
        },
      }),
      'sites:getOpenJobs': () => ({
        jobs: [
          {
            id: 4,
            title: 'Nurse',
            host: 'a.test',
            url: 'https://a.test/jobs/1',
            status: 'untracked',
          },
        ],
      }),
    },
  });
  const home = $('toast').parentElement;
  $('homeOpenJobs').click();
  await tick();
  $('saveOpenJobs').click();
  assert.match($('status').textContent, /^Connect Linear Jobs first/);
  assert.ok($('openJobsDialog').contains($('toast')), 'the reason shows over the open dialog');
  $('openCommandPalette').click();
  assert.ok($('commandPalette').contains($('toast')), 'the dialog on top holds it');
  document.getElementById('commandPalette').close();
  assert.ok($('openJobsDialog').contains($('toast')), 'Escape gives it back to the one below');
  $('closeOpenJobs').click();
  assert.ok($('toast').parentElement === home);
});

test('Linear Jobs opens in the tab that already shows it', async (t) => {
  const { $, tabs, opened, updated } = await mount(t);
  tabs.push({ id: 7, windowId: 1, url: 'https://custom.test/jobs/' });
  $('openApp').click();
  await tick();
  await tick();
  assert.deepEqual([updated, opened], [[7], []]);
  tabs.length = 0;
  $('openApp').click();
  await tick();
  await tick();
  assert.deepEqual(opened, ['https://custom.test/jobs']);
});

test('a link from Linear Jobs brings its search to Home', async (t) => {
  const { $, tile } = await mount(t, {
    replies: {
      consumePendingHandoff: () => ({
        handoff: { tab: 'home', search: { role: 'Welder', place: 'Lyon' } },
      }),
    },
  });
  assert.equal($('siteRole').value, 'Welder');
  assert.match(tile('LinkedIn').href, /location=Lyon/);
});

test('a link from Linear Jobs also moves a panel that is already open', async (t) => {
  const { $, handlers, changed } = await mount(t);
  $('tab-track').click();
  const entry = { tab: 'home', search: { role: 'Welder' }, url: '' };
  handlers.consumePendingHandoff = () => ({ handoff: entry });
  changed(
    { linearJobPendingHandoffV1: { newValue: { ...entry, url: 'https://jobs.test/1' } } },
    'session',
  );
  await tick();
  assert.equal($('tab-track').getAttribute('aria-selected'), 'true');
  changed({ linearJobPendingHandoffV1: { newValue: entry } }, 'session');
  await tick();
  assert.equal($('tab-home').getAttribute('aria-selected'), 'true');
  assert.equal($('siteRole').value, 'Welder');
});

test('a link without a search leaves the member’s own in place', async (t) => {
  const { $, sent } = await mount(t, {
    replies: {
      consumePendingHandoff: () => ({ handoff: { tab: 'home', search: { role: '', place: '' } } }),
    },
  });
  await tick();
  assert.equal($('siteRole').value, 'Nurse');
  assert.equal(
    sent.some(({ action }) => action === 'sites:saveSearch'),
    false,
  );
});

test('clearing the reminder time does not save another one', async (t) => {
  const { $, fire, sent } = await mount(t, {
    home: { reminder: { on: true, time: '17:30', weekdaysOnly: true } },
  });
  $('siteReminderTime').value = '';
  fire($('siteReminderTime'), 'change');
  assert.equal($('siteReminderTime').value, '17:30');
  assert.equal(
    sent.some(({ action }) => action === 'sites:setReminder'),
    false,
  );
});

test('the Plan row shows only what Linear Jobs reports', async (t) => {
  const quiet = await mount(t);
  assert.equal(quiet.$('planPanel').hidden, true);
  const { $, opened } = await mount(t, {
    bootstrap: { features: { auto_apply: 'upgrade', ai_resume: 'granted' } },
  });
  assert.equal($('planPanel').hidden, false);
  assert.equal($('planSummary').textContent, '1 of 2 included');
  assert.match($('planList').textContent, /AI Apply/);
  $('seePlans').click();
  await tick();
  assert.deepEqual(opened, ['https://custom.test/pricing']);
});
