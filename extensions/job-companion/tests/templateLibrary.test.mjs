import test from 'node:test';
import assert from 'node:assert/strict';
import { companionKit as kit } from '../background-kit.js';

const NOW = new Date(2031, 5, 12, 12);
const job = (overrides = {}) => ({
  company: 'Acme Health',
  title: 'Staff Nurse',
  source: 'linkedin',
  canonicalUrl: 'https://acme.com/jobs/1',
  contacts: [{ name: 'Sam  Smith' }, { name: 'Lee Jones' }],
  insights: { skills: ['Triage', 'IV therapy', 'Charting', 'Rostering'], salary: '$50 an hour' },
  ...overrides,
});
const profile = {
  fullName: 'Jane Mary Doe',
  skills: ['Charting', 'Teaching', 'triage'],
  currentTitle: 'Nurse',
  email: 'jane@example.com',
};
const filled = (template, typed = {}, context = kit.templateContext(job(), profile, NOW)) => {
  const variables = kit.templateVariables(template);
  const values = kit.resolveTemplateValues({ variables, typed, context, now: NOW });
  return kit.fillTemplate(template.text, kit.plainValues(values), { variables });
};

test('every ready template is well formed, described and easy to find', () => {
  const library = kit.templateLibrary();
  assert.ok(library.length >= 50, String(library.length));
  assert.equal(new Set(library.map(({ id }) => id)).size, library.length);
  const groups = new Set(kit.TEMPLATE_GROUPS.map(({ id }) => id));
  for (const template of library) {
    const { id, text, title, when } = template;
    assert.ok(groups.has(template.group) && title && when, id);
    assert.ok(id.length <= 40 && title.length <= 60, id);
    assert.deepEqual(kit.templateProblems(text), [], id);
    assert.doesNotMatch(`${title} ${when} ${text}`, /—|--/, id);
    for (const variable of kit.templateVariables(template)) {
      const described = template.variables.find(({ key }) => key === variable.key);
      assert.ok(described?.label, `${id}: ${variable.key} has no label`);
      for (const option of variable.options || []) {
        assert.ok(option.value, `${id}: ${variable.key} has an answer with no value`);
      }
      const offered = kit.templateQuickPicks(variable);
      assert.ok(
        offered.length >= (variable.options || []).length &&
          offered.every(({ value, label }) => value && label),
        `${id}: ${variable.key} offers an empty answer`,
      );
      if (!['choice', 'toggle', 'date'].includes(variable.type)) {
        assert.ok(variable.placeholder, `${id}: ${variable.key} has no example`);
        assert.notEqual(variable.placeholder, variable.label, `${id}: ${variable.key}`);
      }
    }
  }
  for (const group of groups) {
    assert.ok(library.filter((item) => item.group === group).length >= 4, group);
  }
});

test('a field marked optional can be left empty without leaving a gap', () => {
  for (const template of kit.templateLibrary()) {
    const variables = kit.templateVariables(template);
    const typed = Object.fromEntries(
      variables.map(({ key, optional, options, type }) => [
        key,
        optional ? '' : type === 'choice' ? options[0].value : 'x',
      ]),
    );
    assert.deepEqual(filled(template, typed, {}).missing, [], template.id);
  }
});

test('a field named like a built-in word is an ordinary field', () => {
  const template = kit.asTemplate({ name: 'Lesson', text: 'Call the {{constructor}} first.' });
  const [variable] = kit.templateVariables(template);
  assert.deepEqual([variable.key, variable.label], ['constructor', 'Constructor']);
  assert.deepEqual(filled(template, {}, {}).missing, ['Constructor']);
});

test('no code for a moving date reaches a button, a field or the text', () => {
  const code = /@(?:today|tomorrow|next:|month|week|quarter|year|now)/i;
  for (const template of kit.templateLibrary()) {
    const variables = kit.templateVariables(template);
    const context = kit.templateContext(job(), profile, NOW);
    const values = kit.resolveTemplateValues({ variables, context, now: NOW });
    assert.doesNotMatch(JSON.stringify(values), code, template.id);
    for (const variable of variables) {
      const shown = [variable.label, variable.placeholder, variable.help];
      assert.doesNotMatch(shown.join(' '), code, `${template.id}: ${variable.key}`);
      for (const pick of kit.templateQuickPicks(variable, { job: job(), profile, now: NOW })) {
        assert.doesNotMatch(`${pick.label} ${pick.value}`, code, `${template.id}: ${variable.key}`);
        const text = filled(template, { [variable.key]: pick.value }).text;
        assert.doesNotMatch(text, code, `${template.id}: ${variable.key}`);
      }
    }
  }
});

