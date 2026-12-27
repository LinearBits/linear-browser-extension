// The template library as one list: the ready messages and answers with their
// variables described, the drafts made from the open job, story themes for
// interviews, and checklists for different kinds of application.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const kit = () => globalThis.__linearJobKitParts;

  const TEMPLATE_GROUPS = Object.freeze([
    { id: 'recruiter', label: 'Recruiters', icon: 'mail' },
    { id: 'referral', label: 'Referrals', icon: 'users' },
    { id: 'connect', label: 'Connection notes', icon: 'link' },
    { id: 'follow', label: 'Follow up', icon: 'clock' },
    { id: 'thanks', label: 'Thank you', icon: 'gift' },
    { id: 'answer', label: 'Application answers', icon: 'pencil' },
    { id: 'pay', label: 'Pay and offers', icon: 'coin' },
    { id: 'schedule', label: 'Scheduling', icon: 'calendar' },
    { id: 'decline', label: 'Saying no', icon: 'x' },
  ]);

  /** The longest text a place takes. `answer` is what Linear Jobs stores; it refuses more. */
  const TEMPLATE_LIMITS = Object.freeze({
    note: { max: 300, where: 'LinkedIn notes take 300 characters, or 200 on some free accounts' },
    inmail: { max: 1900, where: 'LinkedIn InMail takes 1,900 characters' },
    answer: { max: 2000, where: 'Linear Jobs saves answers up to 2,000 characters' },
  });

  const SIGN_OFFS = ['Best regards', 'Best', 'Thank you', 'Thanks', 'Kind regards'];
  const COMMON = {
    contact: { label: 'Their first name', placeholder: 'Sara' },
    company: { label: 'Company', placeholder: 'Northwind' },
    role: { label: 'Role', placeholder: 'Product designer' },
    jobLink: {
      label: 'Link to the posting',
      type: 'url',
      placeholder: 'https://example.com/jobs/12',
      optional: true,
    },
    myName: { label: 'Your name', placeholder: 'Sam Rivera', remember: true },
    myTitle: { label: 'What you do', placeholder: 'Product designer', remember: true },
    myEmail: {
      label: 'Your email',
      type: 'email',
      placeholder: 'name@example.com',
      remember: true,
    },
    mySkills: {
      label: 'Your skills for this role',
      placeholder: 'research, prototyping and testing',
    },
    times: {
      label: 'When you are free',
      placeholder: 'on Tuesday after 14:00',
      options: [
        { value: 'any afternoon this week' },
        { value: 'any morning next week' },
        { value: 'after 17:00 on weekdays' },
      ],
    },
    timeZone: {
      label: 'Time zone',
      placeholder: 'GMT+2',
      options: ['GMT', 'CET', 'EET', 'GST', 'IST', 'EST', 'CST', 'PST'].map((value) => ({ value })),
      optional: true,
      remember: true,
    },
    notice: {
      label: 'Notice period',
      placeholder: '2 weeks',
      options: ['two weeks', 'one month', 'two months', 'three months'].map((value) => ({ value })),
      optional: true,
      remember: true,
    },
    signOff: {
      label: 'Sign-off',
      type: 'choice',
      options: SIGN_OFFS.map((value) => ({ value })),
      defaultValue: SIGN_OFFS[0],
      remember: true,
    },
    tone: {
      label: 'Tone',
      type: 'choice',
      options: [
        { value: 'friendly', label: 'Friendly' },
        { value: 'formal', label: 'Formal' },
      ],
      defaultValue: 'friendly',
      remember: true,
    },
  };

  // The words snippets used before they were templates.
  const OLD_WORDS = {
    recruiter: COMMON.contact,
    name: COMMON.myName,
    firstName: { label: 'Your first name', placeholder: 'Sam', remember: true },
    skills: { label: 'Skills in the posting', placeholder: 'research and prototyping' },
    site: { label: 'Where you found the job', placeholder: 'LinkedIn' },
    today: { label: 'Today’s date', placeholder: '3 March 2027' },
    contactName: { label: 'Their full name', placeholder: 'Sara Haddad' },
    location: { label: 'Job location', placeholder: 'Cairo' },
    postedPay: { label: 'Pay in the posting', placeholder: '$85,000 to $110,000' },
    myCity: { label: 'Where you live', placeholder: 'Cairo', remember: true },
  };
  const usual = (key) => [COMMON, OLD_WORDS].find((known) => Object.hasOwn(known, key))?.[key];
  const variableLabel = (key, label) => usual(key)?.label || label;

  /** A saved template as the gallery shows it, with the usual variables described for it. */
  function asTemplate({ name, variables = [], ...rest }) {
    const described = new Map(variables.map((item) => [item.key, item]));
    const known = kit()
      .templateReferences(rest.text)
      .filter(({ key }) => usual(key) && !described.has(key))
      .map(({ key }) => ({ key, ...usual(key) }));
    return { ...rest, title: name, own: true, variables: [...known, ...variables] };
  }

  let library = null;

  /** Every ready template, with each variable in its text described. */
  function templateLibrary() {
    library ??= [
      ...kit().MESSAGE_TEMPLATES,
      ...kit().ANSWER_TEMPLATES,
      ...kit().REPLY_TEMPLATES,
    ].map(({ variables = {}, ...template }) => ({
      ...template,
      ...(template.group === 'answer' ? { limit: 'answer' } : {}),
      variables: kit()
        .templateReferences(template.text)
        .filter(({ key }) => variables[key] || COMMON[key])
        .map(({ key }) => ({ key, ...COMMON[key], ...variables[key] })),
    }));
    return library;
  }

  const PITCHES = [
    { key: 'inMail', group: 'recruiter', title: 'Say hello about this job', limit: 'inmail' },
    { key: 'elevator', group: 'answer', title: 'Introduce yourself for this job', limit: 'answer' },
    { key: 'salary', group: 'pay', title: 'Talk about pay for this job' },
    {
      key: 'referral',
      group: 'referral',
      title: 'Ask for a referral for this job',
      limit: 'inmail',
    },
    { key: 'thanks', group: 'thanks', title: 'Thank you after talking about this job' },
  ];

  /** Five drafts already written for the open job, from its title and the skills it shares with you. */
  function jobDrafts(job, profile) {
    if (!job?.title && !job?.company) return [];
    const drafts = kit().generatePitches(job, {
      profileSkills: Array.isArray(profile?.skills) ? profile.skills : [],
    });
    return PITCHES.map(({ key, ...pitch }) => ({
      ...pitch,
      id: `job-${key}`,
      when: 'Written for the open job. Check each claim before you send it',
      text: drafts[key],
      variables: [],
    }));
  }

  // ---------------------------------------------------------------- Stories

  const STORY_THEMES = Object.freeze([
    {
      id: 'conflict',
      title: 'A disagreement you worked through',
      asks: 'Tell me about a time you disagreed with a colleague.',
      situation: 'I was working with [[who]] on [[what]], and we wanted different things.',
      task: 'I had to [[what you were responsible for]] and keep working well together.',
      action: 'I asked [[what you asked]]. Then I suggested [[what you suggested]].',
      result: 'We agreed on [[what you agreed]]. After that, [[what improved]].',
    },
    {
      id: 'failure',
      title: 'A mistake and what changed after it',
      asks: 'Tell me about a time you failed.',
      situation: 'While working on [[project]], I [[the mistake, in plain words]].',
      task: 'I had to put it right before [[who or what was affected]].',
      action: 'I told [[who]] the same day, then [[what you did to fix it]].',
      result: 'It was fixed in [[how long]]. Since then I [[what you do differently]].',
    },
    {
      id: 'lead',
      title: 'Leading without being the manager',
      asks: 'Tell me about a time you led a team.',
      situation: 'Our team of [[how many]] needed to [[goal]], and nobody was in charge of it.',
      task: 'I offered to [[what you took on]].',
      action: 'I split the work into [[parts]], and checked in [[how often]].',
      result: 'We finished [[when]], and [[what it led to]].',
    },
    {
      id: 'deadline',
      title: 'A deadline that looked impossible',
      asks: 'Describe a time you worked under pressure.',
      situation: 'We had [[time left]] to deliver [[what]], because [[why]].',
      task: 'My part was [[your part]].',
      action:
        'I listed what had to be there, cut [[what you left out]], and [[what you did first]].',
      result: 'We delivered on [[date]]. [[What people said or used]].',
    },
    {
      id: 'unclear',
      title: 'Starting with no clear plan',
      asks: 'Tell me about a time the goal was not clear.',
      situation: 'I was asked to [[the request]], with no plan and little detail.',
      task: 'I had to find out what was really needed.',
      action:
        'I talked to [[who]], wrote down [[what]], and showed a first version after [[how long]].',
      result: 'It became [[what it became]], and [[a number or a change]].',
    },
    {
      id: 'customer',
      title: 'Helping an unhappy customer',
      asks: 'Tell me about a difficult customer.',
      situation: 'A customer was unhappy because [[what went wrong]].',
      task: 'I had to help them and stop it from happening again.',
      action: 'I listened first, then [[what you did for them]]. I also [[what you changed]].',
      result: 'They [[what the customer did next]]. The same problem [[how often it came back]].',
    },
    {
      id: 'learn',
      title: 'Learning something fast',
      asks: 'Tell me about a time you had to learn something quickly.',
      situation: 'I had never used [[tool or subject]], and the project needed it in [[how long]].',
      task: 'I had to be good enough to [[what you had to do]].',
      action:
        'I started with [[first step]], built [[something small]], and asked [[who]] to check it.',
      result: 'I [[what you delivered]]. Later I helped [[who]] learn it too.',
    },
    {
      id: 'influence',
      title: 'Changing someone’s mind',
      asks: 'Describe a time you persuaded others.',
      situation: '[[Who]] wanted to [[their plan]], and I thought it would [[the risk]].',
      task: 'I had no power to decide, so I had to show it.',
      action: 'I collected [[proof]] and showed it to [[who]] in [[how]].',
      result: 'They chose [[the decision]], and [[what happened]].',
    },
    {
      id: 'numbers',
      title: 'A decision you made with numbers',
      asks: 'Tell me about a time you used data to decide.',
      situation: 'We had to choose between [[option one]] and [[option two]].',
      task: 'I had to find out which one would [[goal]].',
      action: 'I looked at [[data]], for [[how long]], and compared [[what]].',
      result: 'We chose [[choice]]. [[Number]] went from [[before]] to [[after]].',
    },
    {
      id: 'improve',
      title: 'Making something better that nobody asked for',
      asks: 'Tell me about a time you went beyond your job.',
      situation: 'I noticed that [[the problem]] took [[time or money]] every [[week or month]].',
      task: 'It was not my job, and I thought I could fix it.',
      action: 'I [[what you built or changed]] in [[how long]], and showed it to [[who]].',
      result: 'It saved [[how much]], and [[who uses it now]].',
    },
    {
      id: 'priorities',
      title: 'Too much to do at once',
      asks: 'How do you choose what comes first?',
      situation: 'In the same week I had [[first task]], [[second task]] and [[third task]].',
      task: 'I could not finish all of them, so I had to choose.',
      action:
        'I asked what would hurt most if it was late, did [[first]], and moved [[what]] to [[when]].',
      result:
        '[[What was finished on time]]. Nobody was surprised, because I had told them on [[day]].',
    },
    {
      id: 'feedback',
      title: 'Feedback that changed how you work',
      asks: 'Tell me about feedback you received.',
      situation: '[[Who]] told me that [[the feedback]].',
      task: 'I wanted to understand it before I answered.',
      action: 'I asked for an example, then changed [[what you changed]].',
      result: 'After [[how long]], [[what was different]].',
    },
    {
      id: 'grow',
      title: 'Helping someone else grow',
      asks: 'How have you helped a colleague get better?',
      situation: '[[Who]] was new to [[what]] and found [[what was hard]] difficult.',
      task: 'I wanted them to do it alone by [[when]].',
      action: 'We worked together for [[how long]]. I showed it once, then watched them do it.',
      result: 'They now [[what they can do]].',
    },
  ]);

  // ---------------------------------------------------------------- Checklists

  const CHECKLIST_SETS = Object.freeze([
    {
      id: 'usual',
      title: 'The usual six',
      about: 'A steady way to apply to any job',
      steps: kit().DEFAULT_STEPS,
    },
    {
      id: 'quick',
      title: 'Ten minutes, one application',
      about: 'For jobs that fit without much work',
      steps: [
        'Check pay, place and must-haves',
        'Pick the closest résumé',
        'Answer the questions',
        'Send it',
        'Set a follow-up for next week',
      ],
    },
    {
      id: 'dream',
      title: 'A job you really want',
      about: 'Slow, careful and with help',
      steps: [
        'Read the posting twice and mark the must-haves',
        'Read what {{company}} published this year',
        'Find someone who works there',
        'Ask for a referral before you apply',
        'Rewrite the top third of my résumé',
        'Write a cover note with one real example',
        'Ask a friend to read both',
        'Send the application',
        'Write to the hiring manager',
        'Set a follow-up',
      ],
    },
    {
      id: 'referral',
      title: 'Referral first',
      about: 'When you know someone inside',
      steps: [
        'List who I know at {{company}}',
        'Ask one person for a short talk',
        'Send them my résumé and a two-line summary',
        'Wait for the referral link before applying',
        'Apply through the link',
        'Tell them it is sent, and thank them',
      ],
    },
    {
      id: 'contract',
      title: 'Contract or freelance',
      about: 'Rate, terms and who pays',
      steps: [
        'Ask for the rate and who pays it',
        'Ask how long it lasts and if it can be extended',
        'Check who signs the contract',
        'Check the payment terms and invoices',
        'Agree in writing before my résumé is sent',
        'Send the résumé and two samples',
        'Set a follow-up',
      ],
    },
    {
      id: 'first-job',
      title: 'First job or internship',
      about: 'When projects matter more than years',
      steps: [
        'Check the dates and the closing day',
        'Pick two projects that match the posting',
        'Put the projects at the top of my résumé',
        'Ask a teacher or mentor to be a reference',
        'Write a short, honest cover note',
        'Send it early, not on the last day',
        'Set a follow-up',
      ],
    },
    {
      id: 'public',
      title: 'Government or public sector',
      about: 'Forms, proof and strict deadlines',
      steps: [
        'Check who is allowed to apply',
        'Note the closing time and its time zone',
        'List every required criterion',
        'Write one example for each criterion',
        'Gather certificates and proof of identity',
        'Fill in the full work history, with dates',
        'Save a copy of everything I sent',
        'Submit a day early',
      ],
    },
    {
      id: 'abroad',
      title: 'Remote or abroad',
      about: 'Time zones, tax and work rights',
      steps: [
        'Check which countries they hire in',
        'Check the hours they expect to share',
        'Ask if it is employment or a contract',
        'Work out the pay after tax where I live',
        'Say plainly if I need sponsorship',
        'Send the application',
        'Set a follow-up in their time zone',
      ],
    },
    {
      id: 'portfolio',
      title: 'Creative work with a portfolio',
      about: 'Show the right three pieces',
      steps: [
        'Pick three pieces close to what {{company}} makes',
        'Write what my part was in each one',
        'Check every link in a private window',
        'Remove work I am not allowed to show',
        'Send the portfolio and the résumé',
        'Set a follow-up',
      ],
    },
    {
      id: 'change',
      title: 'Changing careers',
      about: 'Explain the move before they ask',
      steps: [
        'List what they want that I have already done',
        'Rewrite my last job in the words of this field',
        'Put the course or project that proves it first',
        'Write why I am changing, in two sentences',
        'Find someone who made the same move',
        'Send the application',
        'Set a follow-up',
      ],
    },
    {
      id: 'interview',
      title: 'Before an interview',
      about: 'The day before and the hour before',
      steps: [
        'Read the posting again',
        'Look up everyone I will meet',
        'Pick four stories and say them out loud',
        'Write five questions to ask them',
        'Check the link, the camera and the time zone',
        'Decide what I will say about pay',
        'Send a thank-you note the same day',
      ],
    },
    {
      id: 'offer',
      title: 'Before you sign an offer',
      about: 'Read it twice, then ask',
      steps: [
        'Thank them and ask for a few days',
        'Read the whole contract',
        'Check pay, bonus and when it is paid',
        'Check leave, notice and trial period',
        'Check what it says about other work',
        'Ask for what is missing',
        'Get every promise in writing',
        'Tell the other companies',
      ],
    },
  ]);

  /** A step with the company's name in it, as it reads for one job. */
  const stepText = (step, job) =>
    kit().fillTemplate(step, { company: String(job?.company || '').trim() || 'the company' }).text;

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    CHECKLIST_SETS,
    STORY_THEMES,
    TEMPLATE_GROUPS,
    TEMPLATE_LIMITS,
    asTemplate,
    jobDrafts,
    stepText,
    templateLibrary,
    variableLabel,
  };
})();
