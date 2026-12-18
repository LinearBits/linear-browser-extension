import test from 'node:test';
import assert from 'node:assert/strict';
import '../companion-kit-policy.js';
import '../companion-kit-rating.js';
import '../companion-kit-outreach.js';
import '../companion-kit.js';

const kit = globalThis.LinearJobKit;
const at = (y, m, d, h = 10) => new Date(y, m - 1, d, h).toISOString();

test('weekStats counts Monday-first weeks, today, and streaks across the week boundary', () => {
  // Wednesday 2030-01-09; applications Sun 6th, Mon 7th (x2), Tue 8th, Wed 9th.
  const now = new Date(2030, 0, 9, 15);
  const activity = [
    { at: at(2030, 1, 6), status: 'applied' },
    { at: at(2030, 1, 7), status: 'applied' },
    { at: at(2030, 1, 7, 16), status: 'applied' },
    { at: at(2030, 1, 8), status: 'applied' },
    { at: at(2030, 1, 9), status: 'applied' },
    { at: at(2030, 1, 9), status: 'saved' },
    { at: 'not a date', status: 'applied' },
  ];
  const stats = kit.weekStats(activity, now);
  assert.equal(stats.total, 4);
  assert.equal(stats.appliedToday, 1);
  assert.equal(stats.streak, 4);
  assert.deepEqual(
    stats.days.map((day) => day.count),
    [2, 1, 1, 0, 0, 0, 0],
  );
  assert.equal(stats.weekStart.getDay(), 1);
  // An empty today keeps yesterday's streak alive.
  assert.equal(kit.weekStats(activity.slice(0, 4), now).streak, 3);
});

test('companionSummary exposes counts only and clamps the goal', () => {
  const now = new Date(2030, 0, 9, 15);
  const summary = kit.companionSummary(
    {
      activity: [{ at: at(2030, 1, 9), status: 'applied', title: 'Secret role', company: 'Acme' }],
      weeklyGoal: 500,
      reminders: {
        a: { targetDate: at(2030, 1, 8) },
        b: { targetDate: at(2030, 1, 9, 23) },
        c: { targetDate: at(2030, 1, 12) },
      },
      snippets: [{}, {}],
      outbox: [{}],
    },
    now,
  );
  assert.deepEqual(summary, {
    weekApplied: 1,
    weeklyGoal: 10,
    appliedToday: 1,
    streak: 1,
    followUpsDue: 2,
    snippets: 2,
    outbox: 1,
  });
  assert.equal(JSON.stringify(summary).includes('Acme'), false);
});

test('dueLabel, greeting, and goal headline read naturally', () => {
  const now = new Date(2030, 0, 9, 9);
  assert.deepEqual(kit.dueLabel(at(2030, 1, 7), now), { label: 'Overdue 2d', tone: 'bad' });
  assert.deepEqual(kit.dueLabel(at(2030, 1, 9, 23), now), { label: 'Today', tone: 'warn' });
  assert.equal(kit.dueLabel(at(2030, 1, 10), now).label, 'Tomorrow');
  assert.equal(kit.dueLabel(at(2030, 1, 14), now).label, 'In 5d');
  assert.equal(kit.greeting(new Date(2030, 0, 9, 20)), 'Good evening');
  const stats = { total: 3, appliedToday: 0 };
  assert.equal(kit.goalHeadline(stats, 5, now), 'Good morning · 2 to go this week');
  assert.equal(
    kit.goalHeadline({ total: 5, appliedToday: 1 }, 5, now),
    'Good morning · goal reached',
  );
});

test('pitches follow the role family and only claim skills on the profile', () => {
  const designer = kit.generatePitches(
    {
      title: 'Senior Product Designer',
      company: 'Northstar',
      insights: { skills: ['Figma', 'Prototyping', 'Kubernetes'], salary: { min: 1 } },
    },
    { profileSkills: ['figma'] },
  );
  assert.match(designer.inMail, /designer with hands-on experience in Figma/);
  assert.doesNotMatch(designer.inMail, /Kubernetes|software engineer/);
  assert.match(designer.salary, /range for Senior Product Designer at Northstar/);
  assert.match(designer.referral, /Northstar/);
  assert.match(designer.thanks, /Senior Product Designer/);

  const noPay = kit.generatePitches({ title: 'Account Executive', company: 'Cobalt' });
  assert.match(noPay.inMail, /sales professional/);
  assert.match(noPay.salary, /flexible on compensation/);
});

test('salaryInPeriod converts between yearly, monthly, and hourly pay', () => {
  assert.deepEqual(
    kit.salaryInPeriod({ min: 120000, max: 156000, currency: 'usd', unit: 'year' }, 'month'),
    {
      min: 10000,
      max: 13000,
      currency: 'USD',
      suffix: '/mo',
    },
  );
  assert.equal(kit.salaryInPeriod({ value: 50, unit: 'hour' }, 'year').min, 104000);
  assert.equal(kit.salaryInPeriod({ min: 0 }, 'year'), null);
  assert.equal(kit.salaryInPeriod(null, 'year'), null);
});

