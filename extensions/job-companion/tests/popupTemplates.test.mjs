import test from 'node:test';
import assert from 'node:assert/strict';
import { companionKit as kit } from '../background-kit.js';
import { job, mount, settle } from './popupToolsHarness.mjs';

const byText = (body, words, tag = 'button') =>
  [...body.querySelectorAll(tag)].find((node) => node.textContent.trim() === words);
const click = async (node) => {
  node.click();
  await settle();
};
const titles = (body) =>
  [...body.querySelectorAll('.tpl-sections .t-row-copy strong')].map((node) => node.textContent);
const chip = (body, view) => body.querySelector(`.tpl-views [data-view="${view}"]`);
const openTemplate = async (body, title) => {
  const found = [...body.querySelectorAll('.tpl-sections .t-row-copy')].find(
    (node) => node.querySelector('strong').textContent === title,
  );
  assert.ok(found, title);
  await click(found);
};
const type = (page, body, key, value) => {
  const control = body.querySelector(`[data-key="${key}"]`);
  control.value = value;
  page.fire(control, control.tagName === 'SELECT' ? 'change' : 'input');
};
const status = (page) => page.text(page.$('status'));
const own = (extra = {}) => ({
  id: 'mine-1',
  name: 'Ask for the pay range',
  text: 'Hi {{contact}}, what is the range for {{role}}?',
  ...extra,
});

test('the gallery shows drafts for the job, your own and every ready group', async (t) => {
  const page = await mount(t);
  const body = await page.open('snippets');
  const heads = [...body.querySelectorAll('.tpl-head')].map((node) => node.textContent);
  assert.deepEqual(heads, [
    'For this job',
    'Yours',
    ...kit.TEMPLATE_GROUPS.map(({ label }) => label),
  ]);
  assert.equal(titles(body).length, 5 + 4 + kit.templateLibrary().length);
  assert.equal(chip(body, 'all').getAttribute('aria-pressed'), 'true');
  await click(chip(body, 'decline'));
  assert.equal(chip(body, 'all').getAttribute('aria-pressed'), 'false');
  assert.deepEqual(
    titles(body),
    kit
      .templateLibrary()
      .filter(({ group }) => group === 'decline')
      .map(({ title }) => title),
  );
});

test('search finds templates by what they are for, and says when nothing matches', async (t) => {
  const page = await mount(t);
  const body = await page.open('snippets');
  const search = body.querySelector('input[type="search"]');
  search.value = 'thank';
  page.fire(search, 'input');
  assert.ok(titles(body).length > 2);
  assert.match(body.querySelector('[role="status"]').textContent, /^\d+ templates found$/);
  search.value = 'zebra parade';
  page.fire(search, 'input');
  assert.deepEqual(titles(body), []);
  assert.match(page.text(body), /No template has those words/);
});

test('a star keeps a template at the top and is remembered', async (t) => {
  const page = await mount(t);
  const body = await page.open('snippets');
  const [first] = kit.templateLibrary();
  await click(body.querySelector(`[aria-label="Star ${first.title}"]`));
  assert.deepEqual({ ...page.last('tools:setShelf').star }, { id: first.id, on: true });
  assert.equal(body.querySelector('.tpl-head').textContent, 'Starred');
  assert.equal(titles(body)[0], first.title);
  await click(chip(body, 'starred'));
  assert.deepEqual(titles(body), [first.title]);
});

test('a template opens filled in from the job and profile, with each gap named', async (t) => {
  const page = await mount(t, { kept: { snippets: [own()] } });
  const body = await page.open('snippets');
  await openTemplate(body, 'Ask for the pay range');
  const preview = body.querySelector('.tpl-preview');
  assert.equal(page.text(preview), 'Hi Their first name, what is the range for Product engineer?');
  assert.equal(body.querySelector('[data-key="role"]').value, 'Product engineer');
  assert.match(page.text(body), /From this job/);
  preview.querySelector('.tpl-gap').click();
  assert.equal(page.document.activeElement.dataset.key, 'contact');

  await click(byText(body, 'Copy'));
  assert.equal(
    page.clip.at(-1),
    'Hi [[Their first name]], what is the range for Product engineer?',
  );
  assert.match(status(page), /Still to fill in: Their first name\./);

  type(page, body, 'contact', 'Dana');
  assert.equal(preview.querySelector('.tpl-gap'), null);
  await click(byText(body, 'Copy'));
  assert.equal(page.clip.at(-1), 'Hi Dana, what is the range for Product engineer?');
  assert.equal(status(page), 'Copied.');
  assert.equal(page.last('tools:setShelf').used, 'mine-1');

  await click(byText(body, 'All templates'));
  await openTemplate(body, 'Ask for the pay range');
  assert.equal(body.querySelector('[data-key="contact"]').value, 'Dana');
  await click(byText(body, 'Start over'));
  assert.equal(body.querySelector('[data-key="contact"]').value, '');
  await click(page.$('toastAction'));
  assert.equal(body.querySelector('[data-key="contact"]').value, 'Dana');
});

