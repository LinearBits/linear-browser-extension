import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';

const filterSource = readFileSync(new URL('../job-overlay-filter.js', import.meta.url), 'utf8');
const JOBS = ['nurse', 'driver', 'cook'];
const link = (id) => `https://board.test/jobs/${id}`;

function page(t, body) {
  const window = new Window({ url: 'https://board.test/search' });
  t.after(() => window.happyDOM.close());
  window.document.body.innerHTML = body;
  window.eval(filterSource);
  const { document } = window;
  const urlMap = new Map();
  for (const anchor of document.querySelectorAll('a[data-job]')) {
    const url = link(anchor.dataset.job);
    urlMap.set(url, [...(urlMap.get(url) || []), anchor]);
  }
  return { window, document, urlMap, filter: window.__linearJobOverlayFilter.createBoardFilter() };
}

const list = (jobs = JOBS) =>
  `<main><ul id="list">${jobs
    .map(
      (id) =>
        `<li id="card-${id}"><div class="top"><a data-job="${id}" href="/jobs/${id}">${id}</a></div><p>About ${id}</p><a data-job="${id}" href="/jobs/${id}">Apply</a></li>`,
    )
    .join('')}</ul></main>`;

test('a job in a list is dimmed as a whole card, with the reason beside its link', (t) => {
  const { document, urlMap, filter } = page(t, list());
  filter.apply(urlMap, { [link('driver')]: { mode: 'dim', why: 'Opened before' } });
  assert.equal(document.getElementById('card-driver').getAttribute('data-lj-board'), 'dim');
  assert.equal(document.getElementById('card-nurse').hasAttribute('data-lj-board'), false);
  assert.equal(document.querySelectorAll('[data-lj-board]').length, 1);
  assert.equal(document.querySelector('#card-driver [data-lj-board-why]').textContent, 'Opened before');
  assert.equal(document.getElementById('linear-job-board-bar'), null);
  assert.ok(document.getElementById('linear-job-board-filter-styles'));
});

test('hidden jobs are counted in a bar that shows them again', (t) => {
  const { document, urlMap, filter } = page(t, list());
  filter.apply(urlMap, {
    [link('nurse')]: { mode: 'hide', why: 'Applied' },
    [link('cook')]: { mode: 'hide', why: 'A company you skip' },
  });
  const bar = document.getElementById('linear-job-board-bar');
  assert.match(bar.textContent, /hid 2 jobs you dealt with/);
  assert.equal(document.querySelectorAll("[data-lj-board='hide']:not([data-lj-shown])").length, 2);
  bar.querySelector('button').click();
  assert.equal(document.querySelectorAll("[data-lj-board='hide'][data-lj-shown]").length, 2);
  assert.match(bar.textContent, /is showing 2 jobs/);
  assert.equal(bar.querySelector('button').textContent, 'Hide again');
  bar.querySelector('button').click();
  assert.equal(document.querySelectorAll('[data-lj-shown]').length, 0);
});

test('a link that is not a card in a list is dimmed alone and never hidden', (t) => {
  const { document, urlMap, filter } = page(
    t,
    `<main><article id="posting"><h1>Nurse</h1><a data-job="nurse" href="/jobs/nurse">Apply now</a></article>
     <aside><a data-job="driver" href="/jobs/driver">Driver</a></aside></main>`,
  );
  filter.apply(urlMap, { [link('nurse')]: { mode: 'hide', why: 'Applied' } });
  assert.equal(document.getElementById('posting').hasAttribute('data-lj-board'), false);
  assert.equal(document.querySelector('a[data-job="nurse"]').getAttribute('data-lj-board'), 'dim');
  assert.equal(document.getElementById('linear-job-board-bar'), null);
});

test('the posting being read is not a card, even beside a panel of other jobs', (t) => {
  const { document, urlMap, filter } = page(
    t,
    `<main><div id="posting"><h1>Nurse</h1><a data-job="nurse" href="/jobs/nurse">Apply now</a></div>
     <div id="similar"><a data-job="driver" href="/jobs/driver">Driver</a><a data-job="cook" href="/jobs/cook">Cook</a></div></main>`,
  );
  filter.apply(urlMap, { [link('nurse')]: { mode: 'hide', why: 'Applied' } });
  assert.equal(document.getElementById('posting').hasAttribute('data-lj-board'), false);
  assert.equal(document.querySelectorAll("[data-lj-board='hide']").length, 0);
});

test('a very tall box is not taken for a card', (t) => {
  const { document, urlMap, filter } = page(t, list());
  document.getElementById('card-cook').getBoundingClientRect = () => ({ height: 900 });
  filter.apply(urlMap, { [link('cook')]: { mode: 'hide', why: 'Applied' } });
  assert.equal(document.getElementById('card-cook').hasAttribute('data-lj-board'), false);
  assert.equal(document.querySelector('#card-cook a').getAttribute('data-lj-board'), 'dim');
});

test('with no marks nothing on the page is touched, and teardown puts everything back', (t) => {
  const { document, urlMap, filter } = page(t, list());
  const before = document.body.innerHTML;
  filter.apply(urlMap, {});
  filter.apply(urlMap, null);
  assert.equal(document.body.innerHTML, before);
  assert.equal(document.getElementById('linear-job-board-filter-styles'), null);
  filter.apply(urlMap, { [link('nurse')]: { mode: 'hide', why: 'Has “night”' } });
  assert.notEqual(document.body.innerHTML, before);
  filter.teardown();
  assert.equal(document.body.innerHTML, before);
  assert.equal(document.getElementById('linear-job-board-filter-styles'), null);
});

test('a mark with an unknown mode is ignored', (t) => {
  const { document, urlMap, filter } = page(t, list());
  filter.apply(urlMap, { [link('nurse')]: { mode: 'remove', why: 'x' } });
  assert.equal(document.querySelectorAll('[data-lj-board]').length, 0);
});

test('the overlay hands the marks from the background to the list on the page', async (t) => {
  const { loadOverlay } = await import('./overlayHarness.mjs');
  const window = new Window({ url: 'https://board.test/search' });
  t.after(() => window.happyDOM.close());
  window.document.body.innerHTML = list();
  const sent = [];
  window.chrome = {
    runtime: {
      sendMessage: async (message) => {
        sent.push(message);
        if (message.action === 'overlay:getState')
          return { ok: true, pillEnabled: true, snoozed: false, hasJob: false, status: 'untracked' };
        if (message.action === 'overlay:batchStatus')
          return {
            ok: true,
            statuses: {},
            marks: { [message.urls.find((url) => url.endsWith('/driver'))]: { mode: 'hide', why: 'Applied' } },
          };
        return { ok: true };
      },
      onMessage: { addListener() {}, removeListener() {} },
    },
  };
  const { controller } = loadOverlay(
    window,
    readFileSync(new URL('../job-overlay.js', import.meta.url), 'utf8'),
  );
  t.after(() => controller?.teardown?.());
  for (let turn = 0; turn < 40 && !sent.some((message) => message.action === 'overlay:batchStatus'); turn += 1)
    await new Promise((resolve) => setTimeout(resolve, 25));
  await new Promise((resolve) => setTimeout(resolve, 25));
  const { document } = window;
  assert.equal(document.getElementById('card-driver').getAttribute('data-lj-board'), 'hide');
  assert.match(document.getElementById('linear-job-board-bar').textContent, /hid 1 job you dealt with/);
  controller.teardown();
  assert.equal(document.querySelectorAll('[data-lj-board]').length, 0);
});
