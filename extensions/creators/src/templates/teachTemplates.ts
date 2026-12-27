import type { ScriptTemplate } from './types';

export const TEACH_TEMPLATES: readonly ScriptTemplate[] = [
  {
    id: 'tutorial',
    group: 'teach',
    title: 'Step-by-step tutorial',
    about: 'They follow along and end with something that works',
    length: 480,
    fields: {
      topic: { label: 'What they will learn', placeholder: 'loading a page from a real database' },
      result: {
        label: 'What they will have at the end',
        placeholder: 'a page that loads from a real database',
      },
      needs: {
        label: 'What they need first',
        placeholder: 'Node 24 and a free database',
        optional: true,
      },
      stepOne: { label: 'First step', placeholder: 'create the project' },
      stepTwo: { label: 'Second step', placeholder: 'connect the database' },
      stepThree: { label: 'Third step', placeholder: 'show the first record' },
      mistake: {
        label: 'The mistake people make',
        placeholder: 'the connection string is missing its password',
        optional: true,
      },
      check: { label: 'How they know it worked', placeholder: 'the page shows one row' },
    },
    parts: [
      {
        title: 'What you will build',
        share: 8,
        say: [
          '{{hook}}',
          'By the end, you will have {{result}}.',
          '[SCREEN DEMO: Show the finished result for five seconds]',
        ],
        points: ['- {{hook}}', '  > Show the finished result', '- At the end: {{result}}'],
      },
      {
        title: 'Before you start',
        share: 8,
        say: [
          'This is for {{audience}}.',
          '{{#if needs}}You need {{needs}}. Pause here if you still have to set that up.{{else}}You do not need to install anything first.{{/if}}',
        ],
        points: [
          '- For {{audience}}',
          '{{#if needs}}- You need {{needs}}{{else}}- Nothing to install{{/if}}',
        ],
      },
      {
        title: '{{stepOne | capitalize}}',
        share: 24,
        say: [
          'First, {{stepOne}}.',
          '[SCREEN DEMO: Do it slowly, then pause on the result]',
          'Before we go on, check that yours looks the same as mine.',
        ],
        points: [
          '- First: {{stepOne}}',
          '  > Do it slowly, pause on the result',
          '  - Say why, not only what',
          '- Check yours looks the same',
        ],
      },
      {
        title: '{{stepTwo | capitalize}}',
        share: 24,
        say: [
          'Next, {{stepTwo}}.',
          '[SCREEN DEMO: Zoom in on the line that matters]',
          'This is the step that makes the rest work.',
        ],
        points: [
          '- Next: {{stepTwo}}',
          '  > Zoom in on the line that matters',
          '  - What would break without it',
        ],
      },
      {
        title: '{{stepThree | capitalize}}',
        share: 20,
        say: [
          'Last, {{stepThree}}.',
          '[SCREEN DEMO: Run it]',
          'You know it worked when {{check}}.',
        ],
        points: ['- Last: {{stepThree}}', '  > Run it', '  = It worked when {{check}}'],
      },
      {
        title: 'If it does not work',
        share: 9,
        from: 180,
        say: [
          '{{#if mistake}}WATCH OUT: If yours fails, it is usually because {{mistake}}.{{else}}WATCH OUT: If yours fails, go back one step and compare it with mine line by line.{{/if}}',
        ],
        points: [
          '- If yours fails',
          '{{#if mistake}}  - Usually {{mistake}}{{else}}  - Go back one step and compare{{/if}}',
          '  ~ A time it caught you',
        ],
      },
      {
        title: 'What to do next',
        share: 7,
        say: [
          'You now have {{result}}.',
          'Change one thing in it today, so that it becomes yours.',
          '{{cta}}',
        ],
        points: ['- You have {{result}}', '- Change one thing today', '- {{cta}}'],
      },
    ],
  },
  {
    id: 'lesson',
    group: 'teach',
    title: 'Course lesson',
    about: 'One idea, one example and one exercise, inside a series',
    length: 600,
    fields: {
      topic: { label: 'Topic of the lesson', placeholder: 'lists and sets' },
      previous: {
        label: 'What the last lesson covered',
        placeholder: 'how a list stores its items',
        optional: true,
      },
      goal: { label: 'What they can do after it', placeholder: 'choose between a list and a set' },
      idea: {
        label: 'The main idea in one sentence',
        placeholder: 'a set answers “have I seen this?” without looking through everything',
        long: true,
      },
      example: {
        label: 'The example you work through',
        placeholder: 'find the first repeated word in a book',
      },
      exercise: {
        label: 'The exercise you leave them with',
        placeholder: 'find two friends with the same birthday',
      },
      nextLesson: {
        label: 'What the next lesson covers',
        placeholder: 'counting with a dictionary',
        optional: true,
      },
    },
    hooks: ['After this lesson, you can {{goal}}.'],
    parts: [
      {
        title: 'Where we are',
        share: 8,
        say: [
          '{{#if previous}}Last time we covered {{previous}}.{{else}}Welcome. You can start the course here.{{/if}}',
          'Today is about {{topic}}. After it, you can {{goal}}.',
        ],
        points: [
          '{{#if previous}}- Last time: {{previous}}{{else}}- You can start here{{/if}}',
          '- Today: {{topic}}',
          '  = After it, you can {{goal}}',
        ],
      },
      {
        title: 'The idea',
        share: 24,
        say: [
          '{{hook}}',
          'KEY IDEA: {{idea | capitalize}}',
          '[ON CAMERA: Say it once more in your own words]',
          'If you remember one sentence from this lesson, make it that one.',
        ],
        points: ['- {{hook}}', '- {{idea | capitalize}}', '  ~ The same idea in your own words'],
      },
      {
        title: 'A worked example',
        share: 38,
        say: [
          'Let’s try it: {{example}}.',
          '[SCREEN DEMO: Work through it from an empty page]',
          'Before I do the next step, stop the video and guess what it is.',
          '[ACTION: Wait three seconds]',
          'Here is what I did, and why.',
        ],
        points: [
          '- Example: {{example}}',
          '  > Start from an empty page',
          '- Ask them to guess the next step',
          '  > Wait three seconds',
          '- What I did, and why',
        ],
      },
      {
        title: 'Where it goes wrong',
        share: 12,
        from: 300,
        say: [
          'There is one case where this does not work the way you expect.',
          '[SCREEN DEMO: Show the case that fails]',
          'When you see it, go back to the main idea and ask which part no longer holds.',
        ],
        points: [
          '- One case where it does not work',
          '  > Show it fail',
          '  - Which part of the idea no longer holds?',
        ],
      },
      {
        title: 'Your turn',
        share: 12,
        say: [
          'Now you: {{exercise}}.',
          'Try it before you look anything up. Ten minutes of being stuck teaches more than another video.',
        ],
        points: ['- Exercise: {{exercise}}', '  = Try for ten minutes first'],
      },
      {
        title: 'Next',
        share: 6,
        say: [
          'You can now {{goal}}.',
          '{{#if nextLesson}}Next time: {{nextLesson}}.{{/if}}',
          '{{cta}}',
        ],
        points: [
          '- You can now {{goal}}',
          '{{#if nextLesson}}- Next time: {{nextLesson}}{{/if}}',
          '- {{cta}}',
        ],
      },
    ],
  },
  {
    id: 'problem',
    group: 'teach',
    title: 'Problem walk-through',
    about: 'A coding problem from the question to the tested answer',
    length: 600,
    fields: {
      topic: { label: 'The problem', placeholder: 'two numbers that add up to a target' },
      example: {
        label: 'A small example',
        placeholder: 'in 2, 7, 11 and 15, the target 9 needs 2 and 7',
      },
      slowWay: { label: 'The first idea people have', placeholder: 'try every pair' },
      slowCost: { label: 'What that costs', placeholder: 'O(n²) time' },
      insight: {
        label: 'The idea that makes it fast',
        placeholder: 'ask whether the other half was already seen',
        long: true,
      },
      fastCost: { label: 'What the better way costs', placeholder: 'O(n) time and O(n) space' },
      edge: {
        label: 'The case that breaks a careless answer',
        placeholder: 'the same number used twice',
        optional: true,
      },
    },
    hooks: [
      'The first answer to this problem is easy to write and too slow to use.',
      'This problem is about {{topic}}. It really asks one question.',
    ],
    parts: [
      {
        title: 'The problem',
        share: 12,
        say: [
          '{{hook}}',
          'We need {{topic}}.',
          'Take a small example: {{example}}.',
          '[SCREEN DEMO: Write the example by hand]',
        ],
        points: [
          '- {{hook}}',
          '- We need {{topic}}',
          '  = {{example}}',
          '  > Write the example by hand',
        ],
      },
      {
        title: 'The first idea',
        share: 16,
        say: [
          'The first idea is to {{slowWay}}.',
          'It works, and it is worth saying out loud in an interview.',
          'COMPLEXITY: {{slowCost}}',
          'For a long input, that is too slow.',
        ],
        points: [
          '- First idea: {{slowWay}}',
          '  = {{slowCost}}',
          '  - Correct, but too slow for a long input',
        ],
      },
      {
        title: 'The idea that makes it fast',
        share: 22,
        say: [
          'Look at what we keep repeating.',
          'KEY IDEA: {{insight | capitalize}}',
          '[SCREEN DEMO: Walk through the example with the new idea]',
        ],
        points: [
          '- What do we keep repeating?',
          '- {{insight | capitalize}}',
          '  > Walk through the example again',
        ],
      },
      {
        title: 'The code',
        share: 30,
        say: [
          'Now the code. I will name things for what they mean.',
          '[CODE: Write the solution from the top]',
          'Read it back once. Each line should match a step from the example.',
        ],
        points: [
          '- The code',
          '  > Write it from the top',
          '  - Names say what things mean',
          '- Read it back against the example',
        ],
      },
      {
        title: 'Test it',
        share: 12,
        say: [
          'Run the example first.',
          '{{#if edge}}WATCH OUT: Then try {{edge}}. That is where a careless answer breaks.{{else}}WATCH OUT: Then try an empty input and an input with one item.{{/if}}',
          'COMPLEXITY: {{fastCost}}',
        ],
        points: [
          '- Run the example',
          '{{#if edge}}- Then {{edge}}{{else}}- Then an empty input, and one item{{/if}}',
          '  = {{fastCost}}',
        ],
      },
      {
        title: 'What to remember',
        share: 8,
        say: [
          'When you see a problem like this, ask what you are repeating, and whether you can remember it instead.',
          '{{cta}}',
        ],
        points: ['- Ask what you are repeating', '- Can you remember it instead?', '- {{cta}}'],
      },
    ],
  },
  {
    id: 'system-design',
    group: 'teach',
    title: 'System design',
    about: 'From what it must do to where it breaks first',
    length: 900,
    fields: {
      topic: { label: 'The system', placeholder: 'a service that shortens links' },
      mustDo: {
        label: 'The one thing it must do',
        placeholder: 'turn a short link into the full one, fast',
      },
      scale: {
        label: 'How big it gets',
        placeholder: '100 million reads a day and 1 million writes',
      },
      parts: { label: 'The main parts', placeholder: 'an API and a key-value store' },
      store: {
        label: 'What it stores',
        placeholder: 'the short code, the full link and the day it was made',
      },
      breaks: { label: 'What breaks first', placeholder: 'the store, when one link goes viral' },
      fix: { label: 'How you fix that', placeholder: 'a cache in front of the store' },
      tradeoff: {
        label: 'What you gave up',
        placeholder: 'an edited link can stay old for a minute',
      },
    },
    hooks: [
      'Anyone can draw the boxes. The hard part of {{topic}} is what breaks first.',
      'Let’s design {{topic}}, and then break it on purpose.',
    ],
    parts: [
      {
        title: 'What it must do',
        share: 12,
        say: [
          '{{hook}}',
          'We are designing {{topic}}.',
          'It must {{mustDo}}. Everything else can wait.',
        ],
        points: [
          '- {{hook}}',
          '- Designing {{topic}}',
          '  = It must {{mustDo}}',
          '  - Leave the rest out, and say so',
        ],
      },
      {
        title: 'How big it gets',
        share: 12,
        say: [
          'Before any boxes, the numbers.',
          'We expect {{scale}}.',
          'That tells us which side to make fast.',
        ],
        points: ['- Numbers before boxes', '  = {{scale}}', '- Which side has to be fast?'],
      },
      {
        title: 'The simplest version',
        share: 22,
        say: [
          'Start with {{parts}}.',
          '[SCREEN DEMO: Draw each box as you name it]',
          'Follow one request all the way through before you add anything.',
        ],
        points: [
          '- Start with {{parts}}',
          '  > Draw each box as you name it',
          '- Follow one request all the way',
        ],
      },
      {
        title: 'The data',
        share: 16,
        say: [
          'What we store decides the rest: {{store}}.',
          'Ask how it is read, not only how it is written.',
        ],
        points: ['- {{store | capitalize}}', '  - How is it read?', '  - How is it written?'],
      },
      {
        title: 'What breaks first',
        share: 20,
        say: [
          'Now make it ten times bigger.',
          'WATCH OUT: The first thing to break is {{breaks}}.',
          'We fix that with {{fix}}.',
          '[SCREEN DEMO: Add the fix to the drawing]',
        ],
        points: [
          '- Make it ten times bigger',
          '- First to break: {{breaks}}',
          '  - The fix: {{fix}}',
          '  > Add it to the drawing',
        ],
      },
      {
        title: 'What we gave up',
        share: 10,
        from: 480,
        say: [
          'Every fix costs something. Here, {{tradeoff}}.',
          '[ON CAMERA: Say it before anyone asks]',
          'I think that is worth it. If your case is different, this is the part to change.',
        ],
        points: ['- The cost: {{tradeoff}}', '  - Say it before someone asks'],
      },
      {
        title: 'The whole picture',
        share: 8,
        say: ['So: {{parts}}, with {{fix}} for the day it grows.', '{{cta}}'],
        points: ['- {{parts | capitalize}}', '- Plus {{fix}}', '- {{cta}}'],
      },
    ],
  },
];
