import type { ScriptTemplate } from './types';

export const SHOW_TEMPLATES: readonly ScriptTemplate[] = [
  {
    id: 'demo',
    group: 'show',
    title: 'Product demo',
    about: 'One person, one problem, and your product solving it',
    length: 180,
    fields: {
      audience: { label: 'Who it is for', placeholder: 'owners of small shops', remember: true },
      topic: { label: 'Product', placeholder: 'Shelf, a stock app for small shops' },
      problem: {
        label: 'The problem it solves',
        placeholder: 'counting stock by hand on Friday night',
      },
      firstWin: {
        label: 'The first thing to show',
        placeholder: 'scan a box and see the count change',
      },
      secondWin: {
        label: 'The second thing to show',
        placeholder: 'an alert before something runs out',
      },
      thirdWin: {
        label: 'A third, if there is time',
        placeholder: 'an order sent to the supplier',
        optional: true,
      },
      start: { label: 'How to start', placeholder: 'the free plan, no card needed' },
    },
    hooks: [
      'If you still spend time on {{problem}}, watch this.',
      'This is {{problem}}, and this is the same job in {{length}}.',
    ],
    parts: [
      {
        title: 'The problem',
        share: 16,
        say: [
          '{{hook}}',
          'This is for {{audience}}.',
          '[SCREEN DEMO: Show the old way for five seconds]',
        ],
        points: ['- {{hook}}', '- For {{audience}}', '  > The old way, five seconds'],
      },
      {
        title: 'The first win',
        share: 32,
        say: [
          'Here is {{topic}}.',
          'Watch: {{firstWin}}.',
          '[SCREEN DEMO: One action, start to finish, no cuts]',
        ],
        points: ['- {{topic}}', '- {{firstWin | capitalize}}', '  > One action, no cuts'],
      },
      {
        title: 'What else it does',
        share: 26,
        say: ['It also handles this: {{secondWin}}.', '[SCREEN DEMO: Use data that looks real]'],
        points: ['- {{secondWin | capitalize}}', '  > Data that looks real'],
      },
      {
        title: 'One more thing',
        share: 14,
        from: 150,
        say: [
          '{{#if thirdWin}}And when you need it: {{thirdWin}}.{{else}}That is most of what you will use every day.{{/if}}',
        ],
        points: [
          '{{#if thirdWin}}- {{thirdWin | capitalize}}{{else}}- That is most of the day-to-day{{/if}}',
        ],
      },
      {
        title: 'How to start',
        share: 12,
        say: ['To try it, start with {{start}}.', '{{cta}}'],
        points: ['- Start with {{start}}', '- {{cta}}'],
      },
    ],
  },
  {
    id: 'live-coding',
    group: 'show',
    title: 'Live coding',
    about: 'Build it on camera and keep the thinking in',
    length: 1200,
    fields: {
      topic: { label: 'What you are building', placeholder: 'a tiny search engine' },
      tools: {
        label: 'What you are using',
        placeholder: 'plain TypeScript and no libraries',
        remember: true,
      },
      done: { label: 'When you will stop', placeholder: 'it finds a word in 10,000 pages' },
      firstPiece: { label: 'The first piece that runs', placeholder: 'split a page into words' },
      hardPart: { label: 'The hard part', placeholder: 'ranking the results' },
      later: { label: 'What you will leave out', placeholder: 'spelling mistakes', optional: true },
    },
    hooks: [
      'Can I build {{topic}} with {{tools}}? Let’s find out.',
      'I am going to build {{topic}} from an empty folder, and you will see every wrong turn.',
    ],
    parts: [
      {
        title: 'The plan',
        share: 8,
        say: [
          '{{hook}}',
          'I am using {{tools}}.',
          'I stop when {{done}}.',
          '{{#if later}}I am leaving out {{later}} on purpose.{{/if}}',
        ],
        points: [
          '- {{hook}}',
          '- Using {{tools}}',
          '  = Done when {{done}}',
          '{{#if later}}  - Left out: {{later}}{{/if}}',
        ],
      },
      {
        title: 'The first thing that runs',
        share: 24,
        say: [
          'I want something running in the first few minutes, so I start with this: {{firstPiece}}.',
          '[CODE: Smallest version that prints something]',
          'It is not much, but it runs. Now every change has something to compare with.',
        ],
        points: [
          '- First: {{firstPiece}}',
          '  > The smallest version that prints',
          '- Now every change can be checked',
        ],
      },
      {
        title: 'The hard part',
        share: 34,
        say: [
          'Now the part I expect trouble with: {{hardPart}}.',
          '[ON CAMERA: Say what you will try before you type it]',
          '[CODE: First try, even if it is wrong]',
          'If this is wrong, I want to see how it is wrong.',
        ],
        points: [
          '- The hard part: {{hardPart}}',
          '  ~ Say what you will try first',
          '  > First try, even if wrong',
          '- How is it wrong?',
        ],
      },
      {
        title: 'Clean it up',
        share: 16,
        from: 600,
        say: [
          'It works, so now I can make it readable.',
          '[CODE: Rename, delete, split]',
          'I change one thing at a time and run it after each one.',
        ],
        points: ['- Make it readable', '  > Rename, delete, split', '  - One change, one run'],
      },
      {
        title: 'Does it do what I said?',
        share: 12,
        say: [
          'I said I would stop when {{done}}.',
          '[SCREEN DEMO: Run the final check]',
          'Let’s see.',
        ],
        points: ['- Goal: {{done}}', '  > Run the final check'],
      },
      {
        title: 'What I would do next',
        share: 6,
        say: [
          'With another hour, I would work on {{#if later}}{{later}}{{else}}the part that felt slow{{/if}}.',
          '{{cta}}',
        ],
        points: [
          '- Next: {{#if later}}{{later}}{{else}}the part that felt slow{{/if}}',
          '- {{cta}}',
        ],
      },
    ],
  },
  {
    id: 'bug-fix',
    group: 'show',
    title: 'Bug fix',
    about: 'What people saw, how you found it and how it stays fixed',
    length: 360,
    fields: {
      topic: { label: 'What people saw', placeholder: 'the cart emptied itself after sign-in' },
      impact: { label: 'Who it affected', placeholder: 'everyone who signed in at checkout' },
      firstGuess: {
        label: 'What you thought it was',
        placeholder: 'an expired cookie',
        optional: true,
      },
      clue: { label: 'The clue that helped', placeholder: 'it only happened with two tabs open' },
      cause: {
        label: 'The real cause',
        placeholder: 'the second tab saved an empty cart over the full one',
      },
      fix: { label: 'The fix', placeholder: 'compare versions before saving' },
      proof: {
        label: 'How it stays fixed',
        placeholder: 'a test that signs in with two tabs open',
      },
    },
    hooks: [
      'It affected {{impact}}, and the cause was a surprise.',
      '{{topic | capitalize}}. The cause was not where I looked first.',
    ],
    parts: [
      {
        title: 'What people saw',
        share: 18,
        say: ['{{hook}}', 'It affected {{impact}}.', '[SCREEN DEMO: Make it happen on camera]'],
        points: ['- {{hook}}', '- It affected {{impact}}', '  > Make it happen on camera'],
      },
      {
        title: 'Finding it',
        share: 30,
        say: [
          '{{#if firstGuess}}My first guess was {{firstGuess}}. It was wrong.{{else}}I started by making it happen every time.{{/if}}',
          'What helped was this: {{clue}}.',
          '[SCREEN DEMO: Show the log or the step that gave it away]',
        ],
        points: [
          '{{#if firstGuess}}- First guess: {{firstGuess}}{{else}}- Made it happen every time{{/if}}',
          '- The clue: {{clue}}',
          '  > The log or step that gave it away',
        ],
      },
      {
        title: 'The cause',
        share: 20,
        say: ['KEY IDEA: The real cause: {{cause}}.', '[CODE: Show only the lines that matter]'],
        points: ['- Cause: {{cause}}', '  > Only the lines that matter'],
      },
      {
        title: 'The fix',
        share: 20,
        say: [
          'The fix is to {{fix}}.',
          '[SCREEN DEMO: The same steps, now working]',
          'It stays fixed because of {{proof}}.',
        ],
        points: ['- Fix: {{fix}}', '  > The same steps, now working', '  = Stays fixed: {{proof}}'],
      },
      {
        title: 'What to take from it',
        share: 12,
        say: [
          'Next time something like this happens, look for the clue before you look for the fix.',
          '{{cta}}',
        ],
        points: [
          '- Clue first, fix second',
          '  ~ What you will check sooner next time',
          '- {{cta}}',
        ],
      },
    ],
  },
  {
    id: 'before-after',
    group: 'show',
    title: 'Before and after',
    about: 'One change, shown side by side',
    length: 120,
    fields: {
      topic: { label: 'What you improved', placeholder: 'the sign-up page' },
      before: { label: 'How it was', placeholder: 'nine fields and no hint about errors' },
      after: { label: 'How it is now', placeholder: 'three fields with help as you type' },
      change: {
        label: 'The one change that mattered most',
        placeholder: 'asking for the address later',
      },
      number: {
        label: 'A number you measured',
        placeholder: '34% more people finish',
        optional: true,
        help: 'Only if you measured it',
      },
    },
    hooks: [
      'What changes when you fix one thing? Here is {{topic}}, before and after.',
      'Here is {{topic}} before. Watch what one change does.',
    ],
    parts: [
      {
        title: 'Before',
        share: 28,
        say: [
          '{{hook}}',
          'Before, it had {{before}}.',
          '[SCREEN DEMO: Use the old one as a visitor would]',
        ],
        points: ['- {{hook}}', '- Before: {{before}}', '  > Use it as a visitor would'],
      },
      {
        title: 'The change',
        share: 26,
        say: [
          'The change that mattered most was {{change}}.',
          '[SCREEN DEMO: Both versions side by side]',
        ],
        points: ['- The change: {{change}}', '  > Side by side'],
      },
      {
        title: 'After',
        share: 30,
        say: [
          'Now it has {{after}}.',
          '{{#if number}}The result: {{number}}.{{else}}Try both and you will feel the difference.{{/if}}',
        ],
        points: [
          '- After: {{after}}',
          '{{#if number}}  = {{number}}{{else}}  - Let them feel the difference{{/if}}',
        ],
      },
      {
        title: 'Try it on yours',
        share: 16,
        say: [
          'Look at your own version and ask what you could ask for later, or not at all.',
          '{{cta}}',
        ],
        points: ['- What could you ask for later?', '- {{cta}}'],
      },
    ],
  },
  {
    id: 'release-notes',
    group: 'show',
    title: 'Release notes',
    about: 'What is new, what changed and how to get it',
    length: 180,
    fields: {
      topic: { label: 'Product and version', placeholder: 'Shelf 2.4' },
      headline: { label: 'The biggest change', placeholder: 'you can count stock with the camera' },
      second: { label: 'Another change', placeholder: 'search finds items by color' },
      third: { label: 'One more', placeholder: 'reports open twice as fast', optional: true },
      breaking: {
        label: 'Something people must do or know',
        placeholder: 'the old import file no longer works',
        optional: true,
      },
      get: { label: 'How to get it', placeholder: 'update from the app store today' },
    },
    hooks: ['New in {{topic}}: {{headline}}.', '{{topic}} is out. Here is what changes for you.'],
    parts: [
      {
        title: 'The big one',
        share: 38,
        say: [
          '{{hook}}',
          'The biggest change: {{headline}}.',
          '[SCREEN DEMO: Use it once, start to finish]',
        ],
        points: ['- {{hook}}', '- {{headline | capitalize}}', '  > Once, start to finish'],
      },
      {
        title: 'Also new',
        share: 28,
        say: [
          'Also new: {{second}}.',
          '{{#if third}}And {{third}}.{{/if}}',
          '[SCREEN DEMO: A few seconds for each]',
        ],
        points: [
          '- {{second | capitalize}}',
          '{{#if third}}- {{third | capitalize}}{{/if}}',
          '  > A few seconds for each',
        ],
      },
      {
        title: 'Before you update',
        share: 18,
        say: [
          '{{#if breaking}}WATCH OUT: One thing to know first: {{breaking}}.{{else}}Nothing you already use changes.{{/if}}',
        ],
        points: [
          '{{#if breaking}}- Know first: {{breaking}}{{else}}- Nothing you use changes{{/if}}',
        ],
      },
      {
        title: 'How to get it',
        share: 16,
        say: ['To get it, {{get}}.', 'Thank you to everyone who reported a problem.', '{{cta}}'],
        points: ['- {{get | capitalize}}', '- Thank the people who reported problems', '- {{cta}}'],
      },
    ],
  },
  {
    id: 'project-tour',
    group: 'show',
    title: 'Project tour',
    about: 'Show how something you made is put together',
    length: 420,
    fields: {
      topic: { label: 'Project', placeholder: 'my recipe app' },
      purpose: {
        label: 'What it is for',
        placeholder: 'planning a week of meals from what is in the fridge',
      },
      flow: { label: 'One thing to follow from start to finish', placeholder: 'adding a recipe' },
      proud: {
        label: 'The part you like most',
        placeholder: 'how it groups the shopping list',
        optional: true,
      },
      change: {
        label: 'What you would do differently',
        placeholder: 'save everything on the phone first',
      },
    },
    hooks: [
      'I made {{topic}} for {{purpose}}. Let me show you how it is put together.',
      'This is {{topic}}, from the first screen to the last file.',
    ],
    parts: [
      {
        title: 'What it is',
        share: 16,
        say: ['{{hook}}', 'It is for {{purpose}}.', '[SCREEN DEMO: Use it as a new visitor]'],
        points: ['- {{hook}}', '- For {{purpose}}', '  > Use it as a new visitor'],
      },
      {
        title: 'The map',
        share: 18,
        say: [
          'Three folders matter. The rest you can ignore today.',
          '[SCREEN DEMO: Point at each folder and say one sentence]',
        ],
        points: ['- Three folders matter', '  > One sentence for each'],
      },
      {
        title: 'Follow one thing',
        share: 34,
        say: [
          'The best way to read a project is to follow one thing through it. Let’s follow this: {{flow}}.',
          '[CODE: From the click to the saved data and back]',
        ],
        points: ['- Follow: {{flow}}', '  > From the click to the data and back'],
      },
      {
        title: 'The part I like',
        share: 14,
        from: 300,
        say: [
          '{{#if proud}}This is the part I like most: {{proud}}.{{else}}Every project has one part worth stealing. This is mine.{{/if}}',
        ],
        points: [
          '{{#if proud}}- Like most: {{proud}}{{else}}- The part worth stealing{{/if}}',
          '  ~ How it came about',
        ],
      },
      {
        title: 'What I would change',
        share: 18,
        say: ['If I started again, I would {{change}}.', '{{cta}}'],
        points: ['- Again, I would {{change}}', '- {{cta}}'],
      },
    ],
  },
];