test('activity CSV is newest-first and guards against formula injection', () => {
  const csv = kit.activityCsv([
    {
      at: at(2030, 1, 7),
      status: 'saved',
      title: 'Engineer, Platform',
      company: '=HYPERLINK("x")',
    },
    { at: at(2030, 1, 9), status: 'applied', title: 'Designer', company: 'Acme' },
  ]);
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'Date,Status,Role,Company');
  assert.equal(lines[1], '2030-01-09,applied,Designer,Acme');
  assert.equal(lines[2], `2030-01-07,saved,"Engineer, Platform","'=HYPERLINK(""x"")"`);
});

test('weekly recap lists this week only', () => {
  const now = new Date(2030, 0, 9, 15);
  const recap = kit.weeklyRecap(
    [
      { at: at(2030, 1, 4), status: 'applied', title: 'Old', company: 'Past' },
      { at: at(2030, 1, 8), status: 'applied', title: 'Engineer', company: 'Acme' },
    ],
    3,
    now,
  );
  assert.match(recap, /Applications: 1 of 3 goal/);
  assert.match(recap, /• Engineer — Acme/);
  assert.doesNotMatch(recap, /Old/);
});

test('shareable links drop LinkedIn and marketing trackers but keep job ids', () => {
  assert.equal(
    kit.shareableUrl('https://www.linkedin.com/jobs/view/123/?trk=abc&refId=9&currentJobId=123'),
    'https://www.linkedin.com/jobs/view/123/?currentJobId=123',
  );
  assert.equal(kit.shareableUrl('not a url'), '');
});

test('accents, research links, and version comparison', () => {
  assert.equal(kit.isAccent('teal'), true);
  assert.equal(kit.isAccent('neon'), false);
  assert.deepEqual(
    kit.researchLinks('Acme & Co').map((link) => link.label),
    ['LinkedIn', 'Glassdoor', 'News'],
  );
  assert.match(kit.researchLinks('Acme & Co')[0].url, /Acme%20%26%20Co/);
  assert.deepEqual(kit.researchLinks(''), []);
  assert.equal(kit.isNewerVersion('0.6.0', '0.7.0'), true);
  assert.equal(kit.isNewerVersion('0.7.0', '0.7.0'), false);
  assert.equal(kit.isNewerVersion('0.10.0', '0.9.9'), false);
});

test('role family prefers engineering over team words, and articles read naturally', () => {
  assert.equal(kit.roleFamily('Software Engineer, Growth').noun, 'software engineer');
  assert.equal(kit.roleFamily('Data Engineer').noun, 'data professional');
  assert.equal(kit.roleFamily('Growth Marketing Manager').noun, 'marketer');
  assert.equal(kit.withArticle('iOS Engineer'), 'an iOS Engineer');
  assert.equal(kit.withArticle('operations professional'), 'an operations professional');
  assert.equal(kit.withArticle('UX Designer'), 'a UX Designer');
  assert.equal(kit.withArticle('Senior Engineer'), 'a Senior Engineer');
  assert.match(
    kit.generatePitches({ title: 'iOS Engineer', company: 'Acme' }).inMail,
    /hiring an iOS Engineer/,
  );
  assert.match(kit.generatePitches({ company: 'Acme' }).inMail, /hiring for an open role/);
});

test('LinearBits brand is the first, default accent and indigo stays a choice', () => {
  assert.equal(kit.ACCENTS[0].id, 'brand');
  assert.equal(kit.isAccent('brand'), true);
  assert.equal(kit.isAccent('indigo'), true);
});

test('catalogSummary turns a /catalog/match answer into one verdict', () => {
  const now = Date.now();
  const company = { name: 'Acme', openRoles: 12 };
  const exact = kit.catalogSummary({
    matched: true,
    confidence: 'exact',
    matchedBy: 'atsId',
    job: { id: 'j1', postedAt: new Date(now - 3 * 86_400_000).toISOString() },
    company,
  });
  assert.equal(exact.state, 'matched');
  assert.equal(exact.title, 'Already in our jobs database');
  assert.equal(exact.hint, 'Matched by same ATS posting id · posted 3d ago');
  assert.equal(exact.companyLine, 'Acme has 12 open roles with us');

  assert.equal(
    kit.catalogSummary({
      matched: true,
      confidence: 'strong',
      matchedBy: 'fingerprint',
      job: { id: 'j' },
    }).title,
    'Found in our jobs database',
  );
  const closed = kit.catalogSummary({
    matched: true,
    confidence: 'exact',
    matchedBy: 'url',
    job: { id: 'j', status: 'closed' },
  });
  assert.equal(closed.closed, true);
  assert.equal(closed.title, 'In our database, no longer open');
  assert.equal(closed.hint, 'Matched by same posting link · the employer closed it');
  const possible = kit.catalogSummary({
    matched: true,
    confidence: 'possible',
    job: { id: 'j' },
    candidates: [{ id: 'a' }, { id: 'b' }],
  });
  assert.equal(possible.state, 'possible');
  assert.equal(possible.title, '2 possible matches in our database');

  const fresh = kit.catalogSummary({
    matched: false,
    confidence: 'none',
    company: { name: 'Acme', openRoles: 1 },
  });
  assert.equal(fresh.state, 'new');
  assert.equal(fresh.hint, 'Acme has 1 open role with us');
  assert.equal(
    kit.catalogSummary({ matched: false }).hint,
    'Saving adds it to your pipeline and our catalog.',
  );
  assert.equal(kit.catalogSummary({ disconnected: true }).state, 'offline');
  assert.equal(kit.catalogSummary({ unavailable: true }).state, 'hidden');
  assert.equal(kit.catalogSummary({ offline: true }).state, 'hidden');
  assert.equal(kit.catalogSummary(null).state, 'new');
});

