// Small calculators for the Tools tab: pay by the hour, month and year, working
// hours across time zones, and the address patterns a company's email may follow.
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

  // --------------------------------------------------------------------- Pay
  const PAY_UNITS = Object.freeze({
    hour: 'Hour',
    day: 'Day',
    week: 'Week',
    month: 'Month',
    year: 'Year',
  });

  /** "85k", "$52.50", "120,000" or "1.200,50" as a number; 0 when it is not an amount. */
  function parseAmount(raw) {
    let text = String(raw ?? '')
      .toLowerCase()
      .replace(/[^\d.,km]/g, '');
    const scale = text.endsWith('m') ? 1e6 : text.endsWith('k') ? 1e3 : 1;
    text = text.replace(/[km]/g, '');
    if (!text) return 0;
    // The last separator is the decimal point only when two digits or fewer follow it.
    const last = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','));
    if (last >= 0 && text.length - last - 1 <= 2) {
      text = `${text.slice(0, last).replace(/[.,]/g, '')}.${text.slice(last + 1)}`;
    } else {
      text = text.replace(/[.,]/g, '');
    }
    const amount = Number(text) * scale;
    return Number.isFinite(amount) && amount > 0 ? amount : 0;
  }

  /** One amount in every period, for the hours and weeks the member works. */
  function payTable({ amount, unit = 'year', hoursPerWeek = 40, weeksPerYear = 52 } = {}) {
    const value = Number(amount);
    const hours = Math.max(1, Math.min(100, Number(hoursPerWeek) || 40));
    const weeks = Math.max(1, Math.min(52, Number(weeksPerYear) || 52));
    if (!Number.isFinite(value) || value <= 0 || !PAY_UNITS[unit]) return null;
    const perYear = { hour: hours * weeks, day: 5 * weeks, week: weeks, month: 12, year: 1 };
    const year = value * perYear[unit];
    return Object.fromEntries(Object.keys(PAY_UNITS).map((key) => [key, year / perYear[key]]));
  }

  function formatMoney(value, currency = 'USD', digits = 0) {
    const amount = Number(value);
    if (!Number.isFinite(amount)) return '';
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: /^[A-Z]{3}$/.test(currency) ? currency : 'USD',
        maximumFractionDigits: digits,
        minimumFractionDigits: digits,
      }).format(amount);
    } catch {
      return `${currency} ${Math.round(amount)}`;
    }
  }

  /** The amount and period to start the calculator from, taken from the posting. */
  function payFromJob(job) {
    const salary = record(record(record(job).insights).salary);
    const unit = PAY_UNITS[words(salary.unit, 12).toLowerCase()]
      ? words(salary.unit, 12).toLowerCase()
      : 'year';
    const low = Number(salary.min ?? salary.value);
    const high = Number(salary.max ?? salary.value);
    const amount = [low, high].filter((value) => Number.isFinite(value) && value > 0);
    if (!amount.length) return null;
    return {
      amount: Math.round(amount.reduce((sum, value) => sum + value, 0) / amount.length),
      unit,
      currency: words(salary.currency, 3).toUpperCase() || 'USD',
      range: amount.length === 2 && low !== high,
    };
  }

  // -------------------------------------------------------------- Time zones
  // Enough places to guess a posting's zone from its location; the member can change it.
  const ZONE_HINTS = [
    [
      /\b(?:san francisco|bay area|los angeles|seattle|portland|san diego|san jose|california|washington state|pacific time|\bpst\b|\bpdt\b)\b/i,
      'America/Los_Angeles',
    ],
    [
      /\b(?:denver|salt lake|boulder|phoenix|colorado|utah|arizona|mountain time|\bmst\b)\b/i,
      'America/Denver',
    ],
    [
      /\b(?:chicago|austin|dallas|houston|minneapolis|nashville|texas|illinois|central time|\bcst\b)\b/i,
      'America/Chicago',
    ],
    [
      /\b(?:new york|boston|atlanta|miami|washington,? d\.?c\.?|philadelphia|pittsburgh|eastern time|\best\b|\bedt\b|\bnyc\b)\b/i,
      'America/New_York',
    ],
    [/\b(?:toronto|ottawa|montreal|ontario|quebec)\b/i, 'America/Toronto'],
    [/\b(?:vancouver|british columbia)\b/i, 'America/Vancouver'],
    [/\b(?:mexico city|guadalajara|mexico)\b/i, 'America/Mexico_City'],
    [/\b(?:são paulo|sao paulo|rio de janeiro|brazil|brasil)\b/i, 'America/Sao_Paulo'],
    [/\b(?:buenos aires|argentina)\b/i, 'America/Argentina/Buenos_Aires'],
    [
      /\b(?:london|manchester|edinburgh|united kingdom|\buk\b|england|scotland)\b/i,
      'Europe/London',
    ],
    [/\b(?:dublin|ireland)\b/i, 'Europe/Dublin'],
    [/\b(?:lisbon|portugal)\b/i, 'Europe/Lisbon'],
    [/\b(?:berlin|munich|hamburg|frankfurt|germany|deutschland)\b/i, 'Europe/Berlin'],
    [/\b(?:paris|lyon|france)\b/i, 'Europe/Paris'],
    [/\b(?:madrid|barcelona|spain)\b/i, 'Europe/Madrid'],
    [/\b(?:amsterdam|rotterdam|netherlands)\b/i, 'Europe/Amsterdam'],
    [/\b(?:rome|milan|italy)\b/i, 'Europe/Rome'],
    [/\b(?:stockholm|sweden)\b/i, 'Europe/Stockholm'],
    [/\b(?:warsaw|krakow|poland)\b/i, 'Europe/Warsaw'],
    [/\b(?:zurich|geneva|switzerland)\b/i, 'Europe/Zurich'],
    [/\b(?:istanbul|turkey|türkiye)\b/i, 'Europe/Istanbul'],
    [/\b(?:cairo|egypt)\b/i, 'Africa/Cairo'],
    [/\b(?:lagos|nigeria)\b/i, 'Africa/Lagos'],
    [/\b(?:nairobi|kenya)\b/i, 'Africa/Nairobi'],
    [/\b(?:johannesburg|cape town|south africa)\b/i, 'Africa/Johannesburg'],
    [/\b(?:dubai|abu dhabi|uae|united arab emirates)\b/i, 'Asia/Dubai'],
    [/\b(?:riyadh|jeddah|saudi arabia)\b/i, 'Asia/Riyadh'],
    [/\b(?:tel aviv|israel)\b/i, 'Asia/Jerusalem'],
    [/\b(?:karachi|lahore|pakistan)\b/i, 'Asia/Karachi'],
    [/\b(?:bangalore|bengaluru|mumbai|delhi|hyderabad|pune|chennai|india)\b/i, 'Asia/Kolkata'],
    [/\b(?:singapore)\b/i, 'Asia/Singapore'],
    [/\b(?:hong kong)\b/i, 'Asia/Hong_Kong'],
    [/\b(?:shanghai|beijing|shenzhen|china)\b/i, 'Asia/Shanghai'],
    [/\b(?:tokyo|osaka|japan)\b/i, 'Asia/Tokyo'],
    [/\b(?:seoul|korea)\b/i, 'Asia/Seoul'],
    [/\b(?:manila|philippines)\b/i, 'Asia/Manila'],
    [/\b(?:jakarta|indonesia)\b/i, 'Asia/Jakarta'],
    [/\b(?:sydney|melbourne|brisbane|australia)\b/i, 'Australia/Sydney'],
    [/\b(?:auckland|wellington|new zealand)\b/i, 'Pacific/Auckland'],
  ];

  // US state codes count only as written after a comma: "Austin, TX", not the word "or".
  const STATE_ZONES = {
    'America/Los_Angeles': ['CA', 'WA', 'OR', 'NV'],
    'America/Denver': ['CO', 'UT', 'AZ', 'NM', 'ID', 'MT', 'WY'],
    'America/Chicago': [
      'TX',
      'IL',
      'MN',
      'WI',
      'MO',
      'TN',
      'LA',
      'OK',
      'KS',
      'IA',
      'AL',
      'AR',
      'NE',
    ],
    'America/New_York': [
      'NY',
      'MA',
      'FL',
      'GA',
      'NC',
      'SC',
      'VA',
      'PA',
      'NJ',
      'OH',
      'MI',
      'CT',
      'MD',
      'DC',
      'ME',
      'NH',
      'VT',
      'RI',
      'DE',
      'IN',
      'KY',
    ],
  };

  const ZONE_NAMES = Object.freeze([...new Set(ZONE_HINTS.map(([, zone]) => zone))].sort());

  function guessZone(location) {
    const text = words(location, 200);
    const named = ZONE_HINTS.find(([pattern]) => pattern.test(text))?.[1];
    if (named) return named;
    const state = /,\s*([A-Z]{2})\b/.exec(text)?.[1];
    return Object.keys(STATE_ZONES).find((zone) => STATE_ZONES[zone].includes(state)) || '';
  }

  /** Minutes ahead of UTC in a zone at a moment, or null for a zone this browser lacks. */
  function zoneOffset(zone, at = Date.now()) {
    try {
      const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', {
          timeZone: zone,
          hourCycle: 'h23',
          year: 'numeric',
          month: 'numeric',
          day: 'numeric',
          hour: 'numeric',
          minute: 'numeric',
        })
          .formatToParts(new Date(at))
          .map(({ type, value }) => [type, Number(value)]),
      );
      const local = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
      return Math.round((local - Math.floor(at / 60_000) * 60_000) / 60_000);
    } catch {
      return null;
    }
  }

  function hourText(hour) {
    const wrapped = ((hour % 24) + 24) % 24;
    const whole = Math.floor(wrapped);
    const minutes = Math.round((wrapped - whole) * 60);
    return `${String(whole).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  }

  /** Their working day in the member's clock, and the hours both are at work. */
  function zoneOverlap(
    { mine, theirs, theirStart = 9, theirEnd = 17, myStart = 9, myEnd = 17 },
    at = Date.now(),
  ) {
    const mineOffset = zoneOffset(mine, at);
    const theirOffset = zoneOffset(theirs, at);
    if (mineOffset === null || theirOffset === null) return null;
    const shift = (mineOffset - theirOffset) / 60;
    const start = theirStart + shift;
    const end = theirEnd + shift;
    // Their day may fall on my yesterday or tomorrow, so it is tried on all three.
    const shared = [-24, 0, 24]
      .map((move) => Math.min(end + move, myEnd) - Math.max(start + move, myStart))
      .reduce((most, hours) => Math.max(most, hours), 0);
    const ahead = -shift;
    return {
      shift,
      start: ((start % 24) + 24) % 24,
      end: ((end % 24) + 24) % 24,
      shared: Math.round(shared * 10) / 10,
      theirDay: `${hourText(start)} to ${hourText(end)}`,
      difference:
        ahead === 0
          ? 'Same time as you'
          : `${Math.abs(ahead)} hour${Math.abs(ahead) === 1 ? '' : 's'} ${ahead > 0 ? 'ahead of' : 'behind'} you`,
    };
  }

  // -------------------------------------------------------- Address patterns
  const FREE_MAIL =
    /^(?:gmail|googlemail|yahoo|hotmail|outlook|live|icloud|me|aol|proton|protonmail|gmx|mail)\./i;
  const HIRING_HOSTS =
    /(?:greenhouse\.io|grnh\.se|lever\.co|myworkdayjobs\.com|workday\.com|ashbyhq\.com|smartrecruiters\.com|icims\.com|taleo\.net|bamboohr\.com|workable\.com|rippling\.com|gem\.com|jobvite\.com|jazzhr\.com|applytojob\.com|recruitee\.com|personio\.(?:com|de)|pinpointhq\.com|dover\.com|breezy\.hr|successfactors\.com|eightfold\.ai|oraclecloud\.com|amazon\.jobs|linkedin\.com|indeed\.com|glassdoor\.[a-z.]+|ziprecruiter\.com|dice\.com|wellfound\.com|joinhandshake\.com|google\.com|teamtailor\.com)$/i;
  const TWO_PART_ENDINGS = /\.(?:co|com|org|net|ac|gov)\.[a-z]{2}$/i;

  function domainOf(host) {
    const name = words(host, 200)
      .toLowerCase()
      .replace(/^www\./, '');
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(name)) return '';
    const parts = name.split('.');
    return parts.slice(TWO_PART_ENDINGS.test(name) ? -3 : -2).join('.');
  }

  /** The employer's own domain when the posting shows it; never a job board's or a mail service's. */
  function companyDomain(job) {
    const value = record(job);
    for (const contact of list(value.contacts)) {
      const domain = domainOf(words(record(contact).email, 200).split('@')[1] || '');
      if (domain && !FREE_MAIL.test(domain)) return domain;
    }
    for (const link of [value.companyUrl, value.companyWebsite, value.website, value.url]) {
      try {
        const host = new URL(words(link, 600)).hostname;
        if (!HIRING_HOSTS.test(host)) return domainOf(host);
      } catch {
        // Not a link.
      }
    }
    return '';
  }

  const letters = (value) =>
    words(value, 60)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z]/g, '');

  /** The usual ways a company writes its addresses. These are guesses, never checked. */
  function emailGuesses(name, domain) {
    const host = domainOf(domain);
    const parts = words(name, 80).split(' ').filter(Boolean);
    const first = letters(parts[0]);
    const last = parts.length > 1 ? letters(parts[parts.length - 1]) : '';
    if (!host || !first) return [];
    const patterns = last
      ? [
          ['first.last', `${first}.${last}`],
          ['first', first],
          ['flast', `${first[0]}${last}`],
          ['firstlast', `${first}${last}`],
          ['first_last', `${first}_${last}`],
          ['firstl', `${first}${last[0]}`],
        ]
      : [['first', first]];
    return patterns.map(([pattern, local]) => ({ pattern, address: `${local}@${host}` }));
  }

  globalThis.__linearJobKitParts = {
    ...globalThis.__linearJobKitParts,
    PAY_UNITS,
    ZONE_NAMES,
    companyDomain,
    emailGuesses,
    formatMoney,
    guessZone,
    parseAmount,
    payFromJob,
    payTable,
    zoneOffset,
    zoneOverlap,
  };
})();
