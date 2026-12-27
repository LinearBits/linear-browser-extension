// Ready replies: scheduling, and the polite ways to say no.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const HI = 'Hi {{contact | default: "there"}},';
  const END = '{{signOff}},\n{{myName}}';
  const text = (...parts) => parts.join('\n\n');
  const picks = (...values) => values.map((value) => ({ value }));

  const REPLY_TEMPLATES = [
    // ------------------------------------------------------------ Scheduling
    {
      id: 'schedule-times',
      group: 'schedule',
      title: 'Offer times for a call',
      when: 'They asked when you are free',
      text: text(
        HI,
        'Thank you. These times work for me{{#if timeZone}} ({{timeZone}}){{/if}}:',
        '{{slots | list}}',
        'If none of them fit, please send two or three that work for you.{{#if phone}} You can reach me on {{phone}}.{{/if}}',
        END,
      ),
      variables: {
        slots: {
          label: 'Your times, one on each line',
          type: 'longText',
          placeholder: 'Tuesday from 14:00 to 17:00\nWednesday before 11:00',
        },
        phone: {
          label: 'Phone',
          type: 'phone',
          placeholder: '+1 555 010 0199',
          optional: true,
          remember: true,
        },
      },
    },
    {
      id: 'schedule-confirm',
      group: 'schedule',
      title: 'Confirm an interview',
      when: 'Repeat the details so nothing is missed',
      text: text(
        HI,
        'I confirm our interview for the {{role}} role on {{day | date: "full"}} at {{time}}{{#if timeZone}} ({{timeZone}}){{/if}}, {{place}}.',
        'Is there anything I should prepare, and who will I be talking to?',
        END,
      ),
      variables: {
        day: { label: 'Interview day', type: 'date' },
        time: { label: 'Time', placeholder: '14:00' },
        place: {
          label: 'Where',
          placeholder: 'by video call',
          options: picks('by video call', 'by phone', 'at your office'),
        },
      },
    },
    {
      id: 'schedule-move',
      group: 'schedule',
      title: 'Move an interview',
      when: 'As early as you can, with new times',
      text: text(
        HI,
        'I am sorry, but I can no longer make our interview on {{day | date: "full"}}. {{#if reason}}{{reason}} {{/if}}I am still very interested in the {{role}} role.',
        'Would one of these times work instead?',
        '{{slots | list}}',
        END,
      ),
      variables: {
        day: { label: 'The day you need to move', type: 'date' },
        reason: {
          label: 'A short reason',
          placeholder: 'Something urgent came up at home.',
          optional: true,
        },
        slots: {
          label: 'New times, one on each line',
          type: 'longText',
          placeholder: 'Thursday after 13:00\nFriday morning',
        },
      },
    },
    {
      id: 'schedule-prepare',
      group: 'schedule',
      title: 'Ask what to expect',
      when: 'Before an interview or a test',
      text: text(
        HI,
        'I am looking forward to the interview for the {{role}} role. So I can prepare well, could you tell me:',
        '- Who I will meet, and what they do\n- How long it takes\n- What it will cover\n- Whether there is a task, and which tools I can use',
        END,
      ),
    },
    {
      id: 'schedule-support',
      group: 'schedule',
      title: 'Ask for what you need',
      when: 'An adjustment for a disability or a condition',
      text: text(
        HI,
        'I am looking forward to the interview for the {{role}} role. To do my best, I would need {{need}}.',
        'Please tell me if you need anything from me to arrange it, or if someone else handles this.',
        END,
      ),
      variables: {
        need: {
          label: 'What you need',
          placeholder: 'the questions in writing',
          options: picks(
            'the questions in writing',
            'extra time for the written task',
            'a video call with captions',
            'a room I can reach without stairs',
          ),
        },
      },
    },

    // ------------------------------------------------------------ Saying no
    {
      id: 'decline-offer',
      group: 'decline',
      title: 'Turn down an offer',
      when: 'Kind, short and final',
      text: text(
        HI,
        'Thank you for the offer to join {{company}} as {{role}}, and for the time your team spent with me.',
        'After thinking it over, I have decided not to accept.{{#if reason}} {{reason}}.{{/if}} It was not an easy choice, and I enjoyed meeting everyone.',
        'I wish you and the team well, and I hope we stay in touch.',
        END,
      ),
      variables: {
        reason: {
          label: 'The reason, if you want to give one',
          placeholder: 'I accepted a role closer to my family',
          options: picks(
            'I have accepted another role',
            'The pay does not work for me',
            'I decided to stay where I am',
          ),
          optional: true,
        },
      },
    },
    {
      id: 'decline-withdraw',
      group: 'decline',
      title: 'Withdraw your application',
      when: 'You no longer want this job',
      text: text(
        HI,
        'I would like to withdraw my application for the {{role}} role at {{company}}.{{#if reason}} {{reason}}.{{/if}}',
        'Thank you for your time. I hope you find the right person soon.',
        END,
      ),
      variables: {
        reason: {
          label: 'The reason, if you want to give one',
          placeholder: 'I have accepted another role',
          options: picks('I have accepted another role', 'My plans have changed'),
          optional: true,
        },
      },
    },
    {
      id: 'decline-recruiter',
      group: 'decline',
      title: 'Not a match, thank you',
      when: 'A recruiter wrote about the wrong job',
      text: text(
        HI,
        'Thank you for the message. The {{#if role}}{{role}} {{/if}}role is not a match for me because {{reason}}.',
        'What would interest me: {{interest}}. If you have something like that, please write again.',
        END,
      ),
      variables: {
        role: { optional: true },
        reason: {
          label: 'Why not',
          placeholder: 'it is fully on site',
          options: picks(
            'it is fully on site',
            'it is a contract role',
            'it is below my level',
            'the pay is too low',
          ),
        },
        interest: {
          label: 'What you would want',
          placeholder: 'a senior role in health care, hybrid or remote',
        },
      },
    },
    {
      id: 'decline-task',
      group: 'decline',
      title: 'Push back on a long unpaid task',
      when: 'They ask for days of free work',
      text: text(
        HI,
        'Thank you for sending the task for the {{role}} role. It looks like about {{hours}} hours of work, which is more than I can do unpaid.',
        'I can suggest something else: {{instead}}. I hope that shows you what you need.',
        END,
      ),
      variables: {
        hours: { label: 'Hours it would take', placeholder: '12' },
        instead: {
          label: 'What you offer instead',
          placeholder: 'a two-hour version of the task',
          options: picks(
            'a two-hour version of the task',
            'a live session where we work on it together',
            'a similar project I can walk you through',
          ),
        },
      },
    },
  ];

  globalThis.__linearJobKitParts = { ...globalThis.__linearJobKitParts, REPLY_TEMPLATES };
})();
