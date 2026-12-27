// The same cases as packages/shared/src/templates/templates.test.ts in linear-bits, so a
// template reads the same in the extension and on the site. Change both together.
import test from 'node:test';
import assert from 'node:assert/strict';
import { companionKit as kit } from '../background-kit.js';

const NOW = new Date(2026, 11, 26, 9, 30);
const fill = (text, values, options) => kit.fillTemplate(text, values, options).text;

test('a value is filled in and a gap shows its label', () => {
  assert.deepEqual(kit.fillTemplate('Hi {{contact}}, about {{role}}.', { contact: 'Sara' }), {
    text: 'Hi Sara, about [[Role]].',
    missing: ['Role'],
  });
  assert.deepEqual(kit.templateSegments('Hi {{contact}}, {{role}}', { contact: 'Sara' }), [
    { kind: 'text', text: 'Hi ' },
    { kind: 'value', key: 'contact', text: 'Sara' },
    { kind: 'text', text: ', ' },
    { kind: 'missing', key: 'role', text: '[[Role]]' },
  ]);
});

test('double brackets are a variable, and an escaped tag is printed', () => {
  const text = 'I can start on [[date or notice period]].';
  const [reference] = kit.templateReferences(text);
  assert.deepEqual(
    [reference.key, reference.label],
    ['date_or_notice_period', 'Date or notice period'],
  );
  assert.equal(fill(text, { date_or_notice_period: '1 March' }), 'I can start on 1 March.');
  assert.equal(fill('Write \\{{name}} here', { name: 'x' }), 'Write {{name}} here');
});

test('object names are never values, and tags inside a value do not run', () => {
  assert.equal(fill('{{constructor}} {{toString}}', {}), '[[Constructor]] [[To string]]');
  assert.equal(fill('{{a}} {b}', { a: '{{b}} {role}', role: 'no', b: 'no' }), '{{b}} {role} {b}');
});

test('filters shape a value and an unknown one is named and ignored', () => {
  const values = {
    name: 'Sara Haddad',
    day: '2026-12-31',
    points: '- First\n\n* Second',
  };
  for (const [source, expected] of [
    ['{{name | first}}', 'Sara'],
    ['{{name | last}}', 'Haddad'],
    ['{{name | upper}}', 'SARA HADDAD'],
    ['{{missing | default: "there"}}', 'there'],
    ['{{missing | default: "a | b: c"}}', 'a | b: c'],
    ['{{day | date: "full"}}', 'Thursday, December 31, 2026'],
    ['{{day | date: "short"}}', 'Dec 31'],
    ['{{points | list}}', '• First\n• Second'],
    ['{{name | shout}}', 'Sara Haddad'],
    ['{{soon | date}}', '[[Soon]]'],
  ]) {
    assert.equal(fill(source, values), expected, source);
  }
  assert.equal(fill('{{d | date}}', { d: 'soon' }), 'soon');
  assert.equal(
    fill('{{day}}', values, { variables: [{ key: 'day', label: 'Day', type: 'date' }] }),
    'December 31, 2026',
  );
  assert.deepEqual(
    kit.templateProblems('{{name | shout}}').map(({ code }) => code),
    ['unknown-filter'],
  );
});

test('a condition shows one side and takes its own lines away', () => {
  const source = 'Hello\n{{#if date}}\nSee you {{date}}.\n{{else}}\nPick a day.\n{{/if}}\nBye';
  assert.equal(fill(source, { date: 'Monday' }), 'Hello\nSee you Monday.\nBye');
  assert.equal(fill(source, {}), 'Hello\nPick a day.\nBye');
  const nested = 'Thanks{{#if a}} for {{a}}{{#if b}} and {{b}}{{/if}}{{/if}}.';
  assert.equal(fill(nested, { a: 'tea' }), 'Thanks for tea.');
  assert.equal(fill(nested, { a: 'tea', b: 'cake' }), 'Thanks for tea and cake.');
  assert.equal(fill(nested, { b: 'cake' }), 'Thanks.');
  const tone = '{{#if tone is "warm"}}Hey{{else}}Hello{{/if}}';
  assert.equal(fill(tone, { tone: 'Warm' }), 'Hey');
  assert.equal(fill(tone, { tone: 'formal' }), 'Hello');
  assert.equal(fill('{{#if tone is not "warm"}}Hello{{/if}}', { tone: 'warm' }), '');
  assert.equal(fill('{{#unless tone}}No tone{{/unless}}', {}), 'No tone');
  const variables = [{ key: 'gift', label: 'Gift', type: 'toggle' }];
  assert.equal(fill('{{#if gift}}Yes{{/if}}', { gift: 'false' }, { variables }), '');
  assert.equal(fill('{{#if gift}}Yes{{/if}}', { gift: 'true' }, { variables }), 'Yes');
});