test('copying from the list opens the form when something is missing', async (t) => {
  const page = await mount(t, { kept: { snippets: [own()] } });
  const body = await page.open('snippets');
  await click(body.querySelector('[aria-label="Copy Ask for the pay range"]'));
  assert.equal(page.clip.length, 0);
  assert.ok(body.querySelector('[data-key="contact"]'));
  assert.equal(status(page), 'Fill in: Their first name.');
});

test('a connection note shows its limit and says how far over it is', async (t) => {
  const page = await mount(t);
  const body = await page.open('snippets');
  await click(chip(body, 'connect'));
  const note = kit.templateLibrary().find(({ id }) => id === 'connect-recruiter');
  await openTemplate(body, note.title);
  assert.match(page.text(body), /of 300 characters\. LinkedIn notes take 300 characters/);
  type(page, body, 'contact', 'D'.repeat(400));
  assert.match(page.text(body), /of 300 characters, \d+ too many/);
  assert.equal(
    [...body.querySelectorAll('.tpl-note')].some((node) => node.dataset.tone === 'warn'),
    true,
  );
});

test('Insert types into the page, refuses a gap, and copies when no box is chosen', async (t) => {
  let inserted = true;
  const page = await mount(t, {
    kept: { snippets: [own()] },
    replies: {
      'tools:readField': () => ({ field: { editable: true, max: 60, used: 0 } }),
      'tools:insertText': () => ({ inserted }),
    },
  });
  const body = await page.open('snippets');
  await openTemplate(body, 'Ask for the pay range');
  const insert = () => byText(body, 'Insert');
  assert.equal(insert().hidden, false);
  assert.match(page.text(body), /has room for 60 characters/);
  await click(insert());
  assert.equal(page.last('tools:insertText'), undefined);
  assert.equal(page.document.activeElement.dataset.key, 'contact');
  type(page, body, 'contact', 'Dana');
  await click(insert());
  assert.equal(
    page.last('tools:insertText').text,
    'Hi Dana, what is the range for Product engineer?',
  );
  assert.match(status(page), /Typed into the page/);
  inserted = false;
  await click(insert());
  assert.match(page.clip.at(-1), /^Hi Dana/);
  assert.match(status(page), /No text box is chosen/);
});

const GLOBEX = {
  canonicalUrl: 'https://globex.test/chef',
  title: 'Head chef',
  company: 'Globex',
};
const REFERRAL = 'Hi {{contact}}, I saw the {{role}} role at {{company}}.';
const chooseAgain = (body) => click(byText(body, 'All templates'));

