// Page helpers for the Creators kit: the parts that change how the page itself behaves or
// looks (the pointer, clutter, click zoom, typing, and a list of steps). They draw no controls.
// stage-kit.js loads after this file and owns when each one is on.
(() => {
  if (window.top !== window) return;

  const KIT_HOST = 'linearbits-creators-kit';
  const ENGINE_HOST = 'linearbits-cross-site-tools';
  const isOurs = (element) =>
    Boolean(element?.closest?.(`#${KIT_HOST}, #${ENGINE_HOST}, .recording-tools-root`));

  // ── Pointer ─────────────────────────────────────────────────────────────────────────
  const svg = (size, body) =>
    `url("data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}' viewBox='0 0 24 24'>${body}</svg>`,
    )}")`;
  const INK = "fill='#111' stroke='#fff' stroke-width='1.4' stroke-linejoin='round'";
  const ARROW = `<path ${INK} d='M5 2.5 19.5 12l-6.4 1.3 3.7 6.5-2.7 1.5-3.7-6.5L5 19.5z'/>`;
  const HAND = `<path ${INK} d='M9 11.5V4.6a1.6 1.6 0 0 1 3.2 0V10h.3V8.9a1.6 1.6 0 0 1 3.2 0V10.6h.3v-.5a1.6 1.6 0 0 1 3.2 0V16a6 6 0 0 1-6 6h-1.4a6 6 0 0 1-4.6-2.2l-3-3.7a1.7 1.7 0 0 1 2.6-2.1L9 16z'/>`;
  const BEAM = `<path ${INK} d='M8.5 3h2.4a2 2 0 0 1 1.1.4 2 2 0 0 1 1.1-.4h2.4v1.8h-2.6v14.4h2.6V21h-2.4a2 2 0 0 1-1.1-.4 2 2 0 0 1-1.1.4H8.5v-1.8h2.6V4.8H8.5z'/>`;
  const CLICKABLE =
    'a[href], button, summary, select, label[for], [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [role="checkbox"], input[type="button"], input[type="submit"], input[type="reset"], input[type="checkbox"], input[type="radio"], input[type="range"], input[type="file"]';
  const TYPABLE =
    'textarea, input:not([type]), input[type="text"], input[type="email"], input[type="search"], input[type="url"], input[type="tel"], input[type="password"], input[type="number"], [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';

  function createPointer() {
    let style = null;
    let idleTimer = 0;
    let hideIdle = false;
    const root = document.documentElement;
    const wake = () => {
      root.classList.remove('lb-kit-idle');
      window.clearTimeout(idleTimer);
      if (hideIdle) idleTimer = window.setTimeout(() => root.classList.add('lb-kit-idle'), 2500);
    };
    function apply({ size = 1, hideWhenStill = false } = {}) {
      const big = [1.5, 2, 3].includes(size);
      hideIdle = hideWhenStill === true;
      if (!big && !hideIdle) {
        remove();
        return;
      }
      if (!style) {
        style = document.createElement('style');
        style.dataset.linearbitsKit = 'pointer';
        root.append(style);
        window.addEventListener('mousemove', wake, true);
        window.addEventListener('mousedown', wake, true);
      }
      const px = Math.round(24 * size);
      const at = (x, y) => `${Math.round((x * px) / 24)} ${Math.round((y * px) / 24)}`;
      const each = (selector) =>
        selector
          .split(', ')
          .flatMap((part) => [`html.lb-kit-pointer ${part}`, `html.lb-kit-pointer ${part} *`])
          .join(', ');
      style.textContent = [
        big
          ? `html.lb-kit-pointer, html.lb-kit-pointer * { cursor: ${svg(px, ARROW)} ${at(5, 2.5)}, auto !important; }
             ${each(CLICKABLE)} { cursor: ${svg(px, HAND)} ${at(10.6, 3)}, pointer !important; }
             ${each(TYPABLE)} { cursor: ${svg(px, BEAM)} ${at(12, 12)}, text !important; }`
          : '',
        'html.lb-kit-idle, html.lb-kit-idle * { cursor: none !important; }',
      ].join('\n');
      root.classList.toggle('lb-kit-pointer', big);
      wake();
    }
    function remove() {
      window.clearTimeout(idleTimer);
      window.removeEventListener('mousemove', wake, true);
      window.removeEventListener('mousedown', wake, true);
      root.classList.remove('lb-kit-pointer', 'lb-kit-idle');
      style?.remove();
      style = null;
    }
    return { apply, remove };
  }

  // ── Tidy ────────────────────────────────────────────────────────────────────────────
  const CLUTTER =
    /cookie|consent|gdpr|onetrust|didomi|usercentrics|osano|qc-cmp|cmpbox|truste|privacy-banner|intercom|crisp|drift|zendesk|zopim|tawk|hubspot-messages|livechat|chat-widget|chat-bubble|chat-launcher|newsletter-pop|subscribe-pop|promo-bar|announcement-bar/i;
  const ACCEPT = /^(accept|agree|allow|got it|ok|okay|i understand|reject|decline)\b/i;
  const CONSENT_WORDS = /cookie|consent|privacy|gdpr|personal data|tracking/i;

  function createTidy() {
    const hidden = new Map();
    let style = null;
    let observer = null;
    let scanTimer = 0;

    const signature = (element) =>
      [element.id, element.getAttribute('class'), element.getAttribute('aria-label')]
        .filter((part) => typeof part === 'string')
        .join(' ');
    function isClutter(element) {
      if (!(element instanceof HTMLElement) || isOurs(element) || hidden.has(element)) return false;
      const computed = window.getComputedStyle(element);
      if (computed.position !== 'fixed' || computed.display === 'none') return false;
      const box = element.getBoundingClientRect();
      if (box.width < 24 || box.height < 24) return false;
      if (CLUTTER.test(signature(element))) return true;
      // An unnamed bar pinned to the bottom that talks about cookies and has an Accept button is
      // a consent banner. Without those words it may be the page's own bar, such as a signing step.
      const low = box.bottom >= window.innerHeight - 8 && box.height <= window.innerHeight * 0.45;
      if (!low || box.width < window.innerWidth * 0.5) return false;
      if (!CONSENT_WORDS.test((element.textContent ?? '').slice(0, 4000))) return false;
      return [...element.querySelectorAll('button, [role="button"], a')].some((control) =>
        ACCEPT.test((control.textContent ?? '').trim()),
      );
    }
    function hide(node) {
      if (!isClutter(node)) return;
      hidden.set(node, {
        value: node.style.getPropertyValue('display'),
        priority: node.style.getPropertyPriority('display'),
      });
      node.style.setProperty('display', 'none', 'important');
    }
    function scan() {
      scanTimer = 0;
      if (!document.body) return;
      // Banners and chat bubbles are added last, near the top of the tree. They are read first,
      // so a very long page cannot use up the budget before reaching them.
      for (const child of [...document.body.children].slice(-40)) {
        hide(child);
        for (const inner of [...child.children].slice(0, 20)) hide(inner);
      }
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      let checked = 0;
      for (let node = walker.nextNode(); node && checked < 6000; node = walker.nextNode()) {
        checked += 1;
        hide(node);
      }
    }
    const schedule = () => {
      if (!scanTimer) scanTimer = window.setTimeout(scan, 400);
    };
    function apply({ on = false } = {}) {
      if (!on) {
        remove();
        return;
      }
      if (style) return;
      style = document.createElement('style');
      style.dataset.linearbitsKit = 'tidy';
      style.textContent =
        'html { scrollbar-width: none !important; } ::-webkit-scrollbar { width: 0 !important; height: 0 !important; }';
      document.documentElement.append(style);
      scan();
      observer = new MutationObserver(schedule);
      observer.observe(document.documentElement, { childList: true, subtree: true });
    }
    function remove() {
      window.clearTimeout(scanTimer);
      scanTimer = 0;
      observer?.disconnect();
      observer = null;
      style?.remove();
      style = null;
      for (const [element, saved] of hidden) {
        if (saved.value) element.style.setProperty('display', saved.value, saved.priority);
        else element.style.removeProperty('display');
      }
      hidden.clear();
    }
    return { apply, remove, count: () => hidden.size };
  }

  // ── Click zoom ──────────────────────────────────────────────────────────────────────
  /**
   * Clicks in a dialog or a pinned bar are left alone: zooming would tear them off the screen.
   * Bars pinned elsewhere on the page scroll with it while it is zoomed, as the engine's zoom does.
   */
  function pinned(target) {
    let element = target;
    for (let depth = 0; element && element !== document.body && depth < 40; depth += 1) {
      if (element.matches?.('dialog, [role="dialog"], [aria-modal="true"]')) return true;
      const position = getComputedStyle(element).position;
      if (position === 'fixed' || position === 'sticky') return true;
      element = element.parentElement;
    }
    return false;
  }

  function createClickZoom() {
    let on = false;
    let scale = 1.35;
    let timer = 0;
    let saved = null;
    // The body's own styles, held while the zoom eases back out.
    let settling = null;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    function settle() {
      if (!settling) return;
      window.clearTimeout(settling.timer);
      const { restore } = settling;
      settling = null;
      restore.body.style.transformOrigin = restore.origin;
      restore.body.style.transition = restore.transition;
    }
    function release(atOnce = false) {
      window.clearTimeout(timer);
      timer = 0;
      if (saved) {
        const restore = saved;
        saved = null;
        restore.body.style.transform = restore.transform;
        settling = { restore, timer: window.setTimeout(settle, 460) };
      }
      if (atOnce) settle();
    }
    // The page body is zoomed, not the whole document, so the camera bubble and captions stay
    // where they are. A click (not a press) starts it, so dragging to select text does not.
    const onClick = (event) => {
      const body = document.body;
      if (!on || !body || event.button !== 0 || !event.isTrusted) return;
      if (!(event.target instanceof Element) || isOurs(event.target)) return;
      if (saved) {
        window.clearTimeout(timer);
        timer = window.setTimeout(release, 2200);
        return;
      }
      // The engine's own zoom transforms the page too; two zooms at once would fight.
      if (body.style.transform || document.documentElement.style.transform) return;
      if (pinned(event.target)) return;
      const box = body.getBoundingClientRect();
      // A click while the last zoom eases out starts from the styles saved then, not from ours.
      if (settling && settling.restore.body !== body) settle();
      const kept = settling?.restore;
      window.clearTimeout(settling?.timer);
      settling = null;
      saved = kept ?? {
        body,
        transform: body.style.transform,
        origin: body.style.transformOrigin,
        transition: body.style.transition,
      };
      body.style.transformOrigin = `${event.clientX - box.left}px ${event.clientY - box.top}px`;
      body.style.transition = calm.matches
        ? 'none'
        : 'transform 460ms cubic-bezier(0.22, 0.9, 0.24, 1)';
      body.style.transform = `scale(${scale})`;
      timer = window.setTimeout(release, 2200);
    };
    function apply({ on: next = false, scale: wanted = 1.35 } = {}) {
      scale = [1.2, 1.35, 1.6].includes(wanted) ? wanted : 1.35;
      if (next === on) return;
      on = next;
      if (on) window.addEventListener('click', onClick, true);
      else remove();
    }
    function remove() {
      on = false;
      window.removeEventListener('click', onClick, true);
      release(true);
    }
    return { apply, remove };
  }

  // ── Steps ───────────────────────────────────────────────────────────────────────────
  const short = (text) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);

  /** A label's own words, never the text inside the field or list it wraps. */
  function labelText(label) {
    if (!label) return '';
    const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
    let text = '';
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      if (!node.parentElement?.closest('textarea, select, input')) text += ` ${node.textContent}`;
    return text;
  }

  /** What a person would call this control. Never its value: what was typed stays private. */
  function nameOf(element) {
    const labelled = element.getAttribute('aria-labelledby');
    const byId = labelled
      ? labelled
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' ')
      : '';
    const forLabel =
      element.id && element.matches('input, textarea, select')
        ? labelText(document.querySelector(`label[for="${CSS.escape(element.id)}"]`))
        : '';
    const field = element.matches('input, textarea, select');
    const wrapping = field ? labelText(element.closest('label')) : '';
    const own = field ? '' : element.matches('label') ? labelText(element) : element.textContent;
    return short(
      element.getAttribute('aria-label') ||
        byId ||
        forLabel ||
        wrapping ||
        element.getAttribute('alt') ||
        own ||
        element.getAttribute('placeholder') ||
        element.getAttribute('title') ||
        element.getAttribute('name'),
    );
  }

  function describeClick(target) {
    const hit = target.closest(
      'a[href], button, summary, select, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="switch"], [role="checkbox"], input, textarea, label',
    );
    if (!hit) return null;
    // A press on a label is a press on its field: both give the same line, written once.
    const control = (hit.matches('label') && hit.control) || hit;
    const name = nameOf(control);
    const quoted = name ? ` “${name}”` : '';
    const role = control.getAttribute('role');
    const type = (control.getAttribute('type') ?? '').toLowerCase();
    if (control.matches('input[type="password"]')) return 'Click the password field';
    if (control.matches('input[type="checkbox"], [role="checkbox"], [role="switch"]'))
      return `Tick${quoted || ' the box'}`;
    if (control.matches('input[type="radio"]')) return `Choose${quoted || ' the option'}`;
    if (control.matches('textarea, input') && !['button', 'submit', 'reset', 'file'].includes(type))
      return name ? `Click the “${name}” field` : 'Click the text field';
    if (control.matches('select')) return `Open the${quoted} list`;
    if (role === 'tab') return `Open the${quoted} tab`;
    if (role === 'menuitem' || role === 'option') return `Choose${quoted || ' the item'}`;
    if (control.matches('a[href], [role="link"]')) return name ? `Open${quoted}` : null;
    return name ? `Click${quoted}` : null;
  }

  function createSteps(report) {
    let on = false;
    const onClick = (event) => {
      if (!event.isTrusted || !(event.target instanceof Element) || isOurs(event.target)) return;
      const text = describeClick(event.target);
      if (text) report(text);
    };
    const onChange = (event) => {
      const field = event.target;
      if (!event.isTrusted || !(field instanceof Element) || isOurs(field)) return;
      if (field.matches('input[type="password"]')) {
        report('Type your password');
        return;
      }
      const name = nameOf(field);
      if (field.matches('select')) report(`Pick an option${name ? ` in “${name}”` : ''}`);
      else if (field.matches('textarea, input:not([type="checkbox"]):not([type="radio"])'))
        report(`Fill in${name ? ` “${name}”` : ' the field'}`);
    };
    function apply({ on: next = false } = {}) {
      if (next === on) return;
      on = next;
      const method = on ? 'addEventListener' : 'removeEventListener';
      document[method]('click', onClick, true);
      document[method]('change', onChange, true);
    }
    return { apply, remove: () => apply({ on: false }) };
  }

  // ── Typewriter ──────────────────────────────────────────────────────────────────────
  function deepActive() {
    let element = document.activeElement;
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    return element;
  }
  const isTextField = (element) =>
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement &&
      ['text', 'search', 'url', 'tel', 'email', 'number', ''].includes(
        (element.getAttribute('type') ?? '').toLowerCase(),
      ));

  function insert(target, char) {
    if (isTextField(target)) {
      // execCommand keeps the page's own undo history and input handlers in step.
      if (document.execCommand('insertText', false, char)) return;
      try {
        const start = target.selectionStart ?? target.value.length;
        target.setRangeText(char, start, target.selectionEnd ?? start, 'end');
      } catch {
        // Inputs like type="email" or type="number" throw InvalidStateError on selectionStart/setRangeText.
        target.value = `${target.value}${char}`;
      }
      target.dispatchEvent(
        new InputEvent('input', { bubbles: true, inputType: 'insertText', data: char }),
      );
      return;
    }
    if (char === '\n') {
      if (!document.execCommand('insertLineBreak')) document.execCommand('insertText', false, '\n');
    } else document.execCommand('insertText', false, char);
  }

  function createTypewriter(done) {
    let timer = 0;
    let running = false;
    function stop(finished = false) {
      window.clearTimeout(timer);
      if (!running) return;
      running = false;
      done(finished);
    }
    function start({ text, speed = 'natural' }) {
      stop();
      const target = deepActive();
      if (!target || target === document.body || isOurs(target))
        return { ok: false, error: 'Click into a text box on the page first.' };
      if (target instanceof HTMLInputElement && target.type === 'password')
        return { ok: false, error: 'The typewriter does not type into password fields.' };
      if (!isTextField(target) && !target.isContentEditable)
        return { ok: false, error: 'Click into a text box on the page first.' };
      if (target.readOnly || target.disabled)
        return { ok: false, error: 'That field cannot be typed into.' };
      const chars = Array.from(String(text).replace(/\r\n?/g, '\n'));
      const base = speed === 'slow' ? 110 : speed === 'fast' ? 28 : 62;
      let index = 0;
      running = true;
      const tick = () => {
        // The creator clicked elsewhere: stop instead of typing into the wrong place.
        if (!running || deepActive() !== target || !target.isConnected) {
          stop();
          return;
        }
        const char = chars[index++];
        // A single-line field has no line breaks to give.
        if (!(char === '\n' && target instanceof HTMLInputElement)) {
          try {
            insert(target, char);
          } catch {
            stop();
            return;
          }
        }
        if (index >= chars.length) {
          stop(true);
          return;
        }
        const pause = /[.,;:!?\n]/.test(char) ? base * 3.2 : char === ' ' ? base * 1.3 : base;
        timer = window.setTimeout(tick, pause * (0.55 + Math.random() * 0.9));
      };
      timer = window.setTimeout(tick, 250);
      return { ok: true, length: chars.length };
    }
    return { start, stop, remove: () => stop() };
  }

  globalThis.__linearbitsCreatorsKitPage = {
    KIT_HOST,
    isOurs,
    createPointer,
    createTidy,
    createClickZoom,
    createSteps,
    createTypewriter,
    describeClick,
  };
})();
