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

/**
 * Text that is saved as it is typed. It follows the stored value until the creator types, and
 * then keeps what they typed until it has been saved and the field has lost focus.
 */
export function useDraft(stored: string, save: (value: string) => void, delay = 400) {
  const [value, setValue] = useState(stored);
  const dirty = useRef(false);
  const timer = useRef(0);
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    if (!dirty.current) setValue(stored);
  }, [stored]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const change = (next: string) => {
    dirty.current = true;
    setValue(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      dirty.current = false;
      saveRef.current(next);
    }, delay);
  };
  return [value, change] as const;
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
 * the second one does it.
 */
export function useArmed(run: () => void, wait = 4000) {
  const [armed, setArmed] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const press = () => {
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
