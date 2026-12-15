// @vitest-environment happy-dom

import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePromptPopOut } from './usePromptPopOut';

function pictureInPictureWindow() {
  return Object.assign(new EventTarget(), {
    document: document.implementation.createHTMLDocument(),
    focus: vi.fn(),
    close: vi.fn(),
  });
}

const size = { width: 600, height: 400 };

afterEach(() => vi.unstubAllGlobals());

describe('teleprompter Picture-in-Picture lifecycle', () => {
  it('closes a window granted after the prompter closes', async () => {
    const popup = pictureInPictureWindow();
    let giveWindow!: () => void;
    vi.stubGlobal('documentPictureInPicture', {
      requestWindow: () => new Promise((resolve) => { giveWindow = () => resolve(popup); }),
    });
    const onClosed = vi.fn();
    const { result, unmount } = renderHook(() => usePromptPopOut(onClosed));
    const opening = result.current.open(size, 'Delayed');
    unmount();

    await act(async () => { giveWindow(); await opening; });

    expect(popup.close).toHaveBeenCalledTimes(1);
    expect(popup.document.querySelector('.yt-tp-pip-mount')).toBeNull();
    expect(onClosed).not.toHaveBeenCalled();
  });

  it('ignores delayed close events from previously docked windows', async () => {
    const first = pictureInPictureWindow();
    const second = pictureInPictureWindow();
    const active = pictureInPictureWindow();
    vi.stubGlobal('documentPictureInPicture', {
      requestWindow: vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second)
        .mockResolvedValueOnce(active),
    });
    const onClosed = vi.fn();
    const { result } = renderHook(() => usePromptPopOut(onClosed));
    await act(async () => { await result.current.open(size, 'First'); });
    act(() => result.current.dock());
    await act(async () => { await result.current.open(size, 'Second'); });
    act(() => result.current.dock());
    await act(async () => { await result.current.open(size, 'Current'); });

    act(() => { first.dispatchEvent(new Event('pagehide')); });
    expect(onClosed).not.toHaveBeenCalled();
    expect(result.current.host?.win).toBe(active);
    act(() => { active.dispatchEvent(new Event('pagehide')); });
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(result.current.host).toBeNull();
  });
});
