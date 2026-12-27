// Ready answers: application questions, pay and offers. Facts such as dates, pay
// and work rights are always asked for.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const HI = 'Hi {{contact | default: "there"}},';
  const END = '{{signOff}},\n{{myName}}';
  const text = (...parts) => parts.join('\n\n');
  const picks = (...values) => values.map((value) => ({ value }));

  const ANSWER_TEMPLATES = [
    // ------------------------------------------------------------ Application answers
    {
      id: 'answer-why-company',
      group: 'answer',
      title: 'Why do you want to work here?',
      when: 'Name one real reason and one thing you did',
      text: text(
        'I want to work at {{company}} because of {{reason}}.{{#if proof}} I saw it in {{proof}}.{{/if}}',
        'It is close to work I have done: {{example}}.',
        'In the {{role}} role, I would like to start with {{start}}.',
      ),
      variables: {
        reason: { label: 'Your real reason', placeholder: 'the way you support small clinics' },
        proof: {
          label: 'Where you saw it',
          placeholder: 'your case study on rural care',
          optional: true,
        },
        example: {
          label: 'Something you did that relates',
          type: 'longText',
          placeholder: 'I rebuilt the booking flow for a clinic with 12 branches',
        },
        start: {
          label: 'Where you would start',
          placeholder: 'making the first visit easier to book',
        },
      },
    },
    {
      id: 'answer-why-role',
      group: 'answer',
      title: 'Why this role?',
      when: 'Match two things they want with two you have done',
      text: text(
        'Two parts of the {{role}} role match my work.',
        'You need {{needOne}}. I have {{didOne}}.',
        'You also need {{needTwo}}. I have {{didTwo}}.',
        'I would like to do more of both, and {{company}} is a good place to do it.',
      ),
      variables: {
        needOne: {
          label: 'First thing they want',
          placeholder: 'someone who can run user interviews',
        },
        didOne: {
          label: 'What you did like it',
          placeholder: 'run about 40 interviews in two years',
        },
        needTwo: { label: 'Second thing they want', placeholder: 'clear written reports' },
        didTwo: {
          label: 'What you did like it',
          placeholder: 'written the monthly report for our board',
        },
      },
    },
    {
      id: 'answer-about',
      group: 'answer',
      title: 'Tell us about yourself',
      when: 'Now, before, next',
      text: text(
        'My current role is {{myTitle}}, and I am strongest in {{mySkills}}.',
        'Most recently, {{recent}}.{{#if before}} Before that, {{before}}.{{/if}}',
        'I am looking for {{next}}, which is why the {{role}} role at {{company}} stood out.',
      ),
      variables: {
        recent: {
          label: 'What you did last',
          type: 'longText',
          placeholder: 'I led the redesign of a payments app used in 14 countries',
        },
        before: {
          label: 'What you did before',
          placeholder: 'I taught mathematics for six years',
          optional: true,
        },
        next: {
          label: 'What you want next',
          placeholder: 'a team where I can own one product area',
        },
      },
    },
    {
      id: 'answer-achievement',
      group: 'answer',
      title: 'An achievement you are proud of',
      when: 'Situation, task, action, result',
      text: text(
        '{{situation}}',
        'My part was to {{task}}. I {{action}}.',
        'The result: {{result}}.{{#if lesson}} What I took from it is {{lesson}}.{{/if}}',
      ),
      variables: {
        situation: {
          label: 'Situation',
          type: 'longText',
          placeholder: 'Our clinic lost about one in five appointments to no-shows.',
        },
        task: { label: 'Your part', placeholder: 'find out why and fix it without new staff' },
        action: {
          label: 'What you did',
          type: 'longText',
          placeholder: 'called 30 patients, then set up reminders two days before each visit',
        },
        result: { label: 'What changed', placeholder: 'no-shows fell by half in three months' },
        lesson: {
          label: 'What you learned',
          placeholder: 'to ask people before I build',
          optional: true,
        },
      },
    },
    {
      id: 'answer-problem',
      group: 'answer',
      title: 'A hard problem you solved',
      when: 'Show how you think, step by step',
      text: text(
        'The problem: {{problem}}.',
        'It was hard because {{hard}}.',
        'What I did:\n{{steps | list}}',
        'In the end, {{result}}.',
      ),
      variables: {
        problem: {
          label: 'The problem',
          placeholder: 'our nightly report failed about once a week',
        },
        hard: {
          label: 'Why it was hard',
          placeholder: 'it never failed while anyone was watching',
        },
        steps: {
          label: 'Your steps, one on each line',
          type: 'longText',
          placeholder:
            'Logged each stage for a week\nFound two jobs using the same table\nMoved one of them an hour later',
        },
        result: { label: 'How it ended', placeholder: 'the report has not failed since' },
      },
    },
    {
      id: 'answer-disagreement',
      group: 'answer',
      title: 'A disagreement at work',
      when: 'Be fair to the other person',
      text: text(
        'A colleague and I disagreed about {{topic}}. They wanted {{theirs}}, and I wanted {{mine}}.',
        'I first asked what worried them, and learned that {{learned}}. We then agreed to {{agreed}}.',
        'It worked out: {{result}}. We still work well together.',
      ),
      variables: {
        topic: { label: 'What it was about', placeholder: 'when to release a new form' },
        theirs: { label: 'What they wanted', placeholder: 'to release it that week' },
        mine: { label: 'What you wanted', placeholder: 'to test it with five customers first' },
        learned: {
          label: 'What you learned from them',
          placeholder: 'a large customer was waiting for it',
        },
        agreed: {
          label: 'What you agreed',
          placeholder: 'release it to that customer and test it with them',
        },
        result: {
          label: 'What happened',
          placeholder: 'we found two problems before everyone else saw them',
        },
      },
    },
    {
      id: 'answer-weakness',
      group: 'answer',
      title: 'Something you are working on',
      when: 'A real weakness and what you do about it',
      text: text(
        'I am working on {{weakness}}. It showed when {{showed}}.',
        'Since then, I {{doing}}. It is better now: {{sign}}.',
      ),
      variables: {
        weakness: { label: 'The weakness', placeholder: 'asking for help sooner' },
        showed: {
          label: 'When it showed',
          placeholder: 'I spent two days on a problem a colleague knew well',
        },
        doing: { label: 'What you do now', placeholder: 'ask after one hour if I am stuck' },
        sign: {
          label: 'How you know it helps',
          placeholder: 'my last two projects finished on time',
        },
      },
    },
    {
      id: 'answer-leaving',
      group: 'answer',
      title: 'Why are you leaving your job?',
      when: 'Short, honest and never bitter',
      text: text(
        '{{reason}}. I have learned a lot there, mainly {{learned}}.',
        'I am now looking for {{next}}, and the {{role}} role offers that.',
      ),
      variables: {
        reason: {
          label: 'The reason',
          placeholder: 'My contract ends in March',
          options: picks(
            'My contract is ending',
            'My role was cut when the team became smaller',
            'I have grown as far as I can in my current team',
            'I am moving to a new city',
          ),
        },
        learned: {
          label: 'What you learned there',
          placeholder: 'how to run a project from start to finish',
        },
        next: { label: 'What you want next', placeholder: 'more time with customers' },
      },
    },
    {
      id: 'answer-gap',
      group: 'answer',
      title: 'A gap in your work history',
      when: 'Say it once, plainly, and move on',
      text: text(
        'From {{from}} to {{to}} I was away from work {{reason}}.{{#if kept}} In that time I {{kept}}.{{/if}}',
        'I am ready to work again, and I am looking for a role like this one, where I can use {{mySkills}}.',
      ),
      variables: {
        from: { label: 'From', placeholder: 'May 2025' },
        to: { label: 'Until', placeholder: 'January 2026' },
        reason: {
          label: 'The reason, as much as you want to share',
          placeholder: 'to care for a family member',
          options: picks(
            'to care for a family member',
            'to study',
            'for health reasons that are now resolved',
            'after my role was cut',
            'to move to a new country',
          ),
        },
        kept: {
          label: 'How you kept your skills fresh',
          placeholder: 'finished a course in data analysis',
          optional: true,
        },
      },
    },
    {
      id: 'answer-change',
      group: 'answer',
      title: 'Changing careers',
      when: 'Your last job title does not match this one',
      text: text(
        'I have worked in {{oldField}} for {{years}}. The part I liked most was {{liked}}, and that is the center of the {{role}} role.',
        'To get ready, I {{prepared}}.',
        'What I bring from before: {{bring}}. The new part is {{gap}}, and I am learning it now.',
      ),
      variables: {
        oldField: { label: 'Your field until now', placeholder: 'teaching' },
        years: { label: 'For how long', placeholder: 'six years' },
        liked: {
          label: 'What you liked most',
          placeholder: 'turning hard ideas into simple steps',
        },
        prepared: {
          label: 'What you did to prepare',
          placeholder: 'built three small apps and finished a course',
        },
        bring: { label: 'What carries over', placeholder: 'planning, clear writing and patience' },
        gap: { label: 'What is still new', placeholder: 'working in a large code base' },
      },
    },
    {
      id: 'answer-remote',
      group: 'answer',
      title: 'How do you work remotely?',
      when: 'They ask how you stay in touch and on track',
      text: text(
        'I have worked {{setup}} for {{years}}. I work from {{myCity}}, and my hours overlap with yours {{overlap}}.',
        'I write a short plan each morning and post what changed at the end of the day. For anything that needs more than three messages, I suggest a call.',
      ),
      variables: {
        setup: {
          label: 'How you have worked',
          placeholder: 'fully remote',
          options: picks('fully remote', 'hybrid', 'with a team in several countries'),
        },
        years: { label: 'For how long', placeholder: 'three years' },
        myCity: { label: 'Where you work from', placeholder: 'Cairo', remember: true },
        overlap: { label: 'Hours you share', placeholder: 'from 14:00 to 18:00 your time' },
      },
    },
    {
      id: 'answer-authorization',
      group: 'answer',
      title: 'Work authorization',
      when: 'Say exactly what is true for this country',
      text: text(
        '{{#unless sponsorship}}{{sponsorship}} {{/unless}}{{#if sponsorship is "No"}}I am authorized to work in {{country}} and do not need sponsorship, now or later. {{/if}}{{#if sponsorship is "Yes"}}I would need sponsorship to work in {{country}}. {{/if}}{{#if sponsorship is "Later"}}I am authorized to work in {{country}} now, and would need sponsorship later. {{/if}}{{#if status}}My current status: {{status}}.{{/if}}',
      ),
      variables: {
        country: { label: 'Country of the job', placeholder: 'Germany' },
        sponsorship: {
          label: 'Do you need sponsorship?',
          type: 'choice',
          options: [
            { value: 'No', label: 'No, not now or later' },
            { value: 'Yes', label: 'Yes, to start' },
            { value: 'Later', label: 'Not now, but later' },
          ],
        },
        status: {
          label: 'Your status',
          placeholder: 'EU Blue Card, valid until May 2028',
          optional: true,
        },
      },
    },
    {
      id: 'answer-start',
      group: 'answer',
      title: 'When can you start?',
      when: 'Notice period and a first day',
      text: 'My notice period is {{notice}}.{{#if start}} The earliest day I could start is {{start}}.{{/if}}{{#if flexible}} I can be flexible if the team needs me sooner.{{/if}}',
      variables: {
        notice: {
          label: 'Notice period',
          placeholder: '2 weeks',
          options: picks('two weeks', 'one month', 'two months', 'three months'),
          optional: false,
          remember: true,
        },
        start: { label: 'Earliest day', type: 'date', optional: true },
        flexible: { label: 'I could start sooner', type: 'toggle', optional: true },
      },
    },
    {
      id: 'answer-else',
      group: 'answer',
      title: 'Anything else we should know?',
      when: 'Use it for one thing your résumé does not show',
      text: 'One thing my résumé does not show: {{thing}}. It matters for the {{role}} role because {{why}}.{{#if link}} You can see it here: {{link}}{{/if}}',
      variables: {
        thing: { label: 'The one thing', placeholder: 'I run a weekly study group for new nurses' },
        why: {
          label: 'Why it matters here',
          placeholder: 'you ask for someone who trains new staff',
        },
        link: {
          label: 'A link to it',
          type: 'url',
          placeholder: 'https://example.com',
          optional: true,
        },
      },
    },

    // ------------------------------------------------------------ Pay and offers
    {
      id: 'pay-range-first',
      group: 'pay',
      title: 'Ask for their range first',
      when: 'They ask for your number early',
      text: text(
        HI,
        'Thank you for asking. I would like to understand the {{role}} role better before I give a number. Could you share the range you have planned for it?',
        'If it is close to what I am looking for, we can move ahead and settle the details later.',
        END,
      ),
    },
    {
      id: 'pay-my-range',
      group: 'pay',
      title: 'Give your range',
      when: 'They need a number to continue',
      text: text(
        HI,
        'For the {{role}} role, I am looking for {{range}} {{period}} before tax.{{#if postedPay}} I saw {{postedPay}} in the posting.{{/if}}',
        'I look at the whole package, so {{matters}} would count too. I am open to talking about it.',
        END,
      ),
      variables: {
        range: { label: 'Your range', placeholder: '$90,000 to $105,000' },
        period: {
          label: 'For',
          type: 'choice',
          options: picks('a year', 'a month', 'a day', 'an hour'),
          defaultValue: 'a year',
        },
        postedPay: {
          label: 'Pay in the posting',
          placeholder: '$85,000 to $110,000',
          optional: true,
        },
        matters: {
          label: 'What else counts for you',
          placeholder: 'health cover and days at home',
          options: picks('health cover', 'days at home', 'training time', 'paid leave'),
        },
      },
    },
    {
      id: 'pay-form',
      group: 'pay',
      title: 'Answer a "salary expectations" box',
      when: 'A form that will not let you skip it',
      text: '{{range}} {{period}} before tax, depending on the full package and the scope of the role.',
      variables: {
        range: { label: 'Your range', placeholder: '$90,000 to $105,000' },
        period: {
          label: 'For',
          type: 'choice',
          options: picks('a year', 'a month', 'a day', 'an hour'),
          defaultValue: 'a year',
        },
      },
    },
    {
      id: 'pay-counter',
      group: 'pay',
      title: 'Ask for more',
      when: 'The offer is good, and the pay is low',
      text: text(
        HI,
        'Thank you for the offer. I would like to join {{company}} as {{role}}.',
        'Before I sign, I want to ask about the pay. You offered {{offered}}. Based on {{basis}}, I was expecting {{ask}}. Can we get closer to that?',
        '{{#if other}}If the salary is fixed, {{other}} would also help.\n\n{{/if}}I am glad to talk about it by phone.',
        END,
      ),
      variables: {
        offered: { label: 'What they offered', placeholder: '$92,000' },
        ask: { label: 'What you ask for', placeholder: '$101,000' },
        basis: {
          label: 'Your reason',
          placeholder: 'pay for this role in Austin and my eight years of experience',
        },
        other: {
          label: 'What else would help',
          placeholder: 'a signing bonus',
          options: picks('a signing bonus', 'more paid leave', 'a pay review after six months'),
          optional: true,
        },
      },
    },
    {
      id: 'pay-too-low',
      group: 'pay',
      title: 'Their range is too low',
      when: 'Say it early and keep the door open',
      text: text(
        HI,
        'Thank you for sharing the range for the {{role}} role. It is below what I need, which is {{minimum}}.',
        'If there is room to move, or a more senior role on the team, I would be glad to continue. If not, I understand, and I hope we can talk about another role later.',
        END,
      ),
      variables: {
        minimum: { label: 'The least you would accept', placeholder: '$95,000 a year' },
      },
    },
    {
      id: 'offer-time',
      group: 'pay',
      title: 'Ask for time to decide',
      when: 'You just got an offer',
      text: text(
        HI,
        'Thank you for the offer to join {{company}} as {{role}}. I am pleased to have it.',
        'I would like to read everything carefully. Could I give you my answer by {{answerBy | date: "full"}}? If you need it sooner, please tell me.',
        END,
      ),
      variables: {
        answerBy: { label: 'Answer by', type: 'date', defaultValue: '@today+5b' },
      },
    },
    {
      id: 'offer-questions',
      group: 'pay',
      title: 'Questions before you sign',
      when: 'The offer leaves things out',
      text: text(
        HI,
        'Thank you for the offer for the {{role}} role. I have a few questions before I sign:',
        '{{questions | list}}',
        'Could you also send me the full contract to read?',
        END,
      ),
      variables: {
        questions: {
          label: 'Your questions, one on each line',
          type: 'longText',
          placeholder:
            'When is the first pay review?\nHow many days of paid leave are there?\nIs the bonus guaranteed?',
        },
      },
    },
    {
      id: 'offer-accept',
      group: 'pay',
      title: 'Accept an offer',
      when: 'Put what you agreed in writing',
      text: text(
        HI,
        'I am glad to accept the offer to join {{company}} as {{role}}.',
        'To confirm what we agreed: pay of {{agreedPay}}, starting on {{start | date: "full"}}.{{#if extras}} We also agreed on {{extras}}.{{/if}}',
        'Please send the contract and tell me what you need from me before my first day.',
        END,
      ),
      variables: {
        agreedPay: { label: 'Agreed pay', placeholder: '$98,000 a year' },
        start: { label: 'First day', type: 'date' },
        extras: {
          label: 'Anything else you agreed',
          placeholder: 'two days a week at home',
          optional: true,
        },
      },
    },
  ];

  globalThis.__linearJobKitParts = { ...globalThis.__linearJobKitParts, ANSWER_TEMPLATES };
})();
