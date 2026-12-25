import test from 'node:test';
import assert from 'node:assert/strict';
import { companionKit as kit } from '../background-kit.js';

const DAY = 86_400_000;
const NOW = new Date(2030, 0, 15, 12).getTime();

test('starter snippets each keep their own id, and a snippet fills the job’s words', () => {
  const snippets = kit.normalizeSnippets(kit.STARTER_SNIPPETS);
  assert.equal(snippets.length, kit.STARTER_SNIPPETS.length);
  assert.equal(new Set(snippets.map(({ id }) => id)).size, snippets.length);
  assert.deepEqual(kit.normalizeSnippets(snippets), snippets);

  assert.deepEqual(kit.normalizeSnippets([{ name: 'Empty', text: '  ' }, null, 'text']), []);
  assert.deepEqual(
    kit.normalizeSnippets([{ id: 's1', label: 'Portfolio', value: 'https://example.test' }]),
    [{ id: 's1', name: 'Portfolio', text: 'https://example.test', uses: 0 }],
  );
  assert.equal(
    kit.normalizeSnippets([{ text: 'Hello there, I am keen.' }])[0].name,
    'Hello there, I am keen.',
  );
  assert.equal(
    kit.normalizeSnippets(Array.from({ length: 70 }, (_, index) => ({ text: `Answer ${index}` })))
      .length,
    50,
  );

  const values = kit.snippetValues(
    {
      title: 'Product engineer',
      company: 'Acme',
      url: 'https://jobs.test/role',
      contacts: [{ name: 'Jordan Lee' }],
    },
    { name: 'Sam Roe', email: 'sam@example.test' },
    new Date(2030, 0, 15),
  );
  const filled = kit.fillSnippet(
    'Hi {First Name}, I am {my name}. The {role} role at {COMPANY} suits me. {salary} {link}',
    values,
  );
  assert.equal(
    filled.text,
    'Hi Jordan, I am Sam Roe. The Product engineer role at Acme suits me. {salary} https://jobs.test/role',
  );
  assert.deepEqual(filled.missing, ['{salary}']);
  assert.deepEqual(kit.fillSnippet('{company}', kit.snippetValues({}, {})).missing, ['{company}']);
});

test('a reminder rings at a sensible hour, and a page has one reminder at most', () => {
  const afternoon = new Date(2030, 0, 15, 14, 30);
  assert.equal(kit.nudgeTime('tonight', afternoon), new Date(2030, 0, 15, 19).getTime());
  assert.equal(kit.nudgeTime('tomorrow', afternoon), new Date(2030, 0, 16, 9).getTime());
  assert.equal(kit.nudgeTime('three', afternoon), new Date(2030, 0, 18, 9).getTime());
  assert.equal(kit.nudgeTime('week', afternoon), new Date(2030, 0, 22, 9).getTime());
  assert.equal(kit.nudgeTime('someday', afternoon), 0);
  const late = new Date(2030, 0, 15, 18, 50);
  assert.equal(kit.nudgeTime('tonight', late), late.getTime() + 2 * 3600_000);

  let nudges = kit.setNudge([], { url: 'https://a.test/1', title: 'A', at: NOW + 2 * DAY }, NOW);
  nudges = kit.setNudge(nudges, { url: 'https://a.test/2', title: 'B', at: NOW + DAY }, NOW);
  nudges = kit.setNudge(nudges, { url: 'https://a.test/1', title: 'A', at: NOW - 1000 }, NOW);
  assert.deepEqual(
    nudges.map(({ title }) => title),
    ['A', 'B'],
  );
  assert.deepEqual(
    kit.dueNudges(nudges, NOW).map(({ title }) => title),
    ['A'],
  );
  assert.equal(kit.nextNudgeAt(nudges, NOW), NOW + DAY);
  assert.equal(kit.setNudge(nudges, { url: 'javascript:alert(1)', at: NOW + DAY }, NOW).length, 2);

  const rung = [
    { url: 'https://a.test/old', title: 'Old', at: NOW - 20 * DAY, fired: true },
    { url: 'https://a.test/recent', title: 'Recent', at: NOW - DAY, fired: true },
  ];
  assert.deepEqual(
    kit.normalizeNudges(rung, NOW).map(({ title }) => title),
    ['Recent'],
  );
  assert.deepEqual(kit.dueNudges(rung, NOW), []);
  assert.match(kit.nudgeLabel(NOW + DAY, NOW), /^Tomorrow, /);
  assert.match(kit.nudgeLabel(NOW + 3600_000, NOW), /^Today, /);
  assert.equal(kit.nudgeLabel(NOW - 2 * DAY, NOW), 'Overdue');
});

