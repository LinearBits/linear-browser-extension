// Opt-in In-Page Companion Overlay (F5, F11, F12, F14).
// Injected only onto user-granted job origins alongside watcher.js.
// Uses an isolated Shadow DOM host, rAF-batched JD keyword highlighting,
// feed duplicate status pills, and a contextual smart-answer chip on screening fields.
(() => {
  if (globalThis.__linearJobOverlayController?.teardown) {
    try {
      globalThis.__linearJobOverlayController.teardown();
    } catch {
      // Cleanly replace any prior instance.
    }
  }

  const extApi =
    (typeof chrome !== 'undefined' && chrome?.runtime?.sendMessage ? chrome : null) ||
    (typeof browser !== 'undefined' && browser?.runtime?.sendMessage ? browser : null);
  if (!extApi || typeof document === 'undefined' || !document.documentElement) return;
  // Embedded application frames (a Greenhouse or iCIMS iframe) get only the
  // answer chip; the pill, highlights and feed badges belong to the top page.
  let childFrame = false;
  try {
    childFrame = typeof window !== 'undefined' && Boolean(window.top) && window !== window.top;
  } catch {
    childFrame = true;
  }

  // Never render the job companion pill on LinearBits' own app pages.
  const host = String(location.hostname || '').toLowerCase();
  if (
    host === 'linearbits.com' ||
    host.endsWith('.linearbits.com') ||
    (host === 'localhost' && String(location.pathname || '').startsWith('/jobs')) ||
    (host === '127.0.0.1' && String(location.pathname || '').startsWith('/jobs'))
  ) {
    return;
  }

  const state = {
    destroyed: false,
    pillEnabled: !childFrame,
    snoozed: false,
    highlighted: false,
    jobState: null,
    activeField: null,
    feedProcessed: new WeakSet(),
    scanTimer: null,
    rafId: 0,
  };

  function sendRuntime(payload) {
    if (state.destroyed) return Promise.resolve(null);
    try {
      return Promise.resolve(extApi.runtime.sendMessage(payload)).catch(() => null);
    } catch {
      return Promise.resolve(null);
    }
  }

  // Page scripts cannot reach the closed shadow root, but a script could still synthesize events
  // at the host. Only a real user click may save, autofill the vault, or draft from the résumé.
  function userClick(handler) {
    return (event) => {
      if (!event?.isTrusted) return undefined;
      return handler(event);
    };
  }

  // --- Shadow DOM Host (F11 + F5) -------------------------------------------
  const hostEl = document.createElement('div');
  hostEl.id = 'linear-job-companion-root';
  hostEl.setAttribute('data-linear-job-companion', 'overlay');
  // Closed, so the job site cannot read the match score, warm-contact names, or posting notes.
  const shadow = hostEl.attachShadow({ mode: 'closed' });

  const styleEl = document.createElement('style');
  styleEl.textContent = `
    :host {
      all: initial;
      color-scheme: light dark;
      --lj-surface: light-dark(#ffffff, #1f1f1f);
      --lj-raised: light-dark(#f3f3f3, #262626);
      --lj-hover: light-dark(#eaeaea, #303030);
      --lj-line: light-dark(#d4d4d4, #444444);
      --lj-ink: light-dark(#171717, #f2f2f2);
      --lj-muted: light-dark(#525252, #b4b4b4);
      --lj-accent: light-dark(#06734d, #3ecf8e);
      --lj-accent-hover: light-dark(#066746, #61dca5);
      --lj-accent-ink: light-dark(#ffffff, #09271a);
      --lj-control-size: 32px;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: var(--lj-ink);
    }
    [hidden] { display: none !important; }
    .lj-pill, .lj-toast {
      box-sizing: border-box;
      max-width: calc(100vw - 32px);
      overflow-wrap: anywhere;
    }
    .lj-pill {
      anchor-name: --lj-pill;
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 2147483640;
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      padding: 5px 8px 5px 10px;
      border-radius: 22px;
      background: var(--lj-surface);
      border: 1px solid var(--lj-line);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.34), 0 1px 2px rgba(0, 0, 0, 0.24);
      backdrop-filter: blur(12px);
      font-size: 12px;
      line-height: 1;
      color: var(--lj-ink);
      transition: transform 140ms ease, opacity 140ms ease;
    }
    .lj-brand {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: var(--lj-ink);
      padding-right: 4px;
    }
    .lj-dot {
      width: 8px;
      height: 8px;
      border-radius: 999px;
      background: var(--lj-accent);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--lj-accent) 22%, transparent);
    }
    .lj-dot[data-risk="warn"] {
      background: #f59e0b;
      box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.24);
    }
    .lj-dot[data-risk="high"] {
      background: #f43f5e;
      box-shadow: 0 0 0 3px rgba(244, 63, 94, 0.26);
    }
    .lj-badge {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      background: var(--lj-raised);
      color: var(--lj-ink);
      border: 1px solid var(--lj-line);
    }
    .lj-badge::before {
      content: '';
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: #94a3b8;
      flex-shrink: 0;
    }
    .lj-badge[data-tone="good"]::before {
      background: #34d399;
    }
    .lj-badge[data-tone="warn"]::before {
      background: #fbbf24;
    }
    .lj-btn {
      appearance: none;
      border: 1px solid var(--lj-line);
      background: var(--lj-raised);
      color: var(--lj-ink);
      border-radius: 999px;
      min-height: var(--lj-control-size);
      padding: 4px 8px;
      font: inherit;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: background 120ms ease, border-color 120ms ease;
    }
    .lj-btn:hover {
      background: var(--lj-hover);
      border-color: var(--lj-muted);
    }
    .lj-btn-primary {
      background: var(--lj-accent);
      border-color: var(--lj-accent);
      color: var(--lj-accent-ink);
    }
    .lj-btn-primary:hover {
      background: var(--lj-accent-hover);
      border-color: var(--lj-accent-hover);
    }
    .lj-btn-active {
      background: var(--lj-hover);
      border-color: var(--lj-accent);
      color: var(--lj-ink);
    }
    .lj-close {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--lj-muted);
      width: var(--lj-control-size);
      height: var(--lj-control-size);
      border-radius: 999px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
    }
    .lj-close:hover {
      background: var(--lj-hover);
      color: var(--lj-ink);
    }
    @media (pointer: coarse) {
      :host { --lj-control-size: 44px; }
    }
    .lj-toast {
      position: fixed;
      right: 16px;
      bottom: 68px;
      bottom: calc(anchor(--lj-pill top, 8px) + 8px);
      z-index: 2147483641;
      padding: 7px 11px;
      border-radius: 8px;
      background: var(--lj-surface);
      border: 1px solid var(--lj-line);
      color: var(--lj-ink);
      font-size: 11.5px;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
    }
    .lj-chip {
      position: fixed;
      z-index: 2147483642;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 10px;
      border-radius: 999px;
      background: var(--lj-raised);
      border: 1px solid var(--lj-line);
      color: var(--lj-ink);
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.28);
    }
    .lj-chip:hover {
      background: var(--lj-hover);
      border-color: var(--lj-muted);
    }
    :is(.lj-btn, .lj-close, .lj-chip):focus-visible {
      outline: 2px solid var(--lj-accent);
      outline-offset: 2px;
    }
    @media (prefers-reduced-motion: reduce) {
      .lj-pill, .lj-btn { transition: none; }
    }
  `;

  const pillEl = document.createElement('div');
  pillEl.className = 'lj-pill';
  pillEl.hidden = true;
  pillEl.setAttribute('role', 'region');
  pillEl.setAttribute('aria-label', 'Job Companion');
  pillEl.innerHTML = `
    <span class="lj-brand">
      <span class="lj-dot" id="ljRiskDot"></span>
      <span>Linear</span>
    </span>
    <span class="lj-badge" id="ljMatchBadge" hidden>--%</span>
    <span class="lj-badge" id="ljRatingBadge" hidden></span>
    <span class="lj-badge" id="ljWarmBadge" hidden></span>
    <span class="lj-badge" id="ljCooldownBadge" hidden></span>
    <span class="lj-badge" id="ljStatusBadge">Untracked</span>
    <button type="button" class="lj-btn lj-btn-primary" id="ljSaveBtn">Save</button>
    <button type="button" class="lj-btn" id="ljFillBtn">Autofill</button>
    <button type="button" class="lj-btn" id="ljHighlightBtn" title="Highlight matched & missing JD skills">JD Lens</button>
    <button type="button" class="lj-btn" id="ljDockBtn" title="Open Linear Job Side Panel">Dock</button>
    <button type="button" class="lj-close" id="ljSnoozeBtn" title="Hide companion pill on this domain" aria-label="Hide on this domain">×</button>
  `;

  const toastEl = document.createElement('div');
  toastEl.className = 'lj-toast';
  toastEl.hidden = true;
  toastEl.setAttribute('role', 'status');
  const toastTextEl = document.createElement('span');
  const toastUndoEl = document.createElement('button');
  toastUndoEl.type = 'button';
  toastUndoEl.className = 'lj-btn';
  toastUndoEl.textContent = 'Undo';
  toastUndoEl.hidden = true;
  toastEl.append(toastTextEl, ' ', toastUndoEl);

  const answerChipEl = document.createElement('button');
  answerChipEl.type = 'button';
  answerChipEl.className = 'lj-chip';
  answerChipEl.hidden = true;
  answerChipEl.textContent = 'Draft with Linear';

  shadow.append(styleEl, pillEl, toastEl, answerChipEl);
  (document.body || document.documentElement).appendChild(hostEl);

  let themeRequest = 0;
  async function syncTheme() {
    const request = ++themeRequest;
    try {
      const prefs = await extApi.storage?.local?.get?.(['linearJobTheme', 'linearJobAppTheme']);
      if (request !== themeRequest || state.destroyed) return;
      const scheme = [prefs?.linearJobTheme, prefs?.linearJobAppTheme]
        .find((value) => value === 'light' || value === 'dark');
      for (const el of [pillEl, toastEl, answerChipEl]) el.style.colorScheme = scheme || 'light dark';
    } catch {
      // Restricted content scripts keep the system color scheme.
    }
  }
  function onThemeChange(changes, area) {
    if (area === 'local' && (changes.linearJobTheme || changes.linearJobAppTheme)) syncTheme();
  }
  extApi.storage?.onChanged?.addListener?.(onThemeChange);
  syncTheme();

  let toastTimer = null;
  let pendingUndo = null;
  function showToast(text, undo = null) {
    if (!text) return;
    toastTextEl.textContent = String(text);
    pendingUndo = undo;
    toastUndoEl.hidden = !undo;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(
      () => {
        toastEl.hidden = true;
        pendingUndo = null;
      },
      undo ? 8000 : 2800,
    );
  }

  function renderPill() {
    const info = state.jobState;
    if (
      state.destroyed ||
      !state.pillEnabled ||
      state.snoozed ||
      !info ||
      (!info.hasJob && !info.hasApplyForm)
    ) {
      pillEl.hidden = true;
      return;
    }
    pillEl.hidden = false;
    const dot = shadow.getElementById('ljRiskDot');
    const matchBadge = shadow.getElementById('ljMatchBadge');
    const statusBadge = shadow.getElementById('ljStatusBadge');
    const saveBtn = shadow.getElementById('ljSaveBtn');
    const hlBtn = shadow.getElementById('ljHighlightBtn');

    if (dot) {
      dot.dataset.risk = info.riskLevel || 'low';
      dot.title = info.riskSummary || 'Posting not assessed';
    }
    const ratingBadge = shadow.getElementById('ljRatingBadge');
    if (ratingBadge) {
      ratingBadge.hidden = !info.postingRating;
      ratingBadge.textContent = info.postingRating
        ? `${info.postingRating.score === null ? 'Unrated' : `${info.postingRating.score}/100`} · ${info.postingRating.label}`
        : '';
      ratingBadge.title = info.riskSummary || '';
      ratingBadge.dataset.tone = ['high', 'caution'].includes(info.postingRating?.level)
        ? 'warn'
        : '';
    }
    if (matchBadge) {
      const estimate = !(info.matchScore > 0) && info.matchEstimate > 0;
      const score = estimate ? info.matchEstimate : info.matchScore;
      if (typeof score === 'number' && score > 0) {
        matchBadge.hidden = false;
        matchBadge.textContent = estimate ? `${score}% · Estimate (offline)` : `${score}% match`;
        matchBadge.title = info.matchTitle || '';
        matchBadge.dataset.tone = estimate ? '' : score >= 75 ? 'good' : score < 45 ? 'warn' : '';
      } else {
        matchBadge.hidden = true;
      }
    }
    const warmBadge = shadow.getElementById('ljWarmBadge');
    if (warmBadge) {
      const count = Number(info.warmContactsCount || 0);
      warmBadge.hidden = count <= 0;
      if (count > 0) {
        warmBadge.textContent = count === 1 ? '1 warm contact' : `${count} warm contacts`;
        warmBadge.dataset.tone = 'good';
        const names = Array.isArray(info.warmContacts)
          ? info.warmContacts
              .map((c) => c.fullName)
              .filter(Boolean)
              .join(', ')
          : '';
        warmBadge.title = names ? `Warm contacts: ${names}` : 'Warm contacts at company';
      }
    }
    const cooldownBadge = shadow.getElementById('ljCooldownBadge');
    if (cooldownBadge) {
      if (info.reapplyConflict) {
        cooldownBadge.hidden = false;
        cooldownBadge.dataset.tone = 'warn';
        const days = Number(info.reapplyConflict.daysRemaining || 0);
        cooldownBadge.textContent = days > 0 ? `Cooldown · ${days}d left` : 'Recently applied';
        cooldownBadge.title = `Prior application (${info.reapplyConflict.priorStatus || 'submitted'})`;
      } else if (info.sponsorship === 'no') {
        cooldownBadge.hidden = false;
        cooldownBadge.dataset.tone = 'warn';
        cooldownBadge.textContent = 'No sponsorship';
      } else {
        cooldownBadge.hidden = true;
      }
    }
    if (statusBadge) {
      const label = info.statusLabel || 'Untracked';
      statusBadge.textContent = label;
      statusBadge.dataset.tone = info.status && info.status !== 'untracked' ? 'good' : '';
    }
    if (saveBtn) {
      saveBtn.textContent = info.status && info.status !== 'untracked' ? 'Saved' : 'Save';
    }
    if (hlBtn) {
      hlBtn.classList.toggle('lj-btn-active', state.highlighted);
    }
  }

  shadow.getElementById('ljSaveBtn')?.addEventListener(
    'click',
    userClick(async () => {
      const res = await sendRuntime({ action: 'overlay:save' });
      if (res?.ok) {
        showToast(res.queued ? 'Saved offline — will sync automatically.' : 'Saved to Linear Job.');
        await refreshOverlayState();
      } else {
        showToast(res?.error || 'Could not save job.');
      }
    }),
  );

  shadow.getElementById('ljFillBtn')?.addEventListener(
    'click',
    userClick(async () => {
      const res = await sendRuntime({ action: 'overlay:autofill' });
      if (res?.ok) {
        showToast(
          res.filled > 0
            ? `Autofilled ${res.filled} field${res.filled === 1 ? '' : 's'} from your vault.`
            : 'No empty matching application fields found on this page.',
        );
      } else {
        showToast(res?.error || 'Connect Linear Job first to autofill.');
      }
    }),
  );

  shadow.getElementById('ljHighlightBtn')?.addEventListener(
    'click',
    userClick(async () => {
      if (state.highlighted) {
        clearHighlights();
        renderPill();
        return;
      }
      const info = state.jobState || (await sendRuntime({ action: 'overlay:getState' }));
      if (info) {
        const count = applyHighlights({
          matched: info.matchedSkills || [],
          missing: info.missingSkills || [],
          risks: info.riskTerms || [],
        });
        showToast(
          count > 0
            ? `Highlighted ${count} skill & policy signal${count === 1 ? '' : 's'} in the JD.`
            : 'No matching skill terms found in this page body.',
        );
        renderPill();
      }
    }),
  );

  shadow.getElementById('ljDockBtn')?.addEventListener(
    'click',
    userClick(async () => {
      const res = await sendRuntime({ action: 'overlay:openSidePanel' });
      if (!res?.ok) {
        showToast('Click the Linear toolbar icon to open the workspace.');
      }
    }),
  );

  shadow.getElementById('ljSnoozeBtn')?.addEventListener(
    'click',
    userClick(async () => {
      state.snoozed = true;
      renderPill();
      await sendRuntime({ action: 'overlay:snoozeDomain', domain: host });
    }),
  );

  // --- F14: rAF-batched JD Keyword Highlighter -------------------------------
  let highlightStyleEl = null;
  function ensureHighlightStyles() {
    if (highlightStyleEl && highlightStyleEl.isConnected) return;
    highlightStyleEl = document.createElement('style');
    highlightStyleEl.id = 'linear-job-jd-highlight-styles';
    highlightStyleEl.textContent = `
      mark[data-lj-highlight] {
        border-radius: 4px;
        padding: 0 3px;
        font-weight: 500;
        color: inherit;
      }
      mark[data-lj-highlight="matched"] {
        background: rgba(16, 185, 129, 0.22);
        box-shadow: inset 0 -1.5px 0 rgba(16, 185, 129, 0.65);
      }
      mark[data-lj-highlight="missing"] {
        background: rgba(245, 158, 11, 0.22);
        box-shadow: inset 0 -1.5px 0 rgba(245, 158, 11, 0.7);
      }
      mark[data-lj-highlight="risk"] {
        background: rgba(244, 63, 94, 0.2);
        box-shadow: inset 0 -1.5px 0 rgba(244, 63, 94, 0.72);
      }
      [data-lj-feed-badge] {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        margin-left: 6px;
        padding: 2px 8px;
        border-radius: 999px;
        font: 600 11px/1.3 Inter, -apple-system, BlinkMacSystemFont, sans-serif;
        background: #fcfcfc;
        color: #171717;
        border: 1px solid #e6e6e6;
        vertical-align: middle;
      }
      @media (prefers-color-scheme: dark) {
        [data-lj-feed-badge] {
          background: #1f1f1f;
          color: #f2f2f2;
          border-color: #444444;
        }
      }
    `;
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

  function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

  // --- F12: Job Feed Duplicate Status Badges --------------------------------
  const JOB_LINK_RE =
    /\/(jobs?\/view|jobs?\/collections|viewjob|rc\/clk|jobs?\/[A-Za-z0-9_-]{3,}|positions?\/[A-Za-z0-9_-]{3,}|postings?\/[A-Za-z0-9_-]{3,}|career[s]?\/[A-Za-z0-9_-]{3,})/i;

  async function scanFeedDuplicates() {
    if (state.destroyed) return;
    const anchors = Array.from(document.querySelectorAll('a[href]')).filter((a) => {
      if (state.feedProcessed.has(a)) return false;
      const href = a.getAttribute('href') || '';
      if (!href || href.startsWith('#') || href.startsWith('javascript:')) return false;
      const text = (a.textContent || '').trim();
      if (text.length < 4 || text.length > 140) return false;
      return (
        JOB_LINK_RE.test(href) ||
        Boolean(a.closest('[data-job-id], [data-jk], [data-occludable-job-id]'))
      );
    });
    if (anchors.length < 2) return;

    const batch = anchors.slice(0, 35);
    const urlMap = new Map();
    for (const a of batch) {
      state.feedProcessed.add(a);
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
      urls: Array.from(urlMap.keys()),
    });
    if (!res?.ok || !res.statuses || typeof res.statuses !== 'object') return;

    ensureHighlightStyles();
    const labels = {
      saved: 'Saved',
      applied: 'Applied',
      interviewing: 'Interviewing',
      offer: 'Offer',
      rejected: 'Archived',
    };
    for (const [url, list] of urlMap.entries()) {
      let canonKey = url;
      try {
        const parsed = new URL(url);
        for (const p of [...parsed.searchParams.keys()]) {
          if (/^(utm_|gh_src|trk|ref|refid|source|src)$/i.test(p)) parsed.searchParams.delete(p);
        }
        canonKey = parsed.toString();
      } catch {
        // Keep raw URL fallback.
      }
      const hit = res.statuses[url] || res.statuses[canonKey];
      if (!hit || !hit.status) continue;
      for (const anchor of list) {
        if (!anchor.isConnected || anchor.parentElement?.querySelector('[data-lj-feed-badge]'))
          continue;
        const badge = document.createElement('span');
        badge.setAttribute('data-lj-feed-badge', hit.status);
        badge.textContent = `Linear · ${labels[hit.status] || hit.status}`;
        anchor.insertAdjacentElement('afterend', badge);
      }
    }
  }

  // --- F5: Contextual Smart Field Answer Copilot ----------------------------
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
    const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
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
    if (!closestComposed(el, 'form, [data-automation-id], [class*="application"], [id*="application"]')) {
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
    answerChipEl.style.top = `${Math.max(8, rect.top - 28)}px`;
    answerChipEl.style.left = `${Math.max(8, Math.min(window.innerWidth - 150, rect.right - 132))}px`;
    answerChipEl.hidden = false;
  }

  function onFocusIn(event) {
    const target = event.composedPath?.()[0] || event.target;
    if (!isScreeningCandidate(target)) return;
    state.activeField = target;
    answerChipEl.textContent = 'Draft with Linear';
    positionAnswerChip(target);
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
      if (!target || !target.isConnected) return;
      const question = fieldQuestionLabel(target);
      answerChipEl.textContent = 'Drafting…';
      const res = await sendRuntime({
        action: 'overlay:suggestAnswer',
        question,
      });
      answerChipEl.textContent = 'Draft with Linear';
      if (!res?.ok || !res.answer) {
        showToast(res?.error || 'No grounded answer is available. Enter your own answer.');
        return;
      }
      const previous = String(target.value || '');
      writeField(target, res.answer);
      answerChipEl.hidden = true;
      showToast(`Drafted answer (${res.source || 'vault'}) — review before submitting.`, {
        target,
        previous,
        drafted: String(target.value || ''),
      });
    }),
  );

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

  // Restores what the field held before the draft, unless the person has
  // edited the draft since.
  toastUndoEl.addEventListener(
    'click',
    userClick(() => {
      const undo = pendingUndo;
      pendingUndo = null;
      toastUndoEl.hidden = true;
      if (!undo?.target?.isConnected || String(undo.target.value || '') !== undo.drafted) {
        showToast('The answer was edited, so it was left as is.');
        return;
      }
      writeField(undo.target, undo.previous);
      showToast('Draft removed.');
    }),
  );

  document.addEventListener('focusin', onFocusIn, true);
  document.addEventListener('focusout', onFocusOut, true);

  // --- Runtime listener for popup / context-menu commands -------------------
  function onRuntimeMessage(message, _sender, sendResponse) {
    if (!message || typeof message !== 'object') return false;
    if (message.action === 'overlay:toggleHighlight') {
      if (message.force === false || (state.highlighted && message.force !== true)) {
        clearHighlights();
        renderPill();
        sendResponse({ ok: true, highlighted: false, count: 0 });
        return false;
      }
      const count = applyHighlights({
        matched: message.matched || state.jobState?.matchedSkills || [],
        missing: message.missing || state.jobState?.missingSkills || [],
        risks: message.risks || state.jobState?.riskTerms || [],
      });
      renderPill();
      sendResponse({ ok: true, highlighted: state.highlighted, count });
      return false;
    }
    if (message.action === 'overlay:refreshState') {
      refreshOverlayState()
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }
    if (message.action === 'overlay:showToast') {
      showToast(String(message.text || 'Linear Job updated.'));
      refreshOverlayState().catch(() => {});
      sendResponse({ ok: true });
      return false;
    }
    return false;
  }

  if (!childFrame) extApi.runtime?.onMessage?.addListener?.(onRuntimeMessage);

  let ratingRequest = 0;
  let lastOverlayUrl = location.href;
  let navRefreshTimer = null;
  async function refreshOverlayState() {
    if (state.destroyed) return;
    const request = ++ratingRequest;
    const url = location.href;
    lastOverlayUrl = url;
    state.jobState = null;
    renderPill();
    const res = await sendRuntime({ action: 'overlay:getState' });
    if (state.destroyed || request !== ratingRequest || url !== location.href || !res || !res.ok)
      return;
    state.pillEnabled = res.pillEnabled !== false;
    state.snoozed = Boolean(res.snoozed);
    state.jobState = res;
    renderPill();
    await scanFeedDuplicates();
  }

  function onSpaNavigation() {
    if (state.destroyed || location.href === lastOverlayUrl) return;
    lastOverlayUrl = location.href;
    clearTimeout(navRefreshTimer);
    navRefreshTimer = setTimeout(() => {
      navRefreshTimer = null;
      refreshOverlayState().catch(() => {});
    }, 250);
  }

  if (!childFrame) {
    window.navigation?.addEventListener?.('currententrychange', onSpaNavigation);
    window.addEventListener('popstate', onSpaNavigation);
    state.scanTimer = setTimeout(() => {
      refreshOverlayState();
    }, 450);
  }

  globalThis.__linearJobOverlayController = {
    refresh: refreshOverlayState,
    teardown() {
      state.destroyed = true;
      clearTimeout(state.scanTimer);
      clearTimeout(toastTimer);
      clearTimeout(focusOutTimer);
      clearTimeout(navRefreshTimer);
      clearHighlights();
      window.navigation?.removeEventListener?.('currententrychange', onSpaNavigation);
      window.removeEventListener('popstate', onSpaNavigation);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      extApi.storage?.onChanged?.removeListener?.(onThemeChange);
      extApi.runtime?.onMessage?.removeListener?.(onRuntimeMessage);
      for (const badge of document.querySelectorAll('[data-lj-feed-badge]')) {
        badge.remove();
      }
      highlightStyleEl?.remove();
      hostEl.remove();
    },
  };
})();
