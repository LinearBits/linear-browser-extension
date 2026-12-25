// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

interface KitPage {
  KIT_HOST: string;
  isOurs(node: unknown): boolean;
  describeClick(target: Element): string | null;
  createPointer(): {
    apply(state?: { size?: number; hideWhenStill?: boolean }): void;
    remove(): void;
  };
  createTidy(): { apply(state?: { on?: boolean }): void; remove(): void; count(): number };
  createTypewriter(done: (finished: boolean) => void): {
    start(job: { text: string; speed?: string }): { ok: boolean; error?: string; length?: number };
    stop(): void;
    remove(): void;
  };
}

let page: KitPage;

beforeAll(async () => {
  // The page helpers are a plain script injected into web pages; loading it defines the global.
  await import('../../public/stage-kit-page.js' as string);
  page = (globalThis as unknown as { __linearbitsCreatorsKitPage: KitPage })
    .__linearbitsCreatorsKitPage;
});

beforeEach(() => {
  document.body.innerHTML = '';
  document.documentElement.className = '';
});

afterEach(() => vi.restoreAllMocks());

function add(html: string): HTMLElement {
  const holder = document.createElement('div');
  holder.innerHTML = html;
  document.body.append(holder);
  return holder.firstElementChild as HTMLElement;
}

test('a click is described the way a person would say it', () => {
  expect(page.describeClick(add('<button>Create project</button>'))).toBe('Click “Create project”');
  expect(page.describeClick(add('<button aria-label="Close dialog"><svg></svg></button>'))).toBe(
    'Click “Close dialog”',
  );
  expect(page.describeClick(add('<a href="/pricing">See <b>pricing</b></a>'))).toBe(
    'Open “See pricing”',
  );
  expect(page.describeClick(add('<div role="tab">Billing</div>'))).toBe('Open the “Billing” tab');
  expect(page.describeClick(add('<input type="checkbox" aria-label="Remember me">'))).toBe(
    'Tick “Remember me”',
  );
  const inner = add('<button><span id="deep">Save</span></button>').querySelector('#deep')!;
  expect(page.describeClick(inner)).toBe('Click “Save”');
  expect(page.describeClick(add('<p>Just some text</p>'))).toBeNull();
  expect(page.describeClick(add('<button></button>'))).toBeNull();
});

test('a field is named by its label, never by what was typed into it', () => {
  const email = add(
    '<label>Email <input type="email" value="someone@example.com"></label>',
  ).querySelector('input')!;
  expect(page.describeClick(email)).toBe('Click the “Email” field');
  const secret = add('<input type="password" aria-label="Password" value="hunter2">');
  expect(page.describeClick(secret)).toBe('Click the password field');
  const notes = add('<textarea placeholder="Notes">private words</textarea>');
  expect(page.describeClick(notes)).toBe('Click the “Notes” field');
  for (const text of [
    page.describeClick(email),
    page.describeClick(secret),
    page.describeClick(notes),
  ])
    expect(text).not.toMatch(/someone@example|hunter2|private words/);
});

test('long names are cut short', () => {
  const text = page.describeClick(add(`<button>${'Very long label '.repeat(20)}</button>`))!;
  expect(text.length).toBeLessThan(75);
});

test('the big pointer adds one style sheet and takes it away again', () => {
  const pointer = page.createPointer();
  pointer.apply({ size: 2, hideWhenStill: true });
  const sheets = () => document.querySelectorAll('style[data-linearbits-kit="pointer"]');
  expect(sheets().length).toBe(1);
  expect(sheets()[0]!.textContent).toContain('data:image/svg+xml');
  expect(document.documentElement.classList.contains('lb-kit-pointer')).toBe(true);
  pointer.apply({ size: 3 });
  expect(sheets().length).toBe(1);
  pointer.apply({ size: 1, hideWhenStill: false });
  expect(sheets().length).toBe(0);
  expect(document.documentElement.classList.contains('lb-kit-pointer')).toBe(false);
});

test('tidy hides cookie banners and chat bubbles, and puts them back', () => {
  const banner = add(
    '<div id="cookie-banner" style="position: fixed; bottom: 0">We use cookies <button>Accept</button></div>',
  );
  const chat = add('<div class="intercom-launcher" style="position: fixed; display: flex"></div>');
  const article = add('<article id="cookie-recipes">Ten cookie recipes</article>');
  // This test DOM lays nothing out, so every element is given a size a real page would have.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 320,
    height: 64,
    bottom: window.innerHeight,
  } as DOMRect);
  const tidy = page.createTidy();
  tidy.apply({ on: true });
  expect(banner.style.display).toBe('none');
  expect(chat.style.display).toBe('none');
  expect(article.style.display).toBe('');
  expect(tidy.count()).toBe(2);
  tidy.remove();
  expect(banner.style.display).toBe('');
  expect(chat.style.display).toBe('flex');
  expect(tidy.count()).toBe(0);
});

test('the typewriter refuses password fields and anything that is not a text box', () => {
  const finished: boolean[] = [];
  const typewriter = page.createTypewriter((done) => finished.push(done));
  expect(typewriter.start({ text: 'hello' })).toEqual({
    ok: false,
    error: 'Click into a text box on the page first.',
  });
  const secret = add('<input type="password">') as HTMLInputElement;
  secret.focus();
  expect(typewriter.start({ text: 'hello' }).error).toMatch(/password/);
  expect(secret.value).toBe('');
  const button = add('<button>Go</button>');
  button.focus();
  expect(typewriter.start({ text: 'hello' }).ok).toBe(false);
  const field = add('<textarea></textarea>') as HTMLTextAreaElement;
  field.focus();
  expect(typewriter.start({ text: 'hi', speed: 'fast' })).toEqual({ ok: true, length: 2 });
  typewriter.stop();
  expect(finished).toEqual([false]);
});

test('our own layer is never described, tidied or typed into', () => {
  const host = add(
    `<div id="${page?.KIT_HOST ?? 'linearbits-creators-kit'}"><button>Inside</button></div>`,
  );
  expect(page.isOurs(host)).toBe(true);
  expect(page.isOurs(host.querySelector('button'))).toBe(true);
  expect(page.isOurs(document.body)).toBe(false);
});
