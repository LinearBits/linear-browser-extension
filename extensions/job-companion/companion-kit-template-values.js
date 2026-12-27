// What goes into a template: the values the open job and the profile give, the
// variables a text asks for, the parts of finished text that will change next
// time, and what the person starred or used. The rules match the shared
// LinearBits engine; tests/templateEngine.test.mjs pins them.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const MAX_SNIPPETS = 100;
  const MAX_SNIPPET_TEXT = 4000;
  const MAX_STARRED = 100;
  const MAX_RECENT = 12;
  const MAX_VARIABLES = 24;
  const TYPES = new Set(['text', 'longText', 'date', 'choice', 'toggle', 'email', 'phone', 'url']);
  const kit = () => globalThis.__linearJobKitParts;
  const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  const clean = (value, max = 200) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  const own = (values, key) => (values && Object.hasOwn(values, key) ? values[key] : undefined);

  // ---------------------------------------------------------------- Yours

  const DEFAULT_SNIPPETS = Object.freeze([
    {
      id: 'follow-up',
      name: 'Follow up after applying',
      text: 'Hi {{contact | default: "there"}},\n\nI applied for the {{role}} role at {{company}} and wanted to check where things stand. I am still very interested, and happy to send anything else you need.\n\nThank you,\n{{myName}}',
      group: 'follow',
    },
    {
      id: 'thank-you',
      name: 'Thank you after an interview',
      text: 'Hi {{contact | default: "there"}},\n\nThank you for your time today. I enjoyed learning more about the {{role}} role and the team at {{company}}, and I am even more interested now.\n\nPlease let me know if I can add anything.\n\nBest,\n{{myName}}',
      group: 'thanks',
    },
    {
      id: 'referral',
      name: 'Ask for a referral',
      text: 'Hi {{contact | default: "there"}},\n\nI saw that {{company}} is hiring for the {{role}} role. My background is in {{mySkills}}, and it looks like a strong match. Would you be open to a short chat, or to referring me?\n\nThanks,\n{{myName}}',
      group: 'referral',
    },
    {
      id: 'pay',
      name: 'Asked about pay',
      text: 'Thank you for asking. Before I give a number, could you share the range budgeted for the {{role}} role? I am sure we can find something that works for both of us.',
      group: 'pay',
    },
  ]);

  function normalizeVariables(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : [])
      .filter(isRecord)
      .map((item) => {
        const key = kit().templateKey(clean(item.key, 60));
        const options = (Array.isArray(item.options) ? item.options : [])
          .map((option) => ({
            value: clean(option?.value, 200),
            ...(clean(option?.label, 60) ? { label: clean(option.label, 60) } : {}),
          }))
          .filter(({ value }) => value)
          .slice(0, 12);
        return {
          key,
          label: clean(item.label, 60) || kit().templateLabel(key),
          ...(TYPES.has(item.type) && item.type !== 'text' ? { type: item.type } : {}),
          ...(clean(item.placeholder) ? { placeholder: clean(item.placeholder) } : {}),
          ...(clean(item.defaultValue) ? { defaultValue: clean(item.defaultValue) } : {}),
          ...(options.length ? { options } : {}),
          ...(clean(item.help) ? { help: clean(item.help) } : {}),
          ...(item.optional === true ? { optional: true } : {}),
          ...(item.remember === true ? { remember: true } : {}),
          // The words this took the place of, so they can be put back.
          ...(clean(item.was) ? { was: clean(item.was) } : {}),
        };
      })
      .filter(({ key }) => key && !seen.has(key) && seen.add(key))
      .slice(0, MAX_VARIABLES);
  }

  /** Items without an id get one that no other item has; a repeated id keeps the first. */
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

  /** The templates a person keeps. Those saved before groups and variables stay as they are. */
  function normalizeSnippets(raw) {
    const items = (Array.isArray(raw) ? raw : []).filter(isRecord).map((item) => {
      const variables = normalizeVariables(item.variables);
      return {
        id: clean(item.id, 40),
        name: clean(item.name, 60),
        text: [...String(item.text ?? '')].slice(0, MAX_SNIPPET_TEXT).join('').trim(),
        ...(clean(item.group, 20) ? { group: clean(item.group, 20) } : {}),
        ...(variables.length ? { variables } : {}),
        ...(clean(item.basedOn, 40) ? { basedOn: clean(item.basedOn, 40) } : {}),
      };
    });
    return withIds(items, 'snippet')
      .filter((item) => item.name && item.text)
      .slice(0, MAX_SNIPPETS);
  }

  // ---------------------------------------------------------------- Starred, recent and remembered

  function normalizeShelf(raw) {
    const shelf = isRecord(raw) ? raw : {};
    const ids = (list, max) =>
      [
        ...new Set((Array.isArray(list) ? list : []).map((id) => clean(id, 40)).filter(Boolean)),
      ].slice(0, max);
    const remembered = Object.entries(isRecord(shelf.remembered) ? shelf.remembered : {})
      .map(([key, value]) => [kit().templateKey(clean(key, 60)), clean(value)])
      .filter(([key, value]) => key && value)
      .slice(0, MAX_VARIABLES);
    return {
      starred: ids(shelf.starred, MAX_STARRED),
      recent: ids(shelf.recent, MAX_RECENT),
      remembered: Object.fromEntries(remembered),
    };
  }

  /** The shelf after one change: a star on or off, or a template that was just used. */
  function changeShelf(raw, { star, used, remembered } = {}) {
    const shelf = normalizeShelf(raw);
    if (star?.id) {
      const rest = shelf.starred.filter((id) => id !== star.id);
      shelf.starred = star.on ? [star.id, ...rest] : rest;
    }
    if (used) shelf.recent = [used, ...shelf.recent.filter((id) => id !== used)];
    if (isRecord(remembered)) shelf.remembered = { ...shelf.remembered, ...remembered };
    return normalizeShelf(shelf);
  }

  // ---------------------------------------------------------------- What is already known

  const listed = (items) => new Intl.ListFormat('en', { type: 'conjunction' }).format(items);
  const strings = (items, max = 40) =>
    (Array.isArray(items) ? items : []).map((item) => clean(item, max)).filter(Boolean);

  /** People named on the posting. "Hiring Team" stands in when it names no one. */
  function jobPeople(job) {
    return (Array.isArray(job?.contacts) ? job.contacts : [])
      .map((contact) => clean(contact?.name, 80))
      .filter(
        (name) =>
          name &&
          !/\b(?:team|hiring|recruit\w*|talent|careers?|hr|human resources|department)\b/i.test(
            name,
          ),
      );
  }

  /** Values from the open job and the profile, under the names templates use for them. */
  function templateContext(job, profile, now = new Date()) {
    const name = clean(profile?.name || profile?.fullName, 80);
    const [person = ''] = jobPeople(job);
    const wanted = strings(job?.insights?.skills);
    const have = strings(profile?.skills);
    const known = new Set(have.map((skill) => skill.toLowerCase()));
    const shared = wanted.filter((skill) => known.has(skill.toLowerCase()));
    return {
      company: clean(job?.company, 80),
      role: clean(job?.title, 120),
      contact: person.split(' ')[0] || '',
      contactName: person,
      location: clean(job?.location, 80),
      jobLink: clean(kit().jobUrl?.(job), 2048),
      postedPay: clean(job?.insights?.salary || job?.salary, 80),
      myName: name,
      myTitle: clean(profile?.currentTitle, 80),
      myEmail: clean(profile?.email, 160),
      myCity: clean(profile?.location, 80),
      // Only skills the profile lists: the posting's own would be a claim nobody made.
      mySkills: listed((shared.length ? shared : have).slice(0, 3)),
      // The words snippets used before they were templates.
      recruiter: person.split(' ')[0] || '',
      name,
      firstName: name.split(' ')[0] || '',
      skills: wanted.slice(0, 3).join(', '),
      site: clean(job?.source, 80),
      today: now.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }),
    };
  }

  // ---------------------------------------------------------------- Variables

  const STABLE_FACT =
    /\b(?:my|your|sender) (?:full )?(?:name|title|phone|email|website|portfolio)\b|\b(?:sign ?off|signature|notice period|time ?zone|portfolio|linkedin)\b/;
  const HINTS = [
    { match: /\be ?mail\b/, type: 'email', placeholder: 'name@example.com' },
    { match: /\b(?:phone|mobile|telephone)\b/, type: 'phone', placeholder: '+1 555 010 0199' },
    {
      match: /\b(?:url|link|website|portfolio|github|linkedin)\b/,
      type: 'url',
      placeholder: 'https://example.com',
    },
    {
      match: /\bnotice period\b/,
      placeholder: '2 weeks',
      options: ['Immediately', '1 week', '2 weeks', '1 month', '2 months', '3 months'],
    },
    { match: /\btime ?zone\b/, placeholder: 'GMT+2' },
    { match: /\b(?:salary|compensation|pay|rate|budget)\b/, placeholder: '$90,000 to $110,000' },
    { match: /\bdates\b|\bdate (?:and|or|range)\b/, placeholder: 'Tuesday 3 March at 10:00' },
    { match: /\b(?:date|deadline|due|day)\b/, type: 'date' },
    { match: /\btimes?\b/, placeholder: 'Tuesday or Thursday after 14:00' },
    { match: /\b(?:company|employer|organi[sz]ation)( name)?$/, placeholder: 'Northwind' },
    { match: /\b(?:role|job title|position)\b/, placeholder: 'Product designer' },
    {
      match: /\b(?:first name|contact( name)?|recruiter|hiring manager|interviewer)\b/,
      placeholder: 'Sara',
    },
    { match: /\b(?:your|my|full|sender) ?name\b|^name\b/, placeholder: 'Sara Haddad' },
    { match: /\b(?:city|location|office)\b/, placeholder: 'Cairo' },
    { match: /\b(?:skills?|tools?|stack)\b/, placeholder: 'React and TypeScript' },
    { match: /\b(?:metric|result|outcome|impact)\b/, placeholder: 'cut checkout time by 30%' },
    { match: /\b(?:project|product|feature)\b/, placeholder: 'the customer portal' },
    { match: /\b(?:topic|subject)\b/, placeholder: 'how the team plans its work' },
    {
      match: /\b(?:notes?|details?|summary|message|description|example|situation|reason|story)\b/,
      type: 'longText',
      placeholder: 'One or two sentences',
    },
  ];

  /** A name on its own as a variable with an example. It never invents an answer. */
  function inferTemplateVariable(key, label = kit().templateLabel(key)) {
    const text = `${label} ${kit().templateLabel(key)}`.toLowerCase();
    const hint = HINTS.find(
      (item) => item.match.test(label.toLowerCase()) || item.match.test(text),
    );
    return {
      key,
      label,
      type: hint?.type || 'text',
      ...(STABLE_FACT.test(text) ? { remember: true } : {}),
      ...(hint?.placeholder ? { placeholder: hint.placeholder } : {}),
      ...(hint?.options ? { options: hint.options.map((value) => ({ value })) } : {}),
    };
  }

  /** The variables a template describes, then the ones only its text uses. */
  function templateVariables({ text, variables = [] }) {
    const described = new Map(variables.map((item) => [item.key, item]));
    const order = [...described.keys()];
    const place = (key) => (order.includes(key) ? order.indexOf(key) : order.length);
    return kit()
      .templateReferences(text)
      .map(({ key, label, conditionOnly, hasFallback }) => {
        const base =
          described.get(key) ||
          (conditionOnly
            ? { ...inferTemplateVariable(key), type: 'toggle' }
            : inferTemplateVariable(key, label));
        return (base.optional ?? (conditionOnly || hasFallback))
          ? { ...base, optional: true }
          : base;
      })
      .sort((a, b) => place(a.key) - place(b.key));
  }

  function firstFilled(values, keys) {
    for (const key of keys) {
      const value = own(values, key);
      if (String(value ?? '').trim()) return String(value);
    }
    return '';
  }

  /** A ready value worked out for today. A code no date comes from is no date. */
  function startValue({ type }, value = '', now) {
    const start = kit().resolveDynamicValue(value, { now });
    return type === 'date' && start.startsWith('@') ? '' : start;
  }

  /** Best answer for each variable: typed, then the job and profile, then last time, then the default. */
  function resolveTemplateValues({ variables, typed = {}, context, remembered, now }) {
    return Object.fromEntries(
      variables.map((variable) => {
        const { key } = variable;
        const answer = own(typed, key);
        if (answer !== undefined) {
          return [key, { value: answer, origin: answer.trim() ? 'typed' : 'missing' }];
        }
        const known = firstFilled(context, [key, ...(variable.sources || [])]);
        if (known) return [key, { value: known, origin: 'context' }];
        const last = variable.remember ? firstFilled(remembered, [key]) : '';
        if (last) return [key, { value: last, origin: 'remembered' }];
        const start = startValue(variable, variable.defaultValue, now);
        return [key, { value: start, origin: start ? 'default' : 'missing' }];
      }),
    );
  }

  const plainValues = (resolved) =>
    Object.fromEntries(Object.entries(resolved).map(([key, { value }]) => [key, value]));

  /** Why a value cannot be used, in words for under the field; '' when it is fine. */
  function templateValueProblem(variable, value) {
    const text = String(value ?? '').trim();
    if (!text) return variable.optional ? '' : `Add ${variable.label.toLowerCase()}`;
    if (variable.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) {
      return 'Enter an email like name@example.com';
    }
    if (variable.type === 'url' && !/^https?:\/\/\S+\.\S+/i.test(text)) {
      return 'Enter a full link that starts with https://';
    }
    return '';
  }

  const asPicks = (values) => values.map((value) => ({ value }));
  const DATE_PICKS = asPicks([
    '@today',
    '@tomorrow',
    '@today+3b',
    '@today+7d',
    '@today+14d',
    '@monthEnd',
  ]);
  const PAST_PICKS = asPicks(['@today', '@today-1d', '@today-7d', '@today-14d', '@today-1m']);
  const ALREADY_HAPPENED = /\b(?:applied|interviewed|met|spoke|talked)\b/i;

  /** Ready answers for a field: people and skills from the posting, then the template's own. */
  function templateQuickPicks(variable, { job, profile, now } = {}) {
    const picks = [];
    if (['contact', 'recruiter', 'interviewer'].includes(variable.key)) {
      picks.push(...jobPeople(job).map((name) => ({ value: name.split(' ')[0], label: name })));
    } else if (variable.key === 'skill') {
      const wanted = strings(job?.insights?.skills);
      const have = strings(profile?.skills);
      const known = new Set(have.map((skill) => skill.toLowerCase()));
      const shared = wanted.filter((skill) => known.has(skill.toLowerCase()));
      picks.push(...(shared.length ? shared : have).slice(0, 6).map((value) => ({ value })));
    }
    picks.push(
      ...(variable.options ||
        (variable.type === 'date'
          ? ALREADY_HAPPENED.test(`${variable.key} ${variable.label}`)
            ? PAST_PICKS
            : DATE_PICKS
          : [])),
    );
    const seen = new Set();
    return picks
      .map((pick) => ({
        value: startValue(variable, pick.value, now),
        label: kit().dynamicValueLabel(pick.label || pick.value),
      }))
      .filter(({ value }) => value && !seen.has(value) && seen.add(value));
  }

  // ---------------------------------------------------------------- Finished text into a template

  const MONTHS =
    '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)';
  const NAME = "\\p{Lu}[\\p{L}'’-]+";
  const DAY =
    '(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\\b\\.?)';
  const DATE = `(?:\\d{1,2}(?:st|nd|rd|th)? ${MONTHS}(?:,? \\d{4})?|${MONTHS} \\d{1,2}(?:st|nd|rd|th)?(?:,? \\d{4})?|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}/\\d{2,4})\\b`;
  /** Kinds whose words can stay as the example. A name or an amount belongs to one job. */
  const PLAIN = new Set(['date', 'time', 'percent']);
  const PATTERNS = [
    {
      key: 'email',
      label: 'Email',
      type: 'email',
      match: /(?<![\w.+-])[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63})+/g,
    },
    {
      key: 'link',
      label: 'Link',
      type: 'url',
      match: /https?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?]/g,
    },
    {
      key: 'date',
      label: 'Date',
      // A weekday beside a date goes with it: another date falls on another day.
      match: new RegExp(
        `\\b(?:${DAY},? (?:the )?)?${DATE}(?: \\(${DAY}\\)|, ${DAY}(?=[.;:)\\n]|$))?`,
        'g',
      ),
    },
    {
      key: 'amount',
      label: 'Amount',
      match:
        /(?:[$€£¥₹]|\b(?:USD|EUR|GBP|EGP|AED|SAR|CAD|AUD)\s?)\d[\d,]*(?:\.\d+)?k?\b|\b\d[\d,]*(?:\.\d+)?\s?(?:USD|EUR|GBP|EGP|AED|SAR|CAD|AUD)\b/g,
    },
    {
      key: 'time',
      label: 'Time',
      match: /\b\d{1,2}(?::\d{2})?\s?(?:am|pm|AM|PM)\b|\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g,
    },
    { key: 'percent', label: 'Percentage', match: /\b\d+(?:\.\d+)?%/g },
    {
      key: 'phone',
      label: 'Phone',
      type: 'phone',
      match: /(?<![\w/-])\+?\d[\d\s().-]{7,28}\d(?![\w/-])/g,
    },
    {
      key: 'reference',
      label: 'Reference number',
      match: /\b[A-Z]{2,5}-\d{2,}\b|(?<=\s)#\d{2,}\b/g,
    },
    {
      key: 'contact',
      label: 'First name',
      match: new RegExp(`^(?:Hi|Hello|Hey|Dear)\\s+(${NAME}(?:\\s${NAME})?)\\s*[,!:]`, 'gmu'),
      group: 1,
    },
  ];
  /** Words that follow a greeting but are not a person's name. */
  const NOT_NAMES = new Set(['there', 'all', 'team', 'everyone', 'hiring', 'sir', 'madam', 'both']);
  const isWordChar = (char) => char !== undefined && /[\p{L}\p{N}_]/u.test(char);

  /** Every place the words appear on their own, outside an existing tag. */
  function occurrences(source, words) {
    const found = [];
    const next = (from) => source.indexOf(words, from);
    for (let start = next(0); start !== -1; start = next(start + words.length)) {
      const before = source.slice(0, start);
      const joined =
        (isWordChar(words[0]) && isWordChar(source[start - 1])) ||
        (isWordChar(words.at(-1)) && isWordChar(source[start + words.length]));
      const inTag =
        before.lastIndexOf('{{') > before.lastIndexOf('}}') ||
        before.lastIndexOf('[[') > before.lastIndexOf(']]');
      if (!joined && !inTag) found.push(start);
    }
    return found;
  }

  /** What would change between uses: values the page gave, then dates, amounts, links and names. */
  function suggestTemplateVariables(source, known = {}) {
    const text = String(source ?? '');
    const suggestions = [];
    const keys = new Set(
      kit()
        .templateReferences(text)
        .map(({ key }) => key),
    );
    const uniqueKey = (key) => {
      let next = key;
      for (let n = 2; keys.has(next); n += 1) next = `${key}${n}`;
      keys.add(next);
      return next;
    };
    const values = Object.entries(known)
      .map(([key, value]) => ({ key, value: String(value ?? '').trim() }))
      // A one-letter value would match far too much to be useful.
      .filter(({ value }) => value.length > 1)
      .sort((a, b) => b.value.length - a.value.length);
    for (const { key, value } of values) {
      if (suggestions.some((item) => item.text === value)) continue;
      const count = occurrences(text, value).length;
      if (!count) continue;
      const { label, type } = inferTemplateVariable(key);
      keys.add(key);
      suggestions.push({ key, label, type, text: value, count, source: 'known' });
    }
    for (const { key: base, label, type = 'text', match: pattern, group = 0 } of PATTERNS) {
      const seen = new Set();
      for (const match of text.matchAll(pattern)) {
        const found = match[group]?.trim() || '';
        if (!found || seen.has(found)) continue;
        seen.add(found);
        if (base === 'contact' && NOT_NAMES.has(found.split(/\s/)[0].toLowerCase())) continue;
        if (suggestions.some((item) => item.text.includes(found) || found.includes(item.text)))
          continue;
        const count = occurrences(text, found).length;
        if (!count) continue;
        const key = uniqueKey(base);
        const suffix = key.slice(base.length);
        suggestions.push({
          key,
          label: suffix ? `${label} ${suffix}` : label,
          type,
          text: found,
          count,
          source: 'pattern',
        });
      }
    }
    return suggestions;
  }

  /** Each accepted part becomes a variable that knows the words it `was`, to put them back. */
  function templatizeText(source, accepted) {
    // Longest first, so "Northwind Traders" is taken before "Northwind".
    const text = [...accepted]
      .sort((a, b) => b.text.length - a.text.length)
      .reduce(
        (current, item) => {
          const tag = `{{${kit().templateKey(item.key)}}}`;
          let result = '';
          let cursor = 0;
          for (const start of occurrences(current, item.text)) {
            result += current.slice(cursor, start) + tag;
            cursor = start + item.text.length;
          }
          return result + current.slice(cursor);
        },
        String(source ?? ''),
      );
    return {
      text,
      variables: accepted.map((item) => ({
        ...inferTemplateVariable(kit().templateKey(item.key), item.label),
        type: item.type,
        ...(PLAIN.has(item.key.replace(/\d+$/, '')) ? { placeholder: item.text } : {}),
        was: item.text,
      })),
    };
  }

  /** A name for a text that has none: how its first line after the greeting begins. */
  function templateName(source) {
    const lines = String(source ?? '')
      .split('\n')
      .map((line) => clean(line, 200))
      .filter(Boolean);
    const first =
      lines.find((item) => !/^(?:hi|hello|hey|dear)\b.{0,40}[,!:]$/i.test(item)) || lines[0] || '';
    const [line] = first.split(/(?<=[.!?])\s/);
    if (line.length <= 48) return line.replace(/[\s.,:;]+$/, '') || 'My template';
    return `${line.slice(0, 48).replace(/\s+\S*$/, '')}…`;
  }

  // ---------------------------------------------------------------- Finding one

  const fold = (text) =>
    String(text ?? '')
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .toLowerCase();

  /** Templates holding every word typed, best match first; the given order breaks ties. */
  function searchTemplates(templates, query) {
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return [...templates];
    return templates
      .map((template, index) => {
        const title = fold(template.title);
        const about = fold(
          [template.when, template.about, ...(template.tags || [])].filter(Boolean).join(' '),
        );
        const body = fold(template.text);
        const scores = words.map((word) => {
          if (title.startsWith(word)) return 6;
          if (title.includes(word)) return 4;
          if (about.includes(word)) return 2;
          return body.includes(word) ? 1 : 0;
        });
        return {
          template,
          index,
          score: scores.includes(0) ? 0 : scores.reduce((a, b) => a + b, 0),
        };
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map(({ template }) => template);
  }

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    DEFAULT_SNIPPETS,
    MAX_SNIPPETS,
    MAX_SNIPPET_TEXT,
    changeShelf,
    inferTemplateVariable,
    normalizeShelf,
    normalizeSnippets,
    plainValues,
    resolveTemplateValues,
    searchTemplates,
    suggestTemplateVariables,
    templateContext,
    templateName,
    templateQuickPicks,
    templateValueProblem,
    templateVariables,
    templatizeText,
  };
})();
