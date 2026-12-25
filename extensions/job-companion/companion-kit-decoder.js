// Reads a posting by fixed rules, with no AI and no server: what its stock phrases
// usually mean, what it asks for and offers, and questions to practice from it.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const record = (value) =>
    value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const list = (value) => (Array.isArray(value) ? value : []);
  const words = (value, max = 160) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);

  // `watch` is worth a question to the recruiter, `good` is a good sign, `note` is a plain fact.
  const PHRASES = [
    [
      'pace',
      'watch',
      /fast[- ]paced|high[- ]pressure|thrives? (?:under|in) pressure/i,
      'Fast pace',
      'Often means tight deadlines and changing priorities. Ask how work is planned.',
    ],
    [
      'hats',
      'watch',
      /wear(?:s|ing)? many hats|jack[- ]of[- ]all[- ]trades/i,
      'Many hats',
      'The role may cover several jobs. Ask which one matters most.',
    ],
    [
      'buzz',
      'watch',
      /\b(?:rock ?star|ninja|guru|wizard|unicorn)\b/i,
      'Buzzword title',
      'It says little about the work. Read the duties instead.',
    ],
    [
      'playhard',
      'watch',
      /work hard,? (?:and )?play hard/i,
      'Work hard, play hard',
      'Can mean long hours. Ask what a normal week looks like.',
    ],
    [
      'family',
      'watch',
      /like (?:a|one) (?:big )?family|we are (?:a )?family|we're (?:a )?family/i,
      'Like a family',
      'Can blur the line between work and home. Ask about hours and time off.',
    ],
    [
      'starter',
      'watch',
      /self[- ]starter|hit the ground running|minimal (?:supervision|guidance)/i,
      'Self-starter',
      'Expect little onboarding. Ask how new people are trained.',
    ],
    [
      'competitive',
      'watch',
      /competitive (?:salary|pay|compensation|wage)/i,
      'Competitive pay',
      'No number is given. Ask for the range early.',
    ],
    [
      'unlimited',
      'watch',
      /unlimited (?:pto|vacation|time off|paid time off|holiday)/i,
      'Unlimited time off',
      'Ask how many days people really take.',
    ],
    [
      'duties',
      'watch',
      /other duties as (?:assigned|required|needed)/i,
      'Other duties as assigned',
      'The job may grow past this list. Ask for an example.',
    ],
    [
      'ambiguity',
      'watch',
      /comfortable with ambiguity|thrives? in ambiguity|ever[- ]changing/i,
      'Ambiguity',
      'Goals may be unclear. Ask who sets priorities.',
    ],
    [
      'afterhours',
      'watch',
      /(?:nights?|evenings?|weekends?|holidays?) (?:as |when )?(?:needed|required|necessary)|available (?:on )?(?:nights|evenings|weekends)|outside (?:of )?(?:normal|regular|standard) (?:business |working )?hours/i,
      'Work after hours',
      'Evenings or weekends are expected. Ask how often.',
    ],
    [
      'oncall',
      'watch',
      /\bon[- ]call\b/i,
      'On call',
      'Ask how often the rota comes round and whether it is paid.',
    ],
    [
      'urgent',
      'watch',
      /urgent(?:ly)? (?:hiring|need|requirement)|immediate (?:start|joiner)|start immediately|\basap\b/i,
      'Hiring in a hurry',
      'Ask why the role is open and what happened to the last person.',
    ],
    [
      'lean',
      'watch',
      /lean team|small but mighty|do more with less/i,
      'Lean team',
      'Few people for the workload. Ask about team size.',
    ],
    [
      'unpaid',
      'watch',
      /commission[- ]only|100% commission|unpaid (?:trial|internship|training|test)|training fee|pay for (?:your )?(?:own )?(?:training|equipment|starter kit)/i,
      'You may not be paid a wage',
      'Check how and when you are paid before you go further.',
    ],
    [
      'equityonly',
      'watch',
      /equity[- ]only|sweat equity|in lieu of (?:a )?salary/i,
      'Paid in shares',
      'Pay may be shares, not salary. Ask for the cash amount.',
    ],
    [
      'travel',
      'note',
      /(?:up to )?\d{1,3}\s?% (?:of )?(?:the time )?(?:travel|travelling|traveling)|travel(?:ling|ing)? (?:of )?(?:up to )?\d{1,3}\s?%|frequent travel|extensive travel/i,
      'Travel',
      'Travel is part of the job.',
    ],
    [
      'probation',
      'note',
      /probation(?:ary)? period|trial period/i,
      'Trial period',
      'A trial period applies. Ask how long it lasts.',
    ],
    [
      'contract',
      'note',
      /contract[- ]to[- ]hire|temp[- ]to[- ]perm|fixed[- ]term/i,
      'Not permanent at first',
      'Ask what decides whether it becomes permanent.',
    ],
    [
      'remote',
      'good',
      /remote[- ]first|fully remote|100% remote|work from anywhere/i,
      'Remote by default',
      'Remote work is the normal way to work here.',
    ],
    [
      'fourday',
      'good',
      /(?:4|four)[- ]day (?:work ?)?week/i,
      'Four-day week',
      'A shorter week is offered.',
    ],
    [
      'growth',
      'good',
      /mentor(?:ship|ing)|career (?:growth|development|ladder|progression)|learning (?:budget|stipend|allowance)|professional development/i,
      'Growth is named',
      'The posting promises a way to learn. Ask what it looks like in practice.',
    ],
    [
      'flex',
      'good',
      /flexible (?:hours|working|schedule|work)|work[- ]life balance|flexi[- ]?time/i,
      'Flexibility is named',
      'Ask what flexible means for this team.',
    ],
    [
      'transparent',
      'good',
      /pay transparency|transparent (?:pay|salary|compensation)|salary range|pay range/i,
      'Open about pay',
      'The posting talks about pay openly.',
    ],
  ];

  const BENEFITS = [
    [
      'health',
      'Health cover',
      /health (?:insurance|care|cover|plan)|medical|dental|vision (?:insurance|plan|cover)/i,
    ],
    [
      'retire',
      'Retirement plan',
      /401\s?\(?k\)?|pension|retirement (?:plan|savings)|rrsp|superannuation/i,
    ],
    ['equity', 'Shares', /stock options?|\brsus?\b|\bespp\b|\bequity\b/i],
    ['bonus', 'Bonus', /\bbonus(?:es)?\b|profit[- ]sharing/i],
    ['leave', 'Paid time off', /paid time off|\bpto\b|vacation|annual leave|paid holidays/i],
    ['parental', 'Parental leave', /parental leave|maternity|paternity|family leave/i],
    [
      'learning',
      'Learning budget',
      /learning (?:budget|stipend|allowance)|education (?:budget|stipend|allowance)|tuition|training budget|conference budget/i,
    ],
    [
      'home',
      'Home office budget',
      /home office|remote (?:stipend|allowance)|equipment (?:budget|allowance|stipend)|work from home (?:stipend|allowance)/i,
    ],
    ['wellness', 'Wellness', /wellness|gym (?:membership|allowance)|mental health/i],
    ['relocation', 'Relocation help', /relocation/i],
    [
      'visa',
      'Visa sponsorship',
      /visa sponsorship|sponsor(?:s|ing)? (?:a |your )?(?:work )?visas?/i,
    ],
    [
      'commute',
      'Commute or meals',
      /commuter|transit|free (?:lunch|meals|food)|meal (?:allowance|vouchers?)/i,
    ],
  ];

  const DEGREES = [
    ['PhD', /\bph\.?\s?d\b|doctorate|doctoral/i],
    ["Master's", /master'?s|\bm\.?sc\b|\bmba\b|graduate degree/i],
    [
      "Bachelor's",
      /bachelor'?s|\bb\.?sc\b|\bb\.?a\b|\bb\.?s\b|undergraduate degree|university degree|college degree|degree in /i,
    ],
  ];

  const textOf = (job) =>
    String(record(job).description ?? '')
      .replace(/\s+/g, ' ')
      .trim();

  /** The words around a match, cut at sentence ends, for the member to check in the posting. */
  function quoteAround(text, index, length) {
    const from = Math.max(0, index - 60);
    const to = index + length + 60;
    const before = text.slice(from, index);
    const after = text.slice(index + length, to);
    const start = Math.max(
      before.lastIndexOf('. '),
      before.lastIndexOf('! '),
      before.lastIndexOf('? '),
    );
    const end = after.search(/[.!?](?:\s|$)/);
    // A cut inside a sentence keeps whole words and shows that more was said.
    let lead = before;
    if (start >= 0) lead = before.slice(start + 2);
    else if (from > 0) lead = `…${before.replace(/^\S*\s/, '')}`;
    let tail = after;
    if (end >= 0) tail = after.slice(0, end);
    else if (to < text.length) tail = `${after.replace(/\s\S*$/, '')}…`;
    return words(`${lead}${text.slice(index, index + length)}${tail}`, 220);
  }

  /** The stock phrases found in a posting, with what each usually means. */
  function decodePosting(job) {
    const text = textOf(job);
    if (!text) return [];
    const order = { watch: 0, note: 1, good: 2 };
    return PHRASES.map(([id, kind, pattern, label, meaning]) => {
      const match = pattern.exec(text);
      return match
        ? { id, kind, label, meaning, quote: quoteAround(text, match.index, match[0].length) }
        : null;
    })
      .filter(Boolean)
      .sort((a, b) => order[a.kind] - order[b.kind]);
  }

  /** The most years of experience the posting asks for as a minimum. */
  function yearsAsked(text) {
    const pattern =
      /(\d{1,2})\s*\+?\s*(?:(?:-|–|—|to)\s*(\d{1,2})\s*\+?\s*)?(?:years?|yrs?)(?:['’]?\s+(?:of\s+)?(?:[\w/&-]+\s+){0,4}?experience|\s+(?:of\s+)?experience)/gi;
    let most = 0;
    let range = '';
    for (const match of text.matchAll(pattern)) {
      const low = Number(match[1]);
      const high = Number(match[2]);
      if (low > 30 || low <= most) continue;
      most = low;
      range = high > low && high <= 40 ? `${low} to ${high} years` : `${low}+ years`;
    }
    return most ? { years: most, text: range } : null;
  }

  /** What the posting asks for and offers, read from its text. */
  function postingBrief(job) {
    const value = record(job);
    const text = textOf(value);
    const insights = record(value.insights);
    const count = text ? text.split(' ').length : 0;
    const degree = DEGREES.find(([, pattern]) => pattern.test(text));
    const unsaid = [];
    if (!record(insights.salary).display && !record(insights.salary).min) unsaid.push('Pay');
    if (!words(value.location)) unsaid.push('Place');
    if (!list(insights.employmentTypes).length) unsaid.push('Job type');
    if (!insights.validThrough) unsaid.push('Closing date');
    return {
      words: count,
      minutes: count ? Math.max(1, Math.round(count / 220)) : 0,
      years: yearsAsked(text),
      degree: degree
        ? {
            level: degree[0],
            orExperience:
              /or equivalent (?:practical |work |relevant )?experience|equivalent experience/i.test(
                text,
              ),
          }
        : null,
      benefits: BENEFITS.filter(([, , pattern]) => pattern.test(text)).map(([id, label]) => ({
        id,
        label,
      })),
      unsaid: count ? unsaid : [],
    };
  }

  const BY_FAMILY = {
    'software engineer': [
      'How do you test and release your work so that it is safe to change later?',
      'Tell me about a production problem you helped solve. How did you find the cause?',
    ],
    designer: [
      'Walk me through a design you changed after testing it with people.',
      'How do you decide between what users ask for and what the product needs?',
    ],
    'product manager': [
      'How do you decide what not to build?',
      'Tell me about a launch that went wrong and what you changed afterward.',
    ],
    'sales professional': [
      'Walk me through a deal you lost and what you learned from it.',
      'How do you build pipeline in a quarter that starts empty?',
    ],
    marketer: [
      'Tell me about a campaign that did not work. How did you know?',
      'How do you decide where to spend a small budget?',
    ],
    'people professional': [
      'How do you fill a role when few people apply?',
      'Tell me about a hard conversation you had with a manager about a hire.',
    ],
    'operations professional': [
      'Describe a process you made simpler. What did it cost and save?',
      'How do you handle a customer who is right about the problem but wrong about the fix?',
    ],
  };
  const SKILL_QUESTIONS = [
    (skill) => `Tell me about a project where you used ${skill}. What was hard about it?`,
    (skill) => `What mistake do people often make with ${skill}?`,
    (skill) => `When is ${skill} the wrong choice?`,
    (skill) => `How would you explain ${skill} to a new teammate?`,
  ];

  /** Questions to practice before an interview, built from the posting's own words. */
  function practiceQuestions(job) {
    const value = record(job);
    const title = words(value.title, 120) || 'this role';
    const company = words(value.company, 80) || 'this company';
    const insights = record(value.insights);
    const senior = /senior|staff|principal|lead|head|director|manager|vp\b/i.test(
      `${title} ${words(insights.seniority, 40)}`,
    );
    const family = globalThis.__linearJobKitParts?.roleFamily?.(title)?.noun || '';
    const skills = list(insights.skills)
      .map((skill) => words(skill, 40))
      .filter(Boolean)
      .slice(0, 4);
    const brief = postingBrief(value);
    const found = decodePosting(value);
    const ask = [
      'What does success look like in the first six months?',
      ...(brief.unsaid.includes('Pay') || found.some(({ id }) => id === 'competitive')
        ? ['What is the pay range for this role?']
        : []),
      ...found
        .filter(({ kind }) => kind === 'watch')
        .slice(0, 2)
        .map(
          ({ label }) =>
            `The posting mentions “${label.toLowerCase()}”. What does that look like on this team?`,
        ),
      'Why is this role open now?',
    ];
    return [
      {
        group: 'You and the role',
        items: [
          `Why do you want to be ${/^[aeiou]/i.test(title) ? 'an' : 'a'} ${title} at ${company}?`,
          'Walk me through your background and what led you here.',
          'What would you want to get done in your first 90 days?',
        ],
      },
      ...(skills.length
        ? [
            {
              group: 'Skills in the posting',
              items: skills.map((skill, index) =>
                SKILL_QUESTIONS[index % SKILL_QUESTIONS.length](skill),
              ),
            },
          ]
        : []),
      {
        group: 'How you work',
        items: [
          senior
            ? 'Tell me about a decision you made without all the facts.'
            : 'Tell me about something you learned quickly to get a job done.',
          'Describe a disagreement with a teammate and how it ended.',
          senior
            ? 'How have you helped someone on your team get better at their work?'
            : 'Tell me about feedback that changed how you work.',
          ...(BY_FAMILY[family] || []),
        ],
      },
      { group: 'Ask them', items: ask.slice(0, 4) },
    ];
  }

  const questionsAsText = (job) =>
    practiceQuestions(job)
      .map(({ group, items }) => `${group}\n${items.map((item) => `- ${item}`).join('\n')}`)
      .join('\n\n');

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    decodePosting,
    postingBrief,
    practiceQuestions,
    questionsAsText,
  };
})();
