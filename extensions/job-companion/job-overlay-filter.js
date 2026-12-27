// Tidies a job board's list: dims or hides the jobs the member has already dealt
// with, as the background decided for each link. Nothing is removed from the
// page, and a small bar brings hidden jobs back.
// Loaded after job-overlay-ui.js and before job-overlay-tools.js.
(() => {
  const STYLE_ID = 'linear-job-board-filter-styles';
  const BAR_ID = 'linear-job-board-bar';
  const MAX_CARD_HEIGHT = 520;
  const MAX_CLIMB = 12;
  const STYLES = `
    [data-lj-board='dim'], [data-lj-board='hide'][data-lj-shown] {
      opacity: 0.4 !important;
      transition: opacity 0.15s ease !important;
    }
    [data-lj-board]:hover, [data-lj-board]:focus-within { opacity: 1 !important; }
    [data-lj-board='hide']:not([data-lj-shown]) { display: none !important; }
    [data-lj-board-why] {
      display: inline-block; margin-inline-start: 6px; padding: 1px 7px; border-radius: 999px;
      background: rgba(120, 120, 120, 0.16); color: inherit; font: 600 11px/1.5 system-ui, sans-serif;
      white-space: nowrap; vertical-align: middle;
    }
    #${BAR_ID} {
      all: initial; position: fixed; z-index: 2147483000; left: 16px; bottom: 16px;
      display: flex; align-items: center; gap: 8px; padding: 6px 6px 6px 12px; border-radius: 999px;
      background: #1c1c1c; color: #f4f4f4; font: 500 12px/1.4 system-ui, sans-serif;
      box-shadow: 0 6px 24px rgba(0, 0, 0, 0.28);
    }
    #${BAR_ID} button {
      all: initial; padding: 4px 10px; border-radius: 999px; background: #3ecf8e; color: #0b2a1c;
      font: 600 12px/1.4 system-ui, sans-serif; cursor: pointer;
    }
    #${BAR_ID} button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  `;

  function createBoardFilter() {
    const urlOf = new WeakMap();
    let bar = null;
    let shown = false;

    function ensureStyles() {
      if (document.getElementById(STYLE_ID)) return;
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = STYLES;
      (document.head || document.documentElement).appendChild(style);
    }

    const jobsIn = (node) =>
      new Set(
        Array.from(node.querySelectorAll('a[href]'))
          .filter((link) => urlOf.has(link))
          .map((link) => urlOf.get(link)),
      );
    const holdsAnotherJob = (node, url) => [...jobsIn(node)].some((other) => other !== url);

    /**
     * The card around a job link: the largest box that holds no other job.
     * It counts only beside a box of the same kind that holds one other job,
     * so the posting a member is reading, next to a "similar jobs" panel, is
     * never taken for a card.
     */
    function cardOf(anchor, url) {
      let node = anchor;
      for (let step = 0; step < MAX_CLIMB; step += 1) {
        const parent = node.parentElement;
        if (!parent || parent === document.body || parent === document.documentElement) return null;
        if (holdsAnotherJob(parent, url)) break;
        node = parent;
      }
      const list = node.parentElement;
      if (!list || node === anchor) return null;
      const beside = Array.from(list.children).some((other) => {
        if (other === node || other.tagName !== node.tagName) return false;
        const jobs = jobsIn(other);
        return jobs.size === 1 && !jobs.has(url);
      });
      const height = node.getBoundingClientRect?.().height || 0;
      return beside && height <= MAX_CARD_HEIGHT ? node : null;
    }

    function drawBar() {
      const hidden = document.querySelectorAll("[data-lj-board='hide']").length;
      if (!hidden) {
        bar?.remove();
        bar = null;
        return;
      }
      if (!bar || !bar.isConnected) {
        bar = document.createElement('div');
        bar.id = BAR_ID;
        bar.setAttribute('role', 'status');
        const text = document.createElement('span');
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.addEventListener('click', () => {
          shown = !shown;
          for (const card of document.querySelectorAll("[data-lj-board='hide']"))
            card.toggleAttribute('data-lj-shown', shown);
          drawBar();
        });
        bar.append(text, toggle);
        document.body.appendChild(bar);
      }
      bar.firstChild.textContent = `Job Companion ${shown ? 'is showing' : 'hid'} ${hidden} job${hidden === 1 ? '' : 's'} you dealt with`;
      bar.lastChild.textContent = shown ? 'Hide again' : 'Show';
    }

    /** `urlMap` is link → its anchors; `marks` is link → { mode, why }. */
    function apply(urlMap, marks) {
      if (!marks || typeof marks !== 'object' || !Object.keys(marks).length) return;
      for (const [url, anchors] of urlMap.entries()) for (const anchor of anchors) urlOf.set(anchor, url);
      ensureStyles();
      for (const [url, anchors] of urlMap.entries()) {
        const mark = marks[url];
        if (!mark || (mark.mode !== 'dim' && mark.mode !== 'hide')) continue;
        for (const anchor of anchors) {
          if (!anchor.isConnected) continue;
          const card = cardOf(anchor, url);
          // With no card to be sure of, only the link itself is dimmed, never hidden.
          const target = card || anchor;
          if (target.hasAttribute('data-lj-board')) continue;
          target.setAttribute('data-lj-board', card ? mark.mode : 'dim');
          if (shown) target.toggleAttribute('data-lj-shown', true);
          const told = anchor.parentElement?.querySelector('[data-lj-feed-badge], [data-lj-board-why]');
          if (!told && mark.why) {
            const why = document.createElement('span');
            why.setAttribute('data-lj-board-why', '');
            why.textContent = String(mark.why).slice(0, 60);
            anchor.insertAdjacentElement('afterend', why);
          }
        }
      }
      drawBar();
    }

    /** The link now leads to another job: what was decided for the old one no longer holds. */
    function forget(anchor) {
      urlOf.delete(anchor);
      const card = anchor.closest('[data-lj-board]');
      card?.removeAttribute('data-lj-board');
      card?.removeAttribute('data-lj-shown');
    }

    function teardown() {
      for (const node of document.querySelectorAll('[data-lj-board]')) {
        node.removeAttribute('data-lj-board');
        node.removeAttribute('data-lj-shown');
      }
      for (const node of document.querySelectorAll('[data-lj-board-why]')) node.remove();
      document.getElementById(STYLE_ID)?.remove();
      bar?.remove();
      bar = null;
    }

    return { apply, forget, teardown };
  }

  globalThis.__linearJobOverlayFilter = { createBoardFilter };
})();