test('broken tags are named and never throw', () => {
  const codes = (text) => kit.templateProblems(text).map(({ code }) => code);
  assert.deepEqual(codes('{{#if a}}x'), ['unclosed-if']);
  assert.deepEqual(codes('x{{/if}}'), ['stray-tag']);
  assert.deepEqual(codes('{{#each a}}'), ['bad-tag']);
  assert.equal(fill('{{#if a}}x', { a: '1' }), 'x');
});

test('moving dates are worked out from today', () => {
  for (const [value, expected] of [
    ['@today', '2026-12-26'],
    ['@tomorrow', '2026-12-27'],
    ['@today+7d', '2027-01-02'],
    ['@today-2w', '2026-12-12'],
    ['@today+3b', '2026-12-30'],
    ['@today+2m', '2027-02-26'],
    ['@next:monday', '2026-12-28'],
    ['@next:saturday', '2027-01-02'],
    ['@monthEnd', '2026-12-31'],
    ['@someone', '@someone'],
    ['plain', 'plain'],
  ]) {
    assert.equal(kit.resolveDynamicValue(value, { now: NOW }), expected, value);
  }
  const january = { now: new Date(2027, 0, 31) };
  assert.equal(kit.resolveDynamicValue('@today+1m', january), '2027-02-28');
});

test('a value comes from what was typed, then the page, then last time, then the default', () => {
  const variables = [
    { key: 'company', label: 'Company', sources: ['companyName'] },
    { key: 'due', label: 'Due', type: 'date', defaultValue: '@today+7d' },
    { key: 'sign', label: 'Sign-off', remember: true },
    { key: 'client', label: 'Client' },
    { key: 'note', label: 'Note', defaultValue: 'Thanks' },
  ];
  const resolved = kit.resolveTemplateValues({
    variables,
    typed: { note: '' },
    context: { companyName: 'Northwind' },
    remembered: { sign: 'Best', company: 'Old Co', client: 'Someone else' },
    now: NOW,
  });
  assert.deepEqual(resolved, {
    company: { value: 'Northwind', origin: 'context' },
    due: { value: '2027-01-02', origin: 'default' },
    sign: { value: 'Best', origin: 'remembered' },
    client: { value: '', origin: 'missing' },
    note: { value: '', origin: 'missing' },
  });
  assert.equal(kit.plainValues(resolved).company, 'Northwind');
});

test('the described variables come first, then the ones only the text uses', () => {
  const variables = kit.templateVariables({
    text: '{{role}} {{company}} {{#if remote}}Remote{{/if}} {{contact | default: "there"}}',
    variables: [{ key: 'company', label: 'Employer' }],
  });
  assert.deepEqual(
    variables.map((item) => [item.key, item.label, item.optional ?? false]),
    [
      ['company', 'Employer', false],
      ['role', 'Role', false],
      ['remote', 'Remote', true],
      ['contact', 'Contact', true],
    ],
  );
  assert.equal(variables[2].type, 'toggle');
  assert.equal(kit.inferTemplateVariable('contactEmail').type, 'email');
  assert.equal(kit.inferTemplateVariable('invoice_date').type, 'date');
  assert.equal(kit.inferTemplateVariable('invoice_date').defaultValue, undefined);
  assert.deepEqual(kit.inferTemplateVariable('zebra'), {
    key: 'zebra',
    label: 'Zebra',
    type: 'text',
  });
  assert.equal(kit.inferTemplateVariable('myName').remember, true);
  assert.equal(kit.inferTemplateVariable('contact').remember, undefined);
});

