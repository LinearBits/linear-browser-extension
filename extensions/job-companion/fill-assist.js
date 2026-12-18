// The "Finish this form" side of manual autofill (fill.js).
export function registerFormAssist() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.createFormAssist) return ns;
  ns.createFormAssist = function createFormAssist(ctx) {
    const { fe } = ctx;

    const controls = () => {
      const seen = new Set();
      const out = [];
      for (const scope of ctx.scopes()) {
        for (const el of fe.fieldControls(scope)) {
          if (seen.has(el) || !ctx.allowed(el)) continue;
          seen.add(el);
          out.push(el);
        }
      }
      return out;
    };

    // One entry per question: radio groups and same-name checkbox groups collapse.
    const fields = () => {
      const list = controls();
      const out = [];
      const grouped = new Set();
      for (const el of list) {
        if (grouped.has(el)) continue;
        const kind = fe.kindOf(el);
        let els = [el];
        if ((kind === 'radio' || kind === 'checkbox') && el.name) {
          const root = el.form || el.getRootNode?.() || document;
          els = list.filter(
            (other) =>
              other.name === el.name &&
              fe.kindOf(other) === kind &&
              (other.form || other.getRootNode?.() || document) === root,
          );
        }
        for (const item of els) grouped.add(item);
        const group = els.length > 1 || kind === 'radio';
        const type = group ? (kind === 'radio' ? 'radio' : 'checkbox-group') : kind;
        const raw = group ? fe.groupQuestion(els) : fe.rawLabel(el);
        const label = fe.cleanLabel(raw) || fe.clip(el.name || el.id || 'Field', 120);
        out.push({ el, els, type, key: fe.keyFor(el, group ? type : kind), raw, label });
      }
      return out;
    };

    const emptyOf = (field) => {
      const { el, els, type } = field;
      if (els.some((item) => ctx.previewed(item))) return false;
      if (type === 'radio' || type === 'checkbox-group' || type === 'checkbox')
        return !els.some((item) => item.checked);
      if (type === 'file') return !(el.files && el.files.length);
      if (type === 'select') return ctx.selectEmpty(el);
      if (type === 'listbox') return fe.listboxEmpty(el);
      const value = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? el.value : el.textContent;
      return !String(value || '').trim();
    };
    const classify = (field) => {
      const text = fe.norm(`${field.raw} ${field.el.name || ''} ${field.el.id || ''}`);
      if (field.type === 'file') return 'file';
      if (fe.EEO_QUESTION.test(text)) return 'eeo';
      if (fe.CONSENT_QUESTION.test(text) || ctx.consent(text)) return 'consent';
      return 'question';
    };
    const requiredOf = ({ el, els, raw }) =>
      els.some((item) => item.required || item.getAttribute('aria-required') === 'true') ||
      fe.markedRequired(raw) ||
      fe.requiredBox(el);
    const optionsOf = ({ el, els, type }) => {
      if (type === 'select')
        return fe
          .selectOptions(el)
          .map((option) => option.text)
          .slice(0, 30);
      if (type === 'radio' || type === 'checkbox-group')
        return els
          .map((item) => fe.optionLabel(item))
          .filter(Boolean)
          .slice(0, 30);
      return [];
    };

    // Everything a person still has to do, in page order: unanswered questions,
    // files to attach, consents and EEO questions (always theirs to answer).
    const remaining = () => {
      const files = new Map();
      for (const scope of ctx.scopes()) {
        for (const item of fe.fileInputs(scope, { fallback: false })) files.set(item.el, item);
      }
      const out = [];
      for (const field of fields()) {
        if (!emptyOf(field)) continue;
        const kind = classify(field);
        const item = {
          key: field.key,
          label: field.label,
          kind,
          type: field.type,
          required: requiredOf(field),
          options: optionsOf(field),
        };
        if (kind === 'file') {
          const fileMeta = files.get(field.el);
          item.role = fileMeta?.role || 'other';
          if (fileMeta?.accept) item.accept = fileMeta.accept;
        }
        out.push(item);
        if (out.length >= 60) break;
      }
      return out;
    };

    const find = (key) => fields().find((field) => field.key === key) || null;

    const focus = (key) => {
      const field = find(key);
      if (!field) return false;
      const target = field.els.find((item) => fe.visible(item)) || field.el;
      try {
        target.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        target.focus?.({ preventScroll: true });
      } catch {
        // Not focusable.
      }
      ctx.highlight(target);
      return true;
    };

    // Answers the person approved in the popup. Each lands only in an empty
    // field of its own key; EEO, consent and file fields are always refused.
    const answer = async (list) => {
      const results = [];
      for (const item of Array.isArray(list) ? list.slice(0, 40) : []) {
        const key = String(item?.key || '');
        const value = String(item?.answer ?? '').trim();
        const field = key && value ? find(key) : null;
        if (!field) {
          results.push({ key, status: 'not-found' });
          continue;
        }
        const kind = classify(field);
        if (kind !== 'question') {
          results.push({ key, status: kind });
          continue;
        }
        if (!emptyOf(field)) {
          results.push({ key, status: 'skipped' });
          continue;
        }
        const meta = { role: 'answer', via: 'suggest', required: requiredOf(field) };
        const { el, els, type } = field;
        let done = false;
        if (type === 'select') {
          const options = fe.selectOptions(el);
          const index = fe.pickOption(
            options.map((option) => option.text),
            value,
          );
          done = index >= 0 && (await ctx.select(el, options[index].text, meta));
        } else if (type === 'radio') {
          const labels = els.map((option) => fe.optionLabel(option));
          const index = fe.pickOption(labels, value);
          done = index >= 0 && (await ctx.radio(els, els[index], labels[index], meta));
        } else if (type === 'checkbox') {
          done = /^(yes|y|true|agree|checked)\b/i.test(value) && (await ctx.check(el, meta));
        } else if (type === 'listbox') {
          done = await ctx.listbox(el, value, meta, fe.pickOption);
        } else if (type === 'text' || type === 'textarea') {
          done = await ctx.text(el, value, meta);
        }
        results.push({ key, status: done ? 'filled' : 'unmatched' });
      }
      return results;
    };

    // Manual attach fills only résumé and cover-letter uploads. Any other upload
    // (transcript, portfolio) takes the résumé only when the person picked it.
    const attach = (files, key = '') => {
      const list = Array.isArray(files) ? files : [];
      let inputs = [];
      let sent = list;
      if (key) {
        const field = find(key);
        const file = list.find((item) => item?.role === 'resume');
        if (!field || field.type !== 'file' || !file) return [];
        inputs = [{ el: field.el, role: 'resume' }];
        sent = [file];
      } else {
        for (const scope of ctx.scopes()) inputs.push(...fe.fileInputs(scope, { fallback: false }));
      }
      const attached = fe.attachFiles(inputs, sent);
      const all = fields();
      return attached.map((item) => {
        ctx.attached(item.el);
        const field = all.find((entry) => entry.el === item.el);
        return { role: item.role, key: field?.key || '', label: field?.label || '' };
      });
    };

    return { remaining, focus, answer, attach };
  };
  return ns;
}
registerFormAssist.isPageDep = true;
export const createFormAssist = (ctx) => registerFormAssist().createFormAssist(ctx);
