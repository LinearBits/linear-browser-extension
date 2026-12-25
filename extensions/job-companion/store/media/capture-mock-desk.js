// History and Tools for the capture page: fixture data answered through the same
// kit the extension uses, so the screenshots show what the real screens show.
globalThis.createCaptureDesk = ({ job, day }) => {
  const desk = {
    journal: null,
    nudges: [],
    snippets: [],
    sessions: [],
    sprint: null,
    scratch: '',
    prefs: {},
    lists: null,
    paused: false,
  };
  const seedDesk = (kit) => {
    const at = (back, hour = 10) => Date.parse(day(-back, hour));
    const seen = (back, title, company, host, status, fit, pay, missing = [], extra = {}) => ({
      key: `https://${host}/${title.toLowerCase().replace(/[^a-z]+/g, '-')}`,
      title,
      company,
      location: 'Remote',
      host,
      status,
      fit,
      pay: pay ? `$${pay[0] / 1000}k–$${pay[1] / 1000}k per year` : '',
      payMin: pay?.[0] || 0,
      payMax: pay?.[1] || 0,
      payCurrency: pay ? 'USD' : '',
      missing,
      matched: true,
      lastAt: at(back, 9 + (back % 7)),
      firstAt: at(back + (extra.visits ? 6 : 0)),
      ...extra,
    });
    desk.journal = kit.normalizeJournal([
      {
        ...seen(
          3,
          job.title,
          job.company,
          'jobs.northstarlabs.example',
          'untracked',
          84,
          [150000, 190000],
          ['GraphQL', 'PostgreSQL'],
        ),
        key: job.canonicalUrl,
        pay: '$150,000–$190,000 per year',
        visits: 2,
        firstAt: at(9),
        marks: { pay: kit.textMark('$150,000–$190,000 per year'), title: kit.textMark(job.title) },
      },
      seen(
        1,
        'Staff Platform Engineer',
        'Northstar Labs',
        'jobs.northstarlabs.example',
        'applied',
        71,
        [180000, 220000],
        ['Kubernetes', 'GraphQL'],
      ),
      seen(
        0,
        'Design Engineer',
        'Brightline Studio',
        'careers.brightline.example',
        'untracked',
        78,
        [150000, 175000],
        ['Figma tokens'],
        { later: true },
      ),
      seen(
        1,
        'Frontend Platform Engineer',
        'Harbor Health',
        'jobs.harbor.example',
        'interviewing',
        88,
        [160000, 185000],
        ['GraphQL'],
      ),
      seen(
        2,
        'Product Engineer, Growth',
        'Cobalt Freight',
        'cobalt.example',
        'saved',
        74,
        [140000, 165000],
        ['PostgreSQL', 'Experimentation'],
      ),
      seen(
        2,
        'Senior Frontend Engineer',
        'Lumen Pay',
        'boards.greenhouse.io',
        'applied',
        81,
        [170000, 200000],
        ['GraphQL'],
      ),
      seen(
        4,
        'UI Engineer',
        'Quill Docs',
        'jobs.lever.co',
        'untracked',
        69,
        null,
        ['Rust', 'PostgreSQL'],
        { later: true },
      ),
      seen(
        5,
        'Full Stack Engineer',
        'Tidewater',
        'linkedin.com',
        'rejected',
        64,
        [130000, 150000],
        ['Kubernetes', 'Go'],
      ),
      seen(
        6,
        'Product Engineer',
        'Atlas Robotics',
        'boards.greenhouse.io',
        'applied',
        77,
        [155000, 180000],
        ['PostgreSQL'],
      ),
      seen(8, 'Web Engineer', 'Fernway', 'linkedin.com', 'untracked', 58, null, [
        'Go',
        'Kubernetes',
        'GraphQL',
      ]),
      seen(
        9,
        'Senior Software Engineer',
        'Marlow Bank',
        'linkedin.com',
        'offer',
        86,
        [175000, 210000],
        [],
      ),
      seen(
        12,
        'Frontend Engineer',
        'Pine Analytics',
        'jobs.lever.co',
        'applied',
        73,
        [135000, 160000],
        ['GraphQL'],
      ),
      seen(13, 'Design Technologist', 'Oak & Ember', 'indeed.com', 'untracked', 61, null, [
        'Figma tokens',
      ]),
      seen(
        15,
        'Software Engineer II',
        'Kestrel',
        'linkedin.com',
        'no_response',
        70,
        [140000, 170000],
        ['PostgreSQL'],
      ),
      seen(
        19,
        'Product Engineer',
        'Sable',
        'boards.greenhouse.io',
        'applied',
        79,
        [150000, 185000],
        [],
      ),
      seen(23, 'UX Engineer', 'Juniper Labs', 'indeed.com', 'untracked', 66, null, ['Go']),
      seen(
        27,
        'Senior Product Engineer',
        'Driftwood',
        'linkedin.com',
        'saved',
        75,
        [160000, 190000],
        ['GraphQL', 'Kubernetes'],
      ),
      seen(
        34,
        'Frontend Engineer',
        'Halcyon',
        'jobs.lever.co',
        'rejected',
        62,
        [120000, 145000],
        ['PostgreSQL'],
      ),
      seen(41, 'Web Platform Engineer', 'Corvid', 'linkedin.com', 'applied', 72, null, [
        'Kubernetes',
      ]),
      seen(
        55,
        'Software Engineer',
        'Bramble',
        'indeed.com',
        'untracked',
        55,
        [115000, 140000],
        ['Go', 'GraphQL'],
      ),
    ]);
    desk.nudges = kit.normalizeNudges([
      {
        url: desk.journal.find(({ later }) => later).key,
        title: 'Design Engineer',
        company: 'Brightline Studio',
        at: kit.nudgeTime('tomorrow'),
      },
    ]);
    desk.snippets = kit.normalizeSnippets(
      kit.STARTER_SNIPPETS.map((snippet, index) => ({ ...snippet, uses: [9, 4, 2, 0, 0][index] })),
    );
    desk.sessions = kit.normalizeSessions([
      {
        name: 'Fintech roles to finish',
        at: at(1),
        tabs: [
          {
            url: 'https://boards.greenhouse.io/lumenpay/jobs/1',
            title: 'Senior Frontend Engineer · Lumen Pay',
          },
          {
            url: 'https://jobs.lever.co/marlow/2',
            title: 'Senior Software Engineer · Marlow Bank',
          },
          { url: 'https://www.linkedin.com/jobs/view/3', title: 'Software Engineer II · Kestrel' },
        ],
      },
    ]);
    desk.scratch = 'Northstar: ask about on-call. Recruiter is Jordan.\nTarget: $185k base.';
    desk.sprint = {
      log: [
        { at: at(0, 8), minutes: 25, applied: 2 },
        { at: at(1), minutes: 45, applied: 3 },
      ],
    };
  };
  const deskMessage = (message) => {
    const kit = globalThis.LinearJobKit;
    if (!desk.journal) seedDesk(kit);
    const ok = (value = {}) => ({ ok: true, ...value });
    const waiting = () => desk.nudges.filter(({ fired }) => !fired);
    switch (message.action) {
      case 'journal:visit': {
        const visit = kit.visitFromJob(message.job, message);
        if (!visit || desk.paused) return ok({ entry: null });
        const result = kit.recordVisit(desk.journal, visit);
        desk.journal = result.journal;
        return ok({
          entry: result.entry,
          seen: kit.seenText(result.entry),
          change: kit.changeText(result.entry),
          company: kit.companyMemory(desk.journal, result.entry.company, result.entry.key),
          nudge: waiting().find(({ url }) => url === result.entry.key) || null,
          isNew: result.isNew,
        });
      }
      case 'journal:list': {
        const found = kit.searchJournal(desk.journal, {
          query: message.query,
          filter: message.filter,
        });
        return ok({
          entries: found,
          found: found.length,
          counts: kit.journalCounts(desk.journal),
          nudges: desk.nudges,
          paused: desk.paused,
        });
      }
      case 'journal:home':
        return ok({
          later: desk.journal.filter(({ later }) => later).length,
          nudges: waiting().length,
          nextNudge: waiting()[0] || null,
          recent: desk.journal
            .filter(({ key, status }) => key !== message.exceptKey && status === 'untracked')
            .slice(0, 3),
          total: desk.journal.length,
        });
      case 'journal:stats':
        return ok({
          stats: kit.journalStats(desk.journal),
          skills: kit.skillGaps(desk.journal),
          pay: kit.payStats(desk.journal),
        });
      case 'journal:setLater':
        desk.journal = kit.patchEntry(desk.journal, message.key, { later: message.later === true });
        return ok({ later: message.later === true, key: message.key });
      case 'journal:forget':
        desk.journal = kit.removeEntry(desk.journal, message.key);
        return ok();
      case 'journal:clear':
        desk.journal = [];
        return ok();
      case 'journal:setPaused':
        desk.paused = message.paused === true;
        return ok({ paused: desk.paused });
      case 'journal:export':
        return ok({
          name: 'job-companion-history.csv',
          type: 'text/csv',
          text: kit.journalCsv(desk.journal),
        });
      case 'journal:setNudge':
        desk.nudges = kit.setNudge(desk.nudges, {
          url: message.url,
          title: message.title,
          company: message.company,
          at: kit.nudgeTime(message.preset),
        });
        return ok({
          nudges: desk.nudges,
          nudge: desk.nudges.find(({ url }) => url === message.url) || null,
        });
      case 'journal:removeNudge':
        desk.nudges = desk.nudges.filter(({ id, url }) => id !== message.id && url !== message.url);
        return ok({ nudges: desk.nudges });
      case 'tools:get':
        return ok({
          snippets: desk.snippets,
          sessions: desk.sessions,
          sprint: kit.normalizeSprint(desk.sprint),
          scratch: desk.scratch,
          prefs: kit.normalizeToolPrefs(desk.prefs),
          checklistTemplate: kit.normalizeChecklists(desk.lists).template,
        });
      case 'tools:saveSnippets':
        desk.snippets = kit.normalizeSnippets(message.snippets);
        return ok({ snippets: desk.snippets });
      case 'tools:insertSnippet':
        return {
          ok: false,
          error: 'Click the field first, then insert. The text was copied instead.',
        };
      case 'tools:parkTabs':
        desk.sessions = kit.normalizeSessions([
          {
            name: message.name,
            at: Date.now(),
            tabs: [
              { url: job.url, title: job.title },
              { url: 'https://www.linkedin.com/jobs/', title: 'Jobs · LinkedIn' },
            ],
          },
          ...desk.sessions,
        ]);
        return ok({ sessions: desk.sessions, parked: 2 });
      case 'tools:openSession':
        return ok({ opened: desk.sessions.find(({ id }) => id === message.id)?.tabs.length || 0 });
      case 'tools:removeSession':
        desk.sessions = desk.sessions.filter(({ id }) => id !== message.id);
        return ok({ sessions: desk.sessions });
      case 'tools:sprint':
        return ok({ sprint: kit.normalizeSprint(desk.sprint), applied: 1 });
      case 'tools:startSprint':
        desk.sprint = kit.startSprint(desk.sprint, {
          minutes: message.minutes,
          goal: message.goal,
          applied: 0,
        });
        return ok({ sprint: desk.sprint, applied: 1 });
      case 'tools:stopSprint':
        desk.sprint = kit.endSprint(desk.sprint, { applied: 1 });
        return ok({ sprint: desk.sprint, made: 1, goal: 0 });
      case 'tools:getChecklist':
        return ok({ items: kit.checklistFor(desk.lists, message.key), saved: false });
      case 'tools:saveChecklist':
        desk.lists = kit.saveChecklist(desk.lists, message.key, message.items, message.title);
        return ok({ items: desk.lists.jobs[message.key]?.items || [] });
      case 'tools:saveChecklistTemplate':
        desk.lists = kit.normalizeChecklists({
          ...kit.normalizeChecklists(desk.lists),
          template: message.template,
        });
        return ok({ template: desk.lists.template });
      case 'tools:saveScratch':
        desk.scratch = kit.normalizeScratch(message.text);
        return ok({ scratch: desk.scratch });
      case 'tools:setPrefs':
        desk.prefs = kit.normalizeToolPrefs({
          ...kit.normalizeToolPrefs(desk.prefs),
          ...message.prefs,
        });
        return ok({ prefs: desk.prefs });
      default:
        return ok();
    }
  };
  return deskMessage;
};