test('finished text becomes a template, longest names first and never inside a word', () => {
  const text =
    'Hi Sam, thank you for the Staff Nurse interview at Acme Health on 12 March. Acmes and Acme Health.';
  const known = { company: 'Acme Health', role: 'Staff Nurse', short: 'Acme', contact: 'Sam' };
  const found = kit.suggestTemplateVariables(text, known);
  assert.deepEqual(
    found.map(({ key, text: words, count, source }) => [key, words, count, source]),
    [
      ['company', 'Acme Health', 2, 'known'],
      ['role', 'Staff Nurse', 1, 'known'],
      ['short', 'Acme', 2, 'known'],
      ['contact', 'Sam', 1, 'known'],
      ['date', '12 March', 1, 'pattern'],
    ],
  );
  const accepted = found.filter(({ key }) => key !== 'short');
  const made = kit.templatizeText(text, accepted);
  assert.equal(
    made.text,
    'Hi {{contact}}, thank you for the {{role}} interview at {{company}} on {{date}}. Acmes and {{company}}.',
  );
  const role = made.variables.find(({ key }) => key === 'role');
  assert.equal(role.was, 'Staff Nurse');
  assert.notEqual(role.placeholder, 'Staff Nurse', 'the next job is another role');
  assert.equal(made.variables.find(({ key }) => key === 'date').placeholder, '12 March');
  assert.deepEqual(kit.suggestTemplateVariables('Hello team, Hi there,'), []);
});

test('a weekday beside a date goes with it', () => {
  for (const [text, words] of [
    ['See you on Tuesday, 12 March at noon', 'Tuesday, 12 March'],
    ['See you on Wed 5 March 2027.', 'Wed 5 March 2027'],
    ['By 2027-03-05 (Friday), please', '2027-03-05 (Friday)'],
    ['On 12 March, Monday is a holiday', '12 March'],
  ]) {
    assert.deepEqual(
      kit.suggestTemplateVariables(text).map((item) => [item.key, item.text]),
      [['date', words]],
    );
  }
  const long = Date.now();
  kit.suggestTemplateVariables(`${'a.'.repeat(2000)} ${'1 '.repeat(2000)}`);
  assert.ok(Date.now() - long < 1500, 'a long text of one kind stays quick');
});

test('unfinished text is found the way Linear Jobs finds it', () => {
  for (const [text, expected] of [
    ['I admire [Company Name] a lot', '[Company Name]'],
    ['Start on [[date]].', '[[date]]'],
    ['Hi {{name}},', '{{name}}'],
    ['Left open ]]', ']]'],
    ['See [the docs](https://example.com) and [1], [x], items[i], [2-3].', ''],
    ['He said it [sic] was [emphasis added] fine', ''],
    ['<!--[if mso]> x <![endif]--> Fine', ''],
    ['const {name} = props', ''],
    ['', ''],
  ]) {
    assert.equal(kit.unfinishedField(text), expected, text);
  }
  assert.equal(kit.charCount('héllo 😀'), 7);
});

test('search needs every word and puts titles first', () => {
  const list = [
    { id: 'a', title: 'Offer letter', when: 'After an interview', text: 'We are glad' },
    { id: 'b', title: 'Interview invitation', text: 'Pick a time' },
    { id: 'c', title: 'Rejection', tags: ['interview'], text: 'Sorry' },
    { id: 'd', title: 'Résumé note', text: 'x' },
  ];
  const ids = (query) => kit.searchTemplates(list, query).map(({ id }) => id);
  assert.deepEqual(ids('interview'), ['b', 'a', 'c']);
  assert.deepEqual(ids('interview time'), ['b']);
  assert.deepEqual(ids('resume'), ['d']);
  assert.deepEqual(ids('  '), ['a', 'b', 'c', 'd']);
});
