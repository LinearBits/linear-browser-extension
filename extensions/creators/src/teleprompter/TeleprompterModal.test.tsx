// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TeleprompterModal } from './TeleprompterModal';
import type { YouTubeScriptItem, YouTubeScriptVersion } from './types';

function version(id: string, versionNumber: number): YouTubeScriptVersion {
  return {
    id, versionNumber, scriptId: 'training-script', versionLabel: id, stage: 'edited',
    title: 'Training script', durationLabel: '1 minute', estSeconds: 60, spokenWords: 12,
    transcript: 'The first line.\n\nThe second line.\n\nThe third line.\n\nThe fourth line.',
    chapters: [], createdAt: '2026-01-01',
  };
}

const first = version('first', 1);
const second = version('second', 2);
const script: YouTubeScriptItem = {
  id: 'training-script', title: 'Training script', categoryId: 'methods', series: '', pattern: '',
  difficulty: 'All Levels', productionStatus: 'draft', activeVersionId: first.id,
  activeVersionNumber: 1, isBookmarked: false, isPinned: false, keyConcept: '', thumbnailIdea: '',
  youtubeDesc: '', visualCues: [], versions: [first, second], tags: [], bookmarks: [],
  createdAt: '2026-01-01', updatedAt: '2026-01-01',
};

const capture: ComponentProps<typeof TeleprompterModal>['capture'] = {
  status: 'idle', elapsed: 0, surface: null, error: null, hasClip: false, supported: false,
  begin: async () => false, pause: () => {}, resume: () => {}, stop: () => {},
  download: () => {}, dismissClip: () => {},
};

const callbacks = {
  capture,
  onSwitchVersion: vi.fn(), onAddBookmark: vi.fn(), onClose: vi.fn(),
  initialPopOut: false, recordingToolsEnabled: false,
};

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe('teleprompter', () => {
  it('dismisses compact header controls without closing or starting the teleprompter', () => {
    const onClose = vi.fn();
    render(<TeleprompterModal script={script} activeVersion={first} {...callbacks} compactControls onClose={onClose} />);
    const trigger = screen.getByRole('button', { name: 'More teleprompter controls' });
    const panel = document.getElementById(trigger.getAttribute('aria-controls')!)!;
    expect(panel.hasAttribute('inert')).toBe(true);
    expect(fireEvent.keyDown(trigger, { key: ' ' })).toBe(true);
    fireEvent.click(trigger);
    expect(panel.hasAttribute('inert')).toBe(false);
    const voice = screen.getByRole('button', { name: 'Follow voice' });
    voice.focus();
    fireEvent.keyDown(voice, { key: 'Escape' });
    expect(panel.hasAttribute('inert')).toBe(true);
    expect(document.activeElement).toBe(trigger);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('offers the saved position for the current version when switching scripts', () => {
    window.localStorage.setItem('yt-tp-progress:training-script:first', JSON.stringify({ line: 1 }));
    window.localStorage.setItem('yt-tp-progress:training-script:second', JSON.stringify({ line: 2 }));
    const { rerender } = render(<TeleprompterModal script={script} activeVersion={first} {...callbacks} />);
    expect(screen.getByRole('button', { name: 'Resume line 2' })).toBeTruthy();

    rerender(<TeleprompterModal script={script} activeVersion={second} {...callbacks} />);

    expect(screen.getByRole('button', { name: 'Resume line 3' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Resume line 2' })).toBeNull();
  });

  it('reports a caption export failure when downloading and copying both fail', async () => {
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => { throw new Error('Download unavailable'); });
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Clipboard unavailable'));
    render(<TeleprompterModal script={script} activeVersion={first} {...callbacks} />);
    fireEvent.click(screen.getByRole('button', { name: 'Teleprompter settings' }));
    fireEvent.click(screen.getByText(/Captions & Hardware/));
    fireEvent.click(screen.getByTestId('tp-export-srt-btn'));

    expect(await screen.findByText('Could not export .SRT subtitles')).toBeTruthy();
    expect(screen.queryByText('Downloaded .SRT subtitles')).toBeNull();
  });

  it('copies the edited spoken script before its parent version refreshes', async () => {
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const onUpdateTranscript = vi.fn();
    render(<TeleprompterModal script={script} activeVersion={first}
      onUpdateTranscript={onUpdateTranscript} {...callbacks} />);

    fireEvent.click(screen.getByRole('button', { name: 'Edit current line' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Edit teleprompter line text' }), {
      target: { value: 'The replacement opening.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save edited line' }));
    expect(onUpdateTranscript).toHaveBeenCalledWith(expect.stringContaining('The replacement opening.'));
    fireEvent.click(screen.getByRole('button', { name: 'Teleprompter settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy script' }));

    expect(await screen.findByText('Copied clean spoken script')).toBeTruthy();
    expect(copy).toHaveBeenCalledWith(expect.stringContaining('The replacement opening.'));
  });

  it('focuses the quick search input when opened with / so typing does not fire shortcuts', () => {
    render(<TeleprompterModal script={script} activeVersion={first} {...callbacks} />);
    fireEvent.keyDown(window, { key: '/' });
    const searchInput = screen.getByRole('searchbox', { name: 'Search teleprompter lines' });
    expect(document.activeElement).toBe(searchInput);
    fireEvent.keyDown(searchInput, { key: 'r' });
    expect(screen.queryByTestId('tp-retake-drawer')).toBeNull();
  });

  it('wires drawer toggle buttons and drawer tabs with ARIA tablist semantics and arrow navigation', () => {
    render(<TeleprompterModal script={script} activeVersion={first} {...callbacks} />);
    const settingsBtn = screen.getByRole('button', { name: 'Teleprompter settings' });
    expect(settingsBtn.getAttribute('aria-pressed')).toBe('false');
    expect(settingsBtn.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(settingsBtn);
    expect(settingsBtn.getAttribute('aria-pressed')).toBe('true');
    expect(settingsBtn.getAttribute('aria-expanded')).toBe('true');

    const tablist = screen.getByRole('tablist', { name: 'Teleprompter studio drawer sections' });
    const tabs = Array.from(tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs).toHaveLength(4);
    const [settingsTab, auditTab, , retakesTab] = tabs;
    expect(settingsTab!.getAttribute('aria-selected')).toBe('true');
    expect(settingsTab!.tabIndex).toBe(0);
    expect(auditTab!.getAttribute('aria-selected')).toBe('false');
    expect(auditTab!.tabIndex).toBe(-1);

    settingsTab!.focus();
    fireEvent.keyDown(tablist, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(auditTab);
    expect(auditTab!.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel')).toBe(screen.getByTestId('tp-audit-drawer'));

    fireEvent.keyDown(tablist, { key: 'End' });
    expect(document.activeElement).toBe(retakesTab);
    expect(screen.getByRole('tabpanel')).toBe(screen.getByTestId('tp-retake-drawer'));

    fireEvent.keyDown(tablist, { key: 'Home' });
    expect(document.activeElement).toBe(settingsTab);
    expect(settingsTab!.getAttribute('aria-selected')).toBe('true');
  });
});
