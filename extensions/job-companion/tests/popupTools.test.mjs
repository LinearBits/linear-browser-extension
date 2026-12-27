import test from 'node:test';
import assert from 'node:assert/strict';
import { companionKit as kit } from '../background-kit.js';
import { job, mount, settle } from './popupToolsHarness.mjs';

test('the Tools tab shows a tile for each tool with what it holds', async (t) => {
  const { $, tile, text } = await mount(t);
  $('tab-tools').click();
  assert.equal($('panel-tools').hidden, false);
  assert.equal($('toolGrid').children.length, 15);
  assert.match(text(tile('history')), /^2\s*History/);
  assert.match(text(tile('stats')), /4 this week/);
  assert.match(text(tile('board')), /^Off/);
  assert.match(text(tile('snippets')), /^64\s*Templates/);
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

test('the pay converter starts from the posting', async (t) => {
  const { $, text } = await mount(t);
  $('payTool').click();
  await settle();
  assert.equal($('toolSheetTitle').textContent, 'Pay converter');
  assert.match(text($('toolSheetBody')), /\$52\.00\s*An hour/);
  assert.match(text($('toolSheetBody')), /108,160\s*A year/);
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
  assert.equal($('toolGrid').children.length, 15);
});

test('a note, or the part of it that is selected, opens as a new template', async (t) => {
  const page = await mount(t);
  const body = await page.open('scratch');
  const pad = body.querySelector('textarea');
  pad.value = 'Call Ana.\nThank you for the time today.';
  pad.setSelectionRange(10, pad.value.length);
  page.fire(pad, 'input');
  [...body.querySelectorAll('button')]
    .find((node) => node.textContent.trim() === 'Save as a template')
    .click();
  await settle();
  const values = [...page.$('toolSheetBody').querySelectorAll('textarea')].map(({ value }) => value);
  assert.ok(values.includes('Thank you for the time today.'), JSON.stringify(values));
  assert.equal(page.last('tools:saveScratch').text, pad.value);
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
