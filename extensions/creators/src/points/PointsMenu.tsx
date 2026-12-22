import { Minus, Plus } from 'lucide-react';
import type { TeleprompterSettings } from '../teleprompter/types';

const MAX_MINUTES = 180;

function Stepper({
  label,
  value,
  onStep,
}: {
  label: string;
  value: string;
  onStep: (by: 1 | -1) => void;
}) {
  return (
    <div className="pt-stepper" role="group" aria-label={label}>
      <span>{label}</span>
      <button type="button" aria-label={`${label}: less`} onClick={() => onStep(-1)}>
        <Minus aria-hidden="true" />
      </button>
      <output>{value}</output>
      <button type="button" aria-label={`${label}: more`} onClick={() => onStep(1)}>
        <Plus aria-hidden="true" />
      </button>
    </div>
  );
}

export interface PointsMenuItem {
  label: string;
  keycap?: string;
  active?: boolean;
  disabled?: boolean;
  title?: string;
  /** Its button leaves the bar in a tiny window, so only then is it listed here. */
  tiny?: boolean;
  run: () => void;
}

/** Everything that is set once and left alone, in one compact grid with its shortcuts. */
export function PointsMenu({
  id,
  settings,
  items,
  onUpdateSetting,
  onText,
}: {
  id: string;
  settings: TeleprompterSettings;
  items: PointsMenuItem[];
  onUpdateSetting: <K extends keyof TeleprompterSettings>(
    key: K,
    value: TeleprompterSettings[K],
  ) => void;
  onText: (by: 1 | -1) => void;
}) {
  const minutes = settings.pointsMinutes ?? 0;
  return (
    <div id={id} className="pt-menu" role="region" aria-label="Points options">
      <Stepper label="Text" value={String(settings.fontSize)} onStep={onText} />
      <Stepper
        label="Length"
        value={minutes ? `${minutes} min` : 'Off'}
        onStep={(by) =>
          onUpdateSetting('pointsMinutes', Math.min(MAX_MINUTES, Math.max(0, minutes + by)))
        }
      />
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          disabled={item.disabled}
          title={item.title}
          className={item.tiny ? 'pt-tiny-only' : undefined}
          {...(item.active === undefined ? {} : { 'aria-pressed': item.active })}
          onClick={item.run}
        >
          {item.label}
          {item.keycap ? <kbd>{item.keycap}</kbd> : null}
        </button>
      ))}
    </div>
  );
}
