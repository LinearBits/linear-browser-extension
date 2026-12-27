// Field engine shared by fill.js and ai-apply-page.js (pageDep registrar).
export function registerFieldEngine() {
  const ns = (globalThis.__ljPage = globalThis.__ljPage || {});
  if (ns.createFieldEngine) return ns;
  function questionKinds() {
    return {
      EEO_QUESTION:
        /gender|\bsex\b|veteran|\bmilitary\b|armed forces|\bdisab|\brac(?:e|ial)\b|ethnic|hispanic|\blatin[oax]?\b|pronoun|sexual orientation|transgender|\blgbt|\breligio(?:n|us)\b|national origin|nationality|country of (?:birth|origin)|place of birth|birthplace|where (?:were|are) you born|marital status|\bmarried\b|domestic partner|\bpregnan|reasonable accommodation|accommodation (?:needs?|requests?)|workplace accommodation|genetic (?:information|history|tests?)|medical (?:condition|history)|how many children|number of children|(?:parental|family) status|\beeo\b|equal (?:employment|opportunity)|self[\s-]?identif|demographic/i,
      CONSENT_QUESTION:
        /i (agree|consent|certify|acknowledge|attest|authori[sz]e|understand|confirm)\b|terms (of|and)|privacy (policy|notice)|\bsignature\b|\b(certify|attest|acknowledge)\b|i hereby|data (processing|retention)|\bgdpr\b/i,
    };
  }

  function createFieldEngine(config = {}) {
    const idleMs = Number(config.idleMs) > 0 ? Number(config.idleMs) : 800;
    const maxMs = Number(config.maxMs) > 0 ? Number(config.maxMs) : 15000;
    const scopeAttr = typeof config.scopeAttr === 'string' ? config.scopeAttr : '';
    const knownAts = config.knownAts === true;
    const onReset = typeof config.onReset === 'function' ? config.onReset : null;

    // ---------------------------------------------------------------- text
    const clip = (value, max = 200) =>
      String(value == null ? '' : value)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max);
    const norm = (value) =>
      String(value == null ? '' : value)
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    const hash = (value) => {
      let h = 0x811c9dc5;
      for (const char of String(value)) {
        h ^= char.charCodeAt(0);
        h = Math.imul(h, 0x01000193);
      }
      return (h >>> 0).toString(36);
    };
    const escapeCss = (value) =>
      typeof CSS !== 'undefined' && CSS.escape
        ? CSS.escape(String(value))
        : String(value).replace(/["\\[\]]/g, '\\$&');
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    // ---------------------------------------------------------------- caches
    let styleCache = new WeakMap();
    let rootsCache = null;
    const collectShadows = (scope, out, seen, depth = 0) => {
      if (!scope || depth > 6) return;
      if (scope.nodeType === 1 && scope.shadowRoot && !seen.has(scope.shadowRoot)) {
        seen.add(scope.shadowRoot);
        out.push(scope.shadowRoot);
        collectShadows(scope.shadowRoot, out, seen, depth + 1);
      }
      let all = [];
      try {
        all = scope.querySelectorAll ? scope.querySelectorAll('*') : [];
      } catch {
        return;
      }
      for (const node of all) {
        if (node.shadowRoot && !seen.has(node.shadowRoot)) {
          seen.add(node.shadowRoot);
          out.push(node.shadowRoot);
          collectShadows(node.shadowRoot, out, seen, depth + 1);
        }
      }
    };
    const resetCaches = () => {
      rootsCache = null;
      styleCache = new WeakMap();
      onReset?.();
    };

    // Resolves after ~idle ms without DOM mutations, or after max ms regardless.
    // A real navigation tears this context down; the runner treats that as "navigated".
    const settle = (idle = idleMs, max = maxMs) =>
      new Promise((resolve) => {
        let idleTimer = 0;
        let observer = null;
        let maxTimer = 0;
        let hadRemovals = false;
        const added = new Set();
        const done = () => {
          clearTimeout(idleTimer);
          clearTimeout(maxTimer);
          try {
            observer?.disconnect();
          } catch {}
          styleCache = new WeakMap();
          if (rootsCache) {
            if (hadRemovals) rootsCache = rootsCache.filter((sr) => sr.host?.isConnected !== false);
            if (added.size) {
              const seen = new Set(rootsCache);
              for (const el of added) {
                if (el.isConnected !== false) collectShadows(el, rootsCache, seen, 0);
              }
            }
          }
          onReset?.();
          resolve();
        };
        maxTimer = setTimeout(done, max);
        try {
          observer = new MutationObserver((mutations) => {
            for (const m of mutations) {
              if (m.type !== 'childList') continue;
              if (m.removedNodes?.length) hadRemovals = true;
              for (const node of m.addedNodes || []) {
                if (node.nodeType === 1) added.add(node);
                else if (node.nodeType === 11) {
                  for (const child of node.children || []) added.add(child);
                }
              }
            }
            clearTimeout(idleTimer);
            idleTimer = setTimeout(done, idle);
          });
          const obsOpts = {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: ['hidden', 'aria-hidden', 'disabled', 'aria-invalid', 'aria-busy', 'aria-expanded'],
          };
          observer.observe(document.documentElement || document, obsOpts);
          for (const sr of rootsCache || []) {
            if (sr.host?.isConnected !== false) observer.observe(sr, obsOpts);
          }
        } catch {}
        idleTimer = setTimeout(done, idle);
      });

    // ---------------------------------------------------------------- visibility
    const computedStyle = (node) => {
      if (typeof getComputedStyle !== 'function') return null;
      let style = styleCache.get(node);
      if (!style) {
        style = getComputedStyle(node);
        styleCache.set(node, style);
      }
      return style;
    };
    const styleHidden = (node) => {
      if (
        node.hidden ||
        node.getAttribute?.('aria-hidden') === 'true' ||
        node.hasAttribute?.('inert')
      ) {
        return true;
      }
      const style = computedStyle(node);
      if (!style) return false;
      return (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        style.contentVisibility === 'hidden'
      );
    };
    const parentOf = (node) => node.parentElement || node.getRootNode?.()?.host || null;
    const visible = (el) => {
      if (!el || el.isConnected === false) return false;
      for (let node = el; node && node.nodeType === 1; node = parentOf(node)) {
        if (styleHidden(node)) return false;
        const style = computedStyle(node);
        if (style) {
          const opacity = style.opacity;
          if (opacity !== '' && opacity != null && Number(opacity) === 0) return false;
        }
      }
      return true;
    };
    // File, checkbox and radio inputs are routinely styled away behind a custom
    // control, so only their containers have to be shown.
    const present = (el) => {
      if (!el || el.isConnected === false || el.disabled) return false;
      for (let node = parentOf(el); node && node.nodeType === 1; node = parentOf(node)) {
        if (styleHidden(node)) return false;
      }
      return true;
    };
    const enabled = (el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true';

    // ---------------------------------------------------------------- queries
    const shadowRoots = () => {
      if (rootsCache) {
        rootsCache = rootsCache.filter((sr) => sr.host?.isConnected !== false);
        return rootsCache;
      }
      rootsCache = [];
      collectShadows(document, rootsCache, new Set(), 0);
      return rootsCache;
    };
    // True when `node` sits under `root`, looking through the shadow roots between them.
    const within = (root, node) => {
      for (let current = node; current; current = current.getRootNode?.()?.host) {
        if (root.contains?.(current)) return true;
      }
      return false;
    };
    const queryAll = (selector, root = document) => {
      const found = new Set();
      const add = (scope) => {
        try {
          for (const el of scope.querySelectorAll(selector)) found.add(el);
        } catch {
          // Malformed selector or detached scope.
        }
      };
      add(root);
      for (const shadow of shadowRoots()) {
        if (shadow === root) continue;
        if (root === document || within(root, shadow.host)) add(shadow);
      }
      return [...found];
    };
    const byId = (el, id) => {
      if (!id) return null;
      const root = el?.getRootNode?.();
      const local =
        root && typeof root.getElementById === 'function' ? root.getElementById(id) : null;
      return local || document.getElementById(id);
    };
    const textOf = (node, max = 300) => clip(node ? (node.innerText ?? node.textContent) : '', max);
    const OWN_TEXT_SKIP_TAGS = new Set(['SELECT', 'OPTION', 'TEXTAREA', 'INPUT', 'BUTTON', 'SCRIPT', 'STYLE']);
    const isExcludedOwnTextEl = (el) =>
      OWN_TEXT_SKIP_TAGS.has(el.tagName) ||
      el.getAttribute?.('aria-hidden') === 'true' ||
      el.getAttribute?.('role') === 'listbox';
    const ownText = (node, max = 300) => {
      if (!node) return '';
      if (node.nodeType === 3) return clip(node.nodeValue, max);
      if (typeof document.createTreeWalker === 'function' && typeof NodeFilter !== 'undefined') {
        try {
          const parts = [];
          let total = 0;
          const walker = document.createTreeWalker(
            node,
            NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
            {
              acceptNode(current) {
                if (current === node) return NodeFilter.FILTER_SKIP;
                if (current.nodeType === 1) {
                  return isExcludedOwnTextEl(current)
                    ? NodeFilter.FILTER_REJECT
                    : NodeFilter.FILTER_SKIP;
                }
                return NodeFilter.FILTER_ACCEPT;
              },
            },
          );
          let current;
          while ((current = walker.nextNode())) {
            const chunk = current.nodeValue;
            if (chunk) {
              parts.push(chunk);
              total += chunk.length;
              if (total >= max * 2) break;
            }
          }
          return clip(parts.join(''), max);
        } catch {
          // Fall back below.
        }
      }
      return textOf(node, max);
    };
    const controlText = (el) =>
      clip(
        [
          el.innerText ?? el.textContent,
          el.getAttribute('aria-label'),
          el.value,
          el.getAttribute('title'),
        ]
          .map((part) => clip(part, 120))
          .find(Boolean) || '',
        120,
      );
    const before = (a, b) =>
      Boolean(a.compareDocumentPosition && a.compareDocumentPosition(b) & 4 /* FOLLOWING */);

    // ---------------------------------------------------------------- labels
    const FIELD_BOX =
      '[data-automation-id^="formField"], .field, .form-group, .form-field, .application-question, .question, .input-wrapper, .application-field, .ashby-application-form-field-entry, li';
    const cleanLabel = (value) =>
      clip(
        String(value || '')
          .replace(/[*✱]/g, ' ')
          .replace(/\(required\)/gi, ' '),
        200,
      );
    const labelParts = (el) => {
      const parts = [];
      const add = (text) => {
        const value = clip(text, 300);
        if (value && !parts.includes(value)) parts.push(value);
      };
      if (el.id) {
        try {
          for (const label of el
            .getRootNode()
            .querySelectorAll(`label[for="${escapeCss(el.id)}"]`)) {
            add(ownText(label));
          }
        } catch {
          // Unusual ids.
        }
      }
      const wrap = el.closest?.('label');
      if (wrap) {
        // Lever's <label> also wraps the field's status texts; its own label part says it all.
        const own = wrap.querySelector('[class*="label" i]');
        add(ownText(own && !own.contains(el) && before(own, el) && ownText(own) ? own : wrap));
      }
      const labelledBy = el.getAttribute('aria-labelledby');
      if (labelledBy) {
        for (const id of labelledBy.split(/\s+/)) {
          const node = byId(el, id);
          if (node && !node.contains(el)) add(ownText(node));
        }
      }
      return parts;
    };
    // The label the page itself ties to the control: <label for>, a wrapping
    // <label>, or aria-labelledby (in the control's own shadow root first).
    const labelText = (el) => labelParts(el).join(' ');
    const rawLabel = (el) => {
      const parts = labelParts(el);
      const aria = clip(el.getAttribute('aria-label'), 300);
      if (aria && !parts.includes(aria)) parts.push(aria);
      if (parts.length) return parts.join(' ');
      for (
        let box = el.closest?.(FIELD_BOX);
        box && !parts.length;
        box = box.parentElement?.closest(FIELD_BOX)
      ) {
        if (box.querySelectorAll('input:not([type="hidden"]), select, textarea').length > 1 && box !== el.closest(FIELD_BOX)) break;
        for (const label of box.querySelectorAll(
          'label, legend, [class*="label" i], [data-automation-id*="label" i], [class*="question" i]',
        )) {
          if (label.contains(el) && label !== el.closest('label')) continue;
          const text = ownText(label);
          if (text) {
            parts.push(clip(text, 300));
            break;
          }
        }
      }
      if (!parts.length) {
        const fallback = clip(el.getAttribute('placeholder') || el.getAttribute('title'), 300);
        if (fallback) parts.push(fallback);
      }
      return parts.join(' ');
    };
    const groupContainer = (els) => {
      let node = els[0]?.parentElement;
      while (node && !els.every((el) => node.contains(el))) node = node.parentElement;
      return node;
    };
    const groupQuestion = (els) => {
      const first = els[0];
      const group = first.closest('fieldset, [role="radiogroup"], [role="group"]');
      if (group) {
        const legend = group.querySelector('legend');
        if (legend) return ownText(legend);
        const by = group.getAttribute('aria-labelledby');
        if (by) {
          const text = by
            .split(/\s+/)
            .map((id) => ownText(byId(group, id)))
            .filter(Boolean)
            .join(' ');
          if (text) return text;
        }
        if (group.getAttribute('aria-label')) return clip(group.getAttribute('aria-label'));
      }
      let box = groupContainer(els);
      for (let depth = 0; box && depth < 3; depth += 1, box = box.parentElement) {
        const candidates = [
          ...box.querySelectorAll(
            'legend, label, [class*="label" i], [class*="question" i], [data-automation-id*="label" i], h2, h3, h4, h5, p, span, div',
          ),
        ].slice(0, 60);
        for (const candidate of candidates) {
          if (candidate.querySelector('input, select, textarea')) continue;
          if (els.some((el) => candidate.contains(el) || el.closest('label') === candidate))
            continue;
          if (!before(candidate, first)) continue;
          const text = ownText(candidate);
          if (text && text.length > 2) return text;
        }
      }
      return clip(first.getAttribute('aria-label') || first.name || '');
    };
    const optionLabel = (el) => {
      if (el.tagName === 'BUTTON') return textOf(el, 160);
      const label = rawLabel(el);
      const question = el.getAttribute('aria-label');
      if (/(^|\.)linkedin\.com$/i.test(location.hostname) && question && label === question) {
        // LinkedIn places the choice beside an empty label; aria-label names the question.
        let row = el.parentElement;
        for (let depth = 0; row && depth < 3; depth += 1, row = row.parentElement) {
          if (row.querySelectorAll('input, select, textarea').length !== 1) break;
          const choices = [...row.querySelectorAll('p')]
            .filter(visible)
            .map((node) => ownText(node))
            .filter((text) => text && text !== question);
          if (choices.length === 1) return clip(choices[0], 160);
          if (choices.length > 1) break;
        }
      }
      return clip(label || el.value || '', 160);
    };
    const markedRequired = (label) => /[*✱]|\(required\)/i.test(String(label || ''));
    const requiredBox = (el) => {
      const box = el.closest?.(FIELD_BOX);
      return Boolean(
        box && box.querySelector('.required, [class*="required" i], abbr[title="required" i]'),
      );
    };

    // ---------------------------------------------------------------- field model
    const TEXT_TYPES = new Set([
      '', 'text', 'email', 'tel', 'url', 'number', 'date', 'month', 'week', 'time', 'datetime-local',
    ]);
    // A Yes/No question drawn as two toggle buttons (Ashby). The page keeps the
    // answer in aria-pressed, beside a hidden checkbox that cannot say "No".
    const yesNoButtons = (el) => {
      const group = el.closest?.('[role="group"], [role="radiogroup"], [class*="yesno" i]');
      const buttons = group ? [...group.querySelectorAll('button[aria-pressed]')] : [];
      const names = buttons.map((button) => norm(button.textContent)).sort();
      return names.join() === 'no,yes' ? buttons : [];
    };
    const isChecked = (el) =>
      el.tagName === 'BUTTON' ? el.getAttribute('aria-pressed') === 'true' : Boolean(el.checked);
    // Lever's location field: a plain input that keeps only a place picked from its panel.
    const suggestionPanel = (el) =>
      el.parentElement?.querySelector(':scope > [class*="dropdown" i] > [class*="dropdown-results" i]') || null;
    const kindOf = (el) => {
      const tag = el.tagName;
      if (tag === 'BUTTON' && el.hasAttribute('aria-pressed') && yesNoButtons(el).includes(el))
        return 'radio';
      if (tag === 'TEXTAREA') return 'textarea';
      if (tag === 'SELECT') return 'select';
      if (tag === 'INPUT') {
        const type = String(el.type || el.getAttribute('type') || 'text').toLowerCase();
        if (
          type === 'radio' ||
          type === 'checkbox' ||
          type === 'file' ||
          type === 'password' ||
          type === 'search'
        ) {
          return type;
        }
        if (el.getAttribute('role') === 'combobox' || suggestionPanel(el)) return 'listbox';
        return TEXT_TYPES.has(type) ? 'text' : '';
      }
      if (el.getAttribute('aria-haspopup') === 'listbox' || el.getAttribute('role') === 'combobox')
        return 'listbox';
      if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') return 'textarea';
      return '';
    };
    const signatureOf = (el) =>
      norm(
        [
          el.name,
          el.id,
          el.getAttribute('aria-label'),
          el.getAttribute('placeholder'),
          el.getAttribute('autocomplete'),
          el.getAttribute('data-automation-id'),
          rawLabel(el),
        ].join(' '),
      );
    const searchish = (el) =>
      kindOf(el) === 'search' ||
      el.getAttribute('role') === 'searchbox' ||
      Boolean(el.closest?.('[role="search"]')) ||
      /\bsearch\b|\bkeywords?\b/.test(
        norm(
          `${el.name || ''} ${el.id || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''}`,
        ),
      );
    const FIELD_SELECTOR =
      'input, textarea, select, [contenteditable="true"], [role="combobox"], button[aria-haspopup="listbox"], button[aria-pressed]';
    const fieldControls = (root) =>
      queryAll(FIELD_SELECTOR, root).filter((el) => {
        const kind = kindOf(el);
        if (!kind || kind === 'password' || kind === 'search') return false;
        if (el.closest?.('[role="listbox"]')) return false;
        if (kind === 'checkbox' && yesNoButtons(el).length) return false;
        if (kind === 'checkbox' || kind === 'radio' || kind === 'file') return present(el);
        if (!visible(el) || el.disabled || el.readOnly) return false;
        return !searchish(el);
      });
    const keyFor = (el, kind) => {
      if (kind === 'radio' || kind === 'checkbox-group') {
        const prefix = kind === 'radio' ? 'radio' : 'checkbox';
        return clip(`${prefix}:${el.name || hash(groupQuestion([el]))}`, 200);
      }
      if (el.name) return clip(`name:${el.name}`, 200);
      if (el.id) return clip(`id:${el.id}`, 200);
      const automation = el.getAttribute('data-automation-id');
      if (automation) return clip(`wd:${automation}:${hash(rawLabel(el))}`, 200);
      return clip(`field:${hash(`${rawLabel(el)}|${el.tagName}`)}`, 200);
    };

    // ---------------------------------------------------------------- scope
    const FORM_SCOPE = 'form, [role="form"]';
    const SCOPE_CANDIDATES =
      'form, [role="form"], [data-automation-id="applyFlowPage"], [data-automation-id="applyFlowContainer"]';
    const NEWSLETTER =
      /subscribe|newsletter|job alert|talent (community|network)|get notified|stay (connected|in touch)/;
    const IDENTITY = [/e ?mail/, /phone|mobile/, /first ?name|given/, /last ?name|surname|family/];
    const APPLICATION_TEXT =
      /resume|curriculum|cover letter|application|apply|candidate|experience|work authori/;
    const identityKinds = (fields, patterns) => {
      const signatures = fields.map(signatureOf).join(' ');
      return patterns.filter((pattern) => pattern.test(signatures)).length;
    };
    // Inside a <form> (or a shadow root hosted in one) that scope detection judged.
    const insideForm = (el) => {
      for (let node = el; node; node = node.getRootNode?.()?.host) {
        if (node.closest?.(FORM_SCOPE)) return true;
      }
      return false;
    };
    const passwordShown = (root = document) =>
      queryAll('input[type="password"]', root).some(visible);
    // Bare controls in the body, outside every <form> (those were judged on their own).
    const looseControls = () =>
      document.body ? fieldControls(document.body).filter((el) => !insideForm(el)) : [];
    // Every container that holds an application, best first. `acceptForm` lets a
    // caller apply a stricter test to real <form>s. With none, bare controls in
    // the body count when there are two identity fields or a file input.
    const findScopes = ({ acceptForm } = {}) => {
      const marked = scopeAttr ? queryAll(`[${scopeAttr}]`)[0] || null : null;
      const accepted = [];
      for (const candidate of queryAll(SCOPE_CANDIDATES).filter(visible)) {
        if (passwordShown(candidate)) continue;
        const fields = fieldControls(candidate);
        if (!fields.length) continue;
        const files = fields.filter((el) => kindOf(el) === 'file').length;
        const text = norm(
          `${candidate.getAttribute('aria-label') || ''} ${textOf(candidate, 3000)}`,
        );
        if (NEWSLETTER.test(text) && fields.length <= 2 && !files) continue;
        const form = Boolean(candidate.matches?.(FORM_SCOPE));
        if (form && acceptForm && !acceptForm(candidate)) continue;
        const application =
          files > 0 ||
          identityKinds(fields, [...IDENTITY, /full ?name|\bname\b/]) >= 2 ||
          APPLICATION_TEXT.test(text) ||
          knownAts;
        if (!application) continue;
        const score = fields.length + files * 3 + (candidate === marked ? 1 : 0);
        accepted.push({ el: candidate, fields, score, kind: form ? 'form' : 'flow' });
      }
      if (accepted.length) return accepted.sort((a, b) => b.score - a.score);
      const body = document.body;
      if (!body || !visible(body) || passwordShown()) return [];
      const loose = looseControls();
      if (loose.length < 2) return [];
      if (loose.some((el) => kindOf(el) === 'file') || identityKinds(loose, IDENTITY) >= 2) {
        return [{ el: body, fields: loose, score: loose.length, kind: 'body' }];
      }
      return [];
    };
    const findScope = (options) => findScopes(options)[0] || null;
    // The controls of a scope findScope returned: a body scope keeps only its bare controls.
    const scopeFields = (el) =>
      el === document.body && scopeAttr && el.hasAttribute?.(scopeAttr)
        ? looseControls()
        : fieldControls(el);

    const core = {
      clip, norm, hash, escapeCss, sleep, settle, resetCaches, visible, present, enabled,
      shadowRoots, queryAll, byId, textOf, ownText, controlText, before, FIELD_BOX, cleanLabel,
      labelText, rawLabel, groupContainer, groupQuestion, optionLabel, markedRequired, requiredBox,
      kindOf, yesNoButtons, isChecked, suggestionPanel, signatureOf, searchish, FIELD_SELECTOR, fieldControls, keyFor, insideForm,
      findScopes, findScope, scopeFields, NEWSLETTER, ...questionKinds(),
    };
    return { ...core, ...ns.createFieldWidgets(core, { idleMs, maxMs }) };
  }
  ns.questionKinds = questionKinds;
  ns.createFieldEngine = createFieldEngine;
  return ns;
}
registerFieldEngine.isPageDep = true;
registerFieldEngine.provides = '__ljPage.createFieldEngine';
export const questionKinds = () => registerFieldEngine().questionKinds();
export const createFieldEngine = (config = {}) => registerFieldEngine().createFieldEngine(config);
