import { useEffect, useState } from 'react';
import type { OwnScriptTemplate, TemplateDraft } from './types';

// The creator's own script templates, with the ones they starred or used last. They stay in
// this Chrome profile, beside the scripts.

export const TEMPLATES_KEY = 'captureScriptTemplatesV1';
const MAX_OWN = 60;
const MAX_RECENT = 8;
export const MAX_TEXT = 60_000;

export interface TemplateShelf {
  own: OwnScriptTemplate[];
  starred: string[];
  recent: string[];
  remembered: Record<string, string>;
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const text = (value: unknown, max: number) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';
const ids = (value: unknown, max: number) =>
  [...new Set((Array.isArray(value) ? value : []).map((id) => text(id, 80)).filter(Boolean))].slice(
    0,
    max,
  );
const words = (value: unknown) =>
  Object.fromEntries(
    Object.entries(record(value))
      .map(([key, item]) => [key, text(item, 500)] as const)
      .filter(([, item]) => item)
      .slice(0, 40),
  );

export function readShelf(raw: unknown): TemplateShelf {
  const saved = record(raw);
  const seen = new Set<string>();
  const own = (Array.isArray(saved['own']) ? saved['own'] : [])
    .map(record)
    .map((item): OwnScriptTemplate => {
      const points = text(item['points'], MAX_TEXT);
      const examples = words(item['examples']);
      return {
        id: text(item['id'], 80),
        name: text(item['name'], 80),
        script: text(item['script'], MAX_TEXT),
        ...(points ? { points } : {}),
        ...(Object.keys(examples).length ? { examples } : {}),
        updatedAt: text(item['updatedAt'], 40),
      };
    })
    .filter(({ id, name, script }) => {
      if (!id || !name || !script || seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .slice(0, MAX_OWN);
  return {
    own,
    starred: ids(saved['starred'], 60),
    recent: ids(saved['recent'], MAX_RECENT),
    remembered: words(saved['remembered']),
  };
}

export const isFull = (shelf: TemplateShelf) => shelf.own.length >= MAX_OWN;

export function putOwn(shelf: TemplateShelf, item: OwnScriptTemplate, at = -1): TemplateShelf {
  const known = shelf.own.findIndex(({ id }) => id === item.id);
  const own =
    known >= 0 ? shelf.own.with(known, item) : shelf.own.toSpliced(at >= 0 ? at : 0, 0, item);
  return { ...shelf, own };
}

export const dropOwn = (shelf: TemplateShelf, id: string): TemplateShelf => ({
  ...shelf,
  own: shelf.own.filter((item) => item.id !== id),
});

export const star = (shelf: TemplateShelf, id: string, on: boolean): TemplateShelf => ({
  ...shelf,
  starred: [...(on ? [id] : []), ...shelf.starred.filter((other) => other !== id)],
});

export const noteUse = (
  shelf: TemplateShelf,
  id: string,
  remembered: Record<string, string>,
): TemplateShelf => ({
  ...shelf,
  recent: [id, ...shelf.recent.filter((other) => other !== id)],
  remembered: { ...shelf.remembered, ...remembered },
});

/** The shelf, kept in step with the other prompter window. */
export function useTemplateShelf() {
  const [shelf, setShelf] = useState<TemplateShelf>(() => readShelf(null));
  const [error, setError] = useState('');
  const [drafts] = useState(() => new Map<string, TemplateDraft>());

  useEffect(() => {
    let live = true;
    void chrome.storage.local
      .get(TEMPLATES_KEY)
      .then((saved) => {
        if (live) setShelf(readShelf(saved[TEMPLATES_KEY]));
      })
      .catch(() => {
        if (live) setError('Chrome could not read your templates.');
      });
    const onChange = (changes: ChromeStorageChanges, area: string) => {
      if (area === 'local' && changes[TEMPLATES_KEY])
        setShelf(readShelf(changes[TEMPLATES_KEY].newValue));
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);

  /** Changes what is stored now, not the copy on screen, so two windows keep each other's work. */
  const change = async (next: (current: TemplateShelf) => TemplateShelf): Promise<boolean> => {
    try {
      const saved = await chrome.storage.local.get(TEMPLATES_KEY);
      const changed = readShelf(next(readShelf(saved[TEMPLATES_KEY])));
      await chrome.storage.local.set({ [TEMPLATES_KEY]: changed });
      setShelf(changed);
      setError('');
      return true;
    } catch {
      setError('Chrome could not save your templates. Try again.');
      return false;
    }
  };

  return { shelf, change, error, drafts };
}

export type ShelfTools = ReturnType<typeof useTemplateShelf>;
