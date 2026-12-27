import { useRef, useState } from 'react';
import {
  AppWindow,
  Code2,
  LayoutTemplate,
  MonitorDown,
  Pencil,
  Presentation,
  Save,
  Smartphone,
  Trash2,
  Undo2,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { Cell, Field, Section } from './dockPrimitives';
import { READY_SETUPS, describeLook, sameLook, type DockSetup } from './setups';
import { keyProps, keycap } from './shortcuts';
import type { DockTrayProps } from './dockTrayTypes';

const ICONS: Record<string, LucideIcon> = {
  'code-lesson': Code2,
  'product-demo': Presentation,
  'talking-head': UserRound,
  'vertical-clip': Smartphone,
  'small-screen': MonitorDown,
  plain: AppWindow,
};

/** Setups to put in place with one press, and the ones the creator named. */
export function DockSetups({ setups, linked }: Pick<DockTrayProps, 'setups' | 'linked'>) {
  const [name, setName] = useState('');
  const { own, applying, undo } = setups;
  const now = setups.current();
  const isNow = (setup: DockSetup) => now !== null && sameLook(now, setup.look);
  const blocked = !linked || !now || applying;
  return (
    <>
      <Section title="Setups" cols={3} narrow={2} wide>
        {READY_SETUPS.map((setup, index) => (
          <Cell
            key={setup.id}
            shortcut={`shift+${index + 1}`}
            icon={ICONS[setup.id]}
            active={isNow(setup)}
            disabled={blocked}
            title={`${setup.name}: ${describeLook(setup.look)}`}
            onClick={() => void setups.apply(setup)}
          >
            {setup.name}
          </Cell>
        ))}
      </Section>
      {own.length ? (
        <div className="dock-list is-wide" role="group" aria-label="Your setups">
          {own.map((setup, index) => (
            <SetupRow
              key={setup.id}
              setup={setup}
              shortcut={index < 3 ? `shift+${READY_SETUPS.length + index + 1}` : undefined}
              current={isNow(setup)}
              disabled={blocked}
              onApply={() => void setups.apply(setup)}
              onRename={(next) => setups.rename(setup.id, next)}
              onRemove={() => setups.remove(setup.id)}
            />
          ))}
        </div>
      ) : null}
      <form
        className="dock-form is-wide"
        onSubmit={(event) => {
          event.preventDefault();
          if (setups.save(name)) setName('');
        }}
      >
        <Section title="Save how it is now" cols={3} narrow={1}>
          <Field
            shortcut="n"
            label="Name, like Weekly lesson"
            value={name}
            maxLength={40}
            span={2}
            onChange={setName}
          />
          <Cell
            shortcut="s"
            type="submit"
            icon={Save}
            disabled={!now || !name.trim()}
            title="Keep the dock position, page size, guide, camera, captions, pointer and count-in under this name"
          >
            Save setup
          </Cell>
        </Section>
      </form>
      {undo ? (
        <Section title="Changed your mind?" cols={1} narrow={1} wide>
          <Cell shortcut="z" icon={Undo2} disabled={applying} onClick={setups.runUndo}>
            {undo.label}
          </Cell>
        </Section>
      ) : null}
      {linked ? null : (
        <p className="dock-note is-wide" role="status">
          Open the web page you will record, then pick a setup.
        </p>
      )}
    </>
  );
}

function SetupRow({
  setup,
  shortcut,
  current,
  disabled,
  onApply,
  onRename,
  onRemove,
}: {
  setup: DockSetup;
  shortcut: string | undefined;
  current: boolean;
  disabled: boolean;
  onApply: () => void;
  onRename: (name: string) => void;
  onRemove: () => void;
}) {
  const [name, setName] = useState<string | null>(null);
  const about = describeLook(setup.look);
  // Taking the field away can blur it, and that must not save a name Esc gave up.
  const typing = useRef(false);
  const start = () => {
    typing.current = true;
    setName(setup.name);
  };
  const finish = (keep: boolean) => {
    if (!typing.current) return;
    typing.current = false;
    if (keep && name !== null) onRename(name);
    setName(null);
  };
  return (
    <div className={`dock-row is-setup ${current ? 'is-current' : ''}`} title={about}>
      {name === null ? (
        <>
          <button
            type="button"
            className="dock-row-go"
            aria-pressed={current}
            aria-label={`Use ${setup.name}: ${about}`}
            title={`Use ${setup.name}${shortcut ? ` (${keycap(shortcut)})` : ''}`}
            disabled={disabled}
            onClick={onApply}
            {...(shortcut ? keyProps(shortcut) : {})}
          >
            <LayoutTemplate size={12} aria-hidden="true" />
            <b>{setup.name}</b>
          </button>
          <span className="dock-row-text">
            <i>{about}</i>
          </span>
        </>
      ) : (
        <input
          className="dock-row-input"
          aria-label={`New name for ${setup.name}`}
          value={name}
          maxLength={40}
          autoFocus
          onChange={(event) => setName(event.target.value)}
          onBlur={() => finish(true)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            finish(event.key === 'Enter');
          }}
        />
      )}
      <button
        type="button"
        className="dock-mini"
        aria-label={`Rename ${setup.name}`}
        title="Rename"
        onClick={start}
      >
        <Pencil size={12} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="dock-mini"
        aria-label={`Delete ${setup.name}`}
        title="Delete"
        onClick={onRemove}
      >
        <Trash2 size={12} aria-hidden="true" />
      </button>
    </div>
  );
}
