import { useEffect, useState } from 'react';
import { loadTeleprompterSettings, setCountIn } from '../teleprompter/teleprompterSettings';
import type { DockEdge, RecordingSize } from './catalog';
import type { Send } from './dockPrimitives';
import type { DockActionResult } from './useCaptureLink';
import type { Desk } from './useDesk';
import {
  MAX_SETUPS,
  SETUPS_KEY,
  cleanName,
  readSetups,
  sameLook,
  type DockSetup,
  type SetupLook,
} from './setups';

export type ArrangeAs = { size: RecordingSize; clean: boolean; position: DockEdge };

type Undo =
  | { kind: 'look'; label: string; to: SetupLook; inTabs: boolean }
  | { kind: 'saved'; label: string; setup: DockSetup; at: number };

const looks = (value: unknown) => JSON.stringify(value);

/** Named setups: read how things are now, put a saved look in place, and keep the list. */
export function useSetups({
  desk,
  frame,
  dockEdge,
  size,
  cleanDefault,
  cleanWindow,
  changeSize,
  changeCleanDefault,
  snapEdge,
  arrange,
  action,
  send,
  flash,
}: {
  desk: Desk;
  frame: SetupLook['frame'];
  dockEdge: DockEdge;
  size: RecordingSize;
  cleanDefault: boolean;
  cleanWindow: boolean;
  changeSize: (size: RecordingSize) => void;
  changeCleanDefault: (clean: boolean) => void;
  snapEdge: (edge: DockEdge) => Promise<void>;
  arrange: (as: ArrangeAs) => Promise<boolean>;
  action: (name: string) => Promise<DockActionResult>;
  send: Send;
  flash: (message: string, hint?: boolean) => void;
}) {
  const [own, setOwn] = useState<DockSetup[]>([]);
  const [applying, setApplying] = useState(false);
  const [undo, setUndo] = useState<Undo | null>(null);

  useEffect(() => {
    let active = true;
    const read = (saved: unknown) => active && setOwn(readSetups(saved));
    void chrome.storage.local
      .get(SETUPS_KEY)
      .then((saved) => read(saved[SETUPS_KEY]))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const keep = (next: DockSetup[]) => {
    setOwn(next);
    void chrome.storage.local
      .set({ [SETUPS_KEY]: next })
      .catch(() => flash('Chrome could not save your setups.'));
  };

  /** Everything a setup covers, as it is right now. */
  const current = (): SetupLook | null => {
    const kit = desk.kit;
    if (!kit) return null;
    const { on, shape, size: bubble, corner } = kit.camera;
    return {
      edge: dockEdge,
      size,
      hideTabs: cleanDefault,
      frame,
      camera: { on, shape, size: bubble, corner },
      captions: kit.captions.on,
      pointer: kit.pointer.size,
      countIn: loadTeleprompterSettings().countInSeconds,
    };
  };

  const setKit = desk.setKit;
  /** True when every step worked. A step that did not has already said why. */
  const put = async (look: SetupLook, from: SetupLook, intoTabs = !look.hideTabs) => {
    const done: Array<boolean | undefined> = [];
    changeSize(look.size);
    changeCleanDefault(look.hideTabs);
    setCountIn(look.countIn);
    if (look.frame !== from.frame) send({ type: 'safe-frame', frame: look.frame });
    if (look.pointer !== from.pointer)
      done.push((await setKit('pointer', { size: look.pointer })).ok);
    if (looks(look.camera) !== looks(from.camera))
      done.push((await setKit('camera', look.camera)).ok);
    if (look.captions !== from.captions)
      done.push((await setKit('captions', { on: look.captions })).ok);
    if (look.edge !== from.edge) await snapEdge(look.edge);
    if (cleanWindow && intoTabs) done.push((await action('restore-window')).ok);
    if (!intoTabs || !look.hideTabs)
      done.push(await arrange({ size: look.size, clean: look.hideTabs, position: look.edge }));
    return done.every((ok) => ok === true);
  };

  const during = async (work: () => Promise<unknown>) => {
    if (applying) return;
    setApplying(true);
    try {
      await work();
    } finally {
      setApplying(false);
    }
  };

  const apply = (setup: DockSetup) =>
    during(async () => {
      const before = current();
      if (!before) return;
      if (await put(setup.look, before)) flash(`${setup.name} is in place.`, true);
      setUndo(
        sameLook(before, setup.look)
          ? null
          : {
              kind: 'look',
              label: 'Back to how it was',
              to: before,
              inTabs: !cleanWindow,
            },
      );
    });

  /** Keeps how things are now. The same name again replaces the one that had it. */
  const save = (typed: string): boolean => {
    const name = cleanName(typed);
    const look = current();
    if (!name || !look) return false;
    const known = own.find((item) => item.name.toLowerCase() === name.toLowerCase());
    if (!known && own.length >= MAX_SETUPS) {
      flash(`You can keep ${MAX_SETUPS} setups. Delete one first.`);
      return false;
    }
    keep(
      known
        ? own.map((item) => (item === known ? { ...item, name, look } : item))
        : [...own, { id: `own-${Date.now().toString(36)}`, name, look }],
    );
    setUndo(
      known ? { kind: 'saved', label: `Undo the change to ${name}`, setup: known, at: 0 } : null,
    );
    flash(known ? `${name} now keeps how things are.` : `Saved ${name}.`, true);
    return true;
  };

  const rename = (id: string, typed: string) => {
    const name = cleanName(typed);
    const old = own.find((item) => item.id === id);
    if (!old || !name || name === old.name) return;
    if (own.some((item) => item.id !== id && item.name.toLowerCase() === name.toLowerCase())) {
      flash(`You already have a setup named ${name}.`);
      return;
    }
    keep(own.map((item) => (item.id === id ? { ...item, name } : item)));
  };

  const remove = (id: string) => {
    const at = own.findIndex((item) => item.id === id);
    const gone = own[at];
    if (!gone) return;
    keep(own.filter((item) => item.id !== id));
    setUndo({ kind: 'saved', label: `Bring back ${gone.name}`, setup: gone, at });
  };

  const runUndo = () => {
    setUndo(null);
    if (undo?.kind === 'look') void during(() => put(undo.to, current() ?? undo.to, undo.inTabs));
    else if (undo) {
      const { setup, at } = undo;
      const known = own.findIndex(({ id }) => id === setup.id);
      keep(known < 0 ? own.toSpliced(at, 0, setup) : own.with(known, setup));
    }
  };

  return { own, applying, undo, runUndo, current, apply, save, rename, remove };
}

export type Setups = ReturnType<typeof useSetups>;