test('ready dates written as bare codes read in plain words, and go in as dates', () => {
  const words = {
    '@today': 'Today',
    '@today+0d': 'Today',
    '@today+1d': 'Tomorrow',
    '@today+7d': 'In a week',
    '@today+30d': 'In 30 days',
    '@today+5b': 'In 5 working days',
    '@today+2m': 'In 2 months',
    '@today+1y': 'In a year',
    '@today-1w': 'A week ago',
    '@today-10d': '10 days ago',
    '@next:monday': 'Next Monday',
    '@monthEnd': 'End of month',
  };
  for (const [value, label] of Object.entries(words)) {
    const template = kit.asTemplate({
      name: 'Reply',
      text: 'By {{due}}.',
      variables: [
        { key: 'due', label: 'Due', type: 'date', options: [{ value }, { value: '@soon' }] },
      ],
    });
    const [variable] = kit.templateVariables(template);
    const picks = kit.templateQuickPicks(variable, { now: NOW });
    assert.deepEqual(
      picks.map((pick) => pick.label),
      [label],
      value,
    );
    assert.match(picks[0].value, /^\d{4}-\d\d-\d\d$/, value);
    assert.match(
      filled(template, { due: picks[0].value }, {}).text,
      /^By [A-Z][a-z]+ \d+, \d{4}\.$/,
    );
  }
  const reply = (text, defaultValue) => {
    const variables = [{ key: 'due', label: 'Due', type: 'date', defaultValue }];
    const values = kit.plainValues(kit.resolveTemplateValues({ variables, now: NOW }));
    return kit.fillTemplate(text, values, { variables, now: NOW }).text;
  };
  assert.equal(reply('By {{due}}.', '@soon'), 'By [[Due]].');
  assert.equal(reply('By {{due | default: "@today+7d"}}.'), 'By June 19, 2031.');
  assert.equal(reply('By {{due | default: "@today+7d" | date: "short"}}.'), 'By Jun 19.');
  assert.equal(reply('Ask {{due | default: "@sara"}}.'), 'Ask @sara.');
});

test('no template makes up a fact: only tone, sign-off, pay period and a reply date have defaults', () => {
  const defaults = new Map();
  for (const { id, variables } of kit.templateLibrary()) {
    for (const { key, defaultValue } of variables) {
      if (defaultValue) defaults.set(key, [...(defaults.get(key) || []), id]);
    }
  }
  assert.deepEqual([...defaults.keys()].sort(), ['answerBy', 'period', 'signOff', 'tone']);
  const later = filled(kit.templateLibrary().find(({ id }) => id === 'offer-time'));
  assert.match(later.text, /by Thursday, June 19, 2031\?/);
});

test('connection notes stay under 300 characters with long names in them', () => {
  const long = kit.templateContext(
    job({
      company: 'International Business Machines',
      title: 'Senior Software Development Engineer in Test',
      contacts: [{ name: 'Alexandria Montgomery' }],
    }),
    { fullName: 'Christopher Washington' },
    NOW,
  );
  const notes = kit.templateLibrary().filter(({ limit }) => limit === 'note');
  assert.ok(notes.length >= 6);
  for (const note of notes) {
    const typed = Object.fromEntries(
      kit
        .templateVariables(note)
        .filter(({ key }) => !long[key])
        .map(({ key, placeholder }) => [key, placeholder]),
    );
    const { text, missing } = filled(note, typed, long);
    assert.deepEqual(missing, [], note.id);
    assert.ok(
      kit.charCount(text) <= kit.TEMPLATE_LIMITS.note.max,
      `${note.id}: ${kit.charCount(text)}`,
    );
  }
});

test('work authorization says nothing until the person answers', () => {
  const template = kit.templateLibrary().find(({ id }) => id === 'answer-authorization');
  assert.deepEqual(filled(template, { country: 'Germany' }).missing, ['Do you need sponsorship?']);
  assert.equal(
    filled(template, { country: 'Germany', sponsorship: 'No' }).text.trim(),
    'I am authorized to work in Germany and do not need sponsorship, now or later.',
  );
  assert.match(
    filled(template, { country: 'Germany', sponsorship: 'Yes' }).text,
    /^I would need sponsorship/,
  );
});

