// @vitest-environment happy-dom

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { matchPatternRoom, type PatternRoomInfo } from '../src/patternMatcher';

const srcDir = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const readScript = (file: string) => readFileSync(resolve(srcDir, file), 'utf8');

it('keeps drawer state and room rendering isolated between mounted views', () => {
  const mount = runInNewContext(
    `${readScript('roomOverlay.js')}\nLinearBitsRoomOverlay.mountRoomOverlay;`,
  ) as (root: ShadowRoot) => {
    setOpen: (open: boolean) => void;
    handleKeydown: (event: KeyboardEvent) => void;
    updateRoom: (room: PatternRoomInfo) => void;
  };
  const views = Array.from({ length: 2 }, () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });
    return { host, root, view: mount(root) };
  });
  try {
    const [first, second] = views;
    first.view.updateRoom({ ...matchPatternRoom('two-sum'), roomTitle: '<img src=x onerror=alert(1)>' });
    second.view.updateRoom(matchPatternRoom('daily-temperatures'));
    first.view.setOpen(true);
    expect(first.root.querySelector('#lb-open-btn')?.hasAttribute('inert')).toBe(true);
    expect(first.root.querySelector('#lb-dock-btn')?.hasAttribute('inert')).toBe(true);
    expect(first.root.querySelector('#lb-room-title')?.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(first.root.querySelector('#lb-room-title img')).toBeNull();
    expect(second.root.querySelector('#lb-room-title')?.textContent).toBe('The Foundry of Ordered Staves');
    const review = first.root.querySelector<HTMLDetailsElement>('#lb-invariant-panel')!;
    const twoSum = matchPatternRoom('two-sum');
    expect(first.root.querySelector('#lb-room-guide')?.textContent).toBe(twoSum.character);
    expect(first.root.querySelector('#lb-room-district')?.textContent).toBe(twoSum.district);
    expect(review.open).toBe(false);
    review.open = true;
    first.view.updateRoom(twoSum);
    expect(review.open).toBe(true);
    expect(second.root.querySelector<HTMLDetailsElement>('#lb-invariant-panel')!.open).toBe(false);
    const body = first.root.querySelector<HTMLElement>('.lb-drawer-body')!;
    body.scrollTop = 80;
    const nextRoom = matchPatternRoom('daily-temperatures');
    first.view.updateRoom(nextRoom);
    expect(review.open).toBe(false);
    expect(body.scrollTop).toBe(0);
    expect(review.querySelector('code')?.textContent).toBe(nextRoom.invariant);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    second.view.handleKeydown(escape);
    expect(escape.defaultPrevented).toBe(false);
    expect(first.root.querySelector('#lb-drawer')?.hasAttribute('inert')).toBe(false);
    first.view.handleKeydown(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(first.root.querySelector('#lb-drawer')?.hasAttribute('inert')).toBe(true);
    expect(first.root.querySelector('#lb-open-btn')?.hasAttribute('inert')).toBe(false);
    expect(first.root.querySelector('#lb-dock-btn')?.hasAttribute('inert')).toBe(false);
    expect(second.root.querySelector('#lb-drawer')?.hasAttribute('inert')).toBe(true);
  } finally {
    views.forEach(({ host }) => host.remove());
  }
});

