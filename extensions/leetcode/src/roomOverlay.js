(function () {
  'use strict';

  function mountRoomOverlay(shadowRoot) {
    let isDrawerOpen = false;
    let activeRoomUrl = null;

    function setOpen(open, restoreFocus = false) {
      isDrawerOpen = open;
      const trigger = shadowRoot.getElementById('lb-open-btn');
      const dockBtn = shadowRoot.getElementById('lb-dock-btn');
      const close = shadowRoot.getElementById('lb-close-btn');
      const drawer = shadowRoot.getElementById('lb-drawer');
      const backdrop = shadowRoot.getElementById('lb-backdrop');
      trigger.setAttribute('aria-expanded', String(open));
      trigger.toggleAttribute('inert', open);
      dockBtn?.toggleAttribute('inert', open);
      drawer.classList.toggle('is-open', open);
      backdrop.classList.toggle('is-open', open);
      drawer.toggleAttribute('inert', !open);
      if (restoreFocus) (open ? close : trigger).focus();
    }

    function handleKeydown(event) {
      if (!isDrawerOpen) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false, true);
        return;
      }
      if (event.key !== 'Tab') return;
      const drawer = shadowRoot.getElementById('lb-drawer');
      const controls = Array.from(
        drawer.querySelectorAll('button:not([disabled]), select:not([disabled]), summary, a[href]'),
      ).filter((el) => !el.closest('[hidden]'));
      if (controls.length === 0) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      const focused = shadowRoot.activeElement;
      if (!drawer.contains(focused) || focused === (event.shiftKey ? first : last)) {
        event.preventDefault();
        event.stopPropagation();
        (event.shiftKey ? last : first).focus();
      }
    }

    function mountOverlay() {
      shadowRoot.innerHTML = `
        <style>
          :host {
            all: initial;
            --lb-radius-panel: 8px;
            --lb-radius-card: 8px;
            --lb-radius-control: 6px;
            --lb-close-size: 32px;
            /* Mirrors packages/design/src/components/tokens.css (isolated Shadow DOM script). */
            --lb-bg: light-dark(#fdfdfd, #131413);
            --lb-surface: light-dark(#ffffff, #181a19);
            --lb-surface-2: light-dark(#f3f3f3, #1e201f);
            --lb-text: light-dark(#030303, #edefee);
            --lb-text-2: light-dark(#4b4b4b, #bcbdbc);
            --lb-accent: light-dark(#0e7e4e, #4acd8b);
            --lb-accent-contrast: light-dark(#ffffff, #0a2417);
            --lb-border-token: light-dark(oklch(0.1 0 0 / 8.1%), oklch(0.95 0.0015 157.5 / 7.5%));
            --lb-paper: var(--lb-bg);
            --lb-hover: var(--lb-surface-2);
            --lb-muted: var(--lb-text-2);
            --lb-accent-hover: color-mix(in srgb, var(--lb-accent) 88%, var(--lb-text));
            --lb-accent-ink: var(--lb-accent-contrast);
            --lb-line: var(--lb-border-token);
            font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            color-scheme: light dark;
          }
          .lb-trigger-wrap {
            position: fixed;
            bottom: 24px;
            inset-inline-end: 24px;
            z-index: 2147483645;
            display: flex;
            align-items: center;
            gap: 4px;
          }
          .lb-trigger-wrap[data-dock="left"] {
            inset-inline-end: auto;
            inset-inline-start: 24px;
          }
          .lb-trigger {
            display: flex;
            align-items: center;
            gap: 8px;
            min-height: 44px;
            padding: 10px 18px;
            border-radius: var(--lb-radius-control);
            background: var(--lb-surface);
            border: 1px solid var(--lb-accent);
            color: var(--lb-text);
            font-size: 13px;
            font-weight: 600;
            cursor: pointer;
            box-shadow: 0 2px 6px rgb(0 0 0 / 0.12);
          }
          .lb-dock-btn {
            display: inline-grid;
            place-items: center;
            min-width: 36px;
            min-height: 44px;
            padding: 0 8px;
            border-radius: var(--lb-radius-control);
            background: var(--lb-surface);
            border: 1px solid var(--lb-line);
            color: var(--lb-muted);
            font-size: 12px;
            cursor: pointer;
            box-shadow: 0 2px 6px rgb(0 0 0 / 0.12);
          }
          .lb-dock-btn:hover {
            background: var(--lb-hover);
            color: var(--lb-text);
          }
          .lb-trigger:hover {
            background: var(--lb-hover);
            border-color: var(--lb-accent);
            box-shadow: 0 2px 6px rgb(0 0 0 / 0.12);
          }
          .lb-drawer-backdrop {
            position: fixed;
            inset: 0;
            background: rgba(0, 0, 0, 0.65);
            z-index: 2147483646;
            opacity: 0;
            pointer-events: none;
            transition: opacity 0.25s ease;
          }
          .lb-drawer-backdrop.is-open {
            opacity: 1;
            pointer-events: auto;
          }
          .lb-drawer {
            position: fixed;
            top: 0;
            inset-inline-end: 0;
            bottom: 0;
            width: min(400px, 100vw);
            background: var(--lb-paper);
            border-inline-start: 1px solid var(--lb-line);
            border-start-start-radius: var(--lb-radius-panel);
            border-end-start-radius: var(--lb-radius-panel);
            box-shadow: -5px 0 25px rgba(0, 0, 0, 0.16);
            z-index: 2147483647;
            transform: translateX(100%);
            visibility: hidden;
            transition:
              transform 0.3s cubic-bezier(0.16, 1, 0.3, 1),
              visibility 0s linear 0.3s;
            display: flex;
            flex-direction: column;
            box-sizing: border-box;
            color: var(--lb-text);
          }
          .lb-drawer:dir(rtl) {
            transform: translateX(-100%);
          }
          .lb-drawer.is-open {
            transform: translateX(0);
            visibility: visible;
            transition-delay: 0s;
          }
          .lb-drawer-header {
            min-height: 44px;
            box-sizing: border-box;
            padding: 4px 12px;
            border-bottom: 1px solid var(--lb-line);
            display: flex;
            align-items: center;
            gap: 16px;
            justify-content: space-between;
            background: var(--lb-surface);
          }
          .lb-brand {
            display: flex;
            align-items: center;
            flex-wrap: wrap;
            gap: 8px;
            font-weight: 700;
            font-size: 13px;
            color: var(--lb-text);
            letter-spacing: -0.01em;
          }
          .lb-brand-badge {
            background: color-mix(in srgb, var(--lb-accent) 9%, var(--lb-paper));
            color: var(--lb-accent);
            font-size: 12px;
            font-weight: 700;
            padding: 2px 6px;
            border-radius: 4px;
            border: 1px solid color-mix(in srgb, var(--lb-accent) 24%, var(--lb-paper));
            text-transform: uppercase;
          }
          .lb-close {
            display: grid;
            flex: none;
            width: var(--lb-close-size);
            height: var(--lb-close-size);
            place-items: center;
            background: none;
            border: none;
            color: var(--lb-muted);
            font-size: 16px;
            cursor: pointer;
            padding: 0;
            border-radius: var(--lb-radius-control);
            line-height: 1;
          }
          .lb-close:hover {
            color: var(--lb-text);
            background: var(--lb-hover);
          }
          .lb-picker-wrap {
            margin-top: 10px;
          }
          .lb-picker-label {
            display: block;
            margin-bottom: 4px;
          }
          #lb-room-picker {
            width: 100%;
            min-height: 36px;
            padding: 7px 10px;
            border-radius: var(--lb-radius-control);
            border: 1px solid var(--lb-line);
            background: var(--lb-surface);
            color: var(--lb-text);
            font: inherit;
            font-size: 13px;
          }
          @media (max-width: 600px), (pointer: coarse) {
            :host { --lb-close-size: 44px; }
            #lb-room-picker { min-height: 44px; }
          }
          .lb-drawer-body {
            padding: 18px;
            min-height: 0;
            overflow-y: auto;
            overscroll-behavior: contain;
            scrollbar-gutter: stable;
            flex: 1;
            display: flex;
            flex-direction: column;
            gap: 14px;
            overflow-wrap: anywhere;
          }
          .lb-section-title {
            font-size: 12px;
            font-weight: 600;
            color: var(--lb-muted);
            margin: 0 0 6px;
          }
          .lb-room-title {
            font-size: 20px;
            font-weight: 600;
            color: var(--lb-text);
            margin: 0 0 4px 0;
            line-height: 1.2;
          }
          .lb-meta {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(min(8rem, 100%), 1fr));
            gap: 8px;
            margin: 14px 0 0;
          }
          .lb-meta div {
            border: 1px solid var(--lb-line);
            border-radius: var(--lb-radius-control);
            padding: 10px;
            background: var(--lb-surface);
          }
          .lb-meta dt {
            font-size: 12px;
            color: var(--lb-muted);
          }
          .lb-meta dd {
            margin: 5px 0 0;
            font-size: 14px;
            font-weight: 600;
            line-height: 1.4;
          }
          .lb-card {
            background: var(--lb-surface);
            border: 1px solid var(--lb-line);
            border-radius: var(--lb-radius-card);
            padding: 14px;
          }
          .lb-invariant-panel summary {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin: -8px;
            padding: 8px;
            list-style: none;
            cursor: pointer;
          }
          .lb-invariant-panel summary::-webkit-details-marker {
            display: none;
          }
          .lb-invariant-panel summary span {
            font-weight: 500;
            color: var(--lb-accent);
          }
          .lb-invariant-panel summary span::after {
            content: 'Reveal';
          }
          .lb-invariant-panel[open] summary span::after {
            content: 'Hide';
          }
          .lb-invariant-code {
            display: block;
            margin-top: 12px;
            white-space: pre-wrap;
            line-height: 1.55;
            font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
            font-size: 12px;
            background: var(--lb-paper);
            border: 1px solid var(--lb-line);
            border-radius: var(--lb-radius-control);
            padding: 10px;
            color: var(--lb-accent);
            word-break: break-word;
          }
          .lb-cue {
            margin: 0;
            font-size: 13px;
            line-height: 1.5;
            color: var(--lb-text);
          }
          .lb-drawer-actions {
            background: var(--lb-surface);
            border-top: 1px solid var(--lb-line);
            display: grid;
            gap: 10px;
            padding: 14px 18px;
            overflow-wrap: anywhere;
          }
          .lb-cta-btn {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 8px;
            width: 100%;
            box-sizing: border-box;
            padding: 12px 16px;
            border-radius: var(--lb-radius-control);
            background: var(--lb-accent);
            color: var(--lb-accent-ink);
            font-size: 13px;
            font-weight: 700;
            text-decoration: none;
            text-align: center;
            box-shadow: 0 2px 6px rgb(0 0 0 / 0.12);
          }
          .lb-cta-btn:hover {
            background: var(--lb-accent-hover);
          }
          :is(.lb-trigger, .lb-dock-btn, .lb-close, .lb-cta-btn, summary, select):focus-visible {
            outline: 2px solid var(--lb-accent);
            outline-offset: 2px;
          }
          @media (max-height: 460px) {
            .lb-drawer {
              overflow-y: auto;
              overscroll-behavior: contain;
            }
            .lb-drawer-header {
              position: sticky;
              top: 0;
              z-index: 1;
            }
            .lb-drawer-body {
              flex: none;
              overflow: visible;
            }
          }
          @media print {
            :is(.lb-trigger-wrap, .lb-drawer, .lb-drawer-backdrop) {
              display: none;
            }
          }
          @media (prefers-reduced-motion: reduce) {
            :is(.lb-drawer, .lb-drawer-backdrop) {
              transition: none;
            }
          }
          .lb-guarantee {
            font-size: 12px;
            color: var(--lb-muted);
            text-align: center;
            line-height: 1.4;
          }
        </style>

        <div class="lb-trigger-wrap" id="lb-trigger-wrap" data-dock="right">
          <button type="button" class="lb-trigger" id="lb-open-btn" aria-label="Open LinearBits Memory Room" aria-controls="lb-drawer" aria-expanded="false">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
              <path d="m3 10 9-6 9 6M4 20h16M6 10h12M7 10v7m5-7v7m5-7v7"/>
            </svg>
            <span>LinearBits Room</span>
          </button>
          <button type="button" class="lb-dock-btn" id="lb-dock-btn" title="Move trigger left/right" aria-label="Move LinearBits trigger to opposite corner">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
              <path d="m7 16-4-4 4-4M3 12h18M17 8l4 4-4 4"/>
            </svg>
          </button>
        </div>

        <div class="lb-drawer-backdrop" id="lb-backdrop" aria-hidden="true"></div>

        <div class="lb-drawer" id="lb-drawer" role="dialog" aria-modal="true" aria-label="LinearBits Spatial Memory Room" aria-describedby="lb-room-title" inert>
          <div class="lb-drawer-header">
            <div class="lb-brand">
              <span>LinearBits</span>
              <span class="lb-brand-badge">Memory Room</span>
            </div>
            <button type="button" class="lb-close" id="lb-close-btn" aria-label="Close drawer">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18"/></svg>
            </button>
          </div>

          <div class="lb-drawer-body" id="lb-drawer-body">
            <div>
              <div class="lb-section-title" id="lb-room-pattern"></div>
              <h2 class="lb-room-title" id="lb-room-title" aria-live="polite"></h2>
              <div id="lb-picker-wrap" class="lb-picker-wrap" hidden>
                <label for="lb-room-picker" id="lb-picker-label" class="lb-section-title lb-picker-label"></label>
                <select id="lb-room-picker"></select>
              </div>
              <dl class="lb-meta">
                <div><dt>Guide</dt><dd id="lb-room-guide"></dd></div>
                <div><dt>District</dt><dd id="lb-room-district"></dd></div>
              </dl>
            </div>

            <div class="lb-card">
              <div class="lb-section-title">Spatial Anchor Landmark</div>
              <p class="lb-cue" id="lb-room-cue"></p>
            </div>

            <details class="lb-card lb-invariant-panel" id="lb-invariant-panel">
              <summary class="lb-section-title">Core Invariant Rule<span aria-hidden="true"></span></summary>
              <code class="lb-invariant-code" id="lb-room-invariant"></code>
            </details>
          </div>
          <div class="lb-drawer-actions">
            <a id="lb-room-link" target="_blank" rel="noopener noreferrer" class="lb-cta-btn">
              Walk this Room in 3D (3 min) →
            </a>

            <div class="lb-guarantee">
              <span aria-hidden="true">🛡️</span> <strong>Interview Day Screen Guarantee</strong>: Zero blanking under real screen share pressure with spaced spatial loci.
            </div>
          </div>
        </div>
      `;

      shadowRoot.getElementById('lb-open-btn').onclick = () => setOpen(true, true);
      shadowRoot.getElementById('lb-close-btn').onclick = () => setOpen(false, true);
      shadowRoot.getElementById('lb-backdrop').onclick = () => setOpen(false, true);
      const triggerWrap = shadowRoot.getElementById('lb-trigger-wrap');
      const dockBtn = shadowRoot.getElementById('lb-dock-btn');
      const DOCK_KEY = 'linearbits-room-dock';
      if (triggerWrap) {
        try {
          const saved = globalThis.localStorage?.getItem(DOCK_KEY);
          if (saved === 'left' || saved === 'right') triggerWrap.setAttribute('data-dock', saved);
        } catch {
          // Storage may be unavailable in restricted contexts.
        }
      }
      if (triggerWrap && dockBtn) {
        dockBtn.onclick = () => {
          const next = triggerWrap.getAttribute('data-dock') === 'left' ? 'right' : 'left';
          triggerWrap.setAttribute('data-dock', next);
          try {
            globalThis.localStorage?.setItem(DOCK_KEY, next);
          } catch {
            // Storage may be unavailable in restricted contexts.
          }
        };
      }
      const picker = shadowRoot.getElementById('lb-room-picker');
      const rooms = globalThis.LinearBitsRoomCatalog?.PATTERN_ROOMS || {};
      if (picker && typeof picker.appendChild === 'function' && Object.keys(rooms).length) {
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = 'Select a pattern room…';
        picker.appendChild(placeholder);
        for (const [key, room] of Object.entries(rooms)) {
          const opt = document.createElement('option');
          opt.value = key;
          opt.textContent = `${room.pattern} — ${room.roomTitle}`;
          picker.appendChild(opt);
        }
        picker.onchange = () => {
          const chosen = rooms[picker.value];
          if (chosen) updateRoom(chosen, { keepPicker: true });
        };
      }
    }

    function updateRoom(room, { keepPicker = false } = {}) {
      const { pattern, roomTitle, character, district, spatialCue, invariant, roomUrl, matched, guessed } = room;
      shadowRoot.getElementById('lb-room-pattern').textContent =
        matched === false ? 'Spatial Pattern' : `Pattern: ${pattern}`;
      shadowRoot.getElementById('lb-room-title').textContent = roomTitle;
      shadowRoot.getElementById('lb-room-guide').textContent = character;
      shadowRoot.getElementById('lb-room-district').textContent = district;
      const pickerWrap = shadowRoot.getElementById('lb-picker-wrap');
      if (pickerWrap) pickerWrap.hidden = !keepPicker && matched !== false && !guessed;
      if (!keepPicker) {
        shadowRoot.getElementById('lb-picker-label').textContent = guessed
          ? 'Guessed from the title. Wrong pattern? Pick a room'
          : 'Pick a pattern room';
        const picker = shadowRoot.getElementById('lb-room-picker');
        const rooms = globalThis.LinearBitsRoomCatalog?.PATTERN_ROOMS || {};
        if (picker) {
          picker.value = guessed ? Object.keys(rooms).find((key) => rooms[key].roomUrl === roomUrl) || '' : '';
        }
      }
      if (activeRoomUrl !== roomUrl) {
        activeRoomUrl = roomUrl;
        shadowRoot.getElementById('lb-invariant-panel').open = false;
        shadowRoot.getElementById('lb-drawer').scrollTop = 0;
        shadowRoot.getElementById('lb-drawer-body').scrollTop = 0;
      }
      shadowRoot.getElementById('lb-room-cue').textContent = spatialCue;
      shadowRoot.getElementById('lb-room-invariant').textContent = invariant;
      shadowRoot.getElementById('lb-room-link').href = roomUrl;
    }

    mountOverlay();
    return { setOpen, handleKeydown, updateRoom };
  }

  globalThis.LinearBitsRoomOverlay = Object.freeze({ mountRoomOverlay });
})();