test('drafts for the open job come from its pitches and claim only skills you list', () => {
  const drafts = kit.jobDrafts(job(), profile);
  const pitches = kit.generatePitches(job(), { profileSkills: profile.skills });
  assert.deepEqual(drafts.map(({ text }) => text).sort(), Object.values(pitches).sort());
  assert.match(drafts[0].text, /hands-on experience in Triage, Charting/);
  assert.doesNotMatch(kit.jobDrafts(job(), null)[0].text, /Triage/);
  assert.deepEqual(kit.jobDrafts(null, profile), []);
});

test('values come from the job on the page and the profile, never a claimed skill', () => {
  const values = kit.templateContext(job(), profile, NOW);
  assert.deepEqual(values, {
    company: 'Acme Health',
    role: 'Staff Nurse',
    contact: 'Sam',
    contactName: 'Sam Smith',
    location: '',
    jobLink: 'https://acme.com/jobs/1',
    postedPay: '$50 an hour',
    myName: 'Jane Mary Doe',
    myTitle: 'Nurse',
    myEmail: 'jane@example.com',
    myCity: '',
    mySkills: 'Triage and Charting',
    recruiter: 'Sam',
    name: 'Jane Mary Doe',
    firstName: 'Jane',
    skills: 'Triage, IV therapy, Charting',
    site: 'linkedin',
    today: NOW.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }),
  });
  assert.equal(
    kit.templateContext(job(), { name: 'J. Doe', fullName: 'Jane Doe' }, NOW).name,
    'J. Doe',
  );
  const bare = kit.templateContext(null, null, NOW);
  assert.deepEqual(Object.values({ ...bare, today: '' }).filter(Boolean), []);
  const team = [{ name: 'Hiring Team', role: 'Recruiting / Hiring Team' }, { name: 'Ana Ruiz' }];
  assert.equal(kit.templateContext(job({ contacts: team }), null, NOW).recruiter, 'Ana');
});

test('snippets written before templates keep their words and now mark a gap', () => {
  const values = { recruiter: '', name: 'Jane', role: 'Staff Nurse', company: '' };
  assert.deepEqual(
    kit.fillTemplate(
      'Hi {recruiter}, I am {name}. {unknown} {role} at {company}. {recruiter}',
      values,
    ),
    {
      text: 'Hi [[Recruiter]], I am Jane. {unknown} Staff Nurse at [[Company]]. [[Recruiter]]',
      missing: ['Recruiter', 'Company'],
    },
  );
  assert.equal(
    kit.fillTemplate('{name} { name } {NAME} {toString} {{name}}', values).text,
    'Jane { name } {NAME} {toString} Jane',
  );
  const old = {
    id: 'mine',
    name: 'Mine',
    text: 'Hi {recruiter}, {firstName} here. {skills} on {site}, {today}.',
  };
  assert.deepEqual(kit.normalizeSnippets([old]), [old]);
  assert.deepEqual(filled({ ...old }).missing, []);
});

test('normalizeSnippets keeps named templates with text, once each, with their variables', () => {
  assert.deepEqual(
    kit.normalizeSnippets([
      { name: ' Say   hi ', text: '  Hello {name}\n\nBye  ' },
      { id: 'empty', name: 'No text', text: '   ' },
      { id: 'unnamed', name: '', text: 'Text' },
      'snippet',
      { id: 'pay', name: 'Pay', text: 'Range?', group: 'pay', variables: 'x' },
      { id: 'pay', name: 'Pay again', text: 'Range again?' },
      { id: 'snippet-1', name: 'Taken id', text: 'Text' },
      {
        id: 'vars',
        name: 'Vars',
        text: '{{Start date}}',
        variables: [
          { key: 'Start date', type: 'date', extra: true },
          { key: 'start_date', label: 'Twice' },
          { key: 'pick', label: 'Pick', type: 'script', options: [{ value: 'a' }, { value: '' }] },
        ],
      },
    ]),
    [
      { id: 'snippet-2', name: 'Say hi', text: 'Hello {name}\n\nBye' },
      { id: 'pay', name: 'Pay', text: 'Range?', group: 'pay' },
      { id: 'snippet-1', name: 'Taken id', text: 'Text' },
      {
        id: 'vars',
        name: 'Vars',
        text: '{{Start date}}',
        variables: [
          { key: 'start_date', label: 'Start date', type: 'date' },
          { key: 'pick', label: 'Pick', options: [{ value: 'a' }] },
        ],
      },
    ],
  );
  const many = Array.from({ length: 120 }, (_, index) => ({
    id: `s${index}`,
    name: 'N',
    text: 'T',
  }));
  assert.equal(kit.normalizeSnippets(many).length, kit.MAX_SNIPPETS);
  assert.equal(
    kit.normalizeSnippets([{ name: 'Long', text: 'x'.repeat(5000) }])[0].text.length,
    4000,
  );
  assert.deepEqual(kit.normalizeSnippets(null), []);
  assert.deepEqual(kit.normalizeSnippets(kit.DEFAULT_SNIPPETS), [...kit.DEFAULT_SNIPPETS]);
  assert.deepEqual(
    kit.DEFAULT_SNIPPETS.map(({ id }) => id),
    ['follow-up', 'thank-you', 'referral', 'pay'],
  );
});