test('a parked set keeps web pages once each and names itself', () => {
  const [session] = kit.normalizeSessions([
    {
      at: NOW,
      tabs: [
        { url: 'https://a.test/1', title: 'One' },
        { url: 'https://a.test/1', title: 'One again' },
        { url: 'chrome://settings', title: 'Settings' },
        { url: 'https://a.test/2' },
      ],
    },
  ]);
  assert.equal(session.tabs.length, 2);
  assert.match(session.name, /^2 tabs from /);
  assert.deepEqual(kit.normalizeSessions([{ tabs: [{ url: 'about:blank' }] }]), []);

  const many = Array.from({ length: 25 }, (_, index) => ({
    name: `Set ${index}`,
    at: NOW - index * 1000,
    tabs: Array.from({ length: 50 }, (__, tab) => ({ url: `https://a.test/${index}/${tab}` })),
  }));
  const kept = kit.normalizeSessions(many);
  assert.equal(kept.length, 20);
  assert.equal(kept[0].name, 'Set 0');
  assert.equal(kept[0].tabs.length, 40);
});

test('a sprint counts down, and its end logs the minutes and the applications sent', () => {
  const started = kit.startSprint(null, { minutes: 45, goal: 3, applied: 2 }, NOW);
  assert.equal(started.current.minutes, 45);
  assert.equal(kit.startSprint(null, { minutes: 7 }, NOW).current.minutes, 25);

  const midway = kit.sprintProgress(started, NOW + 15 * 60_000);
  assert.equal(midway.running, true);
  assert.equal(midway.leftMs, 30 * 60_000);
  assert.equal(Math.round(midway.part * 100), 33);
  assert.equal(kit.clockText(midway.leftMs), '30:00');
  assert.equal(kit.clockText(61_000), '1:01');
  assert.equal(kit.sprintProgress(started, NOW + 50 * 60_000).over, true);

  const ended = kit.endSprint(started, { applied: 4 }, NOW + 20 * 60_000);
  assert.equal(ended.current, null);
  assert.deepEqual(ended.log, [{ at: NOW + 20 * 60_000, minutes: 20, applied: 2 }]);
  assert.equal(kit.endSprint(started, { applied: 9 }, NOW + 3 * 3600_000).log[0].minutes, 45);
  assert.deepEqual(kit.endSprint(started, {}, NOW + 20_000).log, []);
  assert.deepEqual(kit.endSprint(ended, {}, NOW + DAY), ended);

  const totals = kit.sprintProgress(
    {
      log: [
        ...ended.log,
        { at: NOW - 3 * DAY, minutes: 25, applied: 1 },
        { at: NOW - 9 * DAY, minutes: 60 },
      ],
    },
    NOW + 30 * 60_000,
  );
  assert.deepEqual(totals, { running: false, today: 1, weekMinutes: 45 });
});

test('a job starts from the member’s own checklist and keeps what was ticked', () => {
  const fresh = kit.checklistFor(null, 'https://jobs.test/role');
  assert.equal(fresh.length, kit.DEFAULT_CHECKLIST.length);
  assert.equal(new Set(fresh.map(({ id }) => id)).size, fresh.length);
  assert.ok(fresh.every(({ done }) => !done));

  fresh[0].done = true;
  let store = kit.saveChecklist(null, 'https://jobs.test/role', fresh, 'Product engineer', NOW);
  const saved = kit.checklistFor(store, 'https://jobs.test/role');
  assert.equal(saved[0].done, true);
  assert.deepEqual(kit.checklistProgress(saved), { done: 1, total: 6, part: 1 / 6 });

  store = kit.normalizeChecklists({ ...store, template: ['Research', 'Apply', ' '] });
  assert.deepEqual(
    kit.checklistFor(store, 'https://jobs.test/other').map(({ text }) => text),
    ['Research', 'Apply'],
  );
  assert.equal(kit.checklistFor(store, 'https://jobs.test/role').length, 6);

  store = kit.saveChecklist(store, 'https://jobs.test/role', [], '', NOW);
  assert.equal(store.jobs['https://jobs.test/role'], undefined);
  assert.deepEqual(kit.saveChecklist(store, 'not a link', fresh).jobs, {});
  assert.deepEqual(kit.checklistProgress([]), { done: 0, total: 0, part: 0 });
});

