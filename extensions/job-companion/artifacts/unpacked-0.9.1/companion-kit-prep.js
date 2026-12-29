// Getting ready for a job: likely interview questions from the posting, the
// member's own stories to answer them with, and dates for their calendar.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const MAX_STORIES = 40;

  const clean = (value, max = 200) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

  const SKILL_QUESTIONS = [
    (skill) => `Tell me about a project where you used ${skill}. What was your part?`,
    (skill) => `What is the hardest problem you have solved with ${skill}?`,
    (skill) => `How would you explain ${skill} to someone new to it?`,
    (skill) => `What do people often get wrong with ${skill}, and how do you avoid it?`,
    (skill) => `How do you keep your ${skill} skills up to date?`,
  ];
  const SENIOR = /\b(?:senior|sr|staff|principal|lead|head|manager|director|vp|chief)\b/i;
  const JUNIOR = /\b(?:junior|jr|graduate|intern(?:ship)?|entry|trainee|apprentice(?:ship)?|associate)\b/i;

  /**
   * Questions a recruiter is likely to ask about this posting, and questions to
   * ask them. Made from the posting's skills, level and wording by fixed rules.
   */
  function interviewQuestions(job, { flags = null, record = null } = {}) {
    const company = clean(job?.company, 80) || 'this company';
    const title = clean(job?.title, 120) || 'this role';
    const level = `${clean(job?.insights?.seniority)} ${title}`;
    const skills = (Array.isArray(job?.insights?.skills) ? job.insights.skills : [])
      .map((skill) => clean(skill, 40))
      .filter(Boolean)
      .slice(0, 5);
    const flagged = new Set((flags?.check || []).map(({ id }) => id));
    const you = [
      'Walk me through your background and what led you here.',
      `Why do you want to work at ${company}?`,
      `What makes you a good fit for ${title}?`,
    ];
    const skill = skills.map((name, index) => SKILL_QUESTIONS[index % SKILL_QUESTIONS.length](name));
    const how = [
      'Tell me about a mistake you made and what you changed afterwards.',
      'Describe a time you had too much to do. How did you choose what came first?',
    ];
    if (SENIOR.test(level)) {
      how.push(
        'Tell me about a decision you disagreed with. What did you do?',
        'How have you helped a less experienced colleague grow?',
        'Describe a project you led from the first idea to the result.',
      );
    } else if (JUNIOR.test(level)) {
      how.push(
        'Tell me about something you had to learn quickly.',
        'Describe feedback that changed how you work.',
      );
    } else {
      how.push('Tell me about a time you worked with someone difficult. What happened?');
    }
    if (flagged.has('pressure') || flagged.has('hours'))
      how.push('How do you handle pressure and deadlines that compete?');
    if (/remote/i.test(`${clean(job?.insights?.workplaceType)} ${clean(job?.location)}`))
      how.push('How do you stay in step with a team you do not sit with?');
    const ask = [
      'What would a good first 90 days look like in this job?',
      'Why is the role open?',
      'Who would I work with most, and how is the team set up?',
    ];
    const pay = job?.insights?.salary;
    if (!(pay?.display || pay?.min || pay?.max || clean(job?.salary)))
      ask.push('What is the pay range for this role?');
    if (flagged.has('remote-limits'))
      ask.push('Are there places or time zones I must work from?');
    if (flagged.has('hours')) ask.push('How often are evenings, weekends or on-call shifts needed?');
    if (flagged.has('hats')) ask.push('Which of the duties listed take most of the week?');
    if (record?.level === 'old' || record?.reposted)
      ask.push('The posting has been open a while. How far along is the search?');
    ask.push('What are the next steps, and when should I hear back?');
    return [
      { id: 'you', title: 'About you', questions: you },
      ...(skill.length ? [{ id: 'skills', title: 'Your skills', questions: skill }] : []),
      { id: 'how', title: 'How you work', questions: how },
      { id: 'ask', title: 'Questions to ask them', questions: ask },
    ];
  }

  function questionsSheet(job, groups) {
    const head = [clean(job?.title, 160), clean(job?.company, 120)].filter(Boolean).join(' at ');
    return [
      head ? `Interview prep: ${head}` : 'Interview prep',
      ...(Array.isArray(groups) ? groups : []).flatMap((group) => [
        '',
        group.title,
        ...group.questions.map((question) => `- ${question}`),
      ]),
    ].join('\n');
  }

  // ---------------------------------------------------------------- Stories

  /** Gives each item without an id one that no other item has; a repeated id keeps the first. */
  function withIds(list, prefix) {
    const taken = new Set(list.map((item) => item.id).filter(Boolean));
    const seen = new Set();
    return list.filter((item, index) => {
      if (!item.id) {
        let number = index + 1;
        while (taken.has(`${prefix}-${number}`)) number += 1;
        item.id = `${prefix}-${number}`;
        taken.add(item.id);
      }
      return !seen.has(item.id) && seen.add(item.id);
    });
  }

  /** Stories told as situation, task, action and result. Newest first. */
  function normalizeStories(raw) {
    const stories = (Array.isArray(raw) ? raw : [])
      .filter(isRecord)
      .map((story) => ({
        id: clean(story.id, 40),
        title: clean(story.title, 100),
        situation: clean(story.situation, 600),
        task: clean(story.task, 600),
        action: clean(story.action, 900),
        result: clean(story.result, 600),
      }));
    return withIds(stories, 'story')
      .filter((story) => story.title)
      .slice(0, MAX_STORIES);
  }

  function storyText(story) {
    if (!story) return '';
    return [
      story.title,
      story.situation && `Situation: ${story.situation}`,
      story.task && `Task: ${story.task}`,
      story.action && `Action: ${story.action}`,
      story.result && `Result: ${story.result}`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  // ---------------------------------------------------------------- Calendar

  const pad = (number) => String(number).padStart(2, '0');
  const dayStamp = (date) => `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const utcStamp = (date) =>
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(
      date.getUTCHours(),
    )}${pad(date.getUTCMinutes())}00Z`;
  const icsText = (value) =>
    String(value ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/\r?\n/g, '\\n')
      .replace(/([,;])/g, '\\$1');
  const bytesOf = (char) => {
    const point = char.codePointAt(0);
    return point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4;
  };
  // A line is at most 75 bytes; a longer one continues on the next line after a space.
  function fold(line) {
    const pieces = [];
    let piece = '';
    let size = 0;
    for (const char of line) {
      const bytes = bytesOf(char);
      if (size + bytes > (pieces.length ? 74 : 75)) {
        pieces.push(piece);
        piece = '';
        size = 0;
      }
      piece += char;
      size += bytes;
    }
    pieces.push(piece);
    return pieces.join('\r\n ');
  }

  /** A date with no time is a whole day; with a time it lasts `minutes`. */
  function calendarEvent({ title, start, minutes = 60, details = '', url = '', allDay = false }) {
    const begin = start instanceof Date ? start : new Date(start);
    const name = clean(title, 160);
    if (!name || Number.isNaN(begin.getTime())) return null;
    const end = allDay
      ? new Date(begin.getFullYear(), begin.getMonth(), begin.getDate() + 1)
      : new Date(begin.getTime() + Math.max(5, Number(minutes) || 60) * 60_000);
    return {
      title: name,
      start: begin,
      end,
      allDay: Boolean(allDay),
      details: clean(details, 800),
      url: /^https?:\/\//i.test(url) ? clean(url, 2048) : '',
    };
  }

  /** A calendar file every calendar app opens. */
  function calendarFile(events, now = new Date()) {
    const list = (Array.isArray(events) ? events : [events]).filter(Boolean);
    if (!list.length) return '';
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//LinearBits//Job Companion//EN'];
    list.forEach((event, index) => {
      const stamp = event.allDay ? dayStamp(event.start) : utcStamp(event.start);
      lines.push(
        'BEGIN:VEVENT',
        `UID:${stamp}-${index}-${icsText(event.title).replace(/[^a-z0-9]/gi, '').slice(0, 24)}@job-companion`,
        `DTSTAMP:${utcStamp(now)}`,
        event.allDay ? `DTSTART;VALUE=DATE:${dayStamp(event.start)}` : `DTSTART:${utcStamp(event.start)}`,
        event.allDay ? `DTEND;VALUE=DATE:${dayStamp(event.end)}` : `DTEND:${utcStamp(event.end)}`,
        `SUMMARY:${icsText(event.title)}`,
      );
      const details = [event.details, event.url].filter(Boolean).join('\n');
      if (details) lines.push(`DESCRIPTION:${icsText(details)}`);
      if (event.url) lines.push(`URL:${event.url}`);
      lines.push('END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    return `${lines.map(fold).join('\r\n')}\r\n`;
  }

  /** The same event as a Google Calendar link. */
  function calendarLink(event) {
    if (!event) return '';
    const dates = event.allDay
      ? `${dayStamp(event.start)}/${dayStamp(event.end)}`
      : `${utcStamp(event.start)}/${utcStamp(event.end)}`;
    const details = [event.details, event.url].filter(Boolean).join('\n');
    const params = new URLSearchParams({ action: 'TEMPLATE', text: event.title, dates });
    if (details) params.set('details', details);
    return `https://calendar.google.com/calendar/render?${params}`;
  }

  // 2027-01-04 is that day wherever the member is, not midnight in London.
  const dayTime = (value) => {
    const text = String(value || '');
    return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T12:00:00` : text);
  };

  /** The dates a job already has: when it closes and when to follow up. */
  function jobDates(job, { followUpAt = '' } = {}, now = new Date()) {
    const what = [clean(job?.title, 120), clean(job?.company, 80)].filter(Boolean).join(' at ');
    const url = clean(job?.canonicalUrl || job?.url, 2048);
    const dates = [];
    const closes = dayTime(job?.validThrough || job?.insights?.validThrough);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (Number.isFinite(closes) && closes >= today) {
      dates.push({
        id: 'deadline',
        label: 'Application closes',
        event: calendarEvent({ title: `Apply: ${what}`, start: new Date(closes), allDay: true, url }),
      });
    }
    const follow = dayTime(followUpAt);
    if (Number.isFinite(follow)) {
      dates.push({
        id: 'follow-up',
        label: 'Follow up',
        event: calendarEvent({ title: `Follow up: ${what}`, start: new Date(follow), allDay: true, url }),
      });
    }
    return dates.filter(({ event }) => event);
  }

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    calendarEvent,
    calendarFile,
    calendarLink,
    interviewQuestions,
    jobDates,
    normalizeStories,
    questionsSheet,
    storyText,
  };
})();
