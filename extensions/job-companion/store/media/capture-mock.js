(() => {
  const params = new URLSearchParams(parent.location.search);
  const fixtureState = params.get('state') || 'detected';
  const version = globalThis.frameElement?.dataset?.version || '0.9.0';
  const day = (offset, hour = 10) => {
    const date = new Date();
    date.setHours(hour, 0, 0, 0);
    date.setDate(date.getDate() + offset);
    return date.toISOString();
  };
  const storage = {
    linearJobSeenVersion: version,
    linearJobLearnFlags: { at: Date.now(), flags: {} },
    linearJobWeeklyGoal: 15,
    // Applications on each of the last nine days, newest first.
    linearJobActivityV1: [1, 2, 1, 3, 2, 1, 2, 1, 1].flatMap((count, back) =>
      Array.from({ length: count }, (_, index) => ({
        at: day(-back, 9 + index),
        status: 'applied',
        key: `fixture-${back}-${index}`,
        title: 'Fixture role',
        company: 'Fixture employer',
      })),
    ),
    linearJobReminders: {
      r1: {
        fingerprint: 'r1',
        title: 'Design Engineer',
        company: 'Brightline Studio',
        canonicalUrl: 'https://careers.brightline.example/design-engineer',
        targetDate: day(-1, 9),
      },
      r2: {
        fingerprint: 'r2',
        title: 'Frontend Platform Engineer',
        company: 'Harbor Health',
        canonicalUrl: 'https://jobs.harbor.example/frontend-platform',
        targetDate: day(0, 8),
      },
    },
    linearJobRecentJobsV1: [
      {
        title: 'Design Engineer',
        company: 'Brightline Studio',
        location: 'Remote',
        status: 'interviewing',
        url: 'https://careers.brightline.example/design-engineer',
        visitedAt: Date.now() - 3 * 3600_000,
      },
      {
        title: 'Frontend Platform Engineer',
        company: 'Harbor Health',
        location: 'Chicago, IL',
        status: 'applied',
        url: 'https://jobs.harbor.example/frontend-platform',
        visitedAt: Date.now() - 26 * 3600_000,
      },
      {
        title: 'Product Engineer, Growth',
        company: 'Cobalt Freight',
        location: 'Remote',
        status: 'saved',
        url: 'https://cobalt.example/careers/growth',
        visitedAt: Date.now() - 52 * 3600_000,
      },
    ],
  };
  const job = {
    url: 'https://jobs.northstarlabs.example/product-engineer',
    canonicalUrl: 'https://jobs.northstarlabs.example/product-engineer',
    fingerprint: 'url:northstar-product-engineer',
    ats: 'greenhouse',
    externalId: 'NS-2048',
    applyUrl: 'https://jobs.northstarlabs.example/product-engineer',
    description: parent.document?.querySelector('.job-copy .copy')?.textContent.trim(),
    title: 'Senior Product Engineer',
    company: 'Northstar Labs',
    location: 'Austin, TX · Remote',
    source: 'jobs.northstarlabs.example',
    embeddedAtsOrigins: [],
    contacts: [
      { name: 'Jordan Lee', role: 'Technical Recruiter', email: 'jordan@northstarlabs.example' },
    ],
    insights: {
      employmentTypes: ['Full-time'],
      workplaceType: 'Remote',
      salary: {
        display: '$165,000–$205,000 per year',
        value: null,
        min: 165000,
        max: 205000,
        currency: 'USD',
        unit: 'year',
      },
      validThrough: day(12).slice(0, 10),
      seniority: 'Senior',
      skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'Accessibility', 'GraphQL'],
      completeness: 96,
      signals: [
        'Structured JobPosting data found',
        'Greenhouse posting identity found',
        'Remote arrangement identified',
        'Compensation disclosed',
      ],
      postingHealth: { score: 92, riskLevel: 'low', ageDays: 6, flags: [] },
      policySignals: { sponsorship: 'yes', clearance: 'none', citizenshipRequired: false },
    },
  };
  if (params.get('post')) {
    job.post = {
      kind: 'linkedin-post',
      url: 'https://www.linkedin.com/feed/update/urn:li:activity:7390000000000000000',
      author: 'Priya Raman',
      authorHeadline: 'Engineering Manager at Northstar Labs · Hiring',
      postedAgo: '2d',
      roles: ['Senior Product Engineer', 'Staff Platform Engineer', 'Design Engineer'],
    };
    job.contacts = [
      { name: 'Priya Raman', role: 'Engineering Manager', source: 'linkedin-post-author' },
    ];
  }
  const settings = {
    apiBase: 'https://linearbits.com',
    appBase: 'https://linearbits.com/jobs',
    connected: true,
  };
  const statusForFixture = () => {
    if (fixtureState === 'applied' || fixtureState === 'track')
      return {
        status: 'applied',
        queued: false,
        offline: false,
        matchScore: 84,
        matchVerdict: 'strong',
      };
    if (fixtureState === 'offline') {
      return {
        status: 'saved',
        queued: true,
        offline: true,
        error: 'Offline — showing locally cached status.',
      };
    }
    return {
      status: 'untracked',
      queued: false,
      offline: false,
      matchScore: 84,
      matchVerdict: 'strong',
    };
  };
  const aiState = {
    ok: true,
    enabled: true,
    permission: true,
    connected: true,
    status: { enabled: true, mode: 'auto', queued: 6, needsUser: 1 },
    active:
      fixtureState === 'apply'
        ? {
            title: 'Platform Engineer',
            company: 'Cobalt Freight',
            step: 'Answering 3 screening questions',
          }
        : null,
    last: { title: 'Design Engineer', company: 'Brightline Studio', outcome: 'submitted' },
    pausedUntil: 0,
    recentEvents: [
      { step: 'open', detail: 'Opened the Cobalt Freight apply page' },
      { step: 'fill', detail: 'Filled 14 fields from your vault' },
      { step: 'upload', detail: 'Attached Taylor-Morgan-Resume.pdf' },
    ],
    appUrl: 'https://linearbits.com/jobs/apply/ai',
  };
  const siteOrder = [
    'linkedin',
    'indeed',
    'glassdoor',
    'ziprecruiter',
    'google',
    'dice',
    'builtin',
    'wellfound',
  ];
  let home = {
    sites: { view: params.get('view') === 'list' ? 'list' : 'grid', order: siteOrder, custom: [] },
    search: {
      set: true,
      current: { role: 'Product engineer', place: '', posted: 'week', remote: true, type: '' },
      saved: [
        { role: 'Product engineer', place: '', posted: 'week', remote: true, type: '' },
        { role: 'Design engineer', place: 'Austin, TX', posted: '', remote: false, type: '' },
      ],
    },
    rounds: { day: new Date().toLocaleDateString('en-CA'), done: ['linkedin', 'indeed'] },
    reminder: { on: true, time: '09:00', weekdaysOnly: true },
    skipped: ['Initech'],
    compare: [
      {
        url: 'https://careers.brightline.example/design-engineer',
        title: 'Design Engineer',
        company: 'Brightline Studio',
        place: 'Remote',
        workplace: 'Remote',
        pay: '$150,000–$175,000 per year',
        match: 78,
        needs: { met: 3, total: 4 },
      },
    ],
    openJobCount: 3,
  };
  const keepHome = (next) => {
    home = { ...home, ...next };
    return { ok: true, ...next };
  };
  const deskMessage = globalThis.createCaptureDesk({ job, day });
  const sendMessage = async (message) => {
    if (/^(?:journal|tools):/.test(message?.action || '')) return deskMessage(message);
    switch (message?.action) {
      case 'sites:getHome':
        return { ok: true, ...home };
      case 'sites:save':
        return keepHome({ sites: message.sites });
      case 'sites:saveSearch':
        return keepHome({ search: { ...home.search, ...message.search, set: true } });
      case 'sites:open':
      case 'sites:markOpened':
        return {
          ...keepHome({
            rounds: { ...home.rounds, done: [...new Set([...home.rounds.done, ...message.ids])] },
          }),
          opened: message.ids,
          left: 0,
        };
      case 'sites:resetRounds':
        return keepHome({ rounds: { ...home.rounds, done: [] } });
      case 'sites:setReminder':
        return keepHome({ reminder: message.reminder });
      case 'sites:setCompare':
        return keepHome({ compare: message.compare });
      case 'sites:getOpenJobs':
        return {
          ok: true,
          jobs: [
            {
              id: 1,
              title: 'Senior Product Engineer',
              host: 'jobs.northstarlabs.example',
              url: job.url,
              status: 'untracked',
            },
            {
              id: 2,
              title: 'Platform Engineer',
              host: 'cobalt.example',
              url: 'https://cobalt.example/2',
              status: 'untracked',
            },
            {
              id: 3,
              title: 'Design Engineer',
              host: 'careers.brightline.example',
              url: 'https://careers.brightline.example/3',
              status: 'saved',
            },
          ],
        };
      case 'getSettings':
        return { ok: true, settings };
      case 'inspect':
        return {
          ok: true,
          job,
          status: statusForFixture(),
          settings,
          tracking: fixtureState === 'settings',
          canDisableTracking: true,
          capabilities: { disableTracking: true, diagnostics: true },
          outboxCount: fixtureState === 'offline' ? 2 : 0,
          tabId: 42,
        };
      case 'getCompanionBootstrap':
        return {
          ok: true,
          activeResumeId: 'r-1',
          profileSummary: { skills: ['TypeScript', 'React', 'Node.js', 'Accessibility', 'CSS'] },
          preferences: {
            remotePref: 'remote',
            minSalary: 150000,
            salaryCurrency: 'USD',
            jobTypes: ['full_time'],
          },
          features: { auto_apply: 'granted', ai_resume: 'upgrade' },
        };
      case 'aiApply:getState':
        return aiState;
      case 'listResumes':
        return {
          ok: true,
          activeResumeId: 'r-1',
          items: [
            {
              id: 'r-1',
              name: 'Product Engineer 2026',
              isActive: true,
              variants: [{ id: 'v1', title: 'Northstar tailored' }],
            },
            { id: 'r-2', name: 'Frontend focus' },
          ],
        };
      case 'getInboxSummary':
        return {
          ok: true,
          address: 'taylor.morgan@careers.linearbits.example',
          unreadCount: 1,
          items: [
            {
              id: 'm1',
              subject: 'Verify your Northstar Labs account',
              code: '482915',
              from: 'Northstar Careers',
            },
          ],
        };
      case 'scoreAts':
        return {
          ok: true,
          overallScore: 84,
          verdict: 'Strong',
          matchedKeywords: ['TypeScript', 'React', 'Node.js', 'Accessibility'],
          missingKeywords: ['PostgreSQL', 'GraphQL'],
          suggestions: ['Mention the PostgreSQL work from your Cobalt Freight role.'],
          source: 'server',
        };
      case 'getNotesTags':
        return {
          ok: true,
          notes:
            fixtureState === 'track'
              ? 'Referred by Sam on the platform team. Range confirmed on the recruiter screen.'
              : '',
          tags: fixtureState === 'track' ? ['referral', 'remote'] : [],
        };
      case 'getOverlayPrefs':
        return { ok: true, prefs: { pillEnabled: true, snoozedDomains: [] } };
      case 'getCustomFieldRules':
        return { ok: true, rules: [] };
      case 'getOutboxDetails':
        return {
          ok: true,
          items:
            fixtureState === 'offline'
              ? [
                  { id: 'o1', title: 'Senior Product Engineer', attempts: 2 },
                  { id: 'o2', title: 'Product Engineer, Growth', attempts: 3 },
                ]
              : [],
        };
      case 'checkDuplicate':
        return { ok: true, duplicate: false };
      case 'catalogMatch': {
        const variant = params.get('catalog') || 'matched';
        const company = { id: 'c1', name: 'Northstar Labs', slug: 'northstar-labs', openRoles: 14 };
        const companyRoles = [
          {
            id: '7c1d4f2e-0000-4000-8000-000000000002',
            title: 'Staff Platform Engineer',
            location: 'Remote',
            postedAt: day(-2),
          },
          {
            id: '7c1d4f2e-0000-4000-8000-000000000003',
            title: 'Design Engineer',
            location: 'Austin, TX',
            postedAt: day(-5),
          },
          {
            id: '7c1d4f2e-0000-4000-8000-000000000004',
            title: 'Engineering Manager, Growth',
            location: 'Remote',
            postedAt: day(-9),
          },
        ];
        if (variant === 'new') {
          return {
            ok: true,
            matched: false,
            confidence: 'none',
            candidates: [],
            company,
            companyRoles,
          };
        }
        if (variant === 'possible') {
          return {
            ok: true,
            matched: true,
            confidence: 'possible',
            matchedBy: 'title',
            job: {
              id: '7c1d4f2e-0000-4000-8000-000000000005',
              title: 'Senior Product Engineer, Workflows',
            },
            candidates: [
              {
                id: '7c1d4f2e-0000-4000-8000-000000000005',
                title: 'Senior Product Engineer, Workflows',
                location: 'Remote (US)',
                postedAt: day(-3),
              },
              {
                id: '7c1d4f2e-0000-4000-8000-000000000006',
                title: 'Product Engineer',
                location: 'Austin, TX',
                postedAt: day(-12),
              },
            ],
            company,
            companyRoles,
          };
        }
        return {
          ok: true,
          matched: true,
          confidence: 'exact',
          matchedBy: 'atsId',
          job: {
            id: '7c1d4f2e-0000-4000-8000-000000000001',
            title: 'Senior Product Engineer',
            company: 'Northstar Labs',
            workMode: 'Remote',
            seniority: 'Senior',
            source: 'Greenhouse',
            postedAt: day(-6),
            applyUrl: job.applyUrl,
            origin: 'public_catalog',
            status: 'active',
            lastSeenAt: day(-1),
          },
          candidates: [],
          company,
          companyRoles,
        };
      }
      case 'getDiagnostics':
      case 'diagnostics':
        return {
          ok: true,
          diagnostics: {
            connected: true,
            tracking: fixtureState === 'settings',
            queueCount: fixtureState === 'offline' ? 2 : 0,
            cachedStatusCount: 1,
            lastSyncAt: fixtureState === 'offline' ? '' : new Date().toISOString(),
          },
        };
      case 'previewAutofill':
        return {
          ok: true,
          provider: 'Greenhouse',
          preview: [
            { key: 'first', label: 'First name', strategy: 'vault', nextValue: 'Taylor' },
            { key: 'last', label: 'Last name', strategy: 'vault', nextValue: 'Morgan' },
            {
              key: 'email',
              label: 'Email',
              strategy: 'vault',
              nextValue: 'taylor.morgan@example.test',
            },
            {
              key: 'linkedin',
              label: 'LinkedIn profile',
              strategy: 'vault',
              nextValue: 'https://linkedin.example/in/taylor-morgan',
            },
            {
              key: 'why',
              label: 'Why Northstar?',
              strategy: 'library',
              nextValue:
                'I enjoy building calm, high-quality tools that make complex work feel simple.',
            },
          ],
        };
      case 'save':
        return { ok: true, status: 'saved', queued: fixtureState === 'offline', outboxCount: 0 };
      case 'markApplied':
        return { ok: true, status: 'applied', queued: fixtureState === 'offline', outboxCount: 0 };
      case 'fill':
        return { ok: true, count: 4 };
      case 'enableTracking':
        return { ok: true, tracking: true };
      case 'disableTracking':
        return {
          ok: true,
          tracking: false,
          patterns: ['https://jobs.northstarlabs.example/*'],
          requestedPatterns: ['https://jobs.northstarlabs.example/*'],
          unregistered: true,
          permissionsRemoved: true,
        };
      case 'flushOutbox':
        return { ok: true, delivered: 2, remaining: 0 };
      case 'testConnection':
        return { ok: true, connected: true, account: { id: 'fictional-account' } };
      case 'setSettings':
        return { ok: true, settings: { ...settings, connected: !message.settings?.clearToken } };
      default:
        return { ok: true };
    }
  };

  globalThis.chrome = {
    runtime: {
      getManifest: () => ({ version }),
      sendMessage,
      onMessage: { addListener() {} },
    },
    permissions: {
      contains: async () => true,
      request: async () => true,
      remove: async () => true,
    },
    storage: {
      local: {
        async get(key) {
          if (typeof key === 'string') return { [key]: storage[key] };
          return { ...storage };
        },
        async set(values) {
          Object.assign(storage, values);
        },
        async remove(key) {
          for (const item of Array.isArray(key) ? key : [key]) delete storage[item];
        },
      },
    },
    tabs: { create: async () => ({ id: 84 }) },
  };
  globalThis.browser = globalThis.chrome;
  try {
    localStorage.removeItem('linearJobViewPrefs');
  } catch {
    // srcdoc frames may not expose storage.
  }
})();