test('an open template stays with its job when the tab moves, until you ask', async (t) => {
  const page = await mount(t, {
    kept: { snippets: [own({ text: REFERRAL })] },
    replies: {
      'tools:readField': () => ({ field: { editable: true, max: 0, used: 0 } }),
      'tools:insertText': () => ({ inserted: true }),
    },
  });
  const body = await page.open('snippets');
  await openTemplate(body, 'Ask for the pay range');
  type(page, body, 'contact', 'Dana');
  const acme = 'Hi Dana, I saw the Product engineer role at Acme.';
  const preview = () => page.text(body.querySelector('.tpl-preview'));
  const moved = () => body.querySelector('.tpl-moved');

  // To a message box, which has no posting: nothing to say, and nothing is lost.
  await page.moveTo(null);
  assert.equal(moved().hidden, true);
  await click(byText(body, 'Insert'));
  assert.equal(page.last('tools:insertText').text, acme);

  await page.moveTo(GLOBEX);
  assert.equal(preview(), acme);
  assert.equal(
    page.text(moved().querySelector('span')),
    'This tab now shows Head chef at Globex. The text here is still for Product engineer at Acme.',
  );
  await click(byText(body, 'Copy'));
  assert.equal(page.clip.at(-1), acme);
  type(page, body, 'contact', 'Dana Lee');
  await click(byText(body, 'Copy'));
  assert.equal(page.clip.at(-1), 'Hi Dana Lee, I saw the Product engineer role at Acme.');

  await click(byText(body, 'Fill it in for this job'));
  assert.equal(moved().hidden, true);
  assert.equal(preview(), 'Hi Their first name, I saw the Head chef role at Globex.');
  await click(page.$('toastAction'));
  assert.equal(preview(), 'Hi Dana Lee, I saw the Product engineer role at Acme.');
  assert.equal(moved().hidden, false);
});

test('words typed for one job never come back for another', async (t) => {
  const page = await mount(t, { kept: { snippets: [own({ text: REFERRAL })] } });
  const body = await page.open('snippets');
  await openTemplate(body, 'Ask for the pay range');
  type(page, body, 'contact', 'Dana');
  await click(byText(body, 'Edit the words'));
  const words = () => body.querySelector('[aria-label="The finished text"]');
  assert.match(words().value, /Dana.*Acme/);
  await chooseAgain(body);

  await page.moveTo(GLOBEX);
  // The quick copy shows no text, so it must not carry a name typed for Acme.
  await click(body.querySelector('[aria-label="Copy Ask for the pay range"]'));
  assert.deepEqual(page.clip, []);
  assert.equal(status(page), 'Fill in: Their first name.');
  assert.equal(words(), null);
  assert.equal(body.querySelector('[data-key="contact"]').value, '');
  assert.equal(body.querySelector('[data-key="company"]').value, 'Globex');

  await page.moveTo(job);
  await chooseAgain(body);
  await openTemplate(body, 'Ask for the pay range');
  assert.match(words().value, /Dana.*Acme/);
});

test('drafts in the list follow the tab', async (t) => {
  const page = await mount(t);
  const body = await page.open('snippets');
  await click(chip(body, 'job'));
  const thanks = titles(body).at(-1);
  await page.moveTo(null);
  assert.equal(chip(body, 'job').hidden, true);
  assert.equal(titles(body).includes(thanks), false);
  await page.moveTo(GLOBEX);
  assert.equal(chip(body, 'job').hidden, false);
  await click(body.querySelector(`[aria-label="Copy ${thanks}"]`));
  if (!page.clip.length) await click(byText(body, 'Copy'));
  assert.match(page.clip.at(-1), /Globex/);
  assert.doesNotMatch(page.clip.at(-1), /Acme/);
});

test('without a job, the quick copy shows earlier answers instead of reusing them', async (t) => {
  const page = await mount(t, { kept: { snippets: [own({ text: 'Hi {{contact}}, hello.' })] } });
  await page.moveTo(null);
  const body = await page.open('snippets');
  await openTemplate(body, 'Ask for the pay range');
  type(page, body, 'contact', 'Dana');
  await chooseAgain(body);
  await click(body.querySelector('[aria-label="Copy Ask for the pay range"]'));
  assert.deepEqual(page.clip, []);
  assert.equal(body.querySelector('[data-key="contact"]').value, 'Dana');
});

test('a template edited while the tab moves comes back for the job it was opened for', async (t) => {
  const page = await mount(t, { kept: { snippets: [own({ text: REFERRAL })] } });
  const body = await page.open('snippets');
  await openTemplate(body, 'Ask for the pay range');
  await click(byText(body, 'Edit'));
  await page.moveTo(GLOBEX);
  page.fire(body.querySelector('textarea'), 'input');
  assert.match(body.querySelector('pre.t-preview').textContent, /Acme/);
  page.fire(body.querySelector('form'), 'submit');
  await settle();
  assert.match(page.text(body.querySelector('.tpl-preview')), /at Acme\.$/);
  assert.equal(body.querySelector('.tpl-moved').hidden, false);
});