test('capturedFields lists what a save carries into the pipeline', () => {
  assert.deepEqual(kit.capturedFields(null), []);
  assert.deepEqual(
    kit.capturedFields({
      title: 'Staff Engineer',
      company: 'Acme',
      location: 'Remote',
      description: 'x'.repeat(120),
      applyUrl: 'https://boards.greenhouse.io/acme/jobs/1',
      post: { author: 'Priya' },
      contacts: [{ name: 'Priya' }, { name: 'Sam' }],
      insights: {
        salary: { display: '$150K' },
        workplaceType: 'Remote',
        employmentTypes: ['Full-time'],
        seniority: 'Staff',
        skills: ['Go', 'SQL'],
        policySignals: { sponsorship: 'no', onsiteDays: 2 },
        postingHealth: { score: 90 },
        applicants: 0,
      },
    }),
    [
      'title',
      'company',
      'location',
      'description',
      'salary',
      'work mode',
      'employment type',
      'seniority',
      '2 skills',
      'visa',
      'on-site days',
      'posting health',
      'applicants',
      'apply link',
      'post author',
      '2 contacts',
    ],
  );
  assert.deepEqual(
    kit.capturedFields({
      title: 'A',
      insights: { policySignals: { sponsorship: 'unspecified', onsiteDays: '' } },
    }),
    ['title'],
  );
});

test('agoLabel reads a posting date in days, weeks, then months', () => {
  const now = Date.parse('2030-03-31T12:00:00Z');
  assert.equal(kit.agoLabel('2030-03-31T08:00:00Z', now), 'today');
  assert.equal(kit.agoLabel('2030-03-30T08:00:00Z', now), 'yesterday');
  assert.equal(kit.agoLabel('2030-03-26T12:00:00Z', now), '5d ago');
  assert.equal(kit.agoLabel('2030-03-10T12:00:00Z', now), '3w ago');
  assert.equal(kit.agoLabel('2029-12-01T12:00:00Z', now), '4mo ago');
  assert.equal(kit.agoLabel('nope', now), '');
});

test('deriveContractType, people links, fast-track scripts, and lead badges work cleanly', () => {
  assert.equal(kit.deriveContractType('Senior Go Engineer (W2 Contract)'), 'w2');
  assert.equal(kit.deriveContractType('Staff Architect - Corp-to-Corp / C2C'), 'c2c');
  assert.equal(kit.deriveContractType('1099 Independent Contractor'), '1099');
  assert.equal(kit.deriveContractType('Contract-to-hire platform engineer'), 'contract_to_hire');
  assert.equal(kit.deriveContractType('Fractional CTO'), 'fractional');
  assert.equal(
    kit.normalizeEmploymentType('', 'Part-time React Engineer (20 hrs/wk)'),
    'part_time',
  );

  const links = kit.buildPeopleSearchLinks('Stripe', 'Senior Go Engineer', 'contract');
  assert.ok(links.length >= 4);
  assert.ok(
    links.some(
      (l) => l.id === 'hiring_manager' && l.url.includes('linkedin.com/search/results/people'),
    ),
  );
  assert.ok(links.some((l) => l.id === 'staffing'));

  const scripts = kit.buildFastTrackScripts({
    title: 'Go Engineer',
    company: 'Stripe',
    employmentType: 'contract',
    contractType: 'w2',
    skills: ['Go', 'PostgreSQL'],
    senderName: 'Ada',
  });
  assert.ok(
    scripts.some((s) => s.id === 'staffing' && s.body.includes('W2') && s.body.includes('Ada')),
  );

  const badges = kit.formatLeadBadges({
    priority: 'high',
    employmentType: 'contract',
    contractType: 'w2',
    compMin: 95,
    compMax: 115,
    compUnit: 'hour',
    leadSource: 'recruiter_inbound',
  });
  assert.deepEqual(
    badges.map((b) => b.label),
    ['P1', 'Contract · W2', '$95–$115/hr', 'Recruiter'],
  );
});
