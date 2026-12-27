import type { ScriptTemplate } from './types';

export const SHORT_TEMPLATES: readonly ScriptTemplate[] = [
  {
    id: 'short-tip',
    group: 'short',
    title: 'Short: one tip',
    about: 'A vertical clip that shows one thing and stops',
    length: 45,
    fields: {
      topic: { label: 'The tip', placeholder: 'press the up arrow to edit your last message' },
      instead: { label: 'What people do instead', placeholder: 'delete it and type it again' },
      why: { label: 'Why it is better', placeholder: 'it keeps your place in the conversation' },
    },
    hooks: ['Stop doing this: {{instead}}.', 'You can do this in one step: {{topic}}.'],
    parts: [
      {
        title: 'Hook',
        share: 22,
        say: ['{{hook}}', '[SCREEN DEMO: The old way, already moving in the first second]'],
        points: ['- {{hook}}', '  > The old way, moving from the first second'],
      },
      {
        title: 'Show it',
        share: 48,
        say: [
          'Do this: {{topic}}.',
          '[SCREEN DEMO: Close up, once at normal speed and once slowly]',
        ],
        points: ['- {{topic | capitalize}}', '  > Close up: once normal, once slow'],
      },
      {
        title: 'Why, and stop',
        share: 30,
        say: ['It works because {{why}}.', '{{cta}}'],
        points: ['- Because {{why}}', '- {{cta}}'],
      },
    ],
  },
  {
    id: 'short-myth',
    group: 'short',
    title: 'Short: myth and fact',
    about: 'Say what people believe, then show that it is wrong',
    length: 45,
    fields: {
      topic: { label: 'What people believe', placeholder: 'closing apps saves battery' },
      fact: { label: 'What is true', placeholder: 'the phone uses more power to open them again' },
      proof: {
        label: 'How you can show it',
        placeholder: 'the battery screen after one hour of each',
      },
      instead: { label: 'What to do instead', placeholder: 'lower the brightness' },
    },
    hooks: [
      'Do you still believe this? {{topic | capitalize}}.',
      'You have probably heard this: {{topic}}.',
    ],
    parts: [
      {
        title: 'The myth',
        share: 22,
        say: ['{{hook}}', 'It is not true.'],
        points: ['- {{hook}}', '- It is not true', '  > The myth as text on screen'],
      },
      {
        title: 'The fact',
        share: 46,
        say: ['In fact, {{fact}}.', '[SCREEN DEMO: Show {{proof}}]'],
        points: ['  = {{fact | capitalize}}', '  > Show {{proof}}'],
      },
      {
        title: 'Do this instead',
        share: 32,
        say: ['So do this instead: {{instead}}.', '{{cta}}'],
        points: ['- Instead: {{instead}}', '- {{cta}}'],
      },
    ],
  },
  {
    id: 'short-steps',
    group: 'short',
    title: 'Short: three steps',
    about: 'A vertical how-to with one step on screen at a time',
    length: 60,
    fields: {
      topic: { label: 'What they will do', placeholder: 'find a file you lost' },
      stepOne: { label: 'First step', placeholder: 'open search' },
      stepTwo: { label: 'Second step', placeholder: 'type one word you remember from inside it' },
      stepThree: { label: 'Third step', placeholder: 'sort by date' },
      extra: {
        label: 'A detail most people miss',
        placeholder: 'it searches inside photos too',
        optional: true,
      },
    },
    hooks: [
      'How to {{topic}} in {{length}}.',
      'Three steps to {{topic}}. The second one is the one people skip.',
    ],
    parts: [
      {
        title: 'Hook',
        share: 18,
        say: ['{{hook}}', '[SCREEN DEMO: Show the result first]'],
        points: ['- {{hook}}', '  > The result first'],
      },
      {
        title: 'Three steps',
        share: 58,
        say: [
          'One: {{stepOne}}.',
          '[SCREEN DEMO: Number on screen]',
          'Two: {{stepTwo}}.',
          '[SCREEN DEMO: Number on screen]',
          'Three: {{stepThree}}.',
        ],
        points: [
          '- One: {{stepOne}}',
          '- Two: {{stepTwo}}',
          '- Three: {{stepThree}}',
          '  > A number on screen for each',
        ],
      },
      {
        title: 'Save it',
        share: 24,
        say: ['{{#if extra}}And one more thing: {{extra}}.{{/if}}', '{{cta}}'],
        points: ['{{#if extra}}- {{extra | capitalize}}{{/if}}', '- {{cta}}'],
      },
    ],
  },
];