test('a page Companion may not read says so, and asks for that site as Rescan does', async (t) => {
  let open = false;
  let inserted = { inserted: false, noAccess: true };
  const page = await mount(t, {
    access: false,
    kept: { snippets: [own({ text: 'Hello there.' })] },
    replies: {
      'tools:readField': () =>
        open ? { field: { editable: true, max: 0, used: 0 } } : { field: null, noAccess: true },
      'tools:insertText': () => inserted,
    },
  });
  const body = await page.open('snippets');
  await openTemplate(body, 'Ask for the pay range');
  const where = () => body.querySelector('.tpl-where');
  assert.match(page.text(where()), /needs your permission to type into this page/);
  assert.equal(byText(body, 'Insert').hidden, true);
  open = true;
  await click(byText(body, 'Allow this site'));
  assert.deepEqual(page.asked, ['https://mail.test/*']);
  assert.equal(byText(body, 'Insert').hidden, false);
  assert.equal(where().hidden, true);

  // A tab opened since then may be closed to Companion again.
  await click(byText(body, 'Insert'));
  assert.equal(page.clip.at(-1), 'Hello there.');
  assert.match(status(page), /may not type into this page yet, so it was copied/);
  inserted = { inserted: false };
  await click(byText(body, 'Insert'));
  assert.match(status(page), /No text box is chosen/);
});

test('a refused site stays on offer, and a page no extension may type into is named', async (t) => {
  const closed = { 'tools:readField': () => ({ field: null, noAccess: true }) };
  const kept = { snippets: [own({ text: 'Hello there.' })] };
  for (const [grants, expected] of [
    [false, /needs your permission/],
    [true, /Chrome lets no extension type into this page/],
  ]) {
    const page = await mount(t, { access: false, grants, kept, replies: closed });
    const body = await page.open('snippets');
    await openTemplate(body, 'Ask for the pay range');
    const allow = byText(body, 'Allow this site');
    await click(allow);
    assert.match(page.text(body.querySelector('.tpl-where')), expected);
    assert.equal(allow.hidden, grants);
  }
});

test('a text box clicked after the template opened is found with Check again', async (t) => {
  let field = null;
  const page = await mount(t, {
    kept: { snippets: [own({ text: 'Hello there.' })] },
    replies: { 'tools:readField': () => ({ field }) },
  });
  const body = await page.open('snippets');
  await openTemplate(body, 'Ask for the pay range');
  assert.match(page.text(body), /click a text box there first/);
  field = { editable: true, max: 40, used: 0 };
  await click(byText(body, 'Check again'));
  assert.equal(byText(body, 'Insert').hidden, false);
  assert.match(page.text(body), /has room for 40 characters/);
});

test('text over the limit is refused with the limit, never cut', async (t) => {
  const page = await mount(t);
  const body = await page.open('snippets');
  await click(byText(body, 'New'));
  const text = body.querySelector('textarea');
  text.value = 'x'.repeat(4001);
  page.fire(text, 'input');
  const limit = /A template takes up to 4,000 characters, and this has 4,001/;
  assert.match(page.text(body.querySelector('.tpl-problems')), limit);
  page.fire(body.querySelector('form'), 'submit');
  await settle();
  assert.equal(page.last('tools:saveSnippets'), undefined);
  assert.match(status(page), limit);
  assert.equal(text.value.length, 4001);
  // An emoji is one character here, as it is when the text is saved.
  text.value = '🙂'.repeat(4000);
  page.fire(body.querySelector('form'), 'submit');
  await settle();
  assert.equal(page.kept.snippets[0].text, '🙂'.repeat(4000));
});

test('opened before the saved ones are read, it waits, so a save cannot replace them', async (t) => {
  let release;
  const hold = new Promise((resolve) => (release = resolve));
  const page = await mount(t, { hold, kept: { snippets: [own({ text: 'Hello there.' })] } });
  const body = await page.open('snippets');
  assert.equal(titles(body).length, 0);
  release();
  await settle();
  assert.ok(titles(body).includes('Ask for the pay range'));
  await click(byText(body, 'New'));
  body.querySelector('textarea').value = 'A second one.';
  page.fire(body.querySelector('form'), 'submit');
  await settle();
  assert.equal(page.kept.snippets.map(({ text }) => text).join(), 'A second one.,Hello there.');
});

