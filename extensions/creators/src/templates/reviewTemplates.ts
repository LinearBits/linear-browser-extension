import type { ScriptTemplate } from './types';

export const REVIEW_TEMPLATES: readonly ScriptTemplate[] = [
  {
    id: 'summary',
    group: 'teach',
    title: 'Book or paper summary',
    about: 'What it says, what holds up and who should read it',
    length: 480,
    fields: {
      topic: { label: 'Title', placeholder: 'A Philosophy of Software Design' },
      author: { label: 'Who wrote it', placeholder: 'John Ousterhout' },
      claim: {
        label: 'The main claim',
        placeholder: 'complexity is the thing to fight in software',
        long: true,
      },
      ideaOne: {
        label: 'First idea',
        placeholder: 'a good module hides a lot behind a small interface',
      },
      ideaTwo: { label: 'Second idea', placeholder: 'comments should say what the code cannot' },
      ideaThree: { label: 'Third idea', placeholder: 'design it twice', optional: true },
      doubt: {
        label: 'What you are not sure about',
        placeholder: 'the advice on tests fits large teams best',
        optional: true,
      },
      reader: { label: 'Who should read it', placeholder: 'anyone in their second year of work' },
    },
    hooks: [
      '{{topic}} makes one big claim. Let’s see whether it holds up.',
      'Here is {{topic}} in {{length}}, with what I would keep and what I would not.',
    ],
    parts: [
      {
        title: 'The claim',
        share: 18,
        say: ['{{hook}}', 'In {{topic}}, {{author}} says that {{claim}}.'],
        points: [
          '- {{hook}}',
          '- {{topic}}, by {{author}}',
          '  = {{claim | capitalize}}',
          '  > Show the cover',
        ],
      },
      {
        title: 'The first idea',
        share: 20,
        say: ['The first idea: {{ideaOne}}.', '[ON CAMERA: Give one example from your own work]'],
        points: ['- {{ideaOne | capitalize}}', '  ~ An example from your own work'],
      },
      {
        title: 'The second idea',
        share: 20,
        say: ['The second: {{ideaTwo}}.', '[SCREEN DEMO: Show the page or figure you mean]'],
        points: ['- {{ideaTwo | capitalize}}', '  > Show the page or figure'],
      },
      {
        title: 'One more to try',
        share: 14,
        from: 300,
        say: [
          '{{#if ideaThree}}And one to try this week: {{ideaThree}}.{{else}}Pick one of those two and try it this week.{{/if}}',
        ],
        points: [
          '{{#if ideaThree}}- To try this week: {{ideaThree}}{{else}}- Pick one and try it this week{{/if}}',
        ],
      },
      {
        title: 'What I doubt',
        share: 16,
        say: [
          '{{#if doubt}}I am less sure that {{doubt}}.{{else}}One thing it does not cover is when to ignore its own advice.{{/if}}',
          'Read that part and decide for yourself.',
        ],
        points: [
          '{{#if doubt}}- Less sure: {{doubt}}{{else}}- When should you ignore it?{{/if}}',
          '  ~ Your view',
        ],
      },
      {
        title: 'Should you read it?',
        share: 12,
        say: ['I would give it to {{reader}}.', '{{cta}}'],
        points: ['- For {{reader}}', '- {{cta}}'],
      },
    ],
  },
  {
    id: 'compare',
    group: 'teach',
    title: 'Compare two options',
    about: 'Help them choose, with a clear answer at the end',
    length: 420,
    fields: {
      optionA: { label: 'First option', placeholder: 'PostgreSQL' },
      optionB: { label: 'Second option', placeholder: 'SQLite' },
      need: { label: 'What they are choosing it for', placeholder: 'a small shop with one server' },
      strengthA: {
        label: 'When to choose the first',
        placeholder: 'many people write to it at once',
      },
      strengthB: {
        label: 'When to choose the second',
        placeholder: 'you want nothing to install or look after',
      },
      test: {
        label: 'How you compared them',
        placeholder: 'the same 100,000 orders in both',
        optional: true,
      },
      pick: {
        label: 'Your answer',
        placeholder: 'SQLite until a second server is needed',
        long: true,
      },
    },
    name: '{{optionA}} or {{optionB}}',
    hooks: [
      '{{optionA}} or {{optionB}}? There is an answer, and it depends on one question.',
      'Which is better, {{optionA}} or {{optionB}}? Ask what you need it for first.',
    ],
    parts: [
      {
        title: 'The choice',
        share: 14,
        say: ['{{hook}}', 'Say you are choosing for {{need}}.'],
        points: ['- {{hook}}', '- Choosing for {{need}}'],
      },
      {
        title: '{{optionA}}',
        share: 24,
        say: [
          'Choose {{optionA}} when {{strengthA}}.',
          '[SCREEN DEMO: Show it doing exactly that]',
        ],
        points: ['- {{optionA}}', '  - When {{strengthA}}', '  > Show it'],
      },
      {
        title: '{{optionB}}',
        share: 24,
        say: ['Choose {{optionB}} when {{strengthB}}.', '[SCREEN DEMO: Show the same task here]'],
        points: ['- {{optionB}}', '  - When {{strengthB}}', '  > The same task'],
      },
      {
        title: 'Side by side',
        share: 20,
        from: 240,
        say: [
          '{{#if test}}To be fair to both, I used {{test}}.{{else}}Put them side by side on the task you do most.{{/if}}',
          '[SCREEN DEMO: Both on screen together]',
        ],
        points: [
          '{{#if test}}- The test: {{test}}{{else}}- Side by side on one task{{/if}}',
          '  > Both on screen together',
          '  = The number that differs most',
        ],
      },
      {
        title: 'My answer',
        share: 18,
        say: [
          'For {{need}}, I would choose {{pick}}.',
          'If your case is different, go back to the question: what do you do most?',
          '{{cta}}',
        ],
        points: ['- For {{need}}', '  = {{pick}}', '- What do you do most?', '- {{cta}}'],
      },
    ],
  },
];
