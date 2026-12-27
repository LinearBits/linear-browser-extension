// Saved-answer library matching and generic fallback passes (Pass 2 inputs,
// Pass 3 selects, Pass 3b custom dropdowns, Pass 4 radio groups) for fill.js
// (pageDep registrar).
export function registerFillPassGeneric() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.runFillGenericPasses) return ns;
  ns.runFillGenericPasses = async function runFillGenericPasses({
    vault,
    aiApplyCoreOnly,
    fe,
    matcher,
    domOps,
    state,
  }) {
    const visible = fe.visible;
    const {
      values,
      choices,
      EXTENDED_KEYS,
      consentRe,
      notOwnContact,
      rules,
      choiceRules,
      norm,
      coreGenericField,
      signature,
      questionText,
    } = matcher;
    const {
      scopedQuery,
      offscreenTrap,
      fillable,
      previewedElements,
      setMeta,
      isEmpty,
      setValue,
      selectEmpty,
      setSelect,
      setRadio,
      runListbox,
    } = domOps;
    const { coverage, note, customFilled, mapClaimed, sectionClaimed } = state;

    // --- Answer library -------------------------------------------------------
    const MIN_SCORE = 0.72;
    const MIN_MARGIN = 0.15;
    const STOP = new Set(
      'a an the and or of to in on at for is are do does did have has had be been you your we our us this that it as if please'.split(
        ' ',
      ),
    );
    const FILLER = new Set('with without about from into by'.split(' '));
    const bag = (s) =>
      new Set(
        norm(s)
          .split(' ')
          .filter((w) => w && !STOP.has(w)),
      );
    const dice = (a, b) => {
      if (!a.size || !b.size) return 0;
      let shared = 0;
      for (const t of a) if (b.has(t)) shared += 1;
      return (2 * shared) / (a.size + b.size);
    };
    const library = (aiApplyCoreOnly ? [] : Array.isArray(vault.answers) ? vault.answers : [])
      .filter((a) => a && a.question && a.answer)
      .map((a) => ({ answer: String(a.answer), q: norm(a.question), bag: bag(a.question) }));
    const strictAnswerRe =
      /sponsor|visa|immigration|work permit|work authori|authoriz|eligible to work|right to work|relocat|salary|compensation|\bpay\b|notice period|availability|start date|preferred (first )?name|how did you (hear|find|learn|discover)|where did you (hear|find|see)|referr|\bsource\b|18 years|criminal|convict|felony|citizen|certif|attest|signature|acknowledg/;

    const matchAnswer = (sig) => {
      const s = norm(sig);
      if (!s) return '';
      if (strictAnswerRe.test(s)) return library.find((a) => a.q === s)?.answer || '';
      const exact = library
        .filter((a) => a.bag.size >= 3 && ` ${s} `.includes(` ${a.q} `))
        .sort((a, b) => b.q.length - a.q.length)[0];
      if (exact) return exact.answer;
      const target = bag(sig);
      let best = null;
      let bestScore = 0;
      let runnerUp = 0;
      for (const a of library) {
        const score = dice(a.bag, target);
        if (score > bestScore) {
          runnerUp = bestScore;
          bestScore = score;
          best = a;
        } else if (score > runnerUp) {
          runnerUp = score;
        }
      }
      if (!best || bestScore < MIN_SCORE || bestScore - runnerUp < MIN_MARGIN) return '';
      for (const word of best.bag) if (!FILLER.has(word) && !target.has(word)) return '';
      return best.answer;
    };

    // Pass 2 — generic signature match over whatever is still empty.
    for (const el of scopedQuery('input, textarea')) {
      const combo = el.tagName === 'INPUT' && fe.kindOf(el) === 'listbox';
      if (combo) {
        if (!visible(el) || el.disabled || el.readOnly || offscreenTrap(el)) continue;
        if (previewedElements.has(el) || !fe.listboxEmpty(el) || mapClaimed.has(el)) continue;
      } else if (!fillable(el) || !isEmpty(el) || mapClaimed.has(el)) continue;
      const sig = signature(el);
      if (consentRe.test(sig)) {
        coverage.consent += 1;
        note(
          { role: 'consent', selector: null, strategy: 'text', required: false, via: 'generic' },
          'consent',
        );
        continue;
      }
      let done = false;
      for (const rule of rules) {
        if (aiApplyCoreOnly && rule.key === 'salaryExpectation') continue;
        if (rule.fieldLike && (el.tagName !== 'INPUT' || !coreGenericField(el, rule.key))) continue;
        if (rule.exactLabel && !coreGenericField(el, rule.key)) continue;
        if (aiApplyCoreOnly && EXTENDED_KEYS.has(rule.key)) continue;
        if (rule.inputOnly && el.tagName !== 'INPUT') continue;
        if (aiApplyCoreOnly && !coreGenericField(el, rule.key)) continue;
        const value = values[rule.key];
        if (!value || !rule.re.test(sig)) continue;
        if (rule.unless && rule.unless.test(sig)) continue;
        if (rule.skip?.(el)) continue;
        const ruleMeta = { role: rule.key, via: 'generic', required: Boolean(el.required) };
        setMeta(ruleMeta);
        if (combo ? await runListbox(el, value, ruleMeta) : setValue(el, value)) {
          state.filled += 1;
          coverage.generic += 1;
          note(
            { role: rule.key, selector: null, strategy: 'text', required: false, via: 'generic' },
            'filled',
          );
        }
        done = true;
        break;
      }
      if (
        done ||
        combo ||
        !(el.tagName === 'TEXTAREA' || (el.type || 'text').toLowerCase() === 'text')
      )
        continue;
      const answer = matchAnswer(questionText(el));
      if (answer) {
        setMeta({ role: 'answer', via: 'answer', required: Boolean(el.required) });
        if (setValue(el, answer)) {
          state.filled += 1;
          coverage.generic += 1;
          note(
            { role: 'answer', selector: null, strategy: 'text', required: false, via: 'answer' },
            'filled',
          );
        }
      }
    }

    // Pass 3 — selects: vault yes/no first, then the answer library.
    for (const el of scopedQuery('select')) {
      if (customFilled.has(el) || sectionClaimed.has(el)) continue;
      if (el.disabled || !visible(el) || !selectEmpty(el)) continue;
      const sig = signature(el);
      if (consentRe.test(sig)) {
        coverage.consent += 1;
        note(
          { role: 'consent', selector: null, strategy: 'select', required: false, via: 'generic' },
          'consent',
        );
        continue;
      }
      let target = '';
      let key = '';
      for (const rule of choiceRules) {
        if (!choices[rule.key] || !rule.re.test(sig)) continue;
        if (notOwnContact.test(sig)) continue;
        if (rule.unless && rule.unless.test(sig)) continue;
        target = choices[rule.key];
        key = rule.key;
        break;
      }
      if (!target) {
        target = matchAnswer(questionText(el));
        if (target) key = 'answer';
      }
      if (target) {
        setMeta({
          role: key || 'select',
          via: key === 'answer' ? 'answer' : 'generic',
          required: Boolean(el.required),
        });
        if (setSelect(el, target)) {
          state.filled += 1;
          coverage.generic += 1;
          note(
            {
              role: key || 'select',
              selector: null,
              strategy: 'select',
              required: false,
              via: key === 'answer' ? 'answer' : 'generic',
            },
            'filled',
          );
        }
      }
    }

    // Pass 3b — custom dropdowns (a button or div standing in for a select).
    for (const el of scopedQuery('[role="combobox"], button[aria-haspopup="listbox"]')) {
      if (el.tagName === 'INPUT' || sectionClaimed.has(el) || mapClaimed.has(el)) continue;
      if (!visible(el) || !fe.enabled(el) || previewedElements.has(el) || !fe.listboxEmpty(el))
        continue;
      const sig = signature(el);
      if (consentRe.test(sig)) {
        coverage.consent += 1;
        note(
          { role: 'consent', selector: null, strategy: 'listbox', required: false, via: 'generic' },
          'consent',
        );
        continue;
      }
      let target = '';
      let key = '';
      for (const rule of choiceRules) {
        if (!choices[rule.key] || !rule.re.test(sig)) continue;
        if (notOwnContact.test(sig)) continue;
        if (rule.unless && rule.unless.test(sig)) continue;
        target = choices[rule.key];
        key = rule.key;
        break;
      }
      if (!target) {
        target = matchAnswer(questionText(el));
        if (target) key = 'answer';
      }
      if (!target) continue;
      const via = key === 'answer' ? 'answer' : 'generic';
      if (
        await runListbox(el, target, {
          role: key,
          via,
          required: el.getAttribute('aria-required') === 'true',
        })
      ) {
        state.filled += 1;
        coverage.generic += 1;
        note({ role: key, selector: null, strategy: 'listbox', required: false, via }, 'filled');
      }
    }

    // Pass 4 — radio groups, keyed by name.
    const groupsByScope = new Map();
    for (const el of scopedQuery('input[type="radio"], button[aria-pressed]')) {
      const buttons = el.tagName === 'BUTTON' ? fe.yesNoButtons(el) : null;
      const name = buttons?.length ? fe.keyFor(buttons[0], 'radio') : el.name;
      if (!name || el.disabled || el.readOnly || !visible(el)) continue;
      const scope = el.form || el.getRootNode?.() || document;
      if (!groupsByScope.has(scope)) groupsByScope.set(scope, new Map());
      const groups = groupsByScope.get(scope);
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(el);
    }
    for (const groups of groupsByScope.values()) {
      for (const [name, group] of groups) {
        if (group.some((el) => fe.isChecked(el) || previewedElements.has(el))) continue;
        const ownLabelledBy = String(group[0].getAttribute('aria-labelledby') || '')
          .split(/\s+/)
          .filter(Boolean)
          .map((id) => fe.ownText(fe.byId(group[0], id)))
          .join(' ');
        const question = [
          group[0].getAttribute('aria-label') || '',
          ownLabelledBy,
          fe.groupQuestion(group),
        ].join(' ');
        const sig = (name + ' ' + question).toLowerCase();
        if (consentRe.test(sig)) {
          coverage.consent += 1;
          note(
            { role: 'consent', selector: null, strategy: 'radio', required: false, via: 'generic' },
            'consent',
          );
          continue;
        }
        let target = '';
        let key = '';
        for (const rule of choiceRules) {
          if (!choices[rule.key] || !rule.re.test(sig)) continue;
          if (notOwnContact.test(sig)) continue;
          if (rule.unless && rule.unless.test(sig)) continue;
          target = choices[rule.key];
          key = rule.key;
          break;
        }
        if (!target) {
          target = matchAnswer(question);
          if (target) key = 'answer';
        }
        if (target) {
          setMeta({
            role: key || 'radio',
            via: key === 'answer' ? 'answer' : 'generic',
            required: false,
            labelOverride: String(question || name)
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 80),
          });
          if (setRadio(group, target)) {
            state.filled += 1;
            coverage.generic += 1;
            note(
              {
                role: key || 'radio',
                selector: null,
                strategy: 'radio',
                required: false,
                via: key === 'answer' ? 'answer' : 'generic',
              },
              'filled',
            );
          }
        }
      }
    }
  };
  return ns;
}
registerFillPassGeneric.isPageDep = true;
registerFillPassGeneric.provides = '__ljPage.runFillGenericPasses';