test('a gap written by hand in your own words is not copied in silence', async (t) => {
  const page = await mount(t, {
    kept: { snippets: [own({ text: 'Dear [Hiring manager], hello.' })] },
  });
  const body = await page.open('snippets');
  await openTemplate(body, 'Ask for the pay range');
  await click(byText(body, 'Copy'));
  assert.match(status(page), /Still to fill in: \[Hiring manager\]/);
});

test('an answer that stays true about you is offered again next time', async (t) => {
  const text = 'I can start after {{notice}}. {{signOff}}, {{myName}}';
  const page = await mount(t, { kept: { snippets: [own({ text })] } });
  const body = await page.open('snippets');
  await openTemplate(body, 'Ask for the pay range');
  type(page, body, 'notice', 'one month');
  type(page, body, 'signOff', 'Thanks');
  await click(byText(body, 'Copy'));
  assert.deepEqual(
    { ...page.last('tools:setShelf').remembered },
    {
      notice: 'one month',
      signOff: 'Thanks',
    },
  );
  assert.equal(page.clip.at(-1), 'I can start after one month. Thanks, Sam Rivera');
});

test('changing the words by hand keeps them, and going back can be undone', async (t) => {
  const page = await mount(t, { kept: { snippets: [own()] } });
  const body = await page.open('snippets');
  await openTemplate(body, 'Ask for the pay range');
  await click(byText(body, 'Edit the words'));
  const words = body.querySelector('[aria-label="The finished text"]');
  assert.match(words.value, /^Hi \[\[Their first name\]\]/);
  words.value = 'Hello Dana, could you share the range?';
  page.fire(words, 'input');
  await click(byText(body, 'Copy'));
  assert.equal(page.clip.at(-1), 'Hello Dana, could you share the range?');
  await click(byText(body, 'Back to the fields'));
  assert.ok(body.querySelector('.tpl-preview'));
  await click(page.$('toastAction'));
  assert.equal(
    body.querySelector('[aria-label="The finished text"]').value,
    'Hello Dana, could you share the range?',
  );
});

test('pasted words become a template by choosing what changes next time', async (t) => {
  const page = await mount(t);
  const body = await page.open('snippets');
  await click(byText(body, 'New'));
  const text = body.querySelector('textarea');
  text.value = 'Hi Dana,\n\nI applied for the Product engineer role at Acme last week.';
  page.fire(text, 'input');
  assert.match(page.text(body), /Found in your text/);
  await click(byText(body, 'All of them'));
  assert.match(text.value, /the \{\{role\}\} role at \{\{company\}\}/);
  await click(
    [...body.querySelectorAll('button')].find((node) => /Put back “Acme”/.test(node.textContent)),
  );
  assert.match(text.value, /role at Acme last week/);
  page.fire(body.querySelector('form'), 'submit');
  await settle();
  const [saved] = page.last('tools:saveSnippets').snippets;
  assert.match(saved.text, /\{\{role\}\} role at Acme/);
  assert.equal(page.last('tools:saveSnippets').snippets.length, 5);
  assert.ok(saved.name);
  assert.ok(body.querySelector('.tpl-preview'));
});

test('a mistake in the braces is explained in the editor', async (t) => {
  const page = await mount(t);
  const body = await page.open('snippets');
  await click(byText(body, 'New'));
  const text = body.querySelector('textarea');
  text.value = 'Hi {{contact';
  page.fire(text, 'input');
  assert.match(page.text(body.querySelector('.tpl-problems')), /needs both \{\{ and \}\}/);
  text.value = '{{#if notice}}I can start after {{notice}}.';
  page.fire(text, 'input');
  assert.match(page.text(body.querySelector('.tpl-problems')), /needs a closing/);
});