it('keeps keyboard focus inside the open drawer and contains Escape', () => {
  const document = window.document.implementation.createHTMLDocument();
  const onPageKeydown = vi.fn();
  document.addEventListener('keydown', onPageKeydown);
  const page = {
    location: new URL('https://leetcode.com/problems/two-sum/description/'),
    addEventListener: vi.fn(),
  };
  const realm = { document, window: page, URLSearchParams, MutationObserver };
  for (const script of ['roomCatalog.js', 'roomOverlay.js', 'content.js']) {
    runInNewContext(readScript(script), realm);
  }
  document.dispatchEvent(new Event('DOMContentLoaded'));

  const shadow = document.getElementById('linearbits-extension-host')?.shadowRoot;
  if (!shadow) throw new Error('Expected the extension drawer');
  const trigger = shadow.querySelector<HTMLButtonElement>('#lb-open-btn')!;
  const drawer = shadow.querySelector<HTMLDivElement>('#lb-drawer')!;
  expect(drawer.hasAttribute('inert')).toBe(true);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  trigger.click();
  const close = shadow.querySelector<HTMLButtonElement>('#lb-close-btn')!;
  const room = shadow.querySelector<HTMLAnchorElement>('.lb-cta-btn')!;
  expect(shadow.activeElement).toBe(close);
  expect(drawer.hasAttribute('inert')).toBe(false);
  expect(trigger.getAttribute('aria-expanded')).toBe('true');

  const backward = new KeyboardEvent('keydown', {
    key: 'Tab',
    shiftKey: true,
    bubbles: true,
    composed: true,
    cancelable: true,
  });
  close.dispatchEvent(backward);
  expect(backward.defaultPrevented).toBe(true);
  expect(shadow.activeElement).toBe(room);

  const forward = new KeyboardEvent('keydown', {
    key: 'Tab',
    bubbles: true,
    composed: true,
    cancelable: true,
  });
  room.dispatchEvent(forward);
  expect(forward.defaultPrevented).toBe(true);
  expect(shadow.activeElement).toBe(close);

  const escape = new KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    composed: true,
    cancelable: true,
  });
  close.dispatchEvent(escape);
  expect(escape.defaultPrevented).toBe(true);
  expect(shadow.activeElement).toBe(trigger);
  expect(drawer.hasAttribute('inert')).toBe(true);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(onPageKeydown).not.toHaveBeenCalled();
});

it('replaces a stale pre-existing host after extension reload and skips MutationObserver when window.navigation exists', () => {
  const doc = window.document.implementation.createHTMLDocument('Two Sum - LeetCode');
  const stale = doc.createElement('div');
  stale.id = 'linearbits-extension-host';
  stale.dataset.stale = 'true';
  doc.body.appendChild(stale);

  const navListeners = new Map<string, () => void>();
  const observerConstructed = vi.fn();
  class SpyMutationObserver {
    constructor() {
      observerConstructed();
    }
    observe() {}
  }
  const page = {
    location: new URL('https://leetcode.com/problems/two-sum/description/'),
    navigation: {
      addEventListener: (event: string, fn: () => void) => {
        navListeners.set(event, fn);
      },
    },
    addEventListener: vi.fn(),
  };
  const realm = {
    document: doc,
    window: page,
    URLSearchParams,
    MutationObserver: SpyMutationObserver,
  };
  for (const script of ['roomCatalog.js', 'roomOverlay.js', 'content.js']) {
    runInNewContext(readScript(script), realm);
  }
  doc.dispatchEvent(new Event('DOMContentLoaded'));

  expect(stale.isConnected).toBe(false);
  const host = doc.getElementById('linearbits-extension-host');
  expect(host).not.toBeNull();
  expect(host?.dataset.stale).toBeUndefined();
  expect(host?.shadowRoot).not.toBeNull();
  expect(observerConstructed).not.toHaveBeenCalled();
  expect(navListeners.has('currententrychange')).toBe(true);

  page.location = new URL('https://leetcode.com/problems/number-of-islands/description/');
  navListeners.get('currententrychange')?.();
  expect(host?.shadowRoot?.querySelector('#lb-room-title')?.textContent).toBe('The Archipelago Transit Tower');
  expect(host?.shadowRoot?.querySelector<HTMLAnchorElement>('#lb-room-link')?.getAttribute('href')).toBe(
    'https://linearbits.com/learn/rooms-studio?palace=algorithms-house&chamber=breadth-first-search&ref=leetcode_ext',
  );
});