test('the shelf keeps stars, the last few used and answers about the person', () => {
  const empty = { starred: [], recent: [], remembered: {} };
  assert.deepEqual(kit.normalizeShelf(), empty);
  let shelf = kit.changeShelf(null, { star: { id: 'a', on: true } });
  shelf = kit.changeShelf(shelf, {
    star: { id: 'b', on: true },
    used: 'a',
    remembered: { tone: 'formal' },
  });
  shelf = kit.changeShelf(shelf, { used: 'b', remembered: { signOff: 'Best' } });
  assert.deepEqual(kit.changeShelf(shelf, { star: { id: 'a', on: false }, used: 'a' }), {
    starred: ['b'],
    recent: ['a', 'b'],
    remembered: { tone: 'formal', signOff: 'Best' },
  });
  const busy = Array.from({ length: 20 }, (_, index) => `t${index}`).reduce(
    (current, used) => kit.changeShelf(current, { used }),
    empty,
  );
  assert.deepEqual([busy.recent.length, busy.recent[0]], [12, 't19']);
});

test('quick picks offer the people and skills in the posting, then the ready answers', () => {
  const picks = (variable) =>
    kit.templateQuickPicks(variable, { job: job(), profile, now: NOW }).map(({ value }) => value);
  assert.deepEqual(picks({ key: 'contact', label: 'First name' }), ['Sam', 'Lee']);
  assert.deepEqual(picks({ key: 'skill', label: 'Skill' }), ['Triage', 'Charting']);
  assert.equal(picks({ key: 'when', label: 'When', type: 'date' })[2], '2031-06-17');
  assert.equal(picks({ key: 'applied', label: 'Day you applied', type: 'date' })[2], '2031-06-05');
  assert.deepEqual(picks({ key: 'x', label: 'X' }), []);
});

test('a saved text is named after its first line, past the greeting', () => {
  assert.equal(
    kit.templateName('Hi Sam,\n\nThank you for your time.\nBest'),
    'Thank you for your time',
  );
  assert.equal(kit.templateName('Hello there!'), 'Hello there!');
  assert.equal(kit.templateName('  '), 'My template');
  const long = kit.templateName(
    'I would like to understand the role better before we talk about the pay range',
  );
  assert.equal(long, 'I would like to understand the role better…');
});

test('story themes leave gaps to fill and checklists stay inside the limits', () => {
  assert.ok(kit.STORY_THEMES.length >= 10);
  for (const theme of kit.STORY_THEMES) {
    assert.ok(theme.asks.length > 10, theme.id);
    const parts = [theme.situation, theme.task, theme.action, theme.result].join(' ');
    assert.ok(kit.unfinishedField(parts), theme.id);
    assert.doesNotMatch(`${theme.title} ${theme.asks} ${parts}`, /—/, theme.id);
    const [story] = kit.normalizeStories([{ ...theme, id: 'x' }]);
    assert.deepEqual([story.title, story.action], [theme.title, theme.action]);
  }
  assert.ok(kit.CHECKLIST_SETS.length >= 10);
  for (const { id, steps } of kit.CHECKLIST_SETS) {
    assert.deepEqual(kit.normalizeSteps(steps), [...steps], id);
  }
  const dream = kit.CHECKLIST_SETS.find(({ id }) => id === 'dream').steps;
  const labels = (about) => kit.checklistFor(dream, {}, about).items.map(({ label }) => label);
  assert.ok(labels(job()).includes('Read what Acme Health published this year'));
  assert.ok(labels(job({ company: '' })).includes('Read what the company published this year'));
  const [, step] = kit.checklistFor(dream, {}, job()).items;
  const done = kit.setStepDone({}, job(), step.id, true);
  assert.equal(kit.checklistFor(dream, done, job()).items[1].done, true);
});
