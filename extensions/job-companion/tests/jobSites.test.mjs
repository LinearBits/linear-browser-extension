import test from 'node:test';
import assert from 'node:assert/strict';
import '../background-kit.js';

const kit = globalThis.LinearJobKit;
const site = (id) => kit.JOB_SITES.find((item) => item.id === id);
const sites = (value) => kit.normalizeSites(value);

test('every job site has its own id, a known group and an HTTPS address', () => {
  const groups = new Set(kit.SITE_GROUPS.map(({ id }) => id));
  assert.ok(kit.JOB_SITES.length >= 90);
  assert.equal(new Set(kit.JOB_SITES.map(({ id }) => id)).size, kit.JOB_SITES.length);
  for (const item of kit.JOB_SITES) {
    assert.ok(groups.has(item.group), item.id);
    assert.match(item.url, /^https:\/\//, item.id);
    if (item.search) assert.match(item.search, /\{role(?:-slug)?\}/, item.id);
    assert.equal(
      new URL(kit.siteLink(item, { role: 'Data & AI / C++', place: 'São Paulo' }).url).protocol,
      'https:',
    );
  }
  for (const { id } of kit.SITE_GROUPS)
    assert.ok(
      kit.JOB_SITES.some(({ group }) => group === id),
      id,
    );
});

test('one search becomes each site’s own link', () => {
  const search = {
    role: 'Product designer',
    place: 'Austin, TX',
    posted: 'week',
    type: 'contract',
  };
  const linkedin = new URL(kit.siteLink(site('linkedin'), search).url);
  assert.equal(linkedin.searchParams.get('keywords'), 'Product designer');
  assert.equal(linkedin.searchParams.get('location'), 'Austin, TX');
  assert.equal(linkedin.searchParams.get('f_TPR'), 'r604800');
  assert.equal(linkedin.searchParams.get('f_JT'), 'C');
  assert.equal(
    kit.siteLink(site('reed'), { role: 'Data analyst' }).url,
    'https://www.reed.co.uk/jobs/data-analyst-jobs',
  );
  assert.equal(
    kit.siteLink(site('reed'), { role: 'Data analyst', place: 'Leeds' }).url,
    'https://www.reed.co.uk/jobs/data-analyst-jobs-in-leeds',
  );
  const google = new URL(kit.siteLink(site('google'), { role: 'Nurse', remote: true }).url);
  assert.equal(google.searchParams.get('q'), 'Nurse remote jobs');
  const indeed = new URL(kit.siteLink(site('indeed'), { role: 'Nurse', remote: true }).url);
  assert.equal(indeed.searchParams.get('l'), 'Remote');
  assert.equal(
    new URL(kit.siteLink(site('indeed'), { role: 'Nurse' }).url).searchParams.has('l'),
    false,
  );
  assert.equal(kit.siteLink(site('linkedin'), {}).url, site('linkedin').url);
});

test('a site says which parts of the search it will not apply', () => {
  const search = { role: 'Nurse', place: 'Denver', posted: 'day', remote: true };
  assert.deepEqual(kit.leftOut(site('linkedin'), search), []);
  assert.deepEqual(kit.leftOut(site('builtin'), search), ['place', 'remote']);
  assert.deepEqual(kit.leftOut(site('wellfound'), search), ['search']);
  assert.deepEqual(kit.leftOut(site('wellfound'), {}), []);
  assert.deepEqual(kit.leftOut(site('remotive'), { role: 'Nurse', remote: true }), []);
});

test('a search without a job title still narrows the sites that can take it', () => {
  const link = (id, search) => new URL(kit.siteLink(site(id), search).url);
  assert.equal(link('linkedin', { place: 'Denver' }).searchParams.get('location'), 'Denver');
  assert.equal(link('linkedin', { place: 'Denver' }).searchParams.has('keywords'), false);
  assert.equal(link('indeed', { place: 'Denver', posted: 'day' }).searchParams.get('l'), 'Denver');
  assert.deepEqual(kit.leftOut(site('linkedin'), { remote: true, posted: 'week' }), []);
  // Its address needs a title, so the member is told to search there.
  assert.equal(kit.siteLink(site('reed'), { place: 'Leeds' }).url, site('reed').url);
  assert.deepEqual(kit.leftOut(site('reed'), { place: 'Leeds' }), ['search']);
  assert.deepEqual(kit.leftOut(site('wellfound'), { remote: true }), ['search']);
});

test('links keep every alphabet, and never hold an empty title', () => {
  const path = (id, search) =>
    decodeURIComponent(new URL(kit.siteLink(site(id), search).url).pathname);
  assert.equal(
    path('stepstone', { role: 'Bürokaufmann', place: 'München' }),
    '/jobs/bürokaufmann/in-münchen',
  );
  assert.equal(path('naukri', { role: 'नर्स' }), '/नर्स-jobs');
  assert.equal(path('seek', { role: '간호사' }), '/간호사-jobs');
  assert.equal(
    path('bayt', { role: 'مُمَرِّض' }),
    '/en/international/jobs/مُمَرِّض-jobs/'.normalize('NFC'),
  );
  assert.equal(path('reed', { role: 'Registered  Nurse / RN' }), '/jobs/registered-nurse-rn-jobs');
  assert.equal(kit.siteLink(site('reed'), { role: '!!!' }).url, site('reed').url);
});

test('an own site keeps every part of its address, and a full list takes no more', () => {
  const template = kit.searchTemplate('https://jobs.test/find?q=nurse&tag=a&tag=b', {
    role: 'Nurse',
  });
  const mine = kit.normalizeCustomSite({ url: 'https://jobs.test/find?q=nurse', search: template });
  assert.equal(
    kit.siteLink(mine, { role: 'Cook' }).url,
    'https://jobs.test/find?q=Cook&tag=a&tag=b',
  );
  let full = sites(undefined);
  for (let index = 0; index < kit.MAX_CUSTOM_SITES; index += 1)
    full = kit.addSite(full, { url: `https://site${index}.test/` });
  assert.equal(full.custom.length, kit.MAX_CUSTOM_SITES);
  assert.equal(kit.addSite(full, { url: 'https://more.test/' }), full);
  assert.notEqual(kit.addSite(full, { url: 'https://site3.test/', name: 'Third' }), full);
});

test('the member’s list starts with the Linear Jobs boards and keeps its own order', () => {
  const first = sites(undefined);
  assert.deepEqual(first.order, [...kit.DEFAULT_SITE_IDS]);
  assert.equal(first.view, 'grid');
  const moved = kit.moveSite(first, 'dice', 0);
  assert.equal(moved.order[0], 'dice');
  assert.equal(moved.order.length, first.order.length);
  assert.deepEqual(kit.moveSite(first, 'missing', 0), first);
  assert.deepEqual(kit.removeSite(first, 'indeed').order.includes('indeed'), false);
  assert.equal(kit.addSite(first, 'remoteok').order.at(-1), 'remoteok');
  assert.equal(kit.addSite(first, 'nowhere'), first);
  assert.deepEqual(sites({ order: ['dice', 'dice', 'gone'], view: 'list' }), {
    view: 'list',
    order: ['dice'],
    custom: [],
  });
  assert.deepEqual(sites({ order: [] }).order, []);
});

test('an added site keeps only a safe address, and can take the search', () => {
  const search = { role: 'Product designer', place: 'Berlin' };
  const url = 'https://jobs.example.com/find?q=product+designer&in=Berlin&page=1';
  const template = kit.searchTemplate(url, search);
  assert.equal(template, 'https://jobs.example.com/find?q={role}&in={place}&page=1');
  const list = kit.addSite(sites(undefined), { name: 'Example', url, search: template });
  const own = kit.mySites(sites(JSON.parse(JSON.stringify(list)))).at(-1);
  assert.equal(own.name, 'Example');
  assert.equal(
    kit.siteLink(own, { role: 'Data analyst', place: 'Köln' }).url,
    'https://jobs.example.com/find?q=Data+analyst&in=K%C3%B6ln&page=1',
  );
  assert.equal(kit.searchTemplate('https://jobs.example.com/find', search), '');
  for (const bad of [
    'javascript:alert(1)',
    'chrome://settings',
    'https://me:pass@example.com',
    'jobs',
    '',
  ]) {
    assert.deepEqual(kit.addSite(list, { name: 'Bad', url: bad }), list, bad);
  }
  assert.equal(
    kit.addSite(sites(undefined), { url: 'jobs.example.com' }).custom[0].name,
    'jobs.example.com',
  );
  assert.equal(kit.siteForUrl(list, 'https://uk.linkedin.com/jobs/view/1').id, 'linkedin');
  assert.equal(kit.siteForUrl(list, 'https://notlinkedin.com/'), null);
});

test('rounds count today only', () => {
  const now = new Date(2026, 11, 23, 9);
  const mine = sites({ order: ['linkedin', 'indeed', 'dice'] });
  const rounds = kit.markOpened(null, ['linkedin'], now);
  const today = kit.roundsProgress(mine, rounds, now);
  assert.deepEqual([today.checked, today.total, today.next.id], [1, 3, 'indeed']);
  assert.equal(kit.roundsProgress(mine, rounds, new Date(2026, 11, 24, 0, 1)).checked, 0);
  assert.equal(
    kit.roundsProgress(mine, kit.markOpened(rounds, ['indeed', 'dice'], now), now).next,
    null,
  );
});

test('the reminder waits for its next chosen day and time', () => {
  const friday = new Date(2026, 11, 25, 10);
  assert.equal(kit.nextReminderAt({ on: false, time: '09:00' }, friday), 0);
  assert.equal(
    kit.nextReminderAt({ on: true, time: '11:30' }, friday),
    new Date(2026, 11, 25, 11, 30).getTime(),
  );
  assert.equal(
    kit.nextReminderAt({ on: true, time: '09:00' }, friday),
    new Date(2026, 11, 28, 9).getTime(),
  );
  assert.equal(
    kit.nextReminderAt({ on: true, time: '09:00', weekdaysOnly: false }, friday),
    new Date(2026, 11, 26, 9).getTime(),
  );
  assert.equal(kit.normalizeReminder({ time: '99:99' }).time, '09:00');
});

test('saved searches drop empty and repeated ones', () => {
  const saved = kit.normalizeSavedSearches([
    { role: 'Nurse' },
    { role: ' nurse ' },
    {},
    null,
    { role: 'Nurse', remote: true },
  ]);
  assert.deepEqual(saved.map(kit.searchLabel), ['Nurse', 'Nurse · Remote']);
});

const posting = {
  title: 'Senior designer',
  company: 'Acme, Inc.',
  location: 'Austin, TX',
  canonicalUrl: 'https://jobs.test/1',
  insights: {
    workplaceType: 'On-site',
    employmentTypes: ['Full-time'],
    seniority: 'Senior',
    salary: { display: '$60 / hour', value: 60, currency: 'USD', unit: 'hour' },
    policySignals: { sponsorship: 'no' },
  },
};

test('must-haves answer yes, no or not stated, and never guess', () => {
  const wants = {
    remotePref: 'remote',
    locations: ['Austin'],
    minSalary: 120000,
    salaryCurrency: 'USD',
    jobTypes: ['full_time'],
    experienceLevels: ['senior', 'staff'],
  };
  const checks = kit.checkNeeds(posting, wants, { requiresSponsorship: true });
  assert.deepEqual(Object.fromEntries(checks.map(({ id, answer }) => [id, answer])), {
    workplace: 'no',
    place: 'yes',
    pay: 'yes',
    type: 'yes',
    level: 'yes',
    sponsorship: 'no',
  });
  assert.equal(kit.needsSummary(checks).label, '2 must-haves not met');
  const silent = kit.checkNeeds({ title: 'Designer', company: 'Acme' }, wants, {
    requiresSponsorship: true,
  });
  assert.ok(silent.every(({ answer }) => answer === 'unknown'));
  assert.equal(kit.needsSummary(silent).label, 'Must-haves not stated');
  const questions = kit.questionsText(posting, silent);
  assert.match(questions, /^Questions about Senior designer at Acme, Inc\.:/);
  assert.match(questions, /pay range/);
  assert.equal(kit.questionsText(posting, checks), '');
  assert.deepEqual(kit.checkNeeds(posting, {}, {}), []);
  assert.deepEqual(kit.checkNeeds(null, wants), []);
});

test('pay in another currency, and a different town, are left for the member', () => {
  const answer = (wants, job = posting) => kit.checkNeeds(job, wants)[0].answer;
  assert.equal(answer({ minSalary: 90000, salaryCurrency: 'EUR' }), 'unknown');
  assert.equal(answer({ minSalary: 200000, salaryCurrency: 'USD' }), 'no');
  assert.equal(answer({ minHourlyRate: 55, salaryCurrency: 'USD' }), 'yes');
  assert.equal(answer({ locations: ['Round Rock, TX'] }), 'unknown');
  assert.equal(
    answer({ locations: ['York'] }, { ...posting, location: 'New Yorkshire' }),
    'unknown',
  );
});

const need = (id, wants, job) =>
  kit.checkNeeds({ company: 'Acme', ...job }, wants).find((check) => check.id === id);

test('pay counts for or against a job only when it can really be compared', () => {
  const wants = { minSalary: 100000, salaryCurrency: 'USD' };
  const pay = (salary) => need('pay', wants, { title: 'Nurse', insights: { salary } });
  const cases = [
    [
      {
        display: 'PLN 18000–25000 per month',
        min: 18000,
        max: 25000,
        currency: 'PLN',
        unit: 'month',
      },
      'unknown',
    ],
    [{ display: '600000 per year', value: 600000, currency: '', unit: 'year' }, 'unknown'],
    [{ display: 'USD from 90000 per year', min: 90000, currency: 'USD', unit: 'year' }, 'unknown'],
    [{ display: 'USD from 110000 per year', min: 110000, currency: 'USD', unit: 'year' }, 'yes'],
    [{ display: 'USD 65–80', min: 65, max: 80, currency: 'USD', unit: '' }, 'unknown'],
    [{ display: '$90,000 - $120,000', min: 90000, max: 120000, currency: '', unit: '' }, 'yes'],
    [{ display: '$80,000 - $90,000', min: 80000, max: 90000, currency: '', unit: '' }, 'no'],
    [{ display: 'C$150,000 a year', value: 150000, currency: '', unit: 'year' }, 'unknown'],
    [{ display: 'up to $95,000 a year', max: 95000, currency: 'USD', unit: 'year' }, 'no'],
  ];
  for (const [salary, answer] of cases) assert.equal(pay(salary).answer, answer, salary.display);
  assert.equal(pay(cases[0][0]).question, undefined, 'the posting already gave its pay');
  assert.match(pay(cases[2][0]).question, /top of the pay range/);
  assert.match(pay(cases[4][0]).question, /USD 65–80 per hour, month or year/);
  assert.match(pay({}).question, /What is the pay range/);
  const only = kit.checkNeeds({ title: 'Nurse', insights: { salary: cases[0][0] } }, wants);
  assert.equal(kit.needsSummary(only).label, 'Must-haves to check');
});

test('a level word that is part of the job itself never counts against it', () => {
  const level = (title, seniority, ...wanted) =>
    need('level', { experienceLevels: wanted }, { title, insights: { seniority } });
  for (const [title, seniority, wanted, answer] of [
    ['Senior Product Manager', 'Manager', 'senior', 'yes'],
    ['Senior Staff Engineer', 'Staff', 'senior', 'yes'],
    ['Project Manager', 'Manager', 'mid', 'unknown'],
    ['Staff Nurse', 'Staff', 'senior', 'unknown'],
    ['Lead Generation Specialist', 'Lead', 'senior', 'unknown'],
    ['Engineering Manager', 'Manager', 'manager', 'yes'],
    ['Junior Designer', 'Entry level', 'senior', 'no'],
    ['Director of Sales', 'Director', 'mid', 'no'],
    ['Designer', '', 'mid', 'unknown'],
  ])
    assert.equal(level(title, seniority, wanted).answer, answer, title);
  assert.equal(level('Senior Product Manager', 'Manager', 'mid').says, 'Senior, Manager');
});

test('a skipped company matches however its name is written', () => {
  const skipped = kit.setSkipped([], 'Acme, Inc.', true);
  assert.ok(kit.isSkipped(skipped, 'ACME'));
  assert.ok(kit.isSkipped(['Smith & Sons'], 'Smith and Sons Ltd'));
  assert.equal(kit.isSkipped(skipped, 'Acme Robotics'), false);
  assert.equal(kit.isSkipped(skipped, ''), false);
  assert.deepEqual(kit.setSkipped(skipped, 'acme', false), []);
});

test('a comparison keeps four jobs and leaves out rows nobody has', () => {
  const entry = kit.compareEntry({ ...posting, match: 82.4, needs: { met: 4, total: 6 } });
  assert.deepEqual([entry.match, entry.pay, entry.place], [82, '$60 / hour', 'Austin, TX']);
  assert.equal(kit.compareEntry({ title: 'No link' }), null);
  const many = Array.from({ length: 6 }, (_, index) => ({
    ...entry,
    url: `https://jobs.test/${index}`,
  }));
  assert.equal(kit.normalizeCompare([many[0], ...many]).length, kit.MAX_COMPARE);
  const rows = kit.compareRows([
    entry,
    kit.compareEntry({ title: 'Other', url: 'https://jobs.test/9' }),
  ]);
  assert.deepEqual(rows.find(({ id }) => id === 'match').values, ['82%', '']);
  assert.equal(
    rows.some(({ id }) => id === 'deadline'),
    false,
  );
});

test('Linear Jobs alone decides what a Pro feature allows', () => {
  assert.equal(kit.featureState('sites', null), 'granted');
  assert.equal(kit.featureState('aiApply', null), 'unknown');
  assert.equal(kit.canUse('aiApply', { auto_apply: 'granted' }), true);
  assert.equal(kit.canUse('aiApply', { auto_apply: { state: 'upgrade' } }), false);
  assert.equal(kit.featureState('nothing', {}), 'unavailable');
  assert.deepEqual(kit.planFeatures(null), []);
  assert.deepEqual(
    kit
      .planFeatures({ auto_apply: 'upgrade', ai_resume: 'unavailable' })
      .map(({ id, state }) => [id, state]),
    [['aiApply', 'upgrade']],
  );
  assert.deepEqual(kit.normalizeAccess({ auto_apply: 'yes', 'bad key': 'granted' }), {});
});
