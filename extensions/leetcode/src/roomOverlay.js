(function () {
  'use strict';

  function mountRoomOverlay(shadowRoot) {
    let isDrawerOpen = false;

    function setOpen(open, restoreFocus = false) {
      isDrawerOpen = open;
      const trigger = shadowRoot.getElementById('lb-open-btn');
      const close = shadowRoot.getElementById('lb-close-btn');
      const drawer = shadowRoot.getElementById('lb-drawer');
      const backdrop = shadowRoot.getElementById('lb-backdrop');
      trigger.setAttribute('aria-expanded', String(open));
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
      const controls = drawer.querySelectorAll('button:not([disabled]), a[href]');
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
            --lb-radius-panel: 16px;
            --lb-radius-card: 12px;
            --lb-radius-control: 8px;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            color-scheme: dark;
          }
          .lb-trigger {
            position: fixed;
            bottom: 24px;
            right: 24px;
            z-index: 2147483647;
            display: flex;
            align-items: center;
            gap: 8px;
            min-height: 44px;
            padding: 10px 18px;
            border-radius: 9999px;
            background: #09090b;
            border: 1px solid #38bdf8;
            color: #f4f4f5;
            font-size: 13px;
            font-weight: 600;
            cursor: pointer;
            box-shadow: 0 8px 32px rgba(0, 0, 0, 0.6), 0 0 14px rgba(56, 189, 248, 0.4);
            transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
          }
          .lb-trigger:hover {
            background: #18181b;
            border-color: #7dd3fc;
            box-shadow: 0 12px 36px rgba(0, 0, 0, 0.7), 0 0 20px rgba(56, 189, 248, 0.6);
          }
          .lb-drawer-backdrop {
            position: fixed;
            inset: 0;
            background: rgba(0, 0, 0, 0.65);
            backdrop-filter: blur(4px);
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
            right: 0;
            bottom: 0;
            width: 400px;
            max-width: 90vw;
            background: #0c0d12;
            border-left: 1px solid rgba(255, 255, 255, 0.12);
            border-start-start-radius: var(--lb-radius-panel);
            border-end-start-radius: var(--lb-radius-panel);
            box-shadow: -10px 0 40px rgba(0, 0, 0, 0.8);
            z-index: 2147483647;
            transform: translateX(100%);
            visibility: hidden;
            transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
            display: flex;
            flex-direction: column;
            box-sizing: border-box;
            color: #e4e4e7;
          }
          .lb-drawer.is-open {
            transform: translateX(0);
            visibility: visible;
          }
          .lb-drawer-header {
            padding: 10px 20px;
            border-bottom: 1px solid rgba(255, 255, 255, 0.1);
            display: flex;
            align-items: center;
            gap: 16px;
            justify-content: space-between;
            background: rgba(255, 255, 255, 0.02);
          }
          .lb-brand {
            display: flex;
            align-items: center;
            flex-wrap: wrap;
            gap: 8px;
            font-weight: 700;
            font-size: 14px;
            color: #fff;
            letter-spacing: -0.01em;
          }
          .lb-brand-badge {
            background: rgba(56, 189, 248, 0.15);
            color: #38bdf8;
            font-size: 10px;
            font-weight: 700;
            padding: 2px 6px;
            border-radius: 4px;
            border: 1px solid rgba(56, 189, 248, 0.3);
            text-transform: uppercase;
          }
          .lb-close {
            display: grid;
            flex: none;
            width: 44px;
            height: 44px;
            place-items: center;
            background: none;
            border: none;
            color: #a1a1aa;
            font-size: 20px;
            cursor: pointer;
            padding: 4px 8px;
            border-radius: var(--lb-radius-control);
            line-height: 1;
          }
          .lb-close:hover {
            color: #fff;
            background: rgba(255, 255, 255, 0.1);
          }
          .lb-drawer-body {
            padding: 20px;
            overflow-y: auto;
            flex: 1;
            display: flex;
            flex-direction: column;
            gap: 20px;
            overflow-wrap: anywhere;
          }
          .lb-section-title {
            font-size: 11px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.05em;
            color: #38bdf8;
            margin-bottom: 6px;
          }
          .lb-room-title {
            font-size: 20px;
            font-weight: 800;
            color: #fafafa;
            margin: 0 0 4px 0;
            line-height: 1.2;
          }
          .lb-meta {
            font-size: 12px;
            color: #a1a1aa;
          }
          .lb-card {
            background: rgba(255, 255, 255, 0.04);
            border: 1px solid rgba(255, 255, 255, 0.08);
            border-radius: var(--lb-radius-card);
            padding: 14px;
          }
          .lb-invariant-code {
            font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
            font-size: 12px;
            background: #000;
            border: 1px solid rgba(255, 255, 255, 0.12);
            border-radius: var(--lb-radius-control);
            padding: 10px;
            color: #34d399;
            word-break: break-word;
          }
          .lb-cue {
            font-size: 13px;
            line-height: 1.5;
            color: #d4d4d8;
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
            background: #38bdf8;
            color: #000;
            font-size: 13px;
            font-weight: 700;
            text-decoration: none;
            text-align: center;
            transition: all 0.2s ease;
            box-shadow: 0 4px 14px rgba(56, 189, 248, 0.4);
          }
          .lb-cta-btn:hover {
            background: #7dd3fc;
          }
          :is(.lb-trigger, .lb-close, .lb-cta-btn):focus-visible {
            outline: 2px solid #7dd3fc;
            outline-offset: 2px;
          }
          @media (prefers-reduced-motion: reduce) {
            :is(.lb-trigger, .lb-drawer, .lb-drawer-backdrop, .lb-cta-btn) {
              transition: none;
            }
          }
          .lb-guarantee {
            font-size: 11px;
            color: #a1a1aa;
            text-align: center;
            line-height: 1.4;
          }
        </style>

        <button type="button" class="lb-trigger" id="lb-open-btn" aria-label="Open LinearBits Memory Room" aria-controls="lb-drawer" aria-expanded="false">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
            <path d="m3 10 9-6 9 6M4 20h16M6 10h12M7 10v7m5-7v7m5-7v7"/>
          </svg>
          <span>LinearBits Room</span>
        </button>

        <div class="lb-drawer-backdrop" id="lb-backdrop"></div>

        <div class="lb-drawer" id="lb-drawer" role="dialog" aria-modal="true" aria-label="LinearBits Spatial Memory Room" inert>
          <div class="lb-drawer-header">
            <div class="lb-brand">
              <span>LinearBits</span>
              <span class="lb-brand-badge">Memory Room</span>
            </div>
            <button type="button" class="lb-close" id="lb-close-btn" aria-label="Close drawer">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18"/></svg>
            </button>
          </div>

          <div class="lb-drawer-body">
            <div>
              <div class="lb-section-title">Spatial Pattern</div>
              <h2 class="lb-room-title" id="lb-room-title"></h2>
              <div class="lb-meta" id="lb-room-guide"></div>
            </div>

            <div class="lb-card">
              <div class="lb-section-title">Spatial Anchor Landmark</div>
              <p class="lb-cue" id="lb-room-cue"></p>
            </div>

            <div class="lb-card">
              <div class="lb-section-title">Core Invariant Rule</div>
              <div class="lb-invariant-code" id="lb-room-invariant"></div>
            </div>

            <a id="lb-room-link" target="_blank" rel="noopener noreferrer" class="lb-cta-btn">
              Walk this Room in 3D (3 min) →
            </a>

            <div class="lb-guarantee">
              🛡️ <strong>Interview Day Screen Guarantee</strong>: Zero blanking under real screen share pressure with spaced spatial loci.
            </div>
          </div>
        </div>
      `;

      shadowRoot.getElementById('lb-open-btn').onclick = () => setOpen(true, true);
      shadowRoot.getElementById('lb-close-btn').onclick = () => setOpen(false, true);
      shadowRoot.getElementById('lb-backdrop').onclick = () => setOpen(false, true);
    }

    function updateRoom(room) {
      const { roomTitle, character, district, spatialCue, invariant, roomUrl } = room;
      shadowRoot.getElementById('lb-room-title').textContent = roomTitle;
      shadowRoot.getElementById('lb-room-guide').textContent = `Guide: ${character} · ${district}`;
      shadowRoot.getElementById('lb-room-cue').textContent = spatialCue;
      shadowRoot.getElementById('lb-room-invariant').textContent = invariant;
      shadowRoot.getElementById('lb-room-link').href = roomUrl;
    }

    mountOverlay();
    return { setOpen, handleKeydown, updateRoom };
  }

  globalThis.LinearBitsRoomOverlay = Object.freeze({ mountRoomOverlay });
})();
