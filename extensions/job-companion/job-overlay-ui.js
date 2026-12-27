// Shadow DOM styles and markup factory for the opt-in Job Companion Overlay.
// Loaded immediately before job-overlay-tools.js and job-overlay.js.
(() => {
  const OVERLAY_STYLES = `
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
      bottom: calc(anchor(--lj-pill top, anchor(--lj-hud top, 8px)) + 8px);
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
      anchor-name: --lj-hud;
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

  const HIGHLIGHT_STYLES = `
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

  const PILL_MARKUP = `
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
        <span class="lj-badge" id="ljKnownBadge" hidden></span>
        <span class="lj-badge" id="ljMatchBadge" hidden></span>
        <span class="lj-badge" id="ljRatingBadge" hidden></span>
        <span class="lj-badge" id="ljWarmBadge" hidden></span>
        <span class="lj-badge" id="ljCooldownBadge" hidden></span>
      </div>
      <div class="lj-tools">
        <button type="button" id="ljSameJobBtn" hidden title="Link this page to the job you already saved">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 13 4 4L19 7"/></svg>
          <span>It’s the same job</span>
        </button>
        <button type="button" id="ljNewJobBtn" hidden title="Save this page as its own job">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
          <span>Add as a new job</span>
        </button>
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

  const HUD_MARKUP = `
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

  function createOverlayDom(doc) {
    const hostEl = doc.createElement('div');
    hostEl.id = 'linear-job-companion-root';
    hostEl.setAttribute('data-linear-job-companion', 'overlay');
    // Closed, so the job site cannot read the match score, warm-contact names, or posting notes.
    const shadow = hostEl.attachShadow({ mode: 'closed' });

    const styleEl = doc.createElement('style');
    styleEl.textContent = OVERLAY_STYLES;

    const pillEl = doc.createElement('div');
    pillEl.className = 'lj-pill';
    pillEl.hidden = true;
    pillEl.setAttribute('role', 'region');
    pillEl.setAttribute('aria-label', 'Job Companion');
    pillEl.innerHTML = PILL_MARKUP;

    const toastEl = doc.createElement('div');
    toastEl.className = 'lj-toast';
    toastEl.hidden = true;
    toastEl.setAttribute('role', 'status');
    const toastTextEl = doc.createElement('span');
    const toastUndoEl = doc.createElement('button');
    toastUndoEl.type = 'button';
    toastUndoEl.textContent = 'Undo';
    toastUndoEl.hidden = true;
    const toastAltEl = doc.createElement('button');
    toastAltEl.type = 'button';
    toastAltEl.hidden = true;
    toastEl.append(toastTextEl, ' ', toastUndoEl, ' ', toastAltEl);

    const answerChipEl = doc.createElement('button');
    answerChipEl.type = 'button';
    answerChipEl.className = 'lj-chip';
    answerChipEl.hidden = true;
    answerChipEl.textContent = 'Draft with Linear';

    const hudEl = doc.createElement('section');
    hudEl.id = 'ljAgentHud';
    hudEl.className = 'lj-hud';
    hudEl.hidden = true;
    hudEl.setAttribute('role', 'region');
    hudEl.setAttribute('aria-label', 'AI Apply live status');
    hudEl.innerHTML = HUD_MARKUP;

    shadow.append(styleEl, pillEl, hudEl, toastEl, answerChipEl);
    (doc.body || doc.documentElement).appendChild(hostEl);

    return {
      hostEl,
      shadow,
      pillEl,
      toastEl,
      toastTextEl,
      toastUndoEl,
      toastAltEl,
      answerChipEl,
      hudEl,
      toggleBtn: shadow.getElementById('ljToggleBtn'),
      panel: shadow.getElementById('ljPanel'),
      bar: pillEl.querySelector('.lj-bar'),
      tools: pillEl.querySelector('.lj-tools'),
      saveBtn: shadow.getElementById('ljSaveBtn'),
      fillBtn: shadow.getElementById('ljFillBtn'),
      queueAiBtn: shadow.getElementById('ljQueueAiBtn'),
      sameJobBtn: shadow.getElementById('ljSameJobBtn'),
      newJobBtn: shadow.getElementById('ljNewJobBtn'),
      hlBtn: shadow.getElementById('ljHighlightBtn'),
      hudKickerText: shadow.getElementById('ljHudKickerText'),
      hudBars: shadow.getElementById('ljHudBars'),
      hudTitleEl: shadow.getElementById('ljHudTitle'),
      hudStepTextEl: shadow.getElementById('ljHudStepText'),
      hudFieldsEl: shadow.getElementById('ljHudFields'),
      hudTakeOverBtn: shadow.getElementById('ljHudTakeOverBtn'),
      hudOpenBtn: shadow.getElementById('ljHudOpenBtn'),
      hudDismissBtn: shadow.getElementById('ljHudDismissBtn'),
    };
  }

  function paintHud(dom, hud) {
    const {
      hudEl,
      hudKickerText,
      hudBars,
      hudTitleEl,
      hudStepTextEl,
      hudFieldsEl,
      hudTakeOverBtn,
    } = dom;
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
    hudFieldsEl.textContent =
      filledCount > 0 ? `${filledCount} field${filledCount === 1 ? '' : 's'}` : '';
    hudTakeOverBtn.hidden = hud.state !== 'running';
  }

  globalThis.__linearJobOverlayUi = { createOverlayDom, paintHud, HIGHLIGHT_STYLES };
})();
