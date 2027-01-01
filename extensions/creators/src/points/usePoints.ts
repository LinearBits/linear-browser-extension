import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  readPoints,
  sectionPoints,
  serializePoints,
  type PointGroup,
  type PointNode,
} from './outline';

const SAVE_DELAY_MS = 400;

interface Place {
  index: number;
  said: number[];
  elapsed: number;
}

/** Where each script's points were left, so a look at the full script does not lose the place. */
const places = new Map<string, Place>();

/** Elapsed talking time. It reads the clock, so a throttled background window stays correct. */
function useTalkClock(initial: number) {
  const [running, setRunningState] = useState(false);
  const [elapsed, setElapsed] = useState(initial);
  const banked = useRef(initial);
  const startedAt = useRef<number | null>(null);

  const total = useCallback(
    () =>
      banked.current + (startedAt.current === null ? 0 : (Date.now() - startedAt.current) / 1000),
    [],
  );
  const setRunning = useCallback(
    (run: boolean) => {
      banked.current = total();
      startedAt.current = run ? Date.now() : null;
      setRunningState(run);
      setElapsed(banked.current);
    },
    [total],
  );
  const reset = useCallback(() => {
    banked.current = 0;
    startedAt.current = null;
    setRunningState(false);
    setElapsed(0);
  }, []);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setElapsed(total()), 250);
    return () => window.clearInterval(timer);
  }, [running, total]);

  return { running, setRunning, elapsed, reset };
}

export function usePoints(scriptId: string, source: string, onSave: (text: string) => void) {
  const [nodes, setNodes] = useState(() => readPoints(source));
  const [place] = useState(() => places.get(scriptId));
  const sections = useMemo(() => sectionPoints(nodes), [nodes]);
  const groups = useMemo(() => sections.flatMap((section) => section.groups), [sections]);
  const [activeId, setActiveId] = useState(
    () => groups[Math.min(place?.index ?? 0, groups.length - 1)]?.lead.id ?? '',
  );
  const [said, setSaid] = useState<ReadonlySet<string>>(
    () => new Set(place?.said.map((index) => nodes[index]?.id ?? '')),
  );
  const [finished, setFinished] = useState(false);
  const { running, setRunning, elapsed, reset } = useTalkClock(place?.elapsed ?? 0);

  // An edit can remove the point being read; the one now in its place takes over.
  const lastIndex = useRef(0);
  const found = groups.findIndex((group) => group.lead.id === activeId);
  const index = found >= 0 ? found : Math.min(lastIndex.current, Math.max(0, groups.length - 1));
  lastIndex.current = index;
  const active: PointGroup | undefined = groups[index];

  /* ---------- Saving ---------- */
  const synced = useRef(source);
  const pending = useRef<{ scriptId: string; nodes: PointNode[]; onSave: (text: string) => void } | null>(null);
  const timer = useRef(0);
  const scriptIdRef = useRef(scriptId);
  scriptIdRef.current = scriptId;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    const queued = pending.current;
    if (!queued) return;
    const text = serializePoints(queued.nodes);
    pending.current = null;
    // An outline emptied to start again is not finished, and an empty one is never stored.
    if (!text || text === synced.current) return;
    synced.current = text;
    const targetSave = queued.scriptId === scriptIdRef.current ? onSaveRef.current : queued.onSave;
    targetSave(text);
  }, []);

  // Closing the window never unmounts, so an edit made just before it is saved from here.
  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [flush]);

  const change = useCallback(
    (next: PointNode[]) => {
      setNodes(next);
      pending.current = { scriptId, nodes: next, onSave: onSaveRef.current };
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush, scriptId],
  );

  useEffect(() => {
    if (source === synced.current || pending.current) return;
    synced.current = source;
    setNodes(readPoints(source));
    setSaid(new Set());
  }, [source]);

  /** Drops what is on screen for what was last saved. False when that is empty too. */
  const revert = useCallback(() => {
    window.clearTimeout(timer.current);
    pending.current = null;
    const saved = readPoints(synced.current);
    if (saved.length) setNodes(saved);
    return saved.length > 0;
  }, []);

  const hasSaved = useCallback(() => readPoints(synced.current).length > 0, []);

  /** Cancels a queued debounced edit before replacing points with a rebuilt source. */
  const discardPending = useCallback(() => {
    window.clearTimeout(timer.current);
    pending.current = null;
    setNodes(readPoints(synced.current));
  }, []);

  const latest = useRef({ index, said, nodes, elapsed });
  latest.current = { index, said, nodes, elapsed };
  useEffect(
    () => () => {
      flush();
      const now = latest.current;
      places.set(scriptId, {
        index: now.index,
        said: now.nodes.flatMap((node, at) => (now.said.has(node.id) ? [at] : [])),
        elapsed: now.elapsed,
      });
    },
    [flush, scriptId],
  );

  /* ---------- Moving through the points ---------- */
  const markSaid = useCallback((ids: readonly string[], value = true) => {
    setSaid((current) => {
      if (ids.every((id) => current.has(id) === value)) return current;
      const next = new Set(current);
      for (const id of ids) {
        if (value) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  const jump = useCallback((id: string) => {
    setActiveId(id);
    setFinished(false);
  }, []);

  /** Starts the clock on the first press; after that, ticks this point off and shows the next. */
  const next = useCallback(() => {
    if (!active || finished) return;
    if (!running) {
      setRunning(true);
      return;
    }
    markSaid([active.lead.id, ...active.detail.map((node) => node.id)]);
    const following = groups[index + 1];
    if (following) setActiveId(following.lead.id);
    else {
      setFinished(true);
      setRunning(false);
    }
  }, [active, finished, groups, index, markSaid, running, setRunning]);

  const back = useCallback(() => {
    const target = finished ? active : groups[index - 1];
    if (!target) return;
    markSaid([target.lead.id, ...target.detail.map((node) => node.id)], false);
    jump(target.lead.id);
  }, [active, finished, groups, index, jump, markSaid]);

  const jumpIdea = useCallback(
    (direction: 1 | -1) => {
      const at = sections.findIndex((section) => section.groups.some((group) => group === active));
      const target = sections[at + direction]?.groups[0];
      if (target) jump(target.lead.id);
    },
    [active, jump, sections],
  );

  const restart = useCallback(() => {
    reset();
    setSaid(new Set());
    if (groups[0]) jump(groups[0].lead.id);
  }, [groups, jump, reset]);

  return {
    nodes,
    change,
    flush,
    revert,
    hasSaved,
    discardPending,
    sections,
    groups,
    index,
    active,
    said,
    markSaid,
    finished,
    running,
    setRunning,
    elapsed,
    next,
    back,
    jump,
    jumpIdea,
    restart,
  };
}

export type Points = ReturnType<typeof usePoints>;
