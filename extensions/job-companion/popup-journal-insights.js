// Track → Insights: the member's search in numbers, counted from the journal in
// this browser. The funnel, twelve weeks of activity, the skills most often
// missing, the pay advertised, and the sites the jobs came from.
globalThis.LinearJobPopupInsightsView = function createPopupInsightsView(ctx) {
  const { extensionApi, kit, setStatus, send, learnSkillUrl, learnUrlAvailable } = ctx;
  const { el, icon, put } = globalThis.LinearJobDom;
  const box = document.getElementById('trackInsights');
  if (!box) return null;

  const fail = (error) => setStatus(error?.message || String(error), 'err');
  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

  function stat(value, label, hint = '') {
    return el(
      'div',
      { class: 'stat' },
      el('strong', { text: value }),
      el('span', { text: label }),
      hint && el('span', { class: 'muted', text: hint }),
    );
  }

  function card(title, note, ...children) {
    return el(
      'section',
      { class: 'insight-card' },
      el(
        'div',
        { class: 'insight-head' },
        el('h3', { text: title }),
        note && el('span', { class: 'muted', text: note }),
      ),
      ...children,
    );
  }

  function funnel(stats) {
    const most = Math.max(1, stats.funnel[0].count);
    return card(
      'From seen to offer',
      '',
      el(
        'ol',
        { class: 'funnel' },
        ...stats.funnel.map((step, index) => {
          const before = stats.funnel[index - 1]?.count;
          const rate = index && before ? `${Math.round((step.count / before) * 100)}%` : '';
          return el(
            'li',
            {},
            el('span', { class: 'funnel-label', text: step.label }),
            el(
              'span',
              { class: 'funnel-track', 'aria-hidden': 'true' },
              el('span', {
                class: 'funnel-bar',
                style: `width:${Math.max(step.count ? 3 : 0, (step.count / most) * 100)}%`,
              }),
            ),
            el('strong', { text: String(step.count) }),
            el('span', {
              class: 'muted funnel-rate',
              text: rate,
              title: rate ? `${rate} of the step before` : '',
            }),
          );
        }),
      ),
    );
  }

  function heat(stats) {
    const level = (count) => (count ? Math.min(4, Math.ceil((count / stats.heatMax) * 4)) : 0);
    const active = stats.heat.filter(({ count }) => count).length;
    return card(
      'Last 12 weeks',
      stats.busiestDay ? `Busiest on ${stats.busiestDay}s` : '',
      el(
        'div',
        {
          class: 'heat',
          role: 'img',
          'aria-label': `Jobs opened on ${plural(active, 'day')} of the last 84. ${stats.week} in the last 7 days.`,
        },
        ...stats.heat.map(({ day, count }) =>
          el('span', {
            data: { level: String(level(count)) },
            title: `${new Date(day).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}: ${plural(count, 'job')}`,
          }),
        ),
      ),
    );
  }

  function skills({ gaps, of }) {
    if (!gaps.length) {
      return card(
        'Skills to add',
        '',
        el('p', {
          class: 'note',
          text: of
            ? 'Your résumé covered every skill in the jobs you opened.'
            : 'Open a job while connected to see which skills your résumé lacks most often.',
        }),
      );
    }
    const most = gaps[0].missing;
    return card(
      'Skills to add',
      `Missing most often in ${plural(of, 'matched job')}`,
      el(
        'ul',
        { class: 'gaps' },
        ...gaps.map(({ skill, missing }) => {
          const link = learnSkillUrl?.(skill);
          const learn = link && learnUrlAvailable?.(link);
          return el(
            'li',
            {},
            el('span', { class: 'gap-name', text: skill }),
            el(
              'span',
              { class: 'funnel-track', 'aria-hidden': 'true' },
              el('span', { class: 'funnel-bar warn', style: `width:${(missing / most) * 100}%` }),
            ),
            el('span', { class: 'muted', text: `${missing} of ${of}` }),
            learn &&
              el('button', {
                type: 'button',
                class: 'btn btn-xs btn-ghost',
                text: 'Learn',
                'aria-label': `Learn ${skill}`,
                on: { click: () => extensionApi.tabs.create({ url: link }).catch(fail) },
              }),
          );
        }),
      ),
    );
  }

  function pay(data) {
    if (!data) return null;
    const money = (value) => kit.formatMoney(value, data.currency);
    const span = Math.max(1, data.high - data.low);
    return card(
      'Pay you have seen',
      `${data.count} of ${plural(data.of, 'job')} show pay, per year`,
      el(
        'div',
        {
          class: 'pay-range',
          role: 'img',
          'aria-label': `From ${money(data.low)} to ${money(data.high)}, middle ${money(data.median)}`,
        },
        el(
          'span',
          { class: 'pay-track' },
          el('span', {
            class: 'pay-mid',
            style: `left:${((data.median - data.low) / span) * 100}%`,
          }),
        ),
        el(
          'div',
          { class: 'pay-ends' },
          el('span', { text: money(data.low) }),
          el('strong', { text: `Middle ${money(data.median)}` }),
          el('span', { text: money(data.high) }),
        ),
      ),
      data.top?.pay &&
        el(
          'button',
          {
            type: 'button',
            class: 'home-link',
            on: { click: () => extensionApi.tabs.create({ url: data.top.key }).catch(fail) },
          },
          icon('star'),
          el('span', {
            class: 'private',
            text: `Highest: ${data.top.title}${data.top.company ? ` at ${data.top.company}` : ''}`,
          }),
          el('span', { class: 'muted', text: data.top.pay }),
        ),
    );
  }

  function sites(stats) {
    if (!stats.sites.length) return null;
    const most = stats.sites[0].count;
    return card(
      'Where your jobs come from',
      '',
      el(
        'ul',
        { class: 'gaps sites' },
        ...stats.sites.map(({ host, count, applied }) =>
          el(
            'li',
            {},
            el('span', { class: 'gap-name', text: host }),
            el(
              'span',
              { class: 'funnel-track', 'aria-hidden': 'true' },
              el('span', { class: 'funnel-bar', style: `width:${(count / most) * 100}%` }),
            ),
            el('span', {
              class: 'muted',
              text: applied ? `${count} seen, ${applied} applied` : `${count} seen`,
            }),
          ),
        ),
      ),
    );
  }

  async function load() {
    const data = await send('journal:stats');
    const { stats } = data;
    if (!stats?.total) {
      box.replaceChildren(
        el(
          'div',
          { class: 'empty-state' },
          icon('chart', 'i empty-icon'),
          el('strong', { text: 'Your search in numbers' }),
          el('p', {
            class: 'muted',
            text: 'Open a few jobs with Companion and this page fills in: your funnel, the skills you lack most, and the pay you are seeing. It is counted in this browser and sent nowhere.',
          }),
        ),
      );
      return;
    }
    put(
      box,
      el(
        'div',
        { class: 'stats' },
        stat(String(stats.total), 'jobs seen', `${stats.week} this week`),
        stat(stats.averageFit === null ? '–' : `${stats.averageFit}%`, 'average match'),
        stat(String(stats.later), 'for later'),
      ),
      funnel(stats),
      heat(stats),
      skills(data.skills || { gaps: [], of: 0 }),
      pay(data.pay),
      sites(stats),
      el(
        'div',
        { class: 'btn-row insight-foot' },
        el(
          'button',
          { type: 'button', class: 'btn btn-xs', on: { click: () => ctx.exportHistory('csv') } },
          icon('download'),
          'Spreadsheet',
        ),
        el(
          'button',
          { type: 'button', class: 'btn btn-xs', on: { click: () => ctx.exportHistory('json') } },
          icon('download'),
          'Full backup',
        ),
        el('span', { class: 'muted', text: 'Counted in this browser only.' }),
      ),
    );
  }

  return { load };
};
