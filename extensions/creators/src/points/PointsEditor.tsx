import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  KIND_LABEL,
  parsePasted,
  pointNode,
  typedKind,
  type PointKind,
  type PointNode,
} from './outline';
import { KIND_ICON } from './pointKinds';

const KINDS: PointKind[] = ['idea', 'point', 'sub', 'fact', 'own', 'cue'];
const LEVELS: PointKind[] = ['idea', 'point', 'sub'];
const HISTORY_LIMIT = 100;

const PLACEHOLDER: Record<PointKind, string> = {
  idea: 'Idea',
  point: 'Point in a few words',
  sub: 'Sub-point',
  fact: 'Number, name or date to get exactly right',
  own: 'A story, an opinion, a joke',
  cue: 'What to do on screen',
};

/** Undo for the whole outline, since the browser's own only covers the line being typed in. */
function useHistory(nodes: PointNode[], onChange: (nodes: PointNode[]) => void) {
  const past = useRef<PointNode[][]>([]);
  const future = useRef<PointNode[][]>([]);
  const typing = useRef('');
  const commit = (next: PointNode[], typingIn = '') => {
    // Typing in one line is one step.
    if (!typingIn || typing.current !== typingIn)
      past.current = [...past.current, nodes].slice(-HISTORY_LIMIT);
    typing.current = typingIn;
    future.current = [];
    onChange(next);
  };
  const travel = (from: typeof past, to: typeof past) => {
    const target = from.current.pop();
    if (!target) return;
    to.current.push(nodes);
    typing.current = '';
    onChange(target);
  };
  return { commit, undo: () => travel(past, future), redo: () => travel(future, past) };
}

