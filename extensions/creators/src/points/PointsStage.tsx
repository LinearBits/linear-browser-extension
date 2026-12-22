import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react';
import { Check } from 'lucide-react';
import { clock } from '../teleprompter/teleprompterModalHelpers';
import { pointNode, typedKind, type PointGroup, type PointNode } from './outline';
import { Figures, KIND_ICON } from './pointKinds';
import type { Points } from './usePoints';

/** How far a long point may shrink to fit the window. */
const FITS = [1, 0.92, 0.84, 0.76, 0.7, 0.64, 0.58];

/** What the creator sees while talking: this point in full, the ones after it as headlines. */
export function PointsStage({
  points,
  style,
  size,
  adding,
  onAdd,
  onEditPoint,
}: {
  points: Points;
  style: CSSProperties;
  /** The creator's text size, which decides whether a point fits. */
  size: number;
  adding: boolean;
  /** The new line to put under this point, or null when the creator changed their mind. */
  onAdd: (node: PointNode | null) => void;
  onEditPoint: (id: string) => void;
}) {
  const { sections, active, said, finished, jump, markSaid } = points;
  const scroller = useRef<HTMLDivElement>(null);
  const activeId = finished ? 'end' : active?.lead.id;
  const detailCount = (active?.detail.length ?? 0) + Number(adding);

  // The point being said stays at the top, nearest the camera, and shrinks a little rather than
  // run off the bottom of a short window.
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const settle = () => {
      const node = box.querySelector<HTMLElement>('[aria-current="step"]');
      if (!node) return;
      const heading = node.closest('.pt-section')?.querySelector<HTMLElement>('.pt-idea');
      const top = heading?.offsetHeight ?? 0;
      for (const fit of FITS) {
        node.style.setProperty('--fit', String(fit));
        if (node.offsetHeight <= box.clientHeight - top) break;
      }
      box.scrollTop = Math.max(0, node.offsetTop - top);
    };
    settle();
    const observer = new ResizeObserver(settle);
    observer.observe(box);
    return () => observer.disconnect();
  }, [activeId, detailCount, size]);

  return (
    <div ref={scroller} className="pt-stage" style={style} data-testid="points-stage">
      {sections.map((section, at) => {
        const [first] = section.groups;
        const isHere = section.groups.some((group) => group === active);
        // An idea with its own stop is the big line while it is being said, a heading otherwise.
        const ideaIsLead = first?.lead === section.idea;
        const ideaShown = ideaIsLead && first === active && !finished;
        const steps = ideaIsLead && !ideaShown ? section.groups.slice(1) : section.groups;
        return (
          <section
            key={section.idea?.id ?? 'intro'}
            className={`pt-section ${isHere ? 'is-here' : ''}`}
          >
            {section.idea && !ideaShown ? (
              <h2 className="pt-idea">
                <button
                  type="button"
                  title="Go to this idea"
                  onClick={() => {
                    if (first) jump(first.lead.id);
                  }}
                >
                  <span>{at + 1}</span>
                  {section.idea.text}
                </button>
              </h2>
            ) : null}
            <ol>
              {steps.map((group) => {
                const isActive = group === active && !finished;
                return (
                  <li
                    key={group.lead.id}
                    className={`pt-group is-${group.lead.kind} ${isActive ? 'is-active' : ''} ${
                      said.has(group.lead.id) ? 'is-said' : ''
                    }`}
                    {...(isActive ? { 'aria-current': 'step' as const } : {})}
                  >
                    <button
                      type="button"
                      className="pt-lead"
                      title={isActive ? 'Double-click to edit' : 'Go to this point'}
                      onClick={() => {
                        if (!isActive) jump(group.lead.id);
                      }}
                      onDoubleClick={() => onEditPoint(group.lead.id)}
                    >
                      {said.has(group.lead.id) && !isActive ? (
                        <Check className="pt-tick" aria-label="Said" />
                      ) : null}
                      <Figures text={group.lead.text} />
                    </button>
                    {isActive ? (
                      <Detail
                        group={group}
                        said={said}
                        onToggle={markSaid}
                        adding={adding}
                        onAdd={onAdd}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
      {finished ? <Finish points={points} /> : null}
    </div>
  );
}

function Detail({
  group,
  said,
  onToggle,
  adding,
  onAdd,
}: {
  group: PointGroup;
  said: ReadonlySet<string>;
  onToggle: (ids: string[], value: boolean) => void;
  adding: boolean;
  onAdd: (node: PointNode | null) => void;
}) {
  const facts = group.detail.filter((node) => node.kind === 'fact');
  const rest = group.detail.filter((node) => node.kind !== 'fact');
  const item = (node: PointNode) => {
    const Icon = KIND_ICON[node.kind];
    const done = said.has(node.id);
    return (
      <li key={node.id} className={`pt-item is-${node.kind} ${done ? 'is-said' : ''}`}>
        <button
          type="button"
          aria-pressed={done}
          title={done ? 'Said. Click to bring it back' : 'Click when you have said it'}
          onClick={() => onToggle([node.id], !done)}
        >
          {node.kind === 'fact' ? null : <Icon aria-hidden="true" />}
          <span>
            <Figures text={node.text} />
          </span>
        </button>
      </li>
    );
  };
  return (
    <div className="pt-detail">
      {rest.length || adding ? (
        <ul className="pt-subs">
          {rest.map(item)}
          {adding ? (
            <li className="pt-item is-own">
              <QuickAdd onAdd={onAdd} />
            </li>
          ) : null}
        </ul>
      ) : null}
      {facts.length ? (
        <ul className="pt-facts" aria-label="Facts">
          {facts.map(item)}
        </ul>
      ) : null}
    </div>
  );
}

/** Adds a line under the current point without leaving the stage. */
function QuickAdd({ onAdd }: { onAdd: (node: PointNode | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  // Removing the field blurs it, which must not add the line twice.
  const sent = useRef(false);
  const typedText = useRef('');
  const Icon = KIND_ICON.own;
  useEffect(() => input.current?.focus(), []);
  const submit = (raw: string) => {
    if (sent.current) return;
    sent.current = true;
    const text = raw.trim();
    if (!text) return onAdd(null);
    const typed = typedKind(text);
    if (typed && typed.kind !== 'idea') return onAdd(pointNode(typed.kind, typed.text));
    if (/^[-•*]\s+/.test(text)) return onAdd(pointNode('sub', text.replace(/^[-•*]\s+/, '')));
    onAdd(pointNode('own', text));
  };
  // Moving on takes the field away without a blur; what was typed still belongs to this point.
  const leave = useRef(() => {});
  leave.current = () => {
    if (typedText.current.trim()) submit(typedText.current);
  };
  useLayoutEffect(() => () => leave.current(), []);
  return (
    <label className="pt-add">
      <Icon aria-hidden="true" />
      <input
        ref={input}
        aria-label="Add your take"
        placeholder="Your take. Start with = for a fact or - for a sub-point"
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          submit(event.key === 'Enter' ? event.currentTarget.value : '');
        }}
        onChange={(event) => {
          typedText.current = event.currentTarget.value;
        }}
        onBlur={(event) => submit(event.currentTarget.value)}
      />
    </label>
  );
}

/** The end of the outline: what was missed is worth more here than a congratulation. */
function Finish({ points }: { points: Points }) {
  const { groups, said, elapsed, jump } = points;
  const missed = groups.flatMap((group) =>
    [group.lead, ...group.detail]
      .filter((node) => node.kind !== 'cue' && !said.has(node.id))
      .map((node) => ({ node, lead: group.lead.id })),
  );
  return (
    <div className="pt-finish" aria-current="step" role="status">
      <strong>{missed.length ? `Not said yet: ${missed.length}` : 'Every point said'}</strong>
      <span>{clock(elapsed)}</span>
      {missed.length ? (
        <ul>
          {missed.map(({ node, lead }) => (
            <li key={node.id}>
              <button type="button" onClick={() => jump(lead)}>
                {node.text}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
