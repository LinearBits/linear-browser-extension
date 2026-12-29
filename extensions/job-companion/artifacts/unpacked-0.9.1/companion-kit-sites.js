// The job sites Companion can open, and the address each one searches at.
// `search` is present only where the site takes a search in its link; every other
// site opens on its jobs page. {role} and {place} are typed words, {role-slug}
// and {place-slug} the same words as a path. `placed` is used when a place is set.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const SITE_GROUPS = Object.freeze([
    { id: 'popular', name: 'Popular' },
    { id: 'tech', name: 'Tech and startups' },
    { id: 'remote', name: 'Remote' },
    { id: 'contract', name: 'Contract and freelance' },
    { id: 'student', name: 'Students and early career' },
    { id: 'public', name: 'Government and nonprofit' },
    { id: 'field', name: 'By field' },
    { id: 'world', name: 'Outside the US' },
  ]);

  const site = (group, id, name, url, search = '', extra = {}) =>
    Object.freeze({ id, name, group, url, ...(search ? { search } : {}), ...extra });

  // prettier-ignore

  const JOB_SITES = Object.freeze([
    site('popular', 'linkedin', 'LinkedIn', 'https://www.linkedin.com/jobs/', 'https://www.linkedin.com/jobs/search/?keywords={role}&location={place}', {
      posted: { day: 'f_TPR=r86400', week: 'f_TPR=r604800', month: 'f_TPR=r2592000' },
      remote: 'f_WT=2',
      type: { full_time: 'f_JT=F', part_time: 'f_JT=P', contract: 'f_JT=C', internship: 'f_JT=I' },
    }),
    site('popular', 'indeed', 'Indeed', 'https://www.indeed.com/', 'https://www.indeed.com/jobs?q={role}&l={place}', {
      posted: { day: 'fromage=1', week: 'fromage=7', month: 'fromage=30' },
      remotePlace: 'Remote',
      type: { full_time: 'jt=fulltime', part_time: 'jt=parttime', contract: 'jt=contract', internship: 'jt=internship' },
    }),
    site('popular', 'glassdoor', 'Glassdoor', 'https://www.glassdoor.com/Job/index.htm', 'https://www.glassdoor.com/Job/jobs.htm?sc.keyword={role} {place}', {
      posted: { day: 'fromAge=1', week: 'fromAge=7', month: 'fromAge=30' },
      remote: 'remoteWorkType=1',
    }),
    site('popular', 'ziprecruiter', 'ZipRecruiter', 'https://www.ziprecruiter.com/', 'https://www.ziprecruiter.com/jobs-search?search={role}&location={place}', {
      posted: { day: 'days=1', week: 'days=10', month: 'days=30' },
      remote: 'refine_by_location_type=only_remote',
    }),
    site('popular', 'google', 'Google Jobs', 'https://www.google.com/search?q=jobs&udm=8', 'https://www.google.com/search?q={role} jobs {place}&udm=8', { remoteWord: true }),
    site('popular', 'monster', 'Monster', 'https://www.monster.com/jobs/', 'https://www.monster.com/jobs/search?q={role}&where={place}'),
    site('popular', 'careerbuilder', 'CareerBuilder', 'https://www.careerbuilder.com/'),
    site('popular', 'simplyhired', 'SimplyHired', 'https://www.simplyhired.com/', 'https://www.simplyhired.com/search?q={role}&l={place}', { remotePlace: 'Remote' }),
    site('popular', 'adzuna', 'Adzuna', 'https://www.adzuna.com/', 'https://www.adzuna.com/search?q={role}&w={place}'),
    site('popular', 'jooble', 'Jooble', 'https://jooble.org/', 'https://jooble.org/SearchResult?ukw={role}&rgns={place}'),
    site('popular', 'talent', 'Talent.com', 'https://www.talent.com/', 'https://www.talent.com/jobs?k={role}&l={place}', { remotePlace: 'Remote' }),
    site('popular', 'hiringcafe', 'HiringCafe', 'https://hiringcafe.com/'),
    site('popular', 'themuse', 'The Muse', 'https://www.themuse.com/search'),
    site('popular', 'ladders', 'Ladders', 'https://www.theladders.com/', 'https://www.theladders.com/jobs/searchresults-jobs?keywords={role}&location={place}'),
    site('popular', 'snagajob', 'Snagajob', 'https://www.snagajob.com/', 'https://www.snagajob.com/search?q={role}&w={place}'),
    site('popular', 'workable', 'Workable Jobs', 'https://jobs.workable.com/', 'https://jobs.workable.com/search?query={role}&location={place}'),
    site('popular', 'nexxt', 'Nexxt', 'https://www.nexxt.com/', 'https://www.nexxt.com/jobs/search?k={role}&l={place}'),
    site('popular', 'linkup', 'LinkUp', 'https://www.linkup.com/'),
    site('popular', 'jobcase', 'Jobcase', 'https://www.jobcase.com/'),
    site('popular', 'craigslist', 'Craigslist', 'https://www.craigslist.org/about/sites'),

    site('tech', 'dice', 'Dice', 'https://www.dice.com/jobs', 'https://www.dice.com/jobs?q={role}&location={place}', {
      posted: { day: 'filters.postedDate=ONE', week: 'filters.postedDate=SEVEN' },
      remote: 'filters.workplaceTypes=Remote',
      type: { full_time: 'filters.employmentType=FULLTIME', part_time: 'filters.employmentType=PARTTIME', contract: 'filters.employmentType=CONTRACTS' },
    }),
    site('tech', 'builtin', 'Built In', 'https://builtin.com/jobs', 'https://builtin.com/jobs?search={role}', {
      posted: { day: 'daysSinceUpdated=1', week: 'daysSinceUpdated=7', month: 'daysSinceUpdated=30' },
    }),
    site('tech', 'wellfound', 'Wellfound', 'https://wellfound.com/jobs'),
    site('tech', 'wttj', 'Welcome to the Jungle', 'https://www.welcometothejungle.com/en/jobs'),
    site('tech', 'ycombinator', 'Y Combinator', 'https://www.ycombinator.com/jobs'),
    site('tech', 'workatastartup', 'Work at a Startup', 'https://www.workatastartup.com/jobs'),
    site('tech', 'hnhiring', 'Hacker News Hiring', 'https://hnhiring.com/'),
    site('tech', 'levels', 'Levels.fyi', 'https://www.levels.fyi/jobs', 'https://www.levels.fyi/jobs?searchText={role}'),
    site('tech', 'simplify', 'Simplify', 'https://simplify.jobs/jobs', 'https://simplify.jobs/jobs?q={role}'),
    site('tech', 'jobright', 'Jobright', 'https://jobright.ai/jobs'),
    site('tech', 'trueup', 'TrueUp', 'https://www.trueup.io/jobs'),
    site('tech', 'arc', 'Arc', 'https://arc.dev/remote-jobs', 'https://arc.dev/remote-jobs?keyword={role}', { remoteOnly: true }),
    site('tech', 'underdog', 'Underdog.io', 'https://underdog.io/'),

    site('remote', 'weworkremotely', 'We Work Remotely', 'https://weworkremotely.com/', 'https://weworkremotely.com/remote-jobs/search?term={role}', { remoteOnly: true }),
    site('remote', 'remoteok', 'Remote OK', 'https://remoteok.com/', '', { remoteOnly: true }),
    site('remote', 'flexjobs', 'FlexJobs', 'https://www.flexjobs.com/', 'https://www.flexjobs.com/search?searchkeyword={role}', { remoteOnly: true }),
    site('remote', 'remoteco', 'Remote.co', 'https://remote.co/', 'https://remote.co/remote-jobs/search?searchkeyword={role}', { remoteOnly: true }),
    site('remote', 'remotive', 'Remotive', 'https://remotive.com/remote-jobs', 'https://remotive.com/remote-jobs?query={role}', { remoteOnly: true }),
    site('remote', 'himalayas', 'Himalayas', 'https://himalayas.app/jobs', '', { remoteOnly: true }),
    site('remote', 'workingnomads', 'Working Nomads', 'https://www.workingnomads.com/jobs', '', { remoteOnly: true }),
    site('remote', 'justremote', 'JustRemote', 'https://justremote.co/remote-jobs', '', { remoteOnly: true }),
    site('remote', 'jobspresso', 'Jobspresso', 'https://jobspresso.co/remote-work/', '', { remoteOnly: true }),
    site('remote', 'dynamitejobs', 'Dynamite Jobs', 'https://dynamitejobs.com/remote-jobs', '', { remoteOnly: true }),
    site('remote', 'remoterocketship', 'Remote Rocketship', 'https://www.remoterocketship.com/', '', { remoteOnly: true }),

    site('contract', 'upwork', 'Upwork', 'https://www.upwork.com/nx/find-work/', 'https://www.upwork.com/nx/search/jobs/?q={role}'),
    site('contract', 'freelancer', 'Freelancer', 'https://www.freelancer.com/jobs/', 'https://www.freelancer.com/jobs/?keyword={role}'),
    site('contract', 'toptal', 'Toptal', 'https://www.toptal.com/freelance-jobs'),
    site('contract', 'contra', 'Contra', 'https://contra.com/'),
    site('contract', 'braintrust', 'Braintrust', 'https://app.usebraintrust.com/jobs'),
    site('contract', 'guru', 'Guru', 'https://www.guru.com/d/jobs/', 'https://www.guru.com/d/jobs/q/{role-slug}/'),
    site('contract', 'roberthalf', 'Robert Half', 'https://www.roberthalf.com/us/en/jobs'),

    site('student', 'handshake', 'Handshake', 'https://app.joinhandshake.com/job-search'),
    site('student', 'wayup', 'WayUp', 'https://www.wayup.com/'),
    site('student', 'ripplematch', 'RippleMatch', 'https://ripplematch.com/'),
    site('student', 'collegerecruiter', 'College Recruiter', 'https://www.collegerecruiter.com/', 'https://www.collegerecruiter.com/job-search?keyword={role}&location={place}'),
    site('student', 'collegegrad', 'CollegeGrad', 'https://collegegrad.com/jobs'),

    site('public', 'usajobs', 'USAJOBS', 'https://www.usajobs.gov/', 'https://www.usajobs.gov/search/results/?k={role}&l={place}'),
    site('public', 'governmentjobs', 'GovernmentJobs', 'https://www.governmentjobs.com/', 'https://www.governmentjobs.com/jobs?keyword={role}&location={place}'),
    site('public', 'clearancejobs', 'ClearanceJobs', 'https://www.clearancejobs.com/', 'https://www.clearancejobs.com/jobs?keywords={role}'),
    site('public', 'careeronestop', 'CareerOneStop', 'https://www.careeronestop.org/JobSearch/FindJobs/find-jobs.aspx'),
    site('public', 'recruitmilitary', 'RecruitMilitary', 'https://recruitmilitary.com/'),
    site('public', 'idealist', 'Idealist', 'https://www.idealist.org/en/jobs', 'https://www.idealist.org/en/jobs?q={role}'),

    site('field', 'efinancialcareers', 'eFinancialCareers', 'https://www.efinancialcareers.com/jobs', 'https://www.efinancialcareers.com/jobs?q={role}'),
    site('field', 'healthecareers', 'Health eCareers', 'https://www.healthecareers.com/search-jobs'),
    site('field', 'vivian', 'Vivian Health', 'https://www.vivian.com/browse-jobs/'),
    site('field', 'nurse', 'Nurse.com', 'https://www.nurse.com/jobs/'),
    site('field', 'higheredjobs', 'HigherEdJobs', 'https://www.higheredjobs.com/'),
    site('field', 'schoolspring', 'SchoolSpring', 'https://www.schoolspring.com/'),
    site('field', 'dribbble', 'Dribbble', 'https://dribbble.com/jobs', 'https://dribbble.com/jobs?keyword={role}'),
    site('field', 'behance', 'Behance', 'https://www.behance.net/joblist'),
    site('field', 'mediabistro', 'Mediabistro', 'https://www.mediabistro.com/jobs'),
    site('field', 'climatebase', 'Climatebase', 'https://climatebase.org/jobs', 'https://climatebase.org/jobs?q={role}&l={place}'),
    site('field', 'rigzone', 'Rigzone', 'https://www.rigzone.com/oil/jobs/', 'https://www.rigzone.com/oil/jobs/search/?sk={role}'),
    site('field', 'hitmarker', 'Hitmarker', 'https://hitmarker.net/jobs', 'https://hitmarker.net/jobs?keyword={role}'),
    site('field', 'hcareers', 'Hcareers', 'https://www.hcareers.com/jobs'),
    site('field', 'culinaryagents', 'Culinary Agents', 'https://culinaryagents.com/search/jobs', 'https://culinaryagents.com/search/jobs?search[keywords]={role}'),
    site('field', 'poached', 'Poached', 'https://poachedjobs.com/'),
    site('field', 'powertofly', 'PowerToFly', 'https://powertofly.com/jobs/', 'https://powertofly.com/jobs/?keywords={role}'),
    site('field', 'diversityjobs', 'DiversityJobs', 'https://www.diversityjobs.com/'),

    site('world', 'jobbank', 'Job Bank (Canada)', 'https://www.jobbank.gc.ca/', 'https://www.jobbank.gc.ca/jobsearch/jobsearch?searchstring={role}&locationstring={place}'),
    site('world', 'reed', 'Reed (UK)', 'https://www.reed.co.uk/', 'https://www.reed.co.uk/jobs/{role-slug}-jobs', { placed: 'https://www.reed.co.uk/jobs/{role-slug}-jobs-in-{place-slug}' }),
    site('world', 'totaljobs', 'Totaljobs (UK)', 'https://www.totaljobs.com/', 'https://www.totaljobs.com/jobs/{role-slug}', { placed: 'https://www.totaljobs.com/jobs/{role-slug}/in-{place-slug}' }),
    site('world', 'cvlibrary', 'CV-Library (UK)', 'https://www.cv-library.co.uk/', 'https://www.cv-library.co.uk/search-jobs?q={role}&geo={place}'),
    site('world', 'irishjobs', 'IrishJobs', 'https://www.irishjobs.ie/', 'https://www.irishjobs.ie/jobs/{role-slug}', { placed: 'https://www.irishjobs.ie/jobs/{role-slug}/in-{place-slug}' }),
    site('world', 'eures', 'EURES (Europe)', 'https://europa.eu/eures/portal/jv-se/home', 'https://europa.eu/eures/portal/jv-se/search?page=1&resultsPerPage=10&orderBy=BEST_MATCH&keywordsEverywhere={role}'),
    site('world', 'stepstone', 'StepStone (Germany)', 'https://www.stepstone.de/', 'https://www.stepstone.de/jobs/{role-slug}', { placed: 'https://www.stepstone.de/jobs/{role-slug}/in-{place-slug}' }),
    site('world', 'xing', 'XING (Germany)', 'https://www.xing.com/jobs', 'https://www.xing.com/jobs/search?keywords={role}&location={place}'),
    site('world', 'infojobs', 'InfoJobs (Spain)', 'https://www.infojobs.net/', 'https://www.infojobs.net/jobsearch/search-results/list.xhtml?keyword={role}'),
    site('world', 'justjoin', 'Just Join IT (Poland)', 'https://justjoin.it/', 'https://justjoin.it/job-offers/all-locations?keyword={role}'),
    site('world', 'nofluffjobs', 'No Fluff Jobs', 'https://nofluffjobs.com/'),
    site('world', 'wuzzuf', 'Wuzzuf (Egypt)', 'https://wuzzuf.net/', 'https://wuzzuf.net/search/jobs/?q={role}'),
    site('world', 'bayt', 'Bayt (Middle East)', 'https://www.bayt.com/', 'https://www.bayt.com/en/international/jobs/{role-slug}-jobs/'),
    site('world', 'gulftalent', 'GulfTalent', 'https://www.gulftalent.com/jobs'),
    site('world', 'naukri', 'Naukri (India)', 'https://www.naukri.com/', 'https://www.naukri.com/{role-slug}-jobs', { placed: 'https://www.naukri.com/{role-slug}-jobs-in-{place-slug}' }),
    site('world', 'seek', 'SEEK (Australia)', 'https://www.seek.com.au/', 'https://www.seek.com.au/{role-slug}-jobs', { placed: 'https://www.seek.com.au/{role-slug}-jobs/in-{place-slug}' }),
    site('world', 'jobstreet', 'JobStreet (Asia)', 'https://www.jobstreet.com/'),
    site('world', 'computrabajo', 'Computrabajo (Latin America)', 'https://www.computrabajo.com/'),
  ]);

  // The boards Linear Jobs itself links to come first (linear-job find-jobs/jobBoards.ts).
  const DEFAULT_SITE_IDS = Object.freeze([
    'linkedin',
    'indeed',
    'glassdoor',
    'ziprecruiter',
    'google',
    'dice',
    'builtin',
    'wellfound',
  ]);

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    SITE_GROUPS,
    JOB_SITES,
    DEFAULT_SITE_IDS,
  };
})();
