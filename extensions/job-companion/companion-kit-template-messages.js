// Ready messages to people: recruiters, referrals, connection notes, follow-ups
// and thank-you notes. A value nobody gave shows as a gap, so each fact about
// the person or the job is asked for and never guessed.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const HI = 'Hi {{contact | default: "there"}},';
  const BY_TONE =
    '{{#if tone is "formal"}}Dear {{contact | default: "hiring team"}},{{else}}Hi {{contact | default: "there"}},{{/if}}';
  const END = '{{signOff}},\n{{myName}}';
  const text = (...parts) => parts.join('\n\n');
  const picks = (...values) => values.map((value) => ({ value }));

  const MESSAGE_TEMPLATES = [
    // ------------------------------------------------------------ Recruiters
    {
      id: 'recruiter-interested',
      group: 'recruiter',
      title: 'Say you are interested',
      when: 'A recruiter wrote and the role fits',
      text: text(
        HI,
        'Thank you for getting in touch. The {{role}} role at {{company}} looks like a good fit.{{#if reason}} What caught my eye is {{reason}}.{{/if}}',
        'I am free to talk {{times}}{{#if timeZone}} ({{timeZone}}){{/if}}. Could you send the pay range and the interview steps before then?',
        END,
      ),
      variables: {
        reason: {
          label: 'What caught your eye',
          placeholder: 'the focus on small clinics',
          optional: true,
        },
      },
    },
    {
      id: 'recruiter-details',
      group: 'recruiter',
      title: 'Ask for the details first',
      when: 'The message says little about the job',
      text: text(
        HI,
        'Thank you for the message{{#if role}} about the {{role}} role{{/if}}. Before we set up a call, could you send me a few details?',
        '- The company and the team\n- The pay range\n- The location, or the rules for remote work\n- The type of contract\n- The interview steps',
        'If it looks right for both of us, I will be glad to talk.',
        END,
      ),
      variables: { role: { optional: true } },
    },
    {
      id: 'recruiter-later',
      group: 'recruiter',
      title: 'Not now, but stay in touch',
      when: 'You are not looking, and may be later',
      text: text(
        HI,
        'Thank you for thinking of me. I am not looking to move right now{{#if until}}, and expect to look again {{until}}{{/if}}.',
        'I would be glad to hear about {{interest}} roles when that time comes. Please keep my details until then.',
        END,
      ),
      variables: {
        until: {
          label: 'When you may look again',
          placeholder: 'in the spring',
          options: picks('in three months', 'in six months', 'next year'),
          optional: true,
        },
        interest: { label: 'Roles you would want', placeholder: 'senior product design' },
      },
    },
    {
      id: 'recruiter-introduce',
      group: 'recruiter',
      title: 'Introduce yourself to a recruiter',
      when: 'They hire for a company you like',
      limit: 'inmail',
      text: text(
        HI,
        'I saw that you hire for {{company}}. My current role is {{myTitle}}, and my strongest skills are {{mySkills}}.{{#if result}} Recently I {{result}}.{{/if}}',
        'I am interested in the {{role}} role. Are you the right person to speak to, or could you point me to them?',
        END,
      ),
      variables: {
        result: {
          label: 'A recent result',
          placeholder: 'cut checkout time by 30%',
          optional: true,
        },
      },
    },
    {
      id: 'recruiter-manager',
      group: 'recruiter',
      title: 'Write to the hiring manager',
      when: 'You applied and know who leads the team',
      limit: 'inmail',
      text: text(
        HI,
        'I applied for the {{role}} role on your team at {{company}}. The part of the posting that stood out to me was {{standout}}.',
        'I have done similar work: {{example}}.',
        'If it would help, I can send a short sample or answer questions here.',
        END,
      ),
      variables: {
        standout: {
          label: 'What stood out in the posting',
          placeholder: 'moving the billing team to one system',
        },
        example: {
          label: 'Similar work you did',
          type: 'longText',
          placeholder: 'I led the move of three billing tools into one, with no missed invoices',
        },
      },
    },
    {
      id: 'recruiter-terms',
      group: 'recruiter',
      title: 'Set your terms with an agency',
      when: 'Before an agency sends your résumé anywhere',
      text: text(
        HI,
        'I am happy to work with you. To avoid two applications for the same job, please send my résumé to a company only after I agree to that role in writing.',
        '{{#if applied}}I have already applied directly to {{applied}}.\n\n{{/if}}For each role, please tell me the company, the pay range and the type of contract.',
        END,
      ),
      variables: {
        applied: {
          label: 'Companies you applied to',
          placeholder: 'Northwind and Fabrikam',
          optional: true,
        },
      },
    },
    {
      id: 'recruiter-resume',
      group: 'recruiter',
      title: 'Send the résumé they asked for',
      when: 'After a call, with what to look at first',
      text: text(
        HI,
        'My résumé for the {{role}} role is attached. The parts that match this job best:',
        '{{highlights | list}}',
        '{{#if notice}}My notice period is {{notice}}. {{/if}}Please tell me if you need anything else.',
        END,
      ),
      variables: {
        highlights: {
          label: 'Two or three points, one on each line',
          type: 'longText',
          placeholder: 'Five years with hospital systems\nLed a team of four',
        },
      },
    },

    // ------------------------------------------------------------ Referrals
    {
      id: 'referral-friend',
      group: 'referral',
      title: 'Ask someone who knows your work',
      when: 'A friend or colleague works there',
      text: text(
        'Hi {{contact}},',
        'I hope you are well. {{company}} is hiring for the {{role}} role, and I would like to apply. You know my work from {{shared}}, so I thought of you first.',
        'Would you be comfortable referring me? I can send my résumé and a short summary, so it only takes a minute. If you would rather not, that is completely fine.',
        '{{#if jobLink}}The posting: {{jobLink}}\n\n{{/if}}Thank you,\n{{myName | first}}',
      ),
      variables: {
        shared: { label: 'Where you worked together', placeholder: 'the customer portal project' },
      },
    },
    {
      id: 'referral-classmate',
      group: 'referral',
      title: 'Ask a former classmate or colleague',
      when: 'You have not talked for a while',
      text: text(
        'Hi {{contact}},',
        'We were both at {{shared}}. It has been a while, and I hope things are going well at {{company}}.',
        'I am thinking about applying for the {{role}} role there. Could I ask you two or three questions about the team? If it sounds like a match after that, I would be grateful for a referral.',
        'Thank you,\n{{myName}}',
      ),
      variables: {
        shared: { label: 'What you have in common', placeholder: 'Cairo University' },
      },
    },
    {
      id: 'referral-stranger',
      group: 'referral',
      title: 'Ask someone you have not met',
      when: 'Ask for a short talk, not a favor',
      limit: 'inmail',
      text: text(
        'Hi {{contact}},',
        'I am looking at the {{role}} role at {{company}} and saw that you work there. My background is in {{mySkills}}.',
        'Would you have 15 minutes in the next two weeks to tell me what the work is really like? I can fit around your day, and I will send my questions first.',
        'Thank you,\n{{myName}}',
      ),
    },
    {
      id: 'referral-summary',
      group: 'referral',
      title: 'A summary they can forward',
      when: 'Someone agreed to refer you',
      text: text(
        '{{myName}} is applying for the {{role}} role at {{company}}{{#if jobLink}}: {{jobLink}}{{/if}}.',
        'Current role: {{myTitle}}\nStrongest skills: {{mySkills}}\nMost relevant result: {{result}}\nContact: {{myEmail}}',
        '{{#if why}}Why this role: {{why}}{{/if}}',
      ),
      variables: {
        result: {
          label: 'Your most relevant result',
          placeholder: 'Cut checkout time by 30% in one quarter',
        },
        why: {
          label: 'Why this role',
          placeholder: 'Wants to work closer to customers',
          optional: true,
        },
      },
    },
    {
      id: 'referral-thanks',
      group: 'referral',
      title: 'Thank someone who referred you',
      when: 'Right after, and again when you hear back',
      text: text(
        'Hi {{contact}},',
        'Thank you for referring me for the {{role}} role at {{company}}. It means a lot.{{#if news}} A quick update: {{news}}.{{/if}}',
        'I will let you know how it goes. If I can ever do the same for you, please ask.',
        '{{myName | first}}',
      ),
      variables: {
        news: {
          label: 'What happened since',
          placeholder: 'I have a first call on Tuesday',
          optional: true,
        },
      },
    },

    // ------------------------------------------------------------ Connection notes
    {
      id: 'connect-recruiter',
      group: 'connect',
      title: 'Connect with a recruiter',
      when: 'They hire for this company',
      limit: 'note',
      text: 'Hi {{contact}}, I saw that you hire for {{company}}. I am applying for the {{role}} role and would be glad to connect. {{myName | first}}',
    },
    {
      id: 'connect-manager',
      group: 'connect',
      title: 'Connect with the hiring manager',
      when: 'Right after you apply',
      limit: 'note',
      text: 'Hi {{contact}}, I just applied for the {{role}} role on your team. I liked the focus on {{standout}} and would be glad to connect. {{myName | first}}',
      variables: {
        standout: { label: 'What stood out in the posting', placeholder: 'accessible design' },
      },
    },
    {
      id: 'connect-team',
      group: 'connect',
      title: 'Connect with someone on the team',
      when: 'You want to know what the work is like',
      limit: 'note',
      text: 'Hi {{contact}}, I am looking at the {{role}} role at {{company}} and saw that you work there. Would you be open to one or two questions about the team? {{myName | first}}',
    },
    {
      id: 'connect-school',
      group: 'connect',
      title: 'Connect with someone from your school',
      when: 'You share a school or a course',
      limit: 'note',
      text: 'Hi {{contact}}, we both studied at {{school}}. I am looking at {{company}} and would like to hear how you find it there. I will keep it short. {{myName | first}}',
      variables: {
        school: { label: 'School', placeholder: 'Cairo University', remember: true },
      },
    },
    {
      id: 'connect-event',
      group: 'connect',
      title: 'Connect after an event',
      when: 'You met in person or in a session',
      limit: 'note',
      text: 'Hi {{contact}}, it was good to meet you at {{event}}. I enjoyed talking about {{topic}} and would like to stay in touch. {{myName | first}}',
      variables: {
        event: { label: 'Event', placeholder: 'the design meetup on Thursday' },
        topic: { label: 'What you talked about', placeholder: 'testing with real users' },
      },
    },
    {
      id: 'connect-post',
      group: 'connect',
      title: 'Connect about their post',
      when: 'You read something they wrote',
      limit: 'note',
      text: 'Hi {{contact}}, your post about {{topic}} was useful, the part on {{point}} most of all. I work on similar things and would be glad to connect. {{myName | first}}',
      variables: {
        topic: { label: 'What the post was about', placeholder: 'hiring your first designer' },
        point: { label: 'The part you liked', placeholder: 'paid trial projects' },
      },
    },
    {
      id: 'connect-interviewer',
      group: 'connect',
      title: 'Connect after an interview',
      when: 'The same day, with one detail',
      limit: 'note',
      text: 'Hi {{contact}}, thank you for the interview today. I enjoyed hearing about {{topic}} and would be glad to stay in touch, whatever comes next. {{myName | first}}',
      variables: {
        topic: { label: 'Something they told you', placeholder: 'how the team plans its work' },
      },
    },

    // ------------------------------------------------------------ Follow-ups
    {
      id: 'follow-week',
      group: 'follow',
      title: 'A week after you applied',
      when: 'You have heard nothing yet',
      text: text(
        BY_TONE,
        'I applied for the {{role}} role at {{company}} on {{applied | date: "short"}} and wanted to check where things stand.{{#if news}} Since then, {{news}}.{{/if}}',
        'I am still interested. I can send references or work samples if they would help.',
        END,
      ),
      variables: {
        applied: { label: 'Day you applied', type: 'date' },
        news: {
          label: 'Something new to add',
          placeholder: 'I finished my AWS certification',
          optional: true,
        },
      },
    },
    {
      id: 'follow-last',
      group: 'follow',
      title: 'A second and last nudge',
      when: 'Two weeks after the first follow-up',
      text: text(
        HI,
        'This is my last note about the {{role}} role at {{company}}, so I do not fill your inbox.',
        'If the role is filled or on hold, a one-line reply would help me plan. If it is still open, I would be glad to talk.',
        END,
      ),
    },
    {
      id: 'follow-interview',
      group: 'follow',
      title: 'After an interview with no news',
      when: 'The date they gave you has passed',
      text: text(
        BY_TONE,
        'Thank you again for the interview for the {{role}} role{{#if interviewed}} on {{interviewed | date: "short"}}{{/if}}. You expected to have news {{expected}}, so I wanted to check in.',
        'Is there anything else you need from me? I am happy to answer more questions.',
        END,
      ),
      variables: {
        interviewed: { label: 'Interview day', type: 'date', optional: true },
        expected: {
          label: 'When they said you would hear',
          placeholder: 'by the end of last week',
          options: picks('last week', 'by the end of last week', 'at the start of this week'),
        },
      },
    },
    {
      id: 'follow-deadline',
      group: 'follow',
      title: 'You have another offer',
      when: 'You need their answer before a date',
      text: text(
        BY_TONE,
        'I have an offer from another company and need to answer by {{replyBy | date: "full"}}. I would rather decide with your answer in hand.',
        'Is it possible to finish the process for the {{role}} role before then? I can make time for any step that is left.',
        END,
      ),
      variables: {
        replyBy: { label: 'Your deadline', type: 'date' },
      },
    },
    {
      id: 'follow-extra',
      group: 'follow',
      title: 'Send something extra',
      when: 'A work sample, a link or an answer you owe',
      text: text(
        HI,
        'When we talked about the {{role}} role, you asked about {{topic}}. Here is what I promised: {{extra}}',
        '{{#if note}}{{note}}\n\n{{/if}}I am happy to walk you through it.',
        END,
      ),
      variables: {
        topic: { label: 'What they asked about', placeholder: 'how I test my work' },
        extra: { label: 'Link or answer', placeholder: 'https://example.com/case-study' },
        note: {
          label: 'What to look at first',
          type: 'longText',
          placeholder: 'The second page shows the results.',
          optional: true,
        },
      },
    },
    {
      id: 'follow-again',
      group: 'follow',
      title: 'Come back months later',
      when: 'They said no before, and hire again',
      text: text(
        HI,
        'We talked {{before}} about the {{oldRole}} role at {{company}}. I saw that you are hiring for {{role}} now, and I would like to be considered.',
        'Since we talked, {{news}}.',
        'Would a short call make sense, or should I apply through the site first?',
        END,
      ),
      variables: {
        before: {
          label: 'When you talked',
          placeholder: 'last spring',
          options: picks('six months ago', 'last year'),
        },
        oldRole: { label: 'The role back then', placeholder: 'Junior designer' },
        news: { label: 'What is new', placeholder: 'I have led two product launches' },
      },
    },

    // ------------------------------------------------------------ Thank you
    {
      id: 'thanks-detail',
      group: 'thanks',
      title: 'Thank you, with one detail',
      when: 'The same day as the interview',
      text: text(
        BY_TONE,
        'Thank you for talking with me about the {{role}} role today. I kept thinking about what you said on {{topic}}.',
        '{{#if link}}It reminded me of {{link}}.\n\n{{/if}}The conversation made me more sure that I would like to do this work at {{company}}. Please tell me if I can add anything.',
        END,
      ),
      variables: {
        topic: { label: 'Something they told you', placeholder: 'the backlog in the support team' },
        link: {
          label: 'Something you did that relates',
          placeholder: 'a triage system I set up last year',
          optional: true,
        },
      },
    },
    {
      id: 'thanks-panel',
      group: 'thanks',
      title: 'Thank a panel',
      when: 'You met several people at once',
      text: text(
        'Hi {{names}},',
        'Thank you all for your time today. It helped to hear about the {{role}} role from each of you.',
        'I enjoyed the discussion about {{topic}}. If any question needs a better answer than I gave, please send it and I will reply in writing.',
        END,
      ),
      variables: {
        names: { label: 'Their first names', placeholder: 'Sara, Omar and Lee' },
        topic: { label: 'What you discussed', placeholder: 'the move to weekly releases' },
      },
    },
    {
      id: 'thanks-correct',
      group: 'thanks',
      title: 'Thank you, and a better answer',
      when: 'One answer did not go well',
      text: text(
        HI,
        'Thank you for your time today. I want to give you a better answer to your question about {{question}}.',
        '{{answer}}',
        'I am still very interested in the {{role}} role at {{company}}.',
        END,
      ),
      variables: {
        question: { label: 'The question', placeholder: 'handling two urgent tasks' },
        answer: {
          label: 'Your better answer',
          type: 'longText',
          placeholder: 'What I should have said is that I first check which one blocks a customer.',
        },
      },
    },
    {
      id: 'thanks-rejection',
      group: 'thanks',
      title: 'Reply to a rejection',
      when: 'Ask for feedback and leave a door open',
      text: text(
        HI,
        'Thank you for telling me about the {{role}} role, and for the time your team spent with me.',
        'If you can share one thing that would have made my application stronger, I would be grateful. I would also like to hear about other roles at {{company}} that fit.',
        END,
      ),
    },
  ];

  globalThis.__linearJobKitParts = { ...globalThis.__linearJobKitParts, MESSAGE_TEMPLATES };
})();
