import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Cell } from './dockPrimitives';
import { keyProps, keycap } from './shortcuts';

/** Tabs inside a menu. Each one is a cell, so its number key opens it. */
export function TrayTabs<T extends string>({
  label,
  tabs,
  current,
  onPick,
}: {
  label: string;
  tabs: ReadonlyArray<readonly [id: T, label: string, icon: LucideIcon, badge?: string | number]>;
  current: T;
  onPick: (id: T) => void;
}) {
  return (
    <div className="dock-tabs is-wide" role="group" aria-label={label}>
      {tabs.map(([id, text, icon, badge], index) => (
        <Cell
          key={id}
          shortcut={String(index + 1)}
          icon={icon}
          active={current === id}
          title={text}
          onClick={() => onPick(id)}
        >
          {badge ? `${text} ${badge}` : text}
        </Cell>
      ))}
    </div>
  );
}

const spaced = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Text that is saved as it is typed. It follows the stored value until the creator types. What
 * was saved comes back tidied (spaces trimmed), and that echo must not replace the text under
 * the cursor: only a value that really differs is taken. Text still waiting when the field goes
 * away is saved then.
 */
export function useDraft(
  stored: string,
  save: (value: string) => void,
  delay = 400,
  { requireNonEmpty = false }: { requireNonEmpty?: boolean } = {},
) {
  const [value, setValue] = useState(stored);
  const dirty = useRef(false);
  const latest = useRef(stored);
  const storedRef = useRef(stored);
  storedRef.current = stored;
  const timer = useRef(0);
  const saveRef = useRef(save);
  saveRef.current = save;
  const requireNonEmptyRef = useRef(requireNonEmpty);
  requireNonEmptyRef.current = requireNonEmpty;
  useEffect(() => {
    if (dirty.current || spaced(latest.current) === spaced(stored)) return;
    latest.current = stored;
    setValue(stored);
  }, [stored]);
  useEffect(() => {
    const flush = () => {
      window.clearTimeout(timer.current);
      if (!dirty.current) return;
      dirty.current = false;
      if (requireNonEmptyRef.current && !latest.current.trim()) return;
      saveRef.current(latest.current);
    };
    // Closing the window never unmounts, so the last words typed are saved from here.
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);
  const change = (next: string) => {
    dirty.current = true;
    latest.current = next;
    setValue(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (requireNonEmptyRef.current && !latest.current.trim()) return;
      dirty.current = false;
      saveRef.current(next);
    }, delay);
  };
  const revert = () => {
    window.clearTimeout(timer.current);
    dirty.current = false;
    latest.current = storedRef.current;
    setValue(storedRef.current);
  };
  return [value, change, revert] as const;
}

/** A multi-line field in a menu. Its shortcut focuses it; Esc leaves it. */
export function TextArea({
  shortcut,
  label,
  value,
  maxLength,
  rows = 3,
  mono = false,
  onChange,
}: {
  shortcut: string;
  label: string;
  value: string;
  maxLength: number;
  rows?: number;
  mono?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className={`dock-area is-wide ${mono ? 'is-mono' : ''}`} data-keycap={keycap(shortcut)}>
      <textarea
        aria-label={label}
        placeholder={label}
        value={value}
        rows={rows}
        maxLength={maxLength}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        {...keyProps(shortcut)}
      />
    </label>
  );
}

/** A short list inside a menu, with a line for when it is empty. */
export function TrayList({
  label,
  empty,
  children,
}: {
  label: string;
  empty: string;
  children: ReactNode[];
}) {
  return (
    <div className="dock-list is-wide" role="group" aria-label={label}>
      {children.length ? (
        children
      ) : (
        <p className="dock-note" role="status">
          {empty}
        </p>
      )}
    </div>
  );
}

/**
 * Something that cannot be undone asks once more: the first press arms it for a few seconds,
 * the second one does it. A double-click counts as the first press only.
 */
export function useArmed(run: () => void, wait = 4000) {
  const [armed, setArmed] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const press = (event?: { detail: number }) => {
    if (event && event.detail > 1) return;
    window.clearTimeout(timer.current);
    if (armed) {
      setArmed(false);
      run();
      return;
    }
    setArmed(true);
    timer.current = window.setTimeout(() => setArmed(false), wait);
  };
  return [armed, press] as const;
}

export const cycle = <T,>(items: readonly T[], current: T): T =>
  items[(items.indexOf(current) + 1) % items.length] as T;
