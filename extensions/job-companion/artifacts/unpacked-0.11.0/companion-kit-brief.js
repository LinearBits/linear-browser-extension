// A posting in brief: what the job is, what it asks for and what it offers, the
// wording worth a second look, and the member's own deal-breaker words.
// Rules only, read from the posting's text; nothing is sent anywhere.
// Merged into companion-kit.js; no DOM, no chrome.* calls, no module syntax.
(() => {
  const MAX_WORDS = 30;
  const MAX_QUOTE = 170;
  const READ_WORDS_PER_MINUTE = 220;

  const clean = (value, max = 200) =>
    String(value ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);

  // [section, a heading that starts like this, a heading that is only this].
  const SECTIONS = [
    [
      'duties',
      /^(?:what you(?:'|’)?(?:ll| will) (?:do|be doing|work on)|what you do|(?:key |main |core |primary )?responsibilit|your role|about the (?:role|job|position|opportunity)|day[- ]to[- ]day|key duties|your (?:impact|mission)|in this role|the opportunity)/i,
      /^(?:the role|duties|role overview|job description)$/i,
    ],
    [
      'wants',
      /^(?:(?:minimum |basic |preferred |required |desired |key )?(?:requirements?|qualifications?)|what (?:we(?:'|’)?re|we are) looking for|who you are|about you|what you(?:'|’)?(?:ll| will) (?:need|bring)|what you bring|you should have|must[- ]haves?|nice[- ]to[- ]haves?|bonus points|your (?:profile|background|experience|skills))/i,
      /^(?:(?:required |preferred |desired )?(?:skills|experience)(?: (?:and|&) (?:skills|experience|qualifications))?|you have|preferred)$/i,
    ],
    [
      'offers',
      /^(?:(?:our |your )?benefits|perks|what we offer|we offer|what(?:'|’)?s in it for you|why (?:join|work)|what you(?:'|’)?(?:ll| will) get|in return|our offer|compensation (?:and|&) benefits|rewards)/i,
      /^(?:compensation|the package|package)$/i,
    ],
  ];
  // A heading that ends a section without starting one of ours.
  const OTHER_HEADING =
    /^(?:about (?:us|the company|the team)|who we are|our (?:company|team|values|story|mission)|equal opportunity|eeo|how to apply|application process|the team|company overview|location|salary)/i;
  const DUTY_LINE =
    /^(?:you(?:'|’)?(?:ll| will)\b|build|design|lead|own|drive|develop|manage|work (?:with|closely)|collaborate|partner|create|deliver|maintain|support|ensure|write|run|plan|help)/i;
  const WANT_LINE =
    /\b(?:\d{1,2}\+?\s*years?|experience (?:with|in)|proficien|knowledge of|familiar(?:ity)? with|degree|ability to|strong (?:written|communication|understanding)|fluent|certifi)/i;
  const OFFER_LINE =
    /\b(?:health|dental|vision|401\(?k\)?|pension|paid time off|pto\b|vacation|parental|equity|stock|bonus|stipend|remote|flexible|insurance|wellness|learning budget|tuition)/i;

  const lines = (job) =>
    String(job?.description || '')
      .split('\n')
      .map((line) => clean(line.replace(/^[\s•·*▪◦\-–—]+/, ''), 6000))
      .filter(Boolean);

  function headingOf(line) {
    if (line.length > 64 || /[.!,;]$/.test(line) || line.split(' ').length > 7) return '';
    const text = line.replace(/[:：?]+$/, '').trim();
    for (const [id, starts, only] of SECTIONS) if (starts.test(text) || only.test(text)) return id;
    return OTHER_HEADING.test(text) ? 'other' : '';
  }

  const short = (line) => (line.length > 150 ? `${line.slice(0, 147).trimEnd()}…` : line);
  const usable = (line) => line.length >= 18 && line.split(' ').length >= 3;

  // The employer describing itself: "with over 25 years of experience serving customers".
  const OWN_YEARS =
    /\b(?:over|more than|nearly|almost) \d{1,3}\+? years\b[^.]{0,40}\b(?:serving|providing|delivering|helping|supplying|in (?:business|the (?:industry|market|business|field)))|\b(?:we|our (?:team|company|firm|business|founders?)|the (?:company|firm)) (?:have|has|bring|brings|combine) (?:over |more than |nearly |almost )?\d{1,3}\+? years\b|\b(?:founded|established|trading|in business) (?:in|since|for)\b/i;

  /** The highest number of years of experience a line asks for, as the posting wrote it. */
  function yearsAsked(all) {
    const found = [];
    const pattern =
      /(\d{1,2})\s*(?:\+|plus)?\s*(?:(?:-|–|to)\s*(\d{1,2})\s*\+?\s*)?(?:years?|yrs?)\b(?![- ]old)/gi;
    for (const line of all) {
      if (!/experience|background|track record|working (?:in|with|as)|\bexp\b/i.test(line)) continue;
      if (OWN_YEARS.test(line)) continue;
      for (const match of line.matchAll(pattern)) {
        const min = Number(match[1]);
        const max = match[2] ? Number(match[2]) : null;
        if (min < 1 || min > 30 || (max !== null && max < min)) continue;
        found.push({ min, max, text: clean(match[0], 30) });
      }
    }
    return found.sort((a, b) => b.min - a.min)[0] || null;
  }

  // "Bachelor's required, a PhD is a plus" asks for a bachelor's: the lowest level named.
  function educationAsked(text) {
    const level =
      /\bbachelor(?:'|’)?s?\b|\bb\.?sc?\b|\bundergraduate degree\b|\bcollege degree\b|\buniversity degree\b/i.test(
        text,
      )
        ? 'Bachelor’s degree'
        : /\bmaster(?:'|’)s\b|\bmasters? (?:degree|level|qualification)\b|\bmasters in\b|\bmaster of (?:science|arts|business|engineering|public)\b|\bm\.?sc\b|\bmba\b/i.test(
              text,
            )
          ? 'Master’s degree'
          : /\b(?:ph\.?d|doctorate)\b/i.test(text)
            ? 'Doctorate'
            : /\bdegree\b/i.test(text)
              ? 'A degree'
              : '';
    if (!level) return '';
    return /or equivalent|equivalent (?:practical |work )?experience/i.test(text)
      ? `${level}, or the same experience`
      : level;
  }

  /**
   * Up to five lines for each of: what you would do, what they ask for and what
   * they offer. Uses the posting's own headings; when it has none, the lines
   * that read like a duty, a requirement or a benefit.
   */
  function postingBrief(job) {
    const all = lines(job);
    const text = all.join('\n');
    const parts = { duties: [], wants: [], offers: [] };
    const asked = [];
    let section = '';
    let headed = false;
    for (const line of all) {
      const heading = headingOf(line);
      if (heading) {
        section = heading === 'other' ? '' : heading;
        headed = headed || heading !== 'other';
        continue;
      }
      if (section === 'wants') asked.push(line);
      if (section && usable(line)) parts[section].push(short(line));
    }
    if (!headed) {
      for (const line of all.filter(usable)) {
        if (OFFER_LINE.test(line) && !WANT_LINE.test(line)) parts.offers.push(short(line));
        else if (WANT_LINE.test(line)) parts.wants.push(short(line));
        else if (DUTY_LINE.test(line)) parts.duties.push(short(line));
      }
    }
    const words = text ? text.split(/\s+/).length : 0;
    return {
      duties: parts.duties.slice(0, 5),
      wants: parts.wants.slice(0, 5),
      offers: parts.offers.slice(0, 5),
      years: yearsAsked(asked) || yearsAsked(all),
      education: educationAsked(text),
      words,
      minutes: words ? Math.max(1, Math.round(words / READ_WORDS_PER_MINUTE)) : 0,
      empty: !words,
    };
  }

  // tone: check = worth asking about, good = a stated benefit, note = neutral fact.
  const FLAGS = [
    ['unpaid', 'check', 'Unpaid or commission only', /\bunpaid\b|commission[- ]only|100% commission|equity[- ]only|no base (?:salary|pay)/i],
    ['pressure', 'check', 'Fast-paced or high pressure', /fast[- ]paced|high[- ]pressure|thrive under pressure|tight deadlines/i],
    ['hats', 'check', 'Several jobs in one', /wear(?:ing|s)? (?:many|multiple|several|a lot of) hats/i],
    ['hours', 'check', 'Nights, weekends or on call', /nights? (?:and|or|&) weekends?|evenings? (?:and|or|&) weekends?|weekends? (?:as|when) (?:needed|required)|overtime (?:is |may be |will be )?(?:required|expected)|long hours|\bon[- ]call\b/i],
    ['family', 'check', '“Like a family” wording', /(?:we(?:'|’)re|we are|like) (?:a |one )?(?:big |close[- ]knit )?family\b(?!-)(?! (?:friendly|owned|run|business|company|firm|office|practice|of\b))|work family/i],
    ['rockstar', 'check', 'Rockstar or ninja wording', /\b(?:rock\s?stars?|ninjas?|gurus?|superheroe?s?)\b/i],
    ['play-hard', 'check', '“Work hard, play hard”', /work hard[,;]? (?:and )?play hard/i],
    ['urgent', 'check', 'Urgent hire', /urgent(?:ly)? (?:hiring|need|require)|immediate (?:start|joiner)|start immediately|\basap\b/i],
    ['alone', 'check', 'Little onboarding implied', /self[- ]starter|hit the ground running|minimal (?:supervision|guidance|direction)|sink or swim/i],
    ['flexible-you', 'check', 'You must be flexible on hours', /must be flexible|(?:need|needs|have|has|able|expected|required|willing) to be flexible|flexib(?:le|ility) (?:with|in|on) (?:your )?(?:hours|schedule|shifts) (?:is|are) (?:required|needed|essential|expected|a must)|flexible availability|rotating shifts/i],
    ['vague-pay', 'check', 'Pay described, not stated', /competitive (?:salary|pay|compensation|wage)|salary (?:is )?(?:negotiable|doe\b)|commensurate with experience|depending on experience/i],
    ['unlimited-pto', 'note', 'Unlimited time off: ask how much people take', /unlimited (?:pto|paid time off|vacation|holiday|leave)/i],
    ['travel', 'note', 'Travel is part of the job', /travel (?:of )?(?:up to )?\d{1,3}\s?%|\d{1,3}\s?% travel|(?:extensive|frequent|regular|significant) travel|willing(?:ness)? to travel/i],
    ['relocate', 'note', 'You may have to relocate', /must relocate|relocation (?:is )?required|willing(?:ness)? to relocate/i],
    ['temp', 'note', 'Fixed term or temporary', /contract[- ]to[- ]hire|temp[- ]to[- ]perm|fixed[- ]term|\b\d{1,2}[- ]month contract|temporary (?:position|role|contract)|maternity cover/i],
    ['four-day', 'good', 'Four-day week', /(?:4|four)[- ]day (?:work ?)?week/i],
    ['days-off', 'good', 'Days off are stated', /\b\d{2}\+? (?:working )?days?(?: of)? (?:pto|paid time off|paid leave|vacation|annual leave|holiday)/i],
    ['parental', 'good', 'Parental leave', /parental leave|maternity(?! cover)|paternity|family leave/i],
    ['learning', 'good', 'Money or time for learning', /learning (?:budget|stipend|allowance)|education(?:al)? (?:budget|stipend|allowance|reimbursement)|tuition (?:reimbursement|assistance)|professional development|training budget|conference budget/i],
    ['health', 'good', 'Health cover', /health(?:care)? (?:insurance|cover(?:age)?|plan|benefits)|medical(?:,| and) dental|private medical|medical insurance/i],
    ['retirement', 'good', 'Retirement plan', /401\(?k\)?|\bpension\b|retirement (?:plan|savings|matching|contribution)|superannuation/i],
    ['equity', 'good', 'Equity or stock', /(?<!diversity,? )(?<!diversity and )(?<!pay )(?<!private )(?<!gender )(?<!health )(?<!racial )(?<!social )(?<!home )(?<!brand )\bequity\b(?![- ]only)(?!,? (?:and |& )?(?:inclusion|diversity))|stock options?|\brsus?\b|\bespp\b|share (?:options|scheme)/i],
    ['bonus', 'good', 'Bonus', /(?:annual|yearly|performance|sign[- ]?on|signing|quarterly) bonus|13th month|bonus (?:scheme|plan|program)/i],
    ['flex', 'good', 'Flexible hours', /flexible (?:working|work) (?:hours|arrangements?|schedule)|flexible (?:hours|schedule)|flexi?[- ]?time|async(?:hronous)?[- ]first|work from anywhere/i],
    ['home-office', 'good', 'Money for your home office', /home[- ]office (?:budget|stipend|allowance|setup)|remote (?:work )?(?:stipend|budget|allowance)|equipment (?:budget|stipend|allowance)/i],
    ['sponsor', 'good', 'Visa sponsorship offered', /visa sponsorship (?:is )?(?:available|provided|offered|possible)|we (?:can|do|will|are able to) sponsor|sponsorship (?:is )?available/i],
    ['relocation', 'good', 'Help with relocation', /relocation (?:support|assistance|package|bonus|allowance)/i],
    ['mentor', 'good', 'Mentoring', /mentor(?:ship|ing)|career (?:growth|development|progression) (?:plan|framework|path)/i],
  ];
  const REMOTE_LIMIT =
    /must (?:reside|be (?:located|based)|live) in[^.\n]{0,60}|(?:residents?|based) (?:of|in) (?:the )?(?:following|these) (?:states|countries)[^.\n]{0,80}|only (?:open|available) to (?:candidates|applicants|residents) (?:in|from|based in)[^.\n]{0,60}|(?:us|u\.s\.|usa|uk|eu|emea|canada|australia)[- ]based (?:only|candidates|applicants)|within (?:the )?[a-z .]{2,20}time ?zones?[^.\n]{0,40}|overlap(?:ping)? with [^.\n]{2,40}hours|\d\s?(?:-|–|to)?\s?\d? days? (?:per|a|each) week (?:in|at|from) (?:the |our )?office|hybrid|on[- ]site (?:days|presence|attendance)|come into (?:the|our) office/i;

  function sentenceAround(text, index, length) {
    const stop = text.lastIndexOf('. ', index);
    const start = Math.max(text.lastIndexOf('\n', index) + 1, stop < 0 ? 0 : stop + 2);
    const stops = [text.indexOf('\n', index + length), text.indexOf('. ', index + length)]
      .filter((stop) => stop >= 0)
      .map((stop) => stop + 1);
    const end = stops.length ? Math.min(...stops) : text.length;
    const raw = text.slice(start, end);
    const sentence = raw.trim();
    if (sentence.length <= MAX_QUOTE) return sentence;
    // A long sentence is cut around the words that were found, not from its start.
    const at = index - start - (raw.length - raw.trimStart().length);
    let from = at + length > MAX_QUOTE - 1 ? Math.max(0, at - 60) : 0;
    const space = from ? sentence.indexOf(' ', from) : -1;
    if (space >= 0 && space < at) from = space + 1;
    const piece = sentence.slice(from, from + MAX_QUOTE - (from ? 2 : 1)).trimEnd();
    return `${from ? '…' : ''}${piece}${from + piece.length < sentence.length ? '…' : ''}`;
  }

  // "No nights or weekends" and "relocation assistance is not provided" say the opposite.
  const NOT_BEFORE = /(?:\b(?:no|not|never|without)\b|n(?:'|’)t\b)[^.\n,;:!?—–]{0,24}$/i;
  const NOT_AFTER = /^[^.\n,;!?—–]{0,24}(?:\bnot\b|n(?:'|’)t\b|\bunavailable\b|:\s*(?:no|none|n\/a)\b)/i;

  /** The sentence around the first place a pattern is found and not denied. */
  function quote(text, pattern, { denied = true } = {}) {
    const all = new RegExp(pattern.source, `${pattern.flags.replace('g', '')}g`);
    for (const match of text.matchAll(all)) {
      const end = match.index + match[0].length;
      if (
        denied &&
        (NOT_BEFORE.test(text.slice(Math.max(0, match.index - 40), match.index)) ||
          NOT_AFTER.test(text.slice(end, end + 40)))
      )
        continue;
      return sentenceAround(text, match.index, match[0].length);
    }
    return '';
  }

  /** The member's own words, lower case, each once. */
  function normalizeWords(raw) {
    const seen = new Set();
    return (Array.isArray(raw) ? raw : String(raw || '').split(/[,\n]/))
      .map((word) => clean(word, 40).toLowerCase())
      .filter((word) => word.length >= 2 && !seen.has(word) && seen.add(word))
      .slice(0, MAX_WORDS);
  }

  const wordPattern = (word) =>
    new RegExp(`(?<![a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`, 'i');

  /** The deal-breaker words found in a title or a text, as the member wrote them. */
  function wordsFound(words, text) {
    const value = String(text || '');
    return normalizeWords(words).filter((word) => wordPattern(word).test(value));
  }

  /**
   * Wording to check, good signs and neutral notes, each with the sentence it
   * came from. These are words the posting used, never a verdict on the employer.
   */
  function postingFlags(job, { words = [] } = {}) {
    const text = lines(job).join('\n');
    const flags = { check: [], good: [], note: [], yours: [] };
    if (!text) return flags;
    const pay = job?.insights?.salary;
    const payStated = Boolean(pay?.display || pay?.min || pay?.max || clean(job?.salary));
    for (const [id, tone, label, pattern] of FLAGS) {
      if (id === 'vague-pay' && payStated) continue;
      const found = quote(text, pattern);
      if (found) flags[tone].push({ id, label, quote: found });
    }
    if (payStated) flags.good.unshift({ id: 'pay', label: 'Pay is stated', quote: '' });
    const workplace = `${clean(job?.insights?.workplaceType)} ${clean(job?.location)}`;
    if (/remote/i.test(workplace)) {
      const limit = quote(text, REMOTE_LIMIT, { denied: false });
      if (limit) flags.check.unshift({ id: 'remote-limits', label: 'Remote, with limits', quote: limit });
    }
    const whole = `${clean(job?.title, 200)}\n${text}`;
    for (const word of normalizeWords(words)) {
      const pattern = wordPattern(word);
      if (pattern.test(whole)) {
        flags.yours.push({
          id: `word:${word}`,
          label: word,
          quote: quote(whole, pattern, { denied: false }),
        });
      }
    }
    return flags;
  }

  /** One line for a chip: what to check first, then the good signs. */
  function flagsSummary(flags) {
    const check = (flags?.check?.length || 0) + (flags?.yours?.length || 0);
    const good = flags?.good?.length || 0;
    const parts = [];
    if (flags?.yours?.length)
      parts.push(`${flags.yours.length} deal-breaker${flags.yours.length === 1 ? '' : 's'}`);
    if (flags?.check?.length) parts.push(`${flags.check.length} to check`);
    if (good) parts.push(`${good} good`);
    return {
      label: parts.join(' · '),
      tone: flags?.yours?.length ? 'danger' : check ? 'warn' : good ? 'good' : '',
      check,
      good,
    };
  }

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    flagsSummary,
    normalizeWords,
    postingBrief,
    postingFlags,
    wordsFound,
  };
})();