/** The outline as an editable list. Every line is one short text field with a kind. */
export function PointsEditor({
  nodes,
  focusId,
  onChange,
  onDone,
}: {
  nodes: PointNode[];
  /** The line to start on. */
  focusId: string | undefined;
  onChange: (nodes: PointNode[]) => void;
  onDone: () => void;
}) {
  const { commit, undo, redo } = useHistory(nodes, onChange);
  const fields = useRef(new Map<string, HTMLTextAreaElement>());
  const wanted = useRef<{ id: string; caret?: number } | null>(
    (focusId ?? nodes[0]?.id) ? { id: (focusId ?? nodes[0]?.id)! } : null,
  );
  const [current, setCurrent] = useState(focusId ?? nodes[0]?.id ?? '');
  const at = nodes.findIndex((node) => node.id === current);

  useLayoutEffect(() => {
    const target = wanted.current;
    const field = target ? fields.current.get(target.id) : undefined;
    if (!target || !field) return;
    wanted.current = null;
    field.focus({ preventScroll: true });
    const caret = target.caret ?? field.value.length;
    field.setSelectionRange(caret, caret);
    field.scrollIntoView?.({ block: 'nearest' });
  });

  const replace = useCallback(
    (index: number, ...next: PointNode[]) => [
      ...nodes.slice(0, index),
      ...next,
      ...nodes.slice(index + 1),
    ],
    [nodes],
  );

  const setKind = (index: number, kind: PointKind) => {
    const node = nodes[index];
    if (!node || node.kind === kind) return;
    wanted.current = { id: node.id, caret: fields.current.get(node.id)?.selectionStart ?? 0 };
    commit(replace(index, { ...node, kind }));
  };

  const addAfter = (index: number, node: PointNode) => {
    wanted.current = { id: node.id, caret: 0 };
    commit([...nodes.slice(0, index + 1), node, ...nodes.slice(index + 1)]);
  };

  const move = (index: number, by: 1 | -1) => {
    const node = nodes[index];
    if (!node || !nodes[index + by]) return;
    const next = nodes.filter((item) => item !== node);
    next.splice(index + by, 0, node);
    wanted.current = { id: node.id, caret: fields.current.get(node.id)?.selectionStart ?? 0 };
    commit(next);
  };

  const type = (index: number, value: string) => {
    const node = nodes[index]!;
    const typed = /^[-•*]\s/.test(value)
      ? { kind: node.kind === 'idea' ? ('point' as const) : node.kind, text: value.slice(2) }
      : typedKind(value);
    if (typed && !typedKind(node.text)) {
      wanted.current = { id: node.id, caret: typed.text.length };
      commit(replace(index, { ...node, ...typed }));
      return;
    }
    commit(replace(index, { ...node, text: value.replace(/\n/g, ' ') }), node.id);
  };

  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>, index: number) => {
    const node = nodes[index]!;
    const field = event.currentTarget;
    const { selectionStart: start, selectionEnd: end, value } = field;
    const oneLine = field.clientHeight < 40;
    const focusRow = (to: number, caret?: number) => {
      const target = nodes[to] && fields.current.get(nodes[to].id);
      if (!target) return;
      target.focus();
      const spot = Math.min(caret ?? target.value.length, target.value.length);
      target.setSelectionRange(spot, spot);
    };
    const mod = event.metaKey || event.ctrlKey;

    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' || (event.key === 'Enter' && mod)) onDone();
    else if (mod && event.key.toLowerCase() === 'z') {
      if (event.shiftKey) redo();
      else undo();
    } else if (event.key === 'Enter') {
      const level = LEVELS.indexOf(node.kind);
      // Enter on an empty line steps out a level, as in any outliner.
      if (!node.text.trim() && level !== 0)
        setKind(index, level === 2 ? 'point' : level === 1 ? 'idea' : 'sub');
      else {
        const rest = pointNode(node.kind === 'idea' ? 'point' : node.kind, value.slice(end));
        wanted.current = { id: rest.id, caret: 0 };
        commit(replace(index, { ...node, text: value.slice(0, start) }, rest));
      }
    } else if (event.key === 'Tab') {
      const level = Math.max(0, LEVELS.indexOf(node.kind));
      const next = LEVELS[level + (event.shiftKey ? -1 : 1)];
      if (next) setKind(index, next);
    } else if (event.key === 'Backspace' && start === 0 && end === 0 && index > 0) {
      const before = nodes[index - 1]!;
      wanted.current = { id: before.id, caret: before.text.length };
      const joined = [before.text, value]
        .filter(Boolean)
        .join(before.text.endsWith(' ') ? '' : ' ');
      commit([
        ...nodes.slice(0, index - 1),
        { ...before, text: joined },
        ...nodes.slice(index + 1),
      ]);
    } else if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown'))
      move(index, event.key === 'ArrowUp' ? -1 : 1);
    else if (event.key === 'ArrowUp' && !event.shiftKey && (oneLine || start === 0))
      focusRow(index - 1, start);
    else if (event.key === 'ArrowDown' && !event.shiftKey && (oneLine || end === value.length))
      focusRow(index + 1, start);
    else {
      // Everything typed here is text, never a prompter shortcut.
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div className="pt-editor" data-testid="points-editor">
      <div className="pt-kinds" role="toolbar" aria-label="Line type">
        {KINDS.map((kind) => {
          const Icon = KIND_ICON[kind];
          return (
            <button
              key={kind}
              type="button"
              className={`is-${kind}`}
              aria-pressed={nodes[at]?.kind === kind}
              title={KIND_LABEL[kind]}
              onClick={() => {
                if (at >= 0) setKind(at, kind);
                else addAfter(nodes.length - 1, pointNode(kind));
              }}
            >
              <Icon aria-hidden="true" />
              <span>{KIND_LABEL[kind]}</span>
            </button>
          );
        })}
      </div>
      <ul className="pt-rows">
        {nodes.map((node, index) => {
          const Icon = KIND_ICON[node.kind];
          return (
            <li key={node.id} className={`pt-row is-${node.kind}`}>
              <Icon aria-hidden="true" />
              <textarea
                ref={(field) => {
                  if (field) fields.current.set(node.id, field);
                  else fields.current.delete(node.id);
                }}
                rows={1}
                value={node.text}
                aria-label={KIND_LABEL[node.kind]}
                placeholder={PLACEHOLDER[node.kind]}
                spellCheck
                onFocus={() => setCurrent(node.id)}
                onChange={(event) => type(index, event.currentTarget.value)}
                onKeyDown={(event) => onKey(event, index)}
                onPaste={(event) => {
                  const text = event.clipboardData.getData('text/plain');
                  if (!/\n/.test(text.trim())) return;
                  event.preventDefault();
                  const pasted = parsePasted(text, node.kind);
                  const last = pasted[pasted.length - 1];
                  if (!last) return;
                  wanted.current = { id: last.id };
                  commit(replace(index, ...(node.text.trim() ? [node] : []), ...pasted));
                }}
              />
            </li>
          );
        })}
      </ul>
      {nodes.length === 0 ? (
        <button type="button" className="pt-first" onClick={() => addAfter(-1, pointNode('idea'))}>
          Write the first idea
        </button>
      ) : null}
    </div>
  );
}