it('leaves one live overlay after reinjection and SPA navigation', () => {
  const doc = window.document.implementation.createHTMLDocument();
  const navigation = new EventTarget();
  const page = Object.assign(new EventTarget(), {
    location: new URL('https://leetcode.com/problems/two-sum/'),
    navigation,
  });
  const realm = { document: doc, window: page, URLSearchParams };
  for (const script of ['roomCatalog.js', 'roomOverlay.js', 'content.js', 'content.js']) {
    runInNewContext(readScript(script), realm);
    doc.dispatchEvent(new Event('DOMContentLoaded'));
  }
  const current = doc.getElementById('linearbits-extension-host');
  expect(current).toBeTruthy();
  page.location = new URL('https://leetcode.com/problems/daily-temperatures/');
  navigation.dispatchEvent(new Event('currententrychange'));
  expect([...doc.querySelectorAll('#linearbits-extension-host')]).toEqual([current]);
  expect(current?.shadowRoot?.querySelector('#lb-room-title')?.textContent)
    .toBe('The Foundry of Ordered Staves');
});

it('observes <title> instead of the entire document when window.navigation is unavailable', () => {
  const doc = window.document.implementation.createHTMLDocument();
  const titleEl = doc.createElement('title');
  titleEl.textContent = 'Two Sum - LeetCode';
  doc.head.appendChild(titleEl);
  const observed: Array<{ target: Node; options: MutationObserverInit }> = [];
  class SpyMutationObserver {
    observe(target: Node, options: MutationObserverInit) {
      observed.push({ target, options });
    }
  }
  const page = {
    location: new URL('https://leetcode.com/problems/two-sum/description/'),
    addEventListener: vi.fn(),
  };
  const realm = {
    document: doc,
    window: page,
    URLSearchParams,
    MutationObserver: SpyMutationObserver,
  };
  for (const script of ['roomCatalog.js', 'roomOverlay.js', 'content.js']) {
    runInNewContext(readScript(script), realm);
  }
  expect(observed).toHaveLength(1);
  expect(observed[0].target).toBe(titleEl);
  expect(observed[0].options.subtree).toBe(false);
});