test('the scratchpad and the tool settings stay within bounds', () => {
  assert.equal(kit.normalizeScratch('a'.repeat(7000)).length, 6000);
  assert.equal(kit.normalizeScratch({ text: 'x' }), '');
  assert.equal(kit.normalizeScratch('one\r\ntwo  \nthree'), 'one\ntwo\nthree');
  assert.deepEqual(
    kit.normalizeToolPrefs({ discreet: 'yes', dayStart: 30, hoursPerWeek: 400, weeksPerYear: 0 }),
    {
      discreet: false,
      zone: '',
      dayStart: 9,
      dayEnd: 17,
      hoursPerWeek: 100,
      weeksPerYear: 52,
    },
  );
  assert.equal(kit.normalizeToolPrefs({ discreet: true, zone: 'Europe/London' }).discreet, true);
});

test('the decoder reads stock phrases, what is asked and what is offered', () => {
  const posting = {
    title: 'Engineer',
    company: 'Acme',
    location: 'Berlin',
    description:
      'We are a fast-paced team. You bring 3-5 years of experience and 5+ years of professional backend experience. ' +
      "A Bachelor's degree or equivalent experience is required. We offer a competitive salary, health insurance, " +
      'a 401(k) and a learning budget. We are remote-first. Other duties as assigned.',
    insights: { skills: ['Go', 'Postgres'], employmentTypes: ['Full-time'] },
  };
  const found = kit.decodePosting(posting);
  const ids = found.map(({ id }) => id);
  assert.deepEqual(ids.slice(0, 3).sort(), ['competitive', 'duties', 'pace']);
  assert.ok(ids.indexOf('remote') > ids.indexOf('duties'));
  assert.ok(ids.includes('growth'));
  assert.match(found.find(({ id }) => id === 'pace').quote, /fast-paced team/);
  const long = kit.decodePosting({
    description: `${'The team ships a great many things every week and '.repeat(3)}we offer a competitive salary ${'together with a long list of other things '.repeat(3)}`,
  });
  assert.match(long[0].quote, /^…\S.* competitive salary .*\S…$/);
  assert.ok(found.every(({ kind }) => ['watch', 'note', 'good'].includes(kind)));

  const brief = kit.postingBrief(posting);
  assert.deepEqual(brief.years, { years: 5, text: '5+ years' });
  assert.deepEqual(brief.degree, { level: "Bachelor's", orExperience: true });
  assert.deepEqual(
    brief.benefits.map(({ id }) => id),
    ['health', 'retire', 'learning'],
  );
  assert.deepEqual(brief.unsaid, ['Pay', 'Closing date']);
  assert.equal(brief.minutes, 1);

  assert.deepEqual(
    kit.postingBrief({ description: 'You have 3 to 5 years of experience.' }).years,
    { years: 3, text: '3 to 5 years' },
  );
  assert.deepEqual(kit.decodePosting({ description: '' }), []);
  assert.deepEqual(kit.postingBrief({}), {
    words: 0,
    minutes: 0,
    years: null,
    degree: null,
    benefits: [],
    unsaid: [],
  });
  assert.deepEqual(kit.decodePosting({ description: 'You will work on our storage engine.' }), []);

  const groups = kit.practiceQuestions(posting);
  assert.deepEqual(
    groups.map(({ group }) => group),
    ['You and the role', 'Skills in the posting', 'How you work', 'Ask them'],
  );
  assert.equal(groups[0].items[0], 'Why do you want to be an Engineer at Acme?');
  assert.match(groups[1].items[0], /you used Go\b/);
  assert.ok(groups[3].items.includes('What is the pay range for this role?'));
  assert.ok(groups[3].items.length <= 4);
  assert.match(kit.questionsAsText(posting), /^You and the role\n- Why do you want/);
  assert.equal(kit.practiceQuestions({}).length, 3);
});