test('making a ready template your own leaves the ready one, and delete can be undone', async (t) => {
  const page = await mount(t, { kept: { snippets: [] } });
  const body = await page.open('snippets');
  const ready = kit.templateLibrary().find(({ id }) => id === 'follow-week');
  await openTemplate(body, ready.title);
  await click(byText(body, 'Make it mine'));
  body.querySelector('textarea').value = `${ready.text}\n\nP.S. I am in town on Friday.`;
  page.fire(body.querySelector('form'), 'submit');
  await settle();
  const [saved] = page.kept.snippets;
  assert.equal(saved.basedOn, 'follow-week');
  assert.equal(saved.group, 'follow');
  assert.match(saved.text, /P\.S\./);
  await click(byText(body, 'Edit'));
  await click(byText(body, 'Delete'));
  assert.equal(page.kept.snippets.length, 0);
  await click(page.$('toastAction'));
  assert.equal(JSON.stringify(page.kept.snippets), JSON.stringify([saved]));
});

test('leaving the editor without saving offers the words back', async (t) => {
  const page = await mount(t);
  const body = await page.open('snippets');
  await click(byText(body, 'New'));
  body.querySelector('textarea').value = 'A long answer I nearly lost.';
  await click(byText(body, 'Cancel'));
  assert.equal(status(page), 'Not saved.');
  await click(page.$('toastAction'));
  assert.equal(body.querySelector('textarea').value, 'A long answer I nearly lost.');
});

test('the Role tab and the palette open the templates that fit', async (t) => {
  const page = await mount(t);
  const people = [...page.$('peopleBody').querySelectorAll('button')];
  await click(people.find((node) => /Referral messages/.test(node.textContent)));
  const body = page.$('toolSheetBody');
  assert.equal(page.$('toolSheetTitle').textContent, 'Templates');
  assert.equal(chip(body, 'referral').getAttribute('aria-pressed'), 'true');
  page.$('closeToolSheet').click();
  await click(page.$('openCommandPalette'));
  const command = [...page.$('commandPaletteList').querySelectorAll('button, li')].find((node) =>
    /Templates: Saying no/.test(node.textContent),
  );
  assert.ok(command);
});

test('a story starts from the question asked, with its details marked', async (t) => {
  const page = await mount(t);
  const body = await page.open('stories');
  const [theme] = kit.STORY_THEMES;
  await click(
    [...body.querySelectorAll('.t-row-copy')].find((node) => node.textContent.includes(theme.asks)),
  );
  const areas = [...body.querySelectorAll('textarea')];
  assert.equal(areas[0].value, theme.situation);
  assert.equal(page.document.activeElement, areas[0]);
  assert.match(page.text(body), /\d+ details in \[\[ \]\] left to fill in/);
  areas[0].value = 'I was working with our designer on the checkout.';
  page.fire(areas[0], 'input');
  await click(byText(body, 'Next detail'));
  assert.equal(page.document.activeElement, areas[1]);
  page.fire(body.querySelector('form'), 'submit');
  await settle();
  assert.equal(page.kept.stories[0].title, theme.title);
  await click(body.querySelector('[aria-label="Your stories"] [aria-label="Copy"]'));
  assert.match(status(page), /still to fill in/);
});

test('a ready checklist replaces the steps, with an undo, and your own can be kept', async (t) => {
  const page = await mount(t);
  let body = await page.open('checklist');
  const [set] = kit.CHECKLIST_SETS.filter(({ steps }) => steps.join() !== kit.DEFAULT_STEPS.join());
  await click(body.querySelector(`[aria-label="Use ${set.title}"]`));
  assert.deepEqual([...page.kept.prefs.steps], [...set.steps]);
  await click(page.$('toastAction'));
  assert.deepEqual([...page.kept.prefs.steps], [...kit.DEFAULT_STEPS]);
  body = page.$('toolSheetBody');
  const steps = body.querySelector('[aria-label="Your steps, one on each line"]');
  steps.value = 'Read the ad twice\n\nAsk about {{company}} parking';
  body.querySelector('[aria-label="Name for this checklist"]').value = 'Night shifts';
  page.fire(body.querySelectorAll('form')[1], 'submit');
  await settle();
  const [kept] = kit.normalizeToolPrefs(page.kept.prefs).checklists;
  assert.equal(kept.title, 'Night shifts');
  assert.deepEqual([...kept.steps], ['Read the ad twice', 'Ask about {{company}} parking']);
  await click(page.$('toolSheetBody').querySelector('[aria-label="Use Night shifts"]'));
  assert.match(page.text(page.$('prepBody')), /Ask about Acme parking/);
});
