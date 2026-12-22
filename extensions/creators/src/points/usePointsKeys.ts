import { useEffect, useRef } from 'react';
import { shortcutKeyFromEvent } from '@linearbits/recording-tools';
import { isEditableTarget } from '../teleprompter/teleprompterModalHelpers';

/** Shortcuts for the points view. `alt+shift+` marks the ones the word-for-word view shares. */
export const POINTS_SHORTCUTS: ReadonlyArray<readonly [string, string]> = [
  ['Space · ↓ · PgDn', 'Start, then next point'],
  ['↑ · PgUp', 'Back a point'],
  ['[ ]', 'Previous / next idea'],
  ['A', 'Add your take here'],
  ['E', 'Edit the points'],
  ['V', 'Tick points off as you say them'],
  ['P', 'Pause or resume the clock'],
  ['0', 'Start over'],
  ['- =', 'Smaller / larger text'],
  ['R · G', 'Mark a retake / a good take'],
  ['M · T', 'Mirror / transparent'],
  ['N', 'Switch to the full script'],
  ['Alt+Shift+P', 'Text only'],
  ['Alt+Shift+K · J', 'Start or stop recording / pause'],
  ['Esc', 'Close a panel, then the prompter'],
];

const ALIASES: Record<string, string> = {
  ArrowDown: 'next',
  ArrowRight: 'next',
  PageDown: 'next',
  ' ': 'next',
  ArrowUp: 'back',
  ArrowLeft: 'back',
  PageUp: 'back',
  '+': '=',
  _: '-',
};

export type PointsKeys = Partial<Record<string, () => void>>;

export function usePointsKeys(host: Window, keys: PointsKeys) {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.altKey && event.shiftKey && !event.metaKey && !event.ctrlKey) {
        const run = latest.current[`alt+shift+${shortcutKeyFromEvent(event)}`];
        if (!run) return;
        event.preventDefault();
        run();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target) && event.key !== 'Escape') return;
      const pressed = (event.target as Element | null)?.closest?.('button, a[href]');
      if (event.key === ' ' && pressed) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      const run = latest.current[ALIASES[key] ?? key];
      if (!run) return;
      event.preventDefault();
      // A key held a moment too long must not run through the points.
      if (event.repeat && !/^[-_=+]$/.test(key)) return;
      run();
    };
    host.addEventListener('keydown', onKeyDown);
    return () => host.removeEventListener('keydown', onKeyDown);
  }, [host]);
}
