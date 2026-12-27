import type { ScriptTemplate } from './types';

export const TALK_TEMPLATES: readonly ScriptTemplate[] = [
  {
    id: 'opinion',
    group: 'talk',
    title: 'Talking-head opinion',
    about: 'One claim, your reasons, and the best case against it',
    length: 300,
    fields: {
      topic: {
        label: 'What you believe',
        placeholder: 'small teams should write less code and delete more',
      },
      commonView: {
        label: 'What most people say',
        placeholder: 'more features bring more customers',
      },
      reasonOne: { label: 'Your first reason', placeholder: 'every feature needs care for years' },
      reasonTwo: {
        label: 'Your second reason',
        placeholder: 'people use a few features and ignore the rest',
      },
      against: {
        label: 'The best case against you',
        placeholder: 'some markets buy from a long list of features',
      },
      ask: {
        label: 'What you want them to try',
        placeholder: 'delete one feature nobody opened this year',
      },
    },
    hooks: [
      'Most people say that {{commonView}}. I think the opposite.',
      'I think {{topic}}. Here is why, and here is where I could be wrong.',
    ],
    parts: [
      {
        title: 'The claim',
        share: 18,
        say: ['{{hook}}', 'I believe that {{topic}}.', '[ON CAMERA: Stop for a second here]'],
        points: ['- {{hook}}', '  = I believe that {{topic}}', '  > Stop for a second'],
      },
      {
        title: 'What most people say',
        share: 14,
        say: [
          'The usual view is that {{commonView}}.',
          'I understand why. It is often true, up to a point.',
        ],
        points: ['- Usual view: {{commonView}}', '  - Often true, up to a point'],
      },
      {
        title: 'Why I disagree',
        share: 34,
        say: [
          'First, {{reasonOne}}.',
          '[ON CAMERA: Tell the story behind it]',
          'Second, {{reasonTwo}}.',
        ],
        points: ['- First: {{reasonOne}}', '  ~ The story behind it', '- Second: {{reasonTwo}}'],
      },
      {
        title: 'Where I could be wrong',
        share: 18,
        say: [
          'The best argument against me is that {{against}}.',
          'If that is your case, do not take my advice.',
        ],
        points: ['- Against me: {{against}}', '  - If that is you, ignore this'],
      },
      {
        title: 'Try this',
        share: 16,
        say: ['This week, {{ask}}. Then tell me what happened.', '{{cta}}'],
        points: ['- This week: {{ask}}', '- {{cta}}'],
      },
    ],
  },
  {
    id: 'interview',
    group: 'talk',
    title: 'Interview',
    about: 'Questions in an order that gets stories, not slogans',
    length: 1800,
    fields: {
      guest: { label: 'Guest', placeholder: 'Mona Farid' },
      guestWork: { label: 'What they do', placeholder: 'she runs the data team at a hospital' },
      topic: { label: 'What you will talk about', placeholder: 'moving from nursing to software' },
      questionOne: {
        label: 'A question only they can answer',
        placeholder: 'What did your first week in software look like?',
        long: true,
      },
      questionTwo: {
        label: 'A question about something hard',
        placeholder: 'When did you nearly go back?',
        long: true,
      },
      hotTake: {
        label: 'Something to push back on',
        placeholder: 'you once said that courses are a waste of time',
        optional: true,
      },
      find: {
        label: 'Where to find them',
        placeholder: 'her newsletter, linked below',
        optional: true,
      },
    },
    name: '{{guest}} on {{topic}}',
    hooks: [
      '{{guestWork | capitalize}}. Today we are talking about {{topic}}.',
      'My guest today is {{guest}}, and we are talking about {{topic}}.',
    ],
    parts: [
      {
        title: 'Welcome',
        share: 6,
        say: [
          '{{hook}}',
          'For anyone new to {{guest | first}}: {{guestWork}}.',
          '{{guest | first}}, thank you for being here.',
        ],
        points: [
          '- {{hook}}',
          '  = {{guest}}: {{guestWork}}',
          '- Thank {{guest | first}} for coming',
        ],
      },
      {
        title: 'Start easy',
        share: 16,
        say: [
          'Let’s start at the beginning.',
          '{{questionOne}}',
          '[ACTION: Listen for a name or a place, and ask about it]',
        ],
        points: [
          '- {{questionOne}}',
          '  > Listen for a name or a place, ask about it',
          '  - What happened next?',
        ],
      },
      {
        title: 'The work itself',
        share: 24,
        say: [
          'Walk me through a normal day.',
          'What do people outside get wrong about it?',
          '[SCREEN DEMO: Show their work, if they brought any]',
        ],
        points: [
          '- Walk me through a normal day',
          '- What do people outside get wrong?',
          '  > Show their work',
        ],
      },
      {
        title: 'The hard part',
        share: 24,
        say: [
          '{{questionTwo}}',
          'What did you try first?',
          'What would you tell someone in that spot today?',
        ],
        points: [
          '- {{questionTwo}}',
          '  - What did you try first?',
          '  - Advice for someone in that spot?',
          '  > Stay quiet for three seconds after the answer',
        ],
      },
      {
        title: 'Push back',
        share: 14,
        from: 900,
        say: [
          '{{#if hotTake}}I want to push on one thing: {{hotTake}}. Do you still think so?{{else}}What is something you believed a year ago that you no longer do?{{/if}}',
        ],
        points: [
          '{{#if hotTake}}- Push on this: {{hotTake}}{{else}}- What did you change your mind about?{{/if}}',
          '  - Still true today?',
        ],
      },
      {
        title: 'Quick questions',
        share: 10,
        from: 900,
        say: [
          'A few quick ones.',
          'One tool you would not give up?',
          'One thing you wish you had learned sooner?',
          'Who should I talk to next?',
        ],
        points: [
          '- One tool you would not give up?',
          '- One thing to learn sooner?',
          '- Who should I talk to next?',
        ],
      },
      {
        title: 'Goodbye',
        share: 6,
        say: [
          '{{guest | first}}, thank you.',
          '{{#if find}}You can find more from {{guest | first}} here: {{find}}.{{/if}}',
          '{{cta}}',
        ],
        points: [
          '- Thank {{guest | first}}',
          '{{#if find}}  = Find more: {{find}}{{/if}}',
          '- {{cta}}',
        ],
      },
    ],
  },
  {
    id: 'channel-intro',
    group: 'talk',
    title: 'Channel introduction',
    about: 'Who you are, who it is for and what to watch first',
    length: 90,
    fields: {
      audience: {
        label: 'Who it is for',
        placeholder: 'over thirty and writing your first program',
        remember: true,
      },
      topic: { label: 'What the channel is about', placeholder: 'learning to code after thirty' },
      name: { label: 'Your name', placeholder: 'Sam Rivera', remember: true },
      channel: { label: 'Channel name', placeholder: 'Small Steps in Code', remember: true },
      why: {
        label: 'Why you make it',
        placeholder: 'I looked for these videos myself and could not find them',
      },
      schedule: {
        label: 'How often you post',
        placeholder: 'every Tuesday',
        optional: true,
        remember: true,
      },
      startHere: {
        label: 'The video to watch first',
        placeholder: 'the one on reading error messages',
      },
    },
    hooks: [
      'This channel is about {{topic}}. If that is you, stay for one minute.',
      'If you are {{audience}}, this channel is for you.',
    ],
    parts: [
      {
        title: 'Who it is for',
        share: 28,
        say: ['{{hook}}', 'I am {{name}}, and this is {{channel}}.'],
        points: ['- {{hook}}', '  = {{name}}, {{channel}}'],
      },
      {
        title: 'What you will get',
        share: 34,
        say: [
          'It is about {{topic}}.',
          'I make it because {{why}}.',
          '[SCREEN DEMO: Two seconds from each of three videos]',
        ],
        points: [
          '- About {{topic}}',
          '  ~ {{why | capitalize}}',
          '  > Two seconds from each of three videos',
        ],
      },
      {
        title: 'Start here',
        share: 38,
        say: [
          '{{#if schedule}}There is a new video {{schedule}}.{{/if}}',
          'Start with {{startHere}}.',
          '{{cta}}',
        ],
        points: [
          '{{#if schedule}}- New video {{schedule}}{{/if}}',
          '- Start with {{startHere}}',
          '- {{cta}}',
        ],
      },
    ],
  },
  {
    id: 'mistake',
    group: 'talk',
    title: 'A lesson from a mistake',
    about: 'What happened, what it cost and what you do now',
    length: 300,
    fields: {
      topic: { label: 'The mistake', placeholder: 'I sent a test email to every customer' },
      setting: { label: 'Where it happened', placeholder: 'my first month at a small shop' },
      cost: { label: 'What it cost', placeholder: 'two days of replies and some trust' },
      reason: {
        label: 'Why it happened',
        placeholder: 'the test list and the real list had the same name',
      },
      now: { label: 'What you do now', placeholder: 'I send to one address first and wait' },
      lesson: {
        label: 'The lesson for them',
        placeholder: 'make the dangerous button look different',
      },
    },
    hooks: [
      'This cost me {{cost}}, so that it does not have to cost you anything.',
      '{{topic | capitalize}}. This is what I do now.',
    ],
    parts: [
      {
        title: 'What happened',
        share: 30,
        say: [
          '{{hook}}',
          'It was {{setting}}.',
          '[ON CAMERA: Tell it in order, with one detail people can picture]',
        ],
        points: ['- {{hook}}', '- {{setting | capitalize}}', '  ~ One detail people can picture'],
      },
      {
        title: 'What it cost',
        share: 18,
        say: ['It cost {{cost}}.', '[ON CAMERA: Say it plainly, then pause]'],
        points: ['  = It cost {{cost}}', '- Say it plainly'],
      },
      {
        title: 'Why it happened',
        share: 20,
        say: ['It was not bad luck. {{reason | capitalize}}.'],
        points: ['- Not bad luck', '  - {{reason | capitalize}}'],
      },
      {
        title: 'What I do now',
        share: 32,
        say: ['Now, {{now}}.', 'KEY IDEA: {{lesson | capitalize}}.', '{{cta}}'],
        points: ['- Now: {{now}}', '  = {{lesson | capitalize}}', '- {{cta}}'],
      },
    ],
  },
  {
    id: 'questions',
    group: 'talk',
    title: 'Answer viewer questions',
    about: 'Short answers to three real questions',
    length: 420,
    fields: {
      topic: {
        label: 'What the questions are about',
        placeholder: 'your first job as a developer',
      },
      questionOne: { label: 'First question', placeholder: 'Do I need a degree?', long: true },
      answerOne: { label: 'Your short answer', placeholder: 'No, but you need proof of work' },
      questionTwo: {
        label: 'Second question',
        placeholder: 'How many projects should I show?',
        long: true,
      },
      answerTwo: {
        label: 'Your short answer',
        placeholder: 'two finished ones beat ten started ones',
      },
      questionThree: {
        label: 'Third question',
        placeholder: 'What if nobody replies?',
        long: true,
        optional: true,
      },
      answerThree: {
        label: 'Your short answer',
        placeholder: 'change one thing and send ten more',
        optional: true,
      },
    },
    hooks: [
      '{{questionOne}} That is the first of three questions today.',
      'You asked, so here are short answers about {{topic}}.',
    ],
    parts: [
      {
        title: 'Your questions',
        share: 8,
        say: ['{{hook}}', 'Each answer comes first, and the reason after it.'],
        points: ['- {{hook}}', '- Answer first, reason after'],
      },
      {
        title: '{{questionOne}}',
        share: 30,
        say: [
          '[SCREENSHOT: comment-1.png | The first comment]',
          '{{questionOne}}',
          '{{answerOne | capitalize}}.',
          '[ON CAMERA: One example]',
        ],
        points: [
          '- {{questionOne}}',
          '  = {{answerOne | capitalize}}',
          '  ~ One example',
          '  > Show the comment',
        ],
      },
      {
        title: '{{questionTwo}}',
        share: 30,
        say: [
          '[SCREENSHOT: comment-2.png | The second comment]',
          '{{questionTwo}}',
          '{{answerTwo | capitalize}}.',
          '[ON CAMERA: One example]',
        ],
        points: [
          '- {{questionTwo}}',
          '  = {{answerTwo | capitalize}}',
          '  ~ One example',
          '  > Show the comment',
        ],
      },
      {
        title: '{{questionThree | default: "One more"}}',
        share: 24,
        from: 300,
        say: [
          '{{#if questionThree}}{{questionThree}}{{else}}And one I hear in every message: where do I start? Start with the smallest thing you can finish today.{{/if}}',
          '{{#if answerThree}}{{answerThree | capitalize}}.{{/if}}',
        ],
        points: [
          '{{#if questionThree}}- {{questionThree}}{{else}}- Where do I start? The smallest thing you can finish today{{/if}}',
          '{{#if answerThree}}  = {{answerThree | capitalize}}{{/if}}',
        ],
      },
      {
        title: 'Ask the next one',
        share: 8,
        say: ['Leave your question in the comments. I read them before I record.', '{{cta}}'],
        points: ['- Leave your question below', '- {{cta}}'],
      },
    ],
  },
];