test('the pay calculator reads loose amounts and converts every period', () => {
  assert.equal(kit.parseAmount('85k'), 85000);
  assert.equal(kit.parseAmount('$52.50'), 52.5);
  assert.equal(kit.parseAmount('120,000'), 120000);
  assert.equal(kit.parseAmount('1.200,50'), 1200.5);
  assert.equal(kit.parseAmount('1.5m'), 1500000);
  assert.equal(kit.parseAmount('soon'), 0);
  assert.equal(kit.parseAmount('-5'), 5);

  const table = kit.payTable({ amount: 52, unit: 'hour' });
  assert.equal(table.year, 108160);
  assert.equal(table.week, 2080);
  assert.equal(table.day, 416);
  assert.equal(Math.round(table.month), 9013);
  assert.equal(
    kit.payTable({ amount: 100000, unit: 'year', hoursPerWeek: 20, weeksPerYear: 50 }).hour,
    100,
  );
  assert.equal(kit.payTable({ amount: 0 }), null);
  assert.equal(kit.payTable({ amount: 10, unit: 'decade' }), null);

  assert.deepEqual(
    kit.payFromJob({
      insights: { salary: { min: 100000, max: 140000, currency: 'eur', unit: 'Year' } },
    }),
    { amount: 120000, unit: 'year', currency: 'EUR', range: true },
  );
  assert.equal(kit.payFromJob({ insights: {} }), null);
  assert.equal(kit.formatMoney('n/a'), '');
});

test('a place gives its time zone, and two working days give their hours in common', () => {
  assert.equal(kit.guessZone('Austin, TX · Remote'), 'America/Chicago');
  assert.equal(kit.guessZone('Boise, ID'), 'America/Denver');
  assert.equal(kit.guessZone('London, UK'), 'Europe/London');
  assert.equal(kit.guessZone('Bengaluru'), 'Asia/Kolkata');
  assert.equal(kit.guessZone('Remote or hybrid, in the office'), '');
  assert.equal(kit.guessZone(''), '');
  assert.ok(kit.ZONE_NAMES.includes('Asia/Tokyo'));

  const winter = Date.UTC(2030, 0, 15, 12);
  assert.equal(kit.zoneOffset('America/New_York', winter), -300);
  assert.equal(kit.zoneOffset('Asia/Kolkata', winter), 330);
  assert.equal(kit.zoneOffset('Mars/Olympus', winter), null);

  const london = kit.zoneOverlap({ mine: 'America/New_York', theirs: 'Europe/London' }, winter);
  assert.equal(london.shared, 3);
  assert.equal(london.theirDay, '04:00 to 12:00');
  assert.equal(london.difference, '5 hours ahead of you');

  const tokyo = kit.zoneOverlap({ mine: 'America/New_York', theirs: 'Asia/Tokyo' }, winter);
  assert.equal(tokyo.shared, 0);
  assert.equal(tokyo.start, 19);
  assert.equal(tokyo.end, 3);
  assert.equal(tokyo.difference, '14 hours ahead of you');

  const late = kit.zoneOverlap(
    { mine: 'America/New_York', theirs: 'Asia/Tokyo', myStart: 16, myEnd: 24 },
    winter,
  );
  assert.equal(late.shared, 5);
  assert.equal(
    kit.zoneOverlap({ mine: 'Europe/Paris', theirs: 'Europe/Berlin' }, winter).difference,
    'Same time as you',
  );
  assert.equal(kit.zoneOverlap({ mine: 'Nowhere/None', theirs: 'Europe/Berlin' }, winter), null);
});

test('address patterns come from the employer’s own domain, never a job board’s', () => {
  assert.equal(
    kit.companyDomain({ contacts: [{ email: 'me@gmail.com' }, { email: 'jo@mail.acme.co.uk' }] }),
    'acme.co.uk',
  );
  assert.equal(kit.companyDomain({ url: 'https://boards.greenhouse.io/acme/jobs/1' }), '');
  assert.equal(kit.companyDomain({ url: 'https://www.linkedin.com/jobs/view/1' }), '');
  assert.equal(
    kit.companyDomain({
      companyUrl: 'https://careers.acme.com/',
      url: 'https://jobs.lever.co/acme/1',
    }),
    'acme.com',
  );
  assert.equal(kit.companyDomain({}), '');

  const guesses = kit.emailGuesses('José Álvarez-Ruiz', 'https-not-a-domain');
  assert.deepEqual(guesses, []);
  assert.deepEqual(
    kit.emailGuesses('José María Álvarez', 'www.acme.com').map(({ address }) => address),
    [
      'jose.alvarez@acme.com',
      'jose@acme.com',
      'jalvarez@acme.com',
      'josealvarez@acme.com',
      'jose_alvarez@acme.com',
      'josea@acme.com',
    ],
  );
  assert.deepEqual(kit.emailGuesses('Cher', 'acme.com'), [
    { pattern: 'first', address: 'cher@acme.com' },
  ]);
  assert.deepEqual(kit.emailGuesses('', 'acme.com'), []);
});