it('keeps manual pattern picker visible across selections, resets stale picker value on SPA navigation, uses defined CSS tokens, and traps select focus', () => {
  const doc = window.document.implementation.createHTMLDocument();
  const navListeners = new Map<string, () => void>();
  const page = {
    location: new URL('https://leetcode.com/problems/brand-new-unmatched-puzzle/description/'),
    navigation: {
      addEventListener: (event: string, fn: () => void) => {
        navListeners.set(event, fn);
      },
    },
    addEventListener: vi.fn(),
  };
  const realm = { document: doc, window: page, URLSearchParams, MutationObserver };
  for (const script of ['roomCatalog.js', 'roomOverlay.js', 'content.js']) {
    runInNewContext(readScript(script), realm);
  }
  doc.dispatchEvent(new Event('DOMContentLoaded'));

  const shadow = doc.getElementById('linearbits-extension-host')?.shadowRoot;
  if (!shadow) throw new Error('Expected extension shadowRoot');

  const pickerWrap = shadow.querySelector<HTMLDivElement>('#lb-picker-wrap')!;
  const picker = shadow.querySelector<HTMLSelectElement>('#lb-room-picker')!;
  const styleText = shadow.querySelector('style')?.textContent || '';

  // 1. Defined CSS tokens + focus-visible ring for <select> (styles live in shadow <style>, not inline)
  const pickerRule = styleText.match(/#lb-room-picker\s*\{[^}]*\}/)?.[0] || '';
  expect(picker.getAttribute('style')).toBeNull();
  expect(pickerRule).toContain('var(--lb-line)');
  expect(pickerRule).toContain('var(--lb-text)');
  expect(pickerRule).toContain('var(--lb-radius-control)');
  expect(pickerRule).not.toContain('var(--lb-border)');
  expect(pickerRule).not.toContain('var(--lb-fg)');
  expect(styleText).toMatch(/:is\([^)]*\bselect\b[^)]*\):focus-visible/);

  // 2. Unmatched problem shows picker and keeps it visible across multiple manual pattern selections
  expect(pickerWrap.hidden).toBe(false);
  expect(picker.value).toBe('');

  picker.value = 'sliding-window';
  picker.onchange?.(new Event('change'));
  expect(pickerWrap.hidden).toBe(false);
  expect(picker.value).toBe('sliding-window');
  expect(shadow.querySelector('#lb-room-title')?.textContent).toBe(
    'Conservatory of the Expanding Frame',
  );

  picker.value = 'monotonic-stack';
  picker.onchange?.(new Event('change'));
  expect(pickerWrap.hidden).toBe(false);
  expect(picker.value).toBe('monotonic-stack');
  expect(shadow.querySelector('#lb-room-title')?.textContent).toBe('The Foundry of Ordered Staves');

  // 3. Focus trap includes select:not([disabled]) when visible
  const trigger = shadow.querySelector<HTMLButtonElement>('#lb-open-btn')!;
  const close = shadow.querySelector<HTMLButtonElement>('#lb-close-btn')!;
  trigger.click();
  close.disabled = true; // makes #lb-room-picker the first focusable control in the open drawer
  const roomLink = shadow.querySelector<HTMLAnchorElement>('#lb-room-link')!;
  roomLink.focus();
  const tabForward = new KeyboardEvent('keydown', {
    key: 'Tab',
    bubbles: true,
    composed: true,
    cancelable: true,
  });
  roomLink.dispatchEvent(tabForward);
  expect(tabForward.defaultPrevented).toBe(true);
  expect(shadow.activeElement).toBe(picker);
  close.disabled = false;

  // 4. SPA navigation to another unmatched problem resets stale picker value back to ''
  page.location = new URL('https://leetcode.com/problems/second-unmatched-puzzle/description/');
  navListeners.get('currententrychange')?.();
  expect(pickerWrap.hidden).toBe(false);
  expect(picker.value).toBe('');

  // 5. Pick again, then SPA navigate to a matched problem: hides picker and resets value
  picker.value = 'two-pointers';
  picker.onchange?.(new Event('change'));
  expect(picker.value).toBe('two-pointers');

  page.location = new URL('https://leetcode.com/problems/two-sum/description/');
  navListeners.get('currententrychange')?.();
  expect(pickerWrap.hidden).toBe(true);
  expect(picker.value).toBe('');
});

it('says when a room is only guessed from the title and lets the learner choose another', () => {
  const doc = window.document.implementation.createHTMLDocument();
  const page = {
    location: new URL('https://leetcode.com/problems/combination-sum/'),
    navigation: { addEventListener: vi.fn() },
    addEventListener: vi.fn(),
  };
  const realm = { document: doc, window: page, URLSearchParams, MutationObserver };
  for (const script of ['roomCatalog.js', 'roomOverlay.js', 'content.js']) {
    runInNewContext(readScript(script), realm);
  }
  doc.dispatchEvent(new Event('DOMContentLoaded'));
  const shadow = doc.getElementById('linearbits-extension-host')!.shadowRoot!;
  const picker = shadow.querySelector<HTMLSelectElement>('#lb-room-picker')!;

  expect(shadow.querySelector<HTMLElement>('#lb-picker-wrap')!.hidden).toBe(false);
  expect(shadow.querySelector('#lb-picker-label')?.textContent).toMatch(/^Guessed from the title/);
  expect(shadow.querySelector('#lb-room-pattern')?.textContent).toBe('Pattern: Prefix Sum & Cumulative Hashing');
  expect(picker.value).toBe('prefix-sum');

  picker.value = 'dynamic-programming';
  picker.onchange?.(new Event('change'));
  expect(shadow.querySelector('#lb-room-title')?.textContent).toBe('The Tapestry of Subproblems');
  expect(shadow.querySelector<HTMLElement>('#lb-picker-wrap')!.hidden).toBe(false);
});
