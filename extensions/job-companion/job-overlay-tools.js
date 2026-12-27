// In-page tools for the Job Companion Overlay: rAF-batched JD keyword
// highlighter (F14), feed duplicate status badges (F12), and contextual
// smart-answer copilot chip on screening fields (F5).
// Loaded after job-overlay-ui.js and before job-overlay.js.
(() => {
  const JOB_LINK_RE =
    /\/(jobs?\/view|jobs?\/collections|viewjob|rc\/clk|jobs?\/[A-Za-z0-9_-]{3,}|positions?\/[A-Za-z0-9_-]{3,}|postings?\/[A-Za-z0-9_-]{3,}|career[s]?\/[A-Za-z0-9_-]{3,})/i;

  const FORM_FIELDS = 'form, iframe, input, select, textarea';
  const FORM_SETTLE_MS = 650;
  const FORM_CHECK_GAP_MS = 3000;
  const LATE_JOB_READS = 2;
  const FEED_SCAN_GAP_MS = 1500;

  function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function canonicalizeFeedHref(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      parsed.hash = '';
      parsed.username = '';
      parsed.password = '';
      parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
      for (const p of [...parsed.searchParams.keys()]) {
        const lower = p.toLowerCase();
        const ghToken =
          lower === 'token' &&
          /(^|\.)(greenhouse\.io|grnh\.se)$/.test(parsed.hostname) &&
          /\/(embed|jobs?)(\/|$)/i.test(parsed.pathname);
        if (
          !ghToken &&
          /^(utm_|dclid|fbclid|gclid|gh_src|lever-source|mc_cid|mc_eid|msclkid|trk|trkinfo|ref|refid|source|src)$/i.test(
            lower,
          )
        ) {
          parsed.searchParams.delete(p);
        }
      }
      parsed.searchParams.sort();
      parsed.pathname = parsed.pathname.replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/';
      return parsed.toString();
    } catch {
      return rawUrl;
    }
  }

  // closest() that continues past shadow roots into their hosts.
  function closestComposed(el, selector) {
    for (let node = el; node; node = node.getRootNode?.()?.host) {
      const found = node.closest?.(selector);
      if (found) return found;
    }
    return null;
  }

  function fieldQuestionLabel(el) {
    if (!el) return '';
    const root = el.getRootNode?.() || document;
    const clean = (value) =>
      String(value || '')
        .replace(/\s+/g, ' ')
        .trim();
    if (el.id) {
      try {
        const lbl = (root.querySelector ? root : document).querySelector(
          `label[for="${CSS.escape(el.id)}"]`,
        );
        if (clean(lbl?.textContent)) return clean(lbl.textContent);
      } catch {
        // Ignore selector escape issues.
      }
    }
    const wrapLabel = el.closest('label');
    if (clean(wrapLabel?.textContent)) return clean(wrapLabel.textContent);
    const labelledBy = String(el.getAttribute?.('aria-labelledby') || '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => (root.getElementById?.(id) || document.getElementById(id))?.textContent)
      .map(clean)
      .filter(Boolean)
      .join(' ');
    if (labelledBy) return labelledBy;
    const aria = el.getAttribute?.('aria-label');
    if (aria?.trim()) return aria.trim();
    const container = el.closest('fieldset, .field, [class*="field"], [class*="question"], div');
    const heading = container?.querySelector('label, legend, h3, h4, [class*="label"]');
    if (clean(heading?.textContent)) return clean(heading.textContent);
    return String(el.placeholder || '').trim();
  }

  function isScreeningCandidate(el) {
    if (!el || el.disabled || el.readOnly) return false;
    const tag = el.tagName;
    if (tag !== 'TEXTAREA' && !(tag === 'INPUT' && (el.type || 'text').toLowerCase() === 'text')) {
      return false;
    }
    if (
      !closestComposed(
        el,
        'form, [data-automation-id], [class*="application"], [id*="application"]',
      )
    ) {
      return false;
    }
    const q = fieldQuestionLabel(el);
    if (q.length < 12) return false;
    if (
      /^(first|last|full|middle)?\s*name$|^email|^phone|^city|^location|^linkedin|^github|^website|^search/i.test(
        q,
      )
    ) {
      return false;
    }
    return (
      tag === 'TEXTAREA' ||
      /\?|why|describe|tell us|experience|project|motivat|salary|notice|start date/i.test(q)
    );
  }

  function writeField(target, value) {
    const proto =
      target.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(target, value);
    else target.value = value;
    try {
      target.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertFromPaste',
          data: value,
        }),
      );
    } catch {
      target.dispatchEvent(new Event('input', { bubbles: true }));
    }
    target.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Fits a draft in a field that takes only so many characters, ending on a sentence or a word.
  function fitDraft(answer, target) {
    const limit = Number(target.maxLength);
    if (!(limit > 0) || answer.length <= limit) return answer;
    const cut = answer.slice(0, limit);
    const sentence = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    if (sentence > limit / 2) return cut.slice(0, sentence + 1);
    return cut.replace(/\s+\S*$/, '') || cut;
  }

  function createOverlayTools({
    state,
    pillEl,
    answerChipEl,
    highlightStyles,
    sendRuntime,
    userClick,
    showToast,
    renderPill,
    refreshOverlayState,
  }) {
    let highlightStyleEl = null;
    let feedSeen = false;
    let feedTimer = null;
    let drafting = false;
    let chipFrame = 0;
    const boardFilter = globalThis.__linearJobOverlayFilter?.createBoardFilter?.();

    function ensureHighlightStyles() {
      if (highlightStyleEl && highlightStyleEl.isConnected) return;
      highlightStyleEl = document.createElement('style');
      highlightStyleEl.id = 'linear-job-jd-highlight-styles';
      highlightStyleEl.textContent = highlightStyles;
      (document.head || document.documentElement).appendChild(highlightStyleEl);
    }

    function clearHighlights() {
      if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = 0;
      }
      const marks = document.querySelectorAll('mark[data-lj-highlight]');
      for (const mark of marks) {
        const parent = mark.parentNode;
        if (!parent) continue;
        parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
        parent.normalize();
      }
      state.highlighted = false;
    }

    function applyHighlights({ matched = [], missing = [], risks = [] } = {}) {
      clearHighlights();
      const entries = [];
      for (const term of risks) {
        const clean = String(term || '').trim();
        if (clean.length >= 3) entries.push({ term: clean, kind: 'risk' });
      }
      for (const term of matched) {
        const clean = String(term || '').trim();
        if (clean.length >= 2) entries.push({ term: clean, kind: 'matched' });
      }
      for (const term of missing) {
        const clean = String(term || '').trim();
        if (clean.length >= 2) entries.push({ term: clean, kind: 'missing' });
      }
      if (!entries.length) return 0;

      entries.sort((a, b) => b.term.length - a.term.length);
      const kindByLower = new Map();
      const patterns = [];
      for (const item of entries) {
        const key = item.term.toLowerCase();
        if (kindByLower.has(key)) continue;
        kindByLower.set(key, item.kind);
        patterns.push(escapeRegex(item.term));
      }
      if (!patterns.length) return 0;

      ensureHighlightStyles();
      const regex = new RegExp(`(?<![A-Za-z0-9+#.])(${patterns.join('|')})(?![A-Za-z0-9+#])`, 'gi');
      const container =
        document.querySelector(
          '#jobDescriptionText, [data-testid*="job-description"], [class*="job-description"], [class*="jobDescription"], article, main',
        ) || document.body;
      if (!container) return 0;

      const textNodes = [];
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const text = node.nodeValue || '';
          if (text.trim().length < 2) return NodeFilter.FILTER_REJECT;
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          if (
            parent.closest(
              '#linear-job-companion-root, script, style, noscript, textarea, input, select, button, a, mark[data-lj-highlight], [contenteditable="true"]',
            )
          ) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      while (walker.nextNode() && textNodes.length < 260) {
        textNodes.push(walker.currentNode);
      }

      let highlightedCount = 0;
      const processChunk = (nodes) => {
        for (const textNode of nodes) {
          if (!textNode.parentNode) continue;
          const raw = textNode.nodeValue || '';
          regex.lastIndex = 0;
          if (!regex.test(raw)) continue;
          regex.lastIndex = 0;
          const frag = document.createDocumentFragment();
          let cursor = 0;
          let match;
          while ((match = regex.exec(raw)) !== null && highlightedCount < 120) {
            if (match.index > cursor) {
              frag.appendChild(document.createTextNode(raw.slice(cursor, match.index)));
            }
            const hit = match[0];
            const mark = document.createElement('mark');
            mark.setAttribute('data-lj-highlight', kindByLower.get(hit.toLowerCase()) || 'matched');
            mark.textContent = hit;
            frag.appendChild(mark);
            highlightedCount += 1;
            cursor = match.index + hit.length;
          }
          if (cursor < raw.length) {
            frag.appendChild(document.createTextNode(raw.slice(cursor)));
          }
          textNode.parentNode.replaceChild(frag, textNode);
        }
      };

      // Process initial chunk synchronously for immediate responsiveness, remaining chunks on rAF.
      const firstBatch = textNodes.splice(0, 90);
      processChunk(firstBatch);
      if (textNodes.length > 0 && typeof requestAnimationFrame === 'function') {
        state.highlighted = true;
        const step = () => {
          if (state.destroyed || !state.highlighted) return;
          processChunk(textNodes.splice(0, 90));
          if (textNodes.length > 0 && highlightedCount < 120) {
            state.rafId = requestAnimationFrame(step);
          } else {
            state.rafId = null;
            if (highlightedCount === 0) {
              state.highlighted = false;
              renderPill();
            }
          }
        };
        state.rafId = requestAnimationFrame(step);
      } else {
        state.highlighted = highlightedCount > 0;
      }
      return highlightedCount;
    }

    async function scanFeedDuplicates() {
      if (state.destroyed) return;
      const anchors = Array.from(document.querySelectorAll('a[href]')).filter((a) => {
        const href = a.getAttribute('href') || '';
        if (state.feedProcessed.get(a) === href) return false;
        if (!href || href.startsWith('#') || href.startsWith('javascript:')) return false;
        const text = (a.textContent || '').trim();
        if (text.length < 4 || text.length > 140) return false;
        return (
          JOB_LINK_RE.test(href) ||
          Boolean(a.closest('[data-job-id], [data-jk], [data-occludable-job-id]'))
        );
      });
      if (anchors.length < (feedSeen ? 1 : 2)) return;
      feedSeen = true;

      const batch = anchors.slice(0, 80);
      const urlMap = new Map();
      for (const a of batch) {
        // A list that reuses its rows shows another job behind the same link.
        if (state.feedProcessed.has(a)) {
          for (const next of [a.nextElementSibling, a.nextElementSibling?.nextElementSibling])
            if (next?.matches?.('[data-lj-feed-badge], [data-lj-board-why]')) next.remove();
          boardFilter?.forget?.(a);
        }
        state.feedProcessed.set(a, a.getAttribute('href') || '');
        try {
          const abs = new URL(a.getAttribute('href'), location.href);
          abs.hash = '';
          const clean = abs.toString();
          if (!urlMap.has(clean)) urlMap.set(clean, []);
          urlMap.get(clean).push(a);
        } catch {
          // Skip malformed href.
        }
      }
      if (!urlMap.size) return;

      const res = await sendRuntime({
        action: 'overlay:batchStatus',
        auto: state.auto,
        urls: Array.from(urlMap.keys()),
      });
      if (!res?.ok || !res.statuses || typeof res.statuses !== 'object') {
        // Not answered: these are asked about again with the next cards.
        for (const list of urlMap.values()) for (const a of list) state.feedProcessed.delete(a);
        return;
      }
      if (anchors.length > batch.length) queueFeedScan();
      boardFilter?.apply(urlMap, res.marks);

      ensureHighlightStyles();
      const labels = {
        tentative: 'Tentative',
        saved: 'Saved',
        in_progress: 'In progress',
        applied: 'Applied',
        interviewing: 'Interviewing',
        offer: 'Offer',
        accepted: 'Offer accepted',
        rejected: 'Rejected',
        withdrawn: 'Withdrawn',
        no_response: 'No response',
      };
      for (const [url, list] of urlMap.entries()) {
        const canonKey = canonicalizeFeedHref(url);
        const hit = res.statuses[url] || res.statuses[canonKey];
        if (!labels[hit?.status]) continue;
        for (const anchor of list) {
          if (!anchor.isConnected || anchor.parentElement?.querySelector('[data-lj-feed-badge]'))
            continue;
          const badge = document.createElement('span');
          badge.setAttribute('data-lj-feed-badge', hit.status);
          badge.textContent = `Linear · ${labels[hit.status]}`;
          anchor.insertAdjacentElement('afterend', badge);
        }
      }
    }

    // Lists that grow as they are scrolled: their new cards are asked about together, only
    // while the page is in view and never twice.
    function queueFeedScan() {
      if (feedTimer || document.hidden || state.destroyed) return;
      feedTimer = setTimeout(() => {
        feedTimer = null;
        if (!document.hidden) scanFeedDuplicates().catch(() => {});
      }, FEED_SCAN_GAP_MS);
    }

    function positionAnswerChip(el) {
      if (!el || !el.isConnected) {
        answerChipEl.hidden = true;
        return;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 24) {
        answerChipEl.hidden = true;
        return;
      }
      const away = rect.bottom < 0 || rect.top > window.innerHeight;
      answerChipEl.style.visibility = away ? 'hidden' : '';
      answerChipEl.style.top = `${Math.max(8, rect.top - 28)}px`;
      answerChipEl.style.left = `${Math.max(8, Math.min(window.innerWidth - 150, rect.right - 132))}px`;
      answerChipEl.hidden = false;
    }

    // Some job sites mount an application after the first scan without a URL
    // change. Ask the existing frame probe once on entry, never on each keystroke.
    const checkedForms = new WeakSet();
    function onFocusIn(event) {
      const target = event.composedPath?.()[0] || event.target;
      if (
        event.isTrusted &&
        !pillEl.hidden &&
        !state.jobState?.hasApplyForm &&
        target?.matches?.('input, textarea, select')
      ) {
        const form = closestComposed(target, 'form, [class*="application"], [id*="application"]');
        if (form && !checkedForms.has(form) && form.querySelector('input[type="file"], textarea')) {
          checkedForms.add(form);
          refreshOverlayState().catch(() => {});
        }
      }
      if (!isScreeningCandidate(target)) return;
      state.activeField = target;
      answerChipEl.textContent = 'Draft with Linear';
      positionAnswerChip(target);
    }

    // A form can mount long after the first read. Fields added to the page cost one check of
    // its forms, at most one every FORM_CHECK_GAP_MS and only while the page is in view; the
    // page itself is read again when a form turns up, or a few times while it shows no job.
    let formObserver = null;
    let formCheckTimer = null;
    let formCheckedAt = 0;
    let fieldsAdded = false;
    let lateReads = { url: '', count: 0 };

    const mayCheckForm = () =>
      fieldsAdded && !document.hidden && !state.destroyed && !state.jobState?.hasApplyForm;

    function queueFormCheck() {
      if (formCheckTimer || !mayCheckForm()) return;
      const wait = Math.max(FORM_SETTLE_MS, formCheckedAt + FORM_CHECK_GAP_MS - Date.now());
      formCheckTimer = setTimeout(() => {
        formCheckTimer = null;
        if (mayCheckForm()) checkForm().catch(() => {});
      }, wait);
    }

    async function checkForm() {
      fieldsAdded = false;
      formCheckedAt = Date.now();
      const url = location.href;
      if (state.auto && url !== state.settledUrl) return;
      if (lateReads.url !== url) lateReads = { url, count: 0 };
      if (!state.jobState?.hasJob && lateReads.count < LATE_JOB_READS) {
        lateReads.count += 1;
        await refreshOverlayState({ preserve: true });
        return;
      }
      const res = await sendRuntime({ action: 'overlay:checkForm', auto: state.auto });
      if (res?.hasApplyForm && !state.jobState?.hasApplyForm && url === location.href)
        await refreshOverlayState({ preserve: true, recent: true });
    }

    const addsLinks = ({ addedNodes }) =>
      Array.from(addedNodes || []).some(
        (n) => n.nodeType === 1 && (n.matches?.('a[href]') || n.querySelector?.('a[href]')),
      );

    function watchForms() {
      if (typeof MutationObserver !== 'function' || !document.documentElement) return;
      formObserver = new MutationObserver((mutations) => {
        if (feedSeen && !feedTimer && mutations.some(addsLinks)) queueFeedScan();
        if (fieldsAdded || state.destroyed || state.jobState?.hasApplyForm) return;
        fieldsAdded = mutations.some((m) =>
          Array.from(m.addedNodes || []).some(
            (n) => n.nodeType === 1 && (n.matches?.(FORM_FIELDS) || n.querySelector?.(FORM_FIELDS)),
          ),
        );
        queueFormCheck();
      });
      formObserver.observe(document.documentElement, { childList: true, subtree: true });
      document.addEventListener('visibilitychange', queueFormCheck);
    }

    let focusOutTimer = null;
    function onFocusOut() {
      clearTimeout(focusOutTimer);
      focusOutTimer = setTimeout(() => {
        focusOutTimer = null;
        let active = document.activeElement;
        while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
        if (!state.destroyed && active !== state.activeField) {
          answerChipEl.hidden = true;
        }
      }, 180);
    }

    answerChipEl.addEventListener('mousedown', (event) => {
      // Keep focus on the target field while drafting.
      event.preventDefault();
    });

    answerChipEl.addEventListener(
      'click',
      userClick(async () => {
        const target = state.activeField;
        if (!target || !target.isConnected || drafting) return;
        drafting = true;
        const question = fieldQuestionLabel(target);
        const before = String(target.value || '');
        answerChipEl.textContent = 'Drafting…';
        const res = await sendRuntime({
          action: 'overlay:suggestAnswer',
          question,
        });
        drafting = false;
        answerChipEl.textContent = 'Draft with Linear';
        if (state.destroyed) return;
        if (!res?.ok || !res.answer) {
          showToast(res?.error || 'No grounded answer is available. Enter your own answer.');
          return;
        }
        const previous = String(target.value || '');
        if (previous !== before) {
          showToast('You started typing, so the draft was not added.');
          return;
        }
        const answer = fitDraft(String(res.answer), target);
        writeField(target, answer);
        const drafted = String(target.value || '');
        answerChipEl.hidden = true;
        const cut = answer.length < String(res.answer).length;
        showToast(`Drafted an answer${cut ? ', shortened to fit' : ''}. Review it before submitting.`, [
          {
            label: 'Undo',
            run: () => undoDraft({ target, previous, drafted }),
          },
        ]);
      }),
    );

    // Restores what the field held before the draft, unless the person has
    // edited the draft since.
    function undoDraft({ target, previous, drafted }) {
      if (!target?.isConnected || String(target.value || '') !== drafted) {
        showToast('The answer was edited, so it was left as is.');
        return;
      }
      writeField(target, previous);
      showToast('Draft removed.');
    }

    // The chip follows its field while the page or a panel inside it scrolls.
    function followField() {
      if (chipFrame || answerChipEl.hidden || typeof requestAnimationFrame !== 'function') return;
      chipFrame = requestAnimationFrame(() => {
        chipFrame = 0;
        if (!state.destroyed && !answerChipEl.hidden) positionAnswerChip(state.activeField);
      });
    }

    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('scroll', followField, { capture: true, passive: true });
    window.addEventListener('resize', followField, { passive: true });

    function teardown() {
      if (chipFrame) cancelAnimationFrame(chipFrame);
      document.removeEventListener('scroll', followField, { capture: true });
      window.removeEventListener('resize', followField);
      clearTimeout(focusOutTimer);
      clearTimeout(feedTimer);
      formObserver?.disconnect();
      clearTimeout(formCheckTimer);
      document.removeEventListener('visibilitychange', queueFormCheck);
      clearHighlights();
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      for (const badge of document.querySelectorAll('[data-lj-feed-badge]')) {
        badge.remove();
      }
      highlightStyleEl?.remove();
      boardFilter?.teardown();
    }

    return { applyHighlights, clearHighlights, scanFeedDuplicates, watchForms, teardown };
  }

  globalThis.__linearJobOverlayTools = { createOverlayTools };
})();
