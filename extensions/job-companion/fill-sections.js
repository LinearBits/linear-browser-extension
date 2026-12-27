// Repeating work-history and education sections for manual autofill (fill.js).
export function registerSectionFiller() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.createSectionFiller) return ns;
  ns.createSectionFiller = function createSectionFiller(ctx) {
    const { fe, scopes, dryRun, canAdd, approved } = ctx;
    const SECTIONS = {
      work: {
        label: 'work history',
        anchors: ['company', 'title'],
        roles: new Set(['company', 'title', 'location', 'start', 'end', 'current', 'summary']),
        words: /experience|employment|work history|\bwork\b|\bjob\b|position|employer/,
      },
      education: {
        label: 'education',
        anchors: ['school', 'degree'],
        roles: new Set(['school', 'degree', 'field', 'start', 'end']),
        words: /education|school|degree|university|college/,
      },
    };
    const MONTHS = [
      'january',
      'february',
      'march',
      'april',
      'may',
      'june',
      'july',
      'august',
      'september',
      'october',
      'november',
      'december',
    ];

    // A month or year box often names only its part; the date it belongs to is
    // on the surrounding Workday formField or fieldset.
    const sigOf = (el) => {
      const box = el.closest?.('[data-automation-id^="formField"], fieldset');
      const boxLabel = box ? box.querySelector('label, legend') : null;
      return fe.norm(
        [
          el.name,
          el.id,
          el.getAttribute('aria-label'),
          el.getAttribute('placeholder'),
          el.getAttribute('data-automation-id'),
          fe.rawLabel(el),
          box?.getAttribute('data-automation-id'),
          boxLabel && !boxLabel.contains(el) ? fe.ownText(boxLabel, 120) : '',
        ]
          .join(' ')
          .replace(/([a-z])([A-Z])/g, '$1 $2'),
      );
    };
    const dateLike = (el, sig) =>
      /^(date|month)$/.test(String(el.type || '').toLowerCase()) ||
      /date|month|year|\bfrom\b|\bto\b|start|\bend\b|graduat|attended/.test(sig);
    const roleOf = (el) => {
      const kind = fe.kindOf(el);
      if (!kind || kind === 'file' || kind === 'radio' || kind === 'password') return '';
      const sig = sigOf(el);
      if (kind === 'checkbox') {
        return /current|present|i work here|still (work|employed)/.test(sig) ? 'current' : '';
      }
      if (
        /\b(school|university|college|institution)\b/.test(sig) &&
        !/high school diploma/.test(sig)
      )
        return 'school';
      if (
        /field of study|discipline|\bmajor\b|area of study|speciali[sz]ation|concentration/.test(
          sig,
        )
      )
        return 'field';
      if (/\bdegree\b|qualification/.test(sig)) return 'degree';
      if (/description|responsibilit|summary|achievement|duties/.test(sig)) return 'summary';
      if (dateLike(el, sig)) {
        if (/\b(end|to|until|finish|graduat\w*|completion|last)\b/.test(sig)) return 'end';
        if (/\b(start|from|begin\w*|first)\b/.test(sig)) return 'start';
        return '';
      }
      if (/\b(company|employer|organi[sz]ation)\b/.test(sig) && !/website|url|size/.test(sig))
        return 'company';
      if (/job title|\btitle\b|\bposition\b|\brole\b/.test(sig)) return 'title';
      if (/\blocation\b|\bcity\b/.test(sig)) return 'location';
      return '';
    };

    const chains = new Map();
    const chainOf = (el) => {
      let chain = chains.get(el);
      if (chain) return chain;
      chain = [];
      for (let node = el; node; node = node.parentElement || node.getRootNode?.()?.host || null)
        chain.push(node);
      chain.reverse();
      chains.set(el, chain);
      return chain;
    };
    const common = (a, b) => {
      const left = chainOf(a);
      const right = chainOf(b);
      let depth = 0;
      while (depth < left.length && depth < right.length && left[depth] === right[depth])
        depth += 1;
      return { depth, node: left[depth - 1] || null };
    };
    const identityField = (el) => {
      const type = String(el.type || '').toLowerCase();
      if (type === 'email' || type === 'tel') return true;
      return /\be ?mail\b|\bphone\b|first name|last name|given name|family name/.test(sigOf(el));
    };

    const scan = () => {
      chains.clear();
      const controls = [];
      const seen = new Set();
      for (const scope of scopes()) {
        for (const el of fe.fieldControls(scope)) {
          if (seen.has(el)) continue;
          seen.add(el);
          controls.push(el);
        }
      }
      const identities = controls.filter(identityField);
      const typed = controls.map((el) => ({ el, role: roleOf(el) })).filter((item) => item.role);
      const result = { work: [], education: [] };
      const anchors = [];
      for (const [type, section] of Object.entries(SECTIONS)) {
        for (const role of section.anchors) {
          const found = typed.filter((item) => item.role === role);
          if (!found.length) continue;
          for (const item of found) anchors.push({ type, el: item.el, role, fields: new Map() });
          break;
        }
      }
      if (!anchors.length) return result;
      const crossesIdentity = (node) =>
        Boolean(node) && identities.some((el) => node === el || node.contains?.(el));
      for (const item of typed) {
        if (anchors.some((anchor) => anchor.el === item.el)) continue;
        let best = null;
        let bestDepth = -1;
        for (const anchor of anchors) {
          if (!SECTIONS[anchor.type].roles.has(item.role)) continue;
          const shared = common(anchor.el, item.el);
          if (crossesIdentity(shared.node)) continue;
          const precedes = fe.before(anchor.el, item.el) || anchor.el === item.el;
          if (shared.depth > bestDepth || (shared.depth === bestDepth && precedes)) {
            best = anchor;
            bestDepth = shared.depth;
          }
        }
        if (!best) continue;
        if (!best.fields.has(item.role)) best.fields.set(item.role, []);
        best.fields.get(item.role).push(item.el);
      }
      for (const anchor of anchors) {
        if (!anchor.fields.size) continue;
        anchor.fields.set(anchor.role, [anchor.el, ...(anchor.fields.get(anchor.role) || [])]);
        result[anchor.type].push(anchor);
      }
      for (const type of Object.keys(result)) {
        result[type].sort((a, b) => (fe.before(a.el, b.el) ? -1 : 1));
      }
      return result;
    };

    const addButton = (type) => {
      const words = SECTIONS[type].words;
      const other = SECTIONS[type === 'work' ? 'education' : 'work'].words;
      for (const scope of scopes()) {
        for (const el of fe.queryAll('button, a, [role="button"]', scope)) {
          if (!fe.visible(el) || !fe.enabled(el)) continue;
          const text = fe.norm(fe.controlText(el));
          if (!/^add\b/.test(text) || text.length > 60 || /apply|submit/.test(text)) continue;
          if (el.tagName === 'BUTTON' && el.form && String(el.type || 'submit') === 'submit')
            continue;
          const href = el.tagName === 'A' ? String(el.getAttribute('href') || '') : '';
          if (href && !/^(#|javascript:)/i.test(href)) continue;
          if (words.test(text)) return el;
          if (other.test(text)) continue;
          const automation =
            el.closest?.('[data-automation-id]')?.getAttribute('data-automation-id') || '';
          const automationText = fe.norm(automation.replace(/([a-z])([A-Z])/g, '$1 $2'));
          if (words.test(automationText)) return el;
          for (
            let node = el.parentElement, depth = 0;
            node && depth < 6;
            node = node.parentElement
          ) {
            depth += 1;
            const heading = node.querySelector?.(
              'h1, h2, h3, h4, h5, legend, [role="heading"], [data-automation-id*="Heading" i]',
            );
            const label = fe.norm(heading ? fe.textOf(heading, 120) : '');
            if (!label) continue;
            if (words.test(label) && !other.test(label)) return el;
            if (other.test(label)) break;
          }
        }
      }
      return null;
    };

    const parts = (value) => {
      const match = /^(\d{4})(?:-(\d{1,2}))?/.exec(String(value || ''));
      if (!match) return null;
      // A saved year alone has no month, and "January" would be a made-up answer.
      const month = match[2] ? Math.min(12, Math.max(1, Number(match[2]))) : 0;
      return { year: match[1], month, mm: month ? String(month).padStart(2, '0') : '' };
    };
    const dateText = (el, date) => {
      const type = String(el.type || '').toLowerCase();
      const sig = sigOf(el);
      const hint = String(el.getAttribute('placeholder') || '').toLowerCase();
      if (!date.month)
        return /^(month|date)$/.test(type) || /\bmonth\b/.test(sig) || hint.includes('mm')
          ? ''
          : date.year;
      if (type === 'month') return `${date.year}-${date.mm}`;
      if (type === 'date') return `${date.year}-${date.mm}-01`;
      if (/\bmonth\b/.test(sig) && !/\byear\b/.test(sig)) return date.mm;
      if (/\byear\b/.test(sig) && !/\bmonth\b/.test(sig)) return date.year;
      if (/yyyy\s*-\s*mm/.test(hint)) return `${date.year}-${date.mm}`;
      if (/mm\s*\/\s*dd\s*\/\s*yyyy/.test(hint)) return `${date.mm}/01/${date.year}`;
      return `${date.mm}/${date.year}`;
    };
    const optionFor = (el, wanted, date) => {
      const options = fe.selectOptions(el);
      if (date) {
        const monthName = MONTHS[date.month - 1];
        const month = monthName && options.find(({ text, value }) => {
          const label = fe.norm(text);
          return (
            label === monthName ||
            label === monthName.slice(0, 3) ||
            Number(label) === date.month ||
            Number(value) === date.month
          );
        });
        const year = options.find(({ text }) => fe.norm(text) === date.year);
        const sig = sigOf(el);
        if (/\bmonth\b/.test(sig) && month) return month.text;
        if (year) return year.text;
        return month ? month.text : '';
      }
      const index = fe.strictPick(
        options.map((option) => option.text),
        wanted,
      );
      return index < 0 ? '' : options[index].text;
    };

    const fillBlock = async (type, block, entry) => {
      const value = {
        company: entry.company,
        title: entry.title,
        location: entry.location,
        summary: entry.summary,
        school: entry.school,
        degree: entry.degree,
        field: entry.field,
      };
      let count = 0;
      for (const [role, els] of block.fields) {
        if (role === 'end' && entry.current === true) continue;
        for (const el of els) {
          const meta = { role: `${type}.${role}`, via: 'section', required: false };
          const kind = fe.kindOf(el);
          if (role === 'current') {
            if (entry.current === true && (await ctx.check(el, meta))) count += 1;
            continue;
          }
          const date = role === 'start' || role === 'end' ? parts(entry[`${role}Date`]) : null;
          if ((role === 'start' || role === 'end') && !date) continue;
          const text = date && kind !== 'select' ? dateText(el, date) : '';
          if (date && kind !== 'select' && !text) continue;
          const wanted = date ? '' : String(value[role] || '').trim();
          if (!date && !wanted) continue;
          let done = false;
          if (kind === 'select') {
            const option = optionFor(el, wanted, date);
            done = Boolean(option) && (await ctx.select(el, option, meta));
          } else if (kind === 'listbox') {
            done = await ctx.listbox(el, text || wanted, meta);
          } else if (kind === 'text' || kind === 'textarea') {
            done = await ctx.text(el, text || wanted, meta);
          }
          if (done) count += 1;
        }
      }
      return count;
    };

    // Claims every section field so the generic passes leave them alone, fills
    // the blocks the page shows, and adds blocks only when `canAdd` allows it.
    const run = async () => {
      let count = 0;
      let found = scan();
      for (const block of [...found.work, ...found.education]) {
        for (const els of block.fields.values()) for (const el of els) ctx.claim(el);
      }
      for (const type of Object.keys(SECTIONS)) {
        const entries = ctx.entries[type];
        if (!entries.length) continue;
        const missing = entries.length - found[type].length;
        const button = missing > 0 ? addButton(type) : null;
        const addKey = `section:add:${type}`;
        const preserved = found[type].length;
        if (button && dryRun) {
          ctx.previewAdd({
            key: addKey,
            type,
            label: `Add ${missing} ${SECTIONS[type].label} ${missing === 1 ? 'entry' : 'entries'}`,
            nextValue: entries
              .slice(found[type].length)
              .map((entry) => entry.company || entry.school || entry.title || entry.degree || '')
              .filter(Boolean)
              .join(', '),
          });
        } else if (button && canAdd(addKey)) {
          let clicks = 0;
          let target = button;
          while (target && found[type].length < entries.length && clicks < 10) {
            const before = found[type].length;
            target.click();
            clicks += 1;
            await fe.settle(250, 2500);
            found = scan();
            if (found[type].length <= before) break;
            for (const block of found[type]) {
              for (const els of block.fields.values()) for (const el of els) ctx.claim(el);
            }
            target = found[type].length < entries.length ? addButton(type) : null;
          }
          ctx.noteAdd(type, clicks);
        }
        for (let index = 0; index < Math.min(entries.length, found[type].length); index += 1) {
          const added = index >= preserved;
          count += added
            ? await approved(() => fillBlock(type, found[type][index], entries[index]))
            : await fillBlock(type, found[type][index], entries[index]);
        }
      }
      return count;
    };

    return { run, scan, roleOf };
  };
  return ns;
}
registerSectionFiller.isPageDep = true;
registerSectionFiller.provides = '__ljPage.createSectionFiller';
export const createSectionFiller = (ctx) => registerSectionFiller().createSectionFiller(ctx);
