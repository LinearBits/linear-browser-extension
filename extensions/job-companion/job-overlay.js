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
    aiApplyHud: null,
    hudDismissedRunId: '',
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
      --lj-surface: light-dark(#fff, #1f1f1f);
      --lj-hover: light-dark(#f3f3f3, #303030);
      --lj-line: light-dark(#e0e0e0, #414141);
      --lj-ink: light-dark(#171717, #f2f2f2);
      --lj-muted: light-dark(#525252, #b4b4b4);
      --lj-accent: light-dark(#06734d, #3ecf8e);
      --lj-accent-hover: light-dark(#066746, #61dca5);
      --lj-accent-ink: light-dark(#fff, #09271a);
      --lj-warning: light-dark(#944006, #f5b84b);
      --lj-control-size: 32px;
      --lj-available: calc(100vw - 32px);
      font: 400 13px/1.45 Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-variant-numeric: tabular-nums;
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    .lj-pill, .lj-toast {
      position: fixed;
      right: 16px;
      bottom: 16px;
      max-width: var(--lj-available);
      overflow-wrap: anywhere;
      direction: ltr;
      text-align: left;
    }
    .lj-pill {
      anchor-name: --lj-pill;
      z-index: 2147483640;
      display: flex;
      flex-direction: column-reverse;
      align-items: flex-end;
      gap: 8px;
      pointer-events: none;
    }
    .lj-bar, .lj-panel, .lj-toast, .lj-chip, .lj-hud {
      pointer-events: auto;
      color: var(--lj-ink);
      background: var(--lj-surface);
      border: 1px solid var(--lj-line);
      border-radius: 10px;
      box-shadow: 0 2px 4px rgb(0 0 0 / .06), 0 8px 24px light-dark(rgb(0 0 0 / .12), rgb(0 0 0 / .32));
    }
    .lj-bar {
      display: flex;
      align-items: center;
      max-width: 100%;
      gap: 4px;
      padding: 4px;
      border-radius: 999px;
    }
    button {
      appearance: none;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-height: var(--lj-control-size);
      min-width: 0;
      border: 0;
      border-radius: 6px;
      padding: 5px 10px;
      background: transparent;
      color: inherit;
      font: inherit;
      font-weight: 500;
      text-align: left;
      overflow-wrap: anywhere;
      cursor: pointer;
      transition: background 120ms ease;
    }
    button:hover, button[aria-expanded="true"] { background: var(--lj-hover); }
    :is(button, .lj-btn, .lj-close, .lj-chip):focus-visible {
      outline: 2px solid var(--lj-accent);
      outline-offset: 2px;
    }
    button:disabled { opacity: .7; cursor: progress; }
    svg {
      flex: none;
      width: 15px;
      height: 15px;
      fill: none;
      stroke: currentColor;
      stroke-linejoin: round;
      stroke-linecap: round;
      stroke-width: 1.8;
    }
    .lj-bar button { border-radius: 999px; gap: 6px; }
    #ljToggleBtn { padding: 4px 8px 4px 6px; }
    #ljToggleBtn[aria-expanded="true"] .lj-chevron { transform: rotate(180deg); }
    .lj-chevron { color: var(--lj-muted); transition: transform 140ms ease; }
    .lj-mark { width: 20px; height: 20px; stroke: none; }
    .lj-bar .lj-action {
      background: var(--lj-accent);
      color: var(--lj-accent-ink);
      padding-inline: 12px;
    }
    .lj-bar .lj-action:hover { background: var(--lj-accent-hover); }
    .lj-panel {
      width: min(288px, var(--lj-available));
      max-height: calc(100dvh - var(--lj-control-size) - 64px);
      overflow-y: auto;
      overscroll-behavior: contain;
      animation: lj-reveal 140ms ease-out;
    }
    @keyframes lj-reveal { from { transform: translateY(4px); opacity: 0; } }
    .lj-heading {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 14px;
      font-weight: 600;
      letter-spacing: -.015em;
    }
    #ljStatusBadge { color: var(--lj-muted); font-weight: 500; }
    .lj-facts {
      display: grid;
      gap: 6px;
      padding: 0 14px 12px;
      font-size: 12px;
      color: var(--lj-muted);
    }
    .lj-facts:not(:has(.lj-badge:not([hidden]))) { display: none; }
    .lj-badge { display: flex; align-items: center; gap: 8px; }
    .lj-badge::before {
      content: '';
      width: 5px;
      height: 5px;
      border-radius: 50%;
      margin: 0 2px;
      background: currentColor;
      flex-shrink: 0;
    }
    [data-tone="good"], button[aria-pressed="true"] { color: var(--lj-accent); }
    [data-tone="warn"] { color: var(--lj-warning); }
    .lj-tools { display: grid; gap: 2px; padding: 4px; border-top: 1px solid var(--lj-line); }
    .lj-tools svg { color: var(--lj-muted); }
    .lj-tools button[aria-pressed="true"] svg { color: inherit; }
    #ljSnoozeBtn { color: var(--lj-muted); }
    .lj-toast {
      z-index: 2147483641;
      bottom: calc(34px + var(--lj-control-size));
      bottom: calc(anchor(--lj-pill top, 8px) + 8px);
      max-width: min(328px, var(--lj-available));
      padding: 8px 12px;
      font-size: 12px;
    }
    .lj-toast button { color: var(--lj-accent); }
    .lj-chip {
      position: fixed;
      z-index: 2147483642;
      min-height: 26px;
      padding: 3px 10px;
      border-radius: 999px;
      color: var(--lj-accent);
      font-size: 12px;
    }
    .lj-hud {
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 2147483641;
      width: min(312px, var(--lj-available));
      padding: 10px 12px;
      display: grid;
      gap: 7px;
      direction: ltr;
      text-align: left;
      animation: lj-reveal 140ms ease-out;
    }
    .lj-hud-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .lj-hud-kicker {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: var(--lj-muted);
    }
    .lj-hud-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--lj-accent);
      flex-shrink: 0;
    }
    .lj-hud[data-state="running"] .lj-hud-dot {
      animation: lj-pulse 1.5s ease-in-out infinite;
    }
    .lj-hud[data-state="needs_user"] .lj-hud-dot {
      background: var(--lj-warning);
    }
    @keyframes lj-pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.45; transform: scale(0.85); }
    }
    .lj-hud-dismiss {
      min-height: 22px;
      padding: 2px 6px;
      font-size: 13px;
      color: var(--lj-muted);
    }
    .lj-hud-bars {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 3px;
    }
    .lj-hud-seg {
      height: 3px;
      border-radius: 999px;
      background: var(--lj-line);
    }
    .lj-hud-seg[data-active="true"] {
      background: var(--lj-accent);
    }
    .lj-hud[data-state="needs_user"] .lj-hud-seg[data-active="true"] {
      background: var(--lj-warning);
    }
    .lj-hud-title {
      font-size: 12px;
      font-weight: 600;
      line-height: 1.3;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .lj-hud-step {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;
      color: var(--lj-muted);
    }
    .lj-hud-step-text {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .lj-hud-fields {
      flex-shrink: 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 10px;
      color: var(--lj-ink);
    }
    .lj-hud-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      padding-top: 2px;
    }
    .lj-hud-btn {
      min-height: 26px;
      padding: 4px 9px;
      font-size: 11px;
      border: 1px solid var(--lj-line);
    }
    .lj-hud-btn-primary {
      background: var(--lj-accent);
      border-color: transparent;
      color: var(--lj-accent-ink);
    }
    .lj-hud-btn-primary:hover {
      background: var(--lj-accent-hover);
    }
    @media (pointer: coarse) {
      :host { --lj-control-size: 44px; }
    }
    @media (prefers-reduced-motion: reduce) {
      button, .lj-chevron { transition: none; }
      .lj-panel, .lj-hud, .lj-hud-dot { animation: none; }
    }
  `;

  const pillEl = document.createElement('div');
  pillEl.className = 'lj-pill';
  pillEl.hidden = true;
  pillEl.setAttribute('role', 'region');
  pillEl.setAttribute('aria-label', 'Job Companion');
  pillEl.innerHTML = `
    <div class="lj-bar">
      <button id="ljToggleBtn" type="button" aria-expanded="false" aria-controls="ljPanel" title="Job Companion">
        <svg class="lj-mark" viewBox="16 16 96 96" aria-hidden="true">
          <rect x="16" y="16" width="96" height="96" rx="24" fill="#0b2522"/>
          <path d="M52 44v-6a5 5 0 0 1 5-5h14a5 5 0 0 1 5 5v6" stroke="#e5fff9" stroke-width="6"/>
          <rect x="30" y="43" width="68" height="50" rx="11" fill="#e5fff9"/>
          <path d="M40 71h13v13H40z" fill="#3ad07f"/>
          <path d="M57 62h13v13H57z" fill="#4fd3c4"/>
          <path d="M75 53h13v13H75z" fill="#56b8ee"/>
        </svg>
        <span id="ljSummary">Jobs</span>
        <svg class="lj-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg>
      </button>
      <button type="button" class="lj-action" id="ljSaveBtn" title="Save to pipeline">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"/></svg>
        <span>Save</span>
      </button>
      <button type="button" class="lj-action" id="ljFillBtn" title="Fill empty application fields">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>
        <span>Autofill</span>
      </button>
    </div>
    <div id="ljPanel" class="lj-panel" hidden>
      <div class="lj-heading">Job Companion<span id="ljStatusBadge"></span></div>
      <div class="lj-facts">
        <span class="lj-badge" id="ljMatchBadge" hidden></span>
        <span class="lj-badge" id="ljRatingBadge" hidden></span>
        <span class="lj-badge" id="ljWarmBadge" hidden></span>
        <span class="lj-badge" id="ljCooldownBadge" hidden></span>
      </div>
      <div class="lj-tools">
        <button type="button" id="ljQueueAiBtn" hidden title="Save and queue for AI Apply">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>
          <span>Queue AI Apply</span>
        </button>
        <button type="button" id="ljHighlightBtn" aria-pressed="false" title="Highlight skills and policy terms">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 11-6 6v4h4l6-6m9-3-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/></svg>
          <span>Highlight skills</span>
        </button>
        <button type="button" id="ljDockBtn">
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2.5"/><path d="M15 3v18"/></svg>
          Open side panel
        </button>
        <button type="button" id="ljSnoozeBtn">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M9 5a11 11 0 0 1 13 7q-1 2-3 4M6 6q-3 2-4 6 5 9 15 6M9 9a4 4 0 0 0 6 6"/></svg>
          Hide on this site
        </button>
      </div>
    </div>
  `;

  const toastEl = document.createElement('div');
  toastEl.className = 'lj-toast';
  toastEl.hidden = true;
  toastEl.setAttribute('role', 'status');
  const toastTextEl = document.createElement('span');
  const toastUndoEl = document.createElement('button');
  toastUndoEl.type = 'button';
  toastUndoEl.textContent = 'Undo';
  toastUndoEl.hidden = true;
  toastEl.append(toastTextEl, ' ', toastUndoEl);

  const answerChipEl = document.createElement('button');
  answerChipEl.type = 'button';
  answerChipEl.className = 'lj-chip';
  answerChipEl.hidden = true;
  answerChipEl.textContent = 'Draft with Linear';

  const hudEl = document.createElement('section');
  hudEl.id = 'ljAgentHud';
  hudEl.className = 'lj-hud';
  hudEl.hidden = true;
  hudEl.setAttribute('role', 'region');
  hudEl.setAttribute('aria-label', 'AI Apply live status');
  hudEl.innerHTML = `
    <div class="lj-hud-top">
      <span class="lj-hud-kicker">
        <span class="lj-hud-dot" aria-hidden="true"></span>
        <span id="ljHudKickerText">AI Apply</span>
      </span>
      <button type="button" id="ljHudDismissBtn" class="lj-hud-dismiss" aria-label="Hide AI Apply HUD" title="Hide HUD">×</button>
    </div>
    <div id="ljHudBars" class="lj-hud-bars" aria-hidden="true">
      <span class="lj-hud-seg"></span>
      <span class="lj-hud-seg"></span>
      <span class="lj-hud-seg"></span>
      <span class="lj-hud-seg"></span>
      <span class="lj-hud-seg"></span>
    </div>
    <div id="ljHudTitle" class="lj-hud-title"></div>
    <div class="lj-hud-step">
      <span id="ljHudStepText" class="lj-hud-step-text"></span>
      <span id="ljHudFields" class="lj-hud-fields" hidden></span>
    </div>
    <div class="lj-hud-actions">
      <button type="button" id="ljHudTakeOverBtn" class="lj-hud-btn lj-hud-btn-primary">Take over</button>
      <button type="button" id="ljHudOpenBtn" class="lj-hud-btn">Open AI Apply</button>
    </div>
  `;

  shadow.append(styleEl, pillEl, hudEl, toastEl, answerChipEl);
  (document.body || document.documentElement).appendChild(hostEl);

  const toggleBtn = shadow.getElementById('ljToggleBtn');
  const panel = shadow.getElementById('ljPanel');
  const bar = pillEl.querySelector('.lj-bar');
  const tools = pillEl.querySelector('.lj-tools');
  const saveBtn = shadow.getElementById('ljSaveBtn');
  const fillBtn = shadow.getElementById('ljFillBtn');
  const queueAiBtn = shadow.getElementById('ljQueueAiBtn');
  const hlBtn = shadow.getElementById('ljHighlightBtn');
  const hudKickerText = shadow.getElementById('ljHudKickerText');
  const hudBars = shadow.getElementById('ljHudBars');
  const hudTitleEl = shadow.getElementById('ljHudTitle');
  const hudStepTextEl = shadow.getElementById('ljHudStepText');
  const hudFieldsEl = shadow.getElementById('ljHudFields');
  const hudTakeOverBtn = shadow.getElementById('ljHudTakeOverBtn');
  const hudOpenBtn = shadow.getElementById('ljHudOpenBtn');
  const hudDismissBtn = shadow.getElementById('ljHudDismissBtn');

  function setExpanded(open) {
    panel.hidden = !open;
    toggleBtn.setAttribute('aria-expanded', String(open));
    if (open) panel.scrollTop = 0;
  }

  function returnToLauncher() {
    setExpanded(false);
    toggleBtn.focus({ preventScroll: true });
  }

  toggleBtn.addEventListener('click', userClick(() => setExpanded(panel.hidden)));
  pillEl.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || panel.hidden) return;
    event.stopPropagation();
    event.preventDefault();
    returnToLauncher();
  });

  function dismissOutside(event) {
    if (!panel.hidden && !event.composedPath().includes(hostEl)) setExpanded(false);
  }
  document.addEventListener('pointerdown', dismissOutside, true);
  document.addEventListener('focusin', dismissOutside, true);

  let themeRequest = 0;
  async function syncTheme() {
    const request = ++themeRequest;
    try {
      const prefs = await extApi.storage?.local?.get?.(['linearJobTheme', 'linearJobAppTheme']);
      if (request !== themeRequest || state.destroyed) return;
      const scheme = [prefs?.linearJobTheme, prefs?.linearJobAppTheme]
        .find((value) => value === 'light' || value === 'dark');
      for (const el of [pillEl, hudEl, toastEl, answerChipEl]) el.style.colorScheme = scheme || 'light dark';
    } catch {
      // Restricted content scripts keep the system color scheme.
    }
  }
  let prefsVersion = 0;
  function onStorageChange(changes, area) {
    if (area !== 'local' || state.destroyed) return;
    if (changes.linearJobTheme || changes.linearJobAppTheme) syncTheme();
    if (childFrame) return;
    if (changes.linearJobOverlayPrefsV1) {
      const prefs = changes.linearJobOverlayPrefsV1.newValue;
      prefsVersion += 1;
      state.pillEnabled = prefs?.pillEnabled !== false;
      state.snoozed = Boolean(
        prefs?.snoozedDomains?.some((domain) => host === domain || host.endsWith(`.${domain}`)),
      );
      renderPill();
    }
    if (changes.linearJobAccountIdV1) refreshOverlayState().catch(() => {});
  }
  extApi.storage?.onChanged?.addListener?.(onStorageChange);
  syncTheme();

  let toastTimer = null;
  let pendingUndo = null;
  function showToast(text, undo = null) {
    if (!text) return;
    // Keep feedback within the viewport even on very short application pages.
    if (!panel.hidden) setExpanded(false);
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

  function renderFact(id, text, title = '', tone = '') {
    const fact = shadow.getElementById(id);
    fact.hidden = !text;
    fact.textContent = text;
    fact.title = title;
    fact.dataset.tone = tone;
  }

  function renderHud() {
    const hud = state.aiApplyHud;
    const active =
      !state.destroyed &&
      !childFrame &&
      hud &&
      (hud.state === 'running' ||
        hud.state === 'needs_user' ||
        hud.state === 'failed' ||
        hud.state === 'submitted') &&
      (!hud.runId || state.hudDismissedRunId !== hud.runId);
    hudEl.hidden = !active;
    if (!active) return false;
    hudEl.dataset.state = hud.state;
    const stageIdx = Math.max(1, Math.min(5, Number(hud.stageIndex) || 1));
    const totalStages = Number(hud.totalStages) || 5;
    hudKickerText.textContent =
      hud.state === 'needs_user'
        ? `Needs you · ${hud.stageLabel || 'Review'}`
        : hud.state === 'failed'
          ? `AI Apply paused · ${hud.stageLabel || 'Failed'}`
          : hud.state === 'submitted'
            ? 'Application submitted'
            : `AI Apply · ${stageIdx}/${totalStages} ${hud.stageLabel || ''}`.trim();
    const segs = hudBars.querySelectorAll('.lj-hud-seg');
    segs.forEach((seg, idx) => {
      seg.dataset.active = String(hud.state === 'submitted' || idx < stageIdx);
    });
    const roleTitle = String(hud.title || 'Application');
    const roleCompany = String(hud.company || '');
    hudTitleEl.textContent = roleCompany ? `${roleTitle} · ${roleCompany}` : roleTitle;
    hudStepTextEl.textContent = String(
      hud.step ||
        (hud.state === 'needs_user'
          ? 'Waiting for you — finish here or open AI Apply'
          : hud.state === 'failed'
            ? hud.error || 'Automation stopped — open AI Apply to retry'
            : hud.state === 'submitted'
              ? 'Submitted and logged to your pipeline'
              : 'Working…'),
    );
    const filledCount = Math.max(0, Number(hud.filledCount) || 0);
    hudFieldsEl.hidden = filledCount === 0;
    hudFieldsEl.textContent = filledCount > 0 ? `${filledCount} field${filledCount === 1 ? '' : 's'}` : '';
    hudTakeOverBtn.hidden = hud.state !== 'running';
    return true;
  }

  function renderPill() {
    const hudVisible = renderHud();
    const info = state.jobState;
    if (
      state.destroyed ||
      hudVisible ||
      !state.pillEnabled ||
      state.snoozed ||
      (!info?.hasJob && !info?.hasApplyForm)
    ) {
      setExpanded(false);
      pillEl.hidden = true;
      return;
    }
    pillEl.hidden = false;
    const tracked = Boolean(info.status && info.status !== 'untracked');
    const rating = info.postingRating;
    const warning =
      ['high', 'caution'].includes(rating?.level) || ['high', 'warn'].includes(info.riskLevel);
    const summary = shadow.getElementById('ljSummary');
    const statusLabel = info.statusLabel || 'Untracked';
    let label = tracked ? statusLabel : 'Jobs';
    if (info.reapplyConflict) label = 'Recently applied';
    if (warning) label = rating?.label || 'Check posting';
    summary.textContent = label;
    summary.dataset.tone = warning || info.reapplyConflict ? 'warn' : '';
    toggleBtn.setAttribute('aria-label', `${summary.textContent} · Job Companion details`);
    renderFact('ljStatusBadge', info.hasJob ? statusLabel : '');

    // A form gets the one-click action. Saving stays in the disclosure on mixed
    // pages and disappears once tracked so it cannot overwrite a later stage.
    fillBtn.hidden = !info.hasApplyForm;
    saveBtn.hidden = !info.hasJob || tracked;
    if (queueAiBtn) queueAiBtn.hidden = !info.canQueueAiApply;
    if (info.hasApplyForm && saveBtn.parentElement !== tools) tools.prepend(saveBtn);
    if (!info.hasApplyForm && saveBtn.parentElement !== bar) bar.append(saveBtn);
    if (!saveBtn.disabled) {
      saveBtn.querySelector('span').textContent = info.hasApplyForm ? 'Save to pipeline' : 'Save';
    }
    const hasTerms = [info.matchedSkills, info.missingSkills, info.riskTerms].some((terms) => terms?.length);
    hlBtn.hidden = !state.highlighted && !hasTerms;
    hlBtn.setAttribute('aria-pressed', String(state.highlighted));
    hlBtn.querySelector('span').textContent = state.highlighted ? 'Clear highlights' : 'Highlight skills';

    renderFact(
      'ljRatingBadge',
      rating ? `${rating.score === null ? 'Unrated' : `${rating.score}/100`} · ${rating.label}` : '',
      info.riskSummary,
      warning ? 'warn' : '',
    );
    const estimate = info.matchScore == null;
    const score = estimate ? info.matchEstimate : info.matchScore;
    renderFact(
      'ljMatchBadge',
      Number.isFinite(score) && score >= 0
        ? `${score}%${estimate ? ' · Estimate (offline)' : ' match'}`
        : '',
      info.matchTitle,
      estimate ? '' : score >= 75 ? 'good' : score < 45 ? 'warn' : '',
    );
    const count = Number(info.warmContactsCount || 0);
    const names = Array.isArray(info.warmContacts)
      ? info.warmContacts.map((c) => c.fullName).filter(Boolean).join(', ')
      : '';
    renderFact(
      'ljWarmBadge',
      count > 0 ? `${count} warm contact${count === 1 ? '' : 's'}` : '',
      names ? `Warm contacts: ${names}` : 'Warm contacts at company',
      'good',
    );
    const conflict = info.reapplyConflict;
    const days = Number(conflict?.daysRemaining || 0);
    const cooldown = days > 0 ? `Cooldown · ${days}d left` : 'Recently applied';
    renderFact(
      'ljCooldownBadge',
      conflict ? cooldown : info.sponsorship === 'no' ? 'No sponsorship' : '',
      conflict ? `Prior application (${conflict.priorStatus || 'submitted'})` : '',
      'warn',
    );
  }

  async function runAction(button, pending, action) {
    const label = button.querySelector('span');
    const previous = label.textContent;
    button.disabled = true;
    label.textContent = pending;
    const res = await sendRuntime({ action });
    label.textContent = previous;
    button.disabled = false;
    return res;
  }

  saveBtn.addEventListener(
    'click',
    userClick(async () => {
      if (saveBtn.disabled || saveBtn.hidden) return;
      const job = state.jobState;
      const res = await runAction(saveBtn, 'Saving…', 'overlay:save');
      if (job !== state.jobState || state.destroyed) return;
      if (res?.ok) {
        showToast(res.queued ? 'Saved offline. Syncs automatically.' : 'Saved to your pipeline.');
        await refreshOverlayState();
      } else {
        showToast(res?.error || 'Could not save job.');
      }
    }),
  );

  fillBtn.addEventListener(
    'click',
    userClick(async () => {
      if (fillBtn.disabled || fillBtn.hidden) return;
      const job = state.jobState;
      const res = await runAction(fillBtn, 'Filling…', 'overlay:autofill');
      if (job !== state.jobState || state.destroyed) return;
      if (res?.ok) {
        const remainingCount = Array.isArray(res.report?.remaining) ? res.report.remaining.length : 0;
        const undoAutofill =
          res.filled > 0
            ? async () => {
                const undone = await sendRuntime({ action: 'undoAutofill' });
                showToast(undone?.ok ? 'Autofill undone.' : undone?.error || 'Could not undo autofill.');
              }
            : null;
        showToast(
          res.filled > 0
            ? remainingCount > 0
              ? `Filled ${res.filled} field${res.filled === 1 ? '' : 's'} · ${remainingCount} remaining. Open Side Panel to finish.`
              : `Filled ${res.filled} field${res.filled === 1 ? '' : 's'}. Review before submitting.`
            : remainingCount > 0
              ? `${remainingCount} required field${remainingCount === 1 ? '' : 's'} need manual answers in Finish Form.`
              : 'No empty matching application fields found on this page.',
          undoAutofill,
        );
      } else {
        showToast(res?.error || 'Connect Linear Job first to autofill.');
      }
    }),
  );

  queueAiBtn?.addEventListener(
    'click',
    userClick(async () => {
      if (queueAiBtn.disabled || queueAiBtn.hidden) return;
      const job = state.jobState;
      const res = await runAction(queueAiBtn, 'Queuing…', 'overlay:queueAiApply');
      if (job !== state.jobState || state.destroyed) return;
      if (res?.ok) {
        setExpanded(false);
        showToast(
          res.queued > 0
            ? 'Queued for AI Apply.'
            : res.alreadyOpen > 0
              ? 'Already in your AI Apply queue.'
              : res.skippedReason
                ? `Saved — skipped AI Apply: ${res.skippedReason}`
                : 'Saved to your pipeline.',
        );
        await refreshOverlayState();
      } else {
        showToast(res?.error || 'Could not queue for AI Apply.');
      }
    }),
  );

  hudTakeOverBtn?.addEventListener(
    'click',
    userClick(async () => {
      if (hudTakeOverBtn.disabled) return;
      hudTakeOverBtn.disabled = true;
      hudTakeOverBtn.textContent = 'Pausing…';
      const res = await sendRuntime({ action: 'overlay:aiApplyTakeOver' });
      hudTakeOverBtn.disabled = false;
      hudTakeOverBtn.textContent = 'Take over';
      if (state.destroyed) return;
      if (res?.ok) {
        state.aiApplyHud = res.hud || {
          ...(state.aiApplyHud || {}),
          state: 'needs_user',
          step: 'You took over — review and submit when ready',
        };
        renderPill();
        showToast('You have control. Review and submit when ready.');
      } else {
        showToast(res?.error || 'Could not pause AI Apply on this tab.');
      }
    }),
  );

  hudOpenBtn?.addEventListener(
    'click',
    userClick(async () => {
      await sendRuntime({
        action: 'overlay:openAiApply',
        runId: state.aiApplyHud?.runId || '',
      });
    }),
  );

  hudDismissBtn?.addEventListener(
    'click',
    userClick(() => {
      state.hudDismissedRunId = state.aiApplyHud?.runId || '__dismissed__';
      renderPill();
    }),
  );

  hlBtn.addEventListener(
    'click',
    userClick(async () => {
      returnToLauncher();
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
            ? `Highlighted ${count} term${count === 1 ? '' : 's'} in the posting.`
            : 'No matching terms on this page.',
        );
        renderPill();
      }
    }),
  );

  shadow.getElementById('ljDockBtn')?.addEventListener(
    'click',
    userClick(async () => {
      const res = await sendRuntime({ action: 'overlay:openSidePanel' });
      if (res?.ok) setExpanded(false);
      else showToast('Click the Job Companion toolbar icon to open the workspace.');
    }),
  );

  shadow.getElementById('ljSnoozeBtn')?.addEventListener(
    'click',
    userClick(async () => {
      const version = ++prefsVersion;
      state.snoozed = true;
      if (state.highlighted) clearHighlights();
      renderPill();
      const res = await sendRuntime({ action: 'overlay:snoozeDomain', domain: host });
      if (!res?.ok && !state.destroyed && version === prefsVersion) {
        state.snoozed = false;
        renderPill();
        showToast('Could not hide Job Companion on this site. Try again.');
      }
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

    const batch = anchors.slice(0, 80);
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
      const canonKey = canonicalizeFeedHref(url);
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
    if (message.action === 'overlay:aiApplyHud') {
      const prev = state.aiApplyHud;
      const next = message.hud && typeof message.hud === 'object' ? message.hud : null;
      if (next?.runId && next.runId !== state.hudDismissedRunId) {
        state.hudDismissedRunId = '';
      }
      state.aiApplyHud = next;
      renderPill();
      if (prev?.state === 'running' && next?.state === 'done') {
        showToast('AI Apply finished on this tab.');
      }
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
    const prefsAtStart = prefsVersion;
    const url = location.href;
    lastOverlayUrl = url;
    state.jobState = null;
    renderPill();
    const res = await sendRuntime({ action: 'overlay:getState' });
    if (state.destroyed || request !== ratingRequest || url !== location.href || !res || !res.ok)
      return;
    if (prefsAtStart === prefsVersion) {
      state.pillEnabled = res.pillEnabled !== false;
      state.snoozed = Boolean(res.snoozed);
    }
    state.jobState = res;
    if (res.aiApplyHud !== undefined) state.aiApplyHud = res.aiApplyHud;
    renderPill();
    await scanFeedDuplicates();
  }

  function onSpaNavigation() {
    if (state.destroyed || location.href === lastOverlayUrl) return;
    lastOverlayUrl = location.href;
    // Clear the previous role before the next page finishes rendering.
    if (state.highlighted) clearHighlights();
    state.jobState = null;
    renderPill();
    clearTimeout(navRefreshTimer);
    navRefreshTimer = setTimeout(() => {
      navRefreshTimer = null;
      refreshOverlayState().catch(() => {});
    }, 250);
  }

  let formObserver = null;
  let formObserveTimer = null;
  if (!childFrame) {
    window.navigation?.addEventListener?.('currententrychange', onSpaNavigation);
    window.addEventListener('popstate', onSpaNavigation);
    state.scanTimer = setTimeout(() => {
      refreshOverlayState();
    }, 450);
    if (typeof MutationObserver === 'function' && document.documentElement) {
      formObserver = new MutationObserver((mutations) => {
        if (state.destroyed || state.hasApplyForm) return;
        const addedForm = mutations.some((m) =>
          Array.from(m.addedNodes || []).some(
            (n) =>
              n.nodeType === 1 &&
              (n.matches?.('form, iframe, input, select, textarea') ||
                n.querySelector?.('form, iframe, input, select, textarea')),
          ),
        );
        if (!addedForm) return;
        clearTimeout(formObserveTimer);
        formObserveTimer = setTimeout(() => {
          formObserveTimer = null;
          if (!state.destroyed && !state.hasApplyForm) refreshOverlayState().catch(() => {});
        }, 650);
      });
      formObserver.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  globalThis.__linearJobOverlayController = {
    refresh: refreshOverlayState,
    teardown() {
      state.destroyed = true;
      formObserver?.disconnect();
      clearTimeout(formObserveTimer);
      clearTimeout(state.scanTimer);
      clearTimeout(toastTimer);
      clearTimeout(focusOutTimer);
      clearTimeout(navRefreshTimer);
      clearHighlights();
      window.navigation?.removeEventListener?.('currententrychange', onSpaNavigation);
      window.removeEventListener('popstate', onSpaNavigation);
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('focusin', dismissOutside, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      extApi.storage?.onChanged?.removeListener?.(onStorageChange);
      extApi.runtime?.onMessage?.removeListener?.(onRuntimeMessage);
      for (const badge of document.querySelectorAll('[data-lj-feed-badge]')) {
        badge.remove();
      }
      highlightStyleEl?.remove();
      hostEl.remove();
    },
  };
})();
