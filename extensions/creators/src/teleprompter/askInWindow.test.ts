/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { askInWindow } from './askInWindow';
import { confirmClosePrompter } from './teleprompterModalHelpers';

const question = { title: 'Close it?', body: 'The take goes.', confirmLabel: 'Close', cancelLabel: 'Keep' };
const press = (name: string) =>
  [...document.querySelectorAll('button')].find((button) => button.textContent === name)!.click();

afterEach(() => document.body.replaceChildren());

describe('askInWindow', () => {
  it('answers with the button that was pressed and starts on the safe one', async () => {
    const first = askInWindow(window, question);
    expect(document.activeElement?.textContent).toBe('Keep');
    press('Close');
    await expect(first).resolves.toBe(true);

    const second = askInWindow(window, question);
    press('Keep');
    await expect(second).resolves.toBe(false);
    expect(document.querySelector('dialog')).toBeNull();
  });

  it('keeps its keys away from the prompter and asks once at a time', async () => {
    const onKey = vi.fn();
    window.addEventListener('keydown', onKey);
    const open = askInWindow(window, question);
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(onKey).not.toHaveBeenCalled();
    await expect(askInWindow(window, question)).resolves.toBe(false);
    document.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true }));
    await expect(open).resolves.toBe(false);
    window.removeEventListener('keydown', onKey);
  });
});

describe('confirmClosePrompter', () => {
  it('closes at once with nothing to lose', async () => {
    await expect(
      confirmClosePrompter(window, () => ({ status: 'idle', hasClip: false }), vi.fn()),
    ).resolves.toBe(true);
    expect(document.querySelector('dialog')).toBeNull();
  });

  it('stops a running recording but stays open', async () => {
    const stop = vi.fn();
    const answer = confirmClosePrompter(window, () => ({ status: 'recording', hasClip: false }), stop);
    press('Stop recording');
    await expect(answer).resolves.toBe(false);
    expect(stop).toHaveBeenCalledOnce();
  });

  it('does not stop a recording that ended while the question was open', async () => {
    const stop = vi.fn();
    let status = 'recording';
    const answer = confirmClosePrompter(window, () => ({ status, hasClip: true }), stop);
    status = 'ready';
    press('Stop recording');
    await expect(answer).resolves.toBe(false);
    expect(stop).not.toHaveBeenCalled();
  });

  it('keeps an unsaved take unless the person closes anyway', async () => {
    const answer = confirmClosePrompter(window, () => ({ status: 'ready', hasClip: true }), vi.fn());
    press('Keep open');
    await expect(answer).resolves.toBe(false);
  });
});
