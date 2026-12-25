import { useCallback, useEffect, useState } from 'react';
import { Check, CircleAlert, Info, RefreshCw } from 'lucide-react';
import { Cell, Section, hasAnnotations } from './dockPrimitives';
import { clockLabel, type PageCheck } from './deskTypes';
import { keyProps } from './shortcuts';
import type { DockTrayProps } from './dockTrayTypes';

/** Fixes take the home row, top to bottom. */
// Each line keeps its own key, so a key never changes meaning when another line clears.
const FIX_KEY: Record<string, string> = {
  zoom: 'a',
  size: 's',
  clean: 'd',
  marks: 'f',
  mic: 'g',
  prompter: 'h',
  sound: 'j',
  clock: 'k',
};

type Level = 'ok' | 'warn' | 'info';

interface CheckLine {
  id: string;
  level: Level;
  text: string;
  fix?: { label: string; run: () => void };
}

interface Battery {
  level: number;
  charging: boolean;
}

const ICONS = { ok: Check, warn: CircleAlert, info: Info } as const;

async function readBattery(): Promise<Battery | null> {
  try {
    const source = navigator as Navigator & { getBattery?: () => Promise<Battery> };
    const battery = await source.getBattery?.();
    return battery ? { level: battery.level, charging: battery.charging } : null;
  } catch {
    return null;
  }
}

/** What a pre-flight check says, from facts the dock already has. */
export function checkLines({
  page,
  battery,
  props,
}: {
  page: PageCheck | null;
  battery: Battery | null;
  props: Pick<
    DockTrayProps,
    | 'linked'
    | 'cleanWindow'
    | 'snapshot'
    | 'mic'
    | 'prompterShown'
    | 'desk'
    | 'send'
    | 'arrange'
    | 'openPrompter'
  >;
}): CheckLine[] {
  const { linked, cleanWindow, snapshot, mic, prompterShown, desk, send, arrange } = props;
  if (!linked || !page?.linked)
    return [{ id: 'page', level: 'warn', text: 'No page to record. Open a web page first.' }];
  const lines: CheckLine[] = [{ id: 'page', level: 'ok', text: 'A page is linked.' }];
  const zoom = Math.round((page.zoom ?? 1) * 100);
  lines.push(
    zoom === 100
      ? { id: 'zoom', level: 'ok', text: 'Page text is at 100%.' }
      : {
          id: 'zoom',
          level: 'warn',
          text: `Page text is at ${zoom}%. Viewers see it that size.`,
          fix: { label: 'Set 100%', run: () => void desk.setKit('zoom', 1) },
        },
  );
  const view = page.viewport;
  if (view) {
    const wide = Math.abs(view.width / view.height - 16 / 9) < 0.03;
    lines.push(
      wide
        ? { id: 'size', level: 'ok', text: `The picture is ${view.width}×${view.height}, 16:9.` }
        : {
            id: 'size',
            level: 'warn',
            text: `The picture is ${view.width}×${view.height}, which is not 16:9.`,
            fix: { label: 'Arrange', run: () => void arrange() },
          },
    );
  }
  lines.push(
    cleanWindow || page.fullscreen
      ? { id: 'clean', level: 'ok', text: 'Tabs and the address bar are hidden.' }
      : {
          id: 'clean',
          level: 'info',
          text: 'Tabs and the address bar are in the picture unless you record the tab only.',
          fix: { label: 'Arrange', run: () => void arrange() },
        },
  );
  if (hasAnnotations(snapshot))
    lines.push({
      id: 'marks',
      level: 'warn',
      text: 'Marks from earlier are still on the page.',
      fix: { label: 'Clear', run: () => send({ type: 'clear' }) },
    });
  lines.push(
    mic.active
      ? mic.muted
        ? {
            id: 'mic',
            level: 'warn',
            text: 'The mic meter is muted.',
            fix: { label: 'Unmute', run: mic.toggleMute },
          }
        : { id: 'mic', level: 'ok', text: `The mic meter hears you (${mic.level}%).` }
      : {
          id: 'mic',
          level: 'info',
          text: 'The mic meter is off, so your level is unchecked.',
          fix: { label: 'Check mic', run: () => void mic.startMic() },
        },
  );
  lines.push(
    prompterShown
      ? { id: 'prompter', level: 'ok', text: 'The prompter is open.' }
      : {
          id: 'prompter',
          level: 'info',
          text: 'The prompter is closed.',
          fix: { label: 'Open', run: props.openPrompter },
        },
  );
  if (page.muted) lines.push({ id: 'sound', level: 'info', text: 'The page’s sound is muted.' });
  else if (page.audible)
    lines.push({
      id: 'sound',
      level: 'warn',
      text: 'The page is playing sound.',
      fix: { label: 'Mute page', run: () => void desk.setKit('muted', true) },
    });
  if (desk.elapsed > 0 && !desk.session?.running)
    lines.push({
      id: 'clock',
      level: 'warn',
      text: `The take clock is paused at ${clockLabel(desk.elapsed)}, not 0:00.`,
      // Nothing is thrown away from here: the session goes to History and a new one starts.
      fix: { label: 'Save & start new', run: () => void desk.finish() },
    });
  else if (!desk.session?.running)
    lines.push({ id: 'clock', level: 'ok', text: 'The take clock is at 0:00.' });
  if (battery && !battery.charging && battery.level < 0.25)
    lines.push({
      id: 'battery',
      level: 'warn',
      text: `Battery at ${Math.round(battery.level * 100)}% and not charging.`,
    });
  return lines;
}

/** Pre-flight: the things that ruin a take when nobody looked. */
export function DockCheckTab(props: DockTrayProps) {
  const { desk } = props;
  const [page, setPage] = useState<PageCheck | null>(null);
  const [battery, setBattery] = useState<Battery | null>(null);
  const [checked, setChecked] = useState(false);
  const check = desk.check;
  const run = useCallback(async () => {
    const [nextPage, nextBattery] = await Promise.all([check(), readBattery()]);
    setPage(nextPage);
    setBattery(nextBattery);
    setChecked(true);
  }, [check]);
  // Facts about the page change when a fix is applied; the kit and the session say so.
  const zoom = desk.kit?.zoom;
  const muted = desk.kit?.muted;
  useEffect(() => {
    void run();
  }, [run, zoom, muted, props.cleanWindow, props.linked]);

  const lines = checked ? checkLines({ page, battery, props }) : [];
  const problems = lines.filter((line) => line.level === 'warn').length;
  return (
    <>
      <Section title="Before you record" cols={2} wide>
        <p className={`dock-readout ${problems ? 'is-warn' : ''}`} role="status">
          {!checked
            ? 'Checking…'
            : problems
              ? `${problems} thing${problems === 1 ? '' : 's'} to look at`
              : 'Ready to record'}
        </p>
        <Cell shortcut="r" icon={RefreshCw} onClick={() => void run()}>
          Check again
        </Cell>
      </Section>
      <ul className="dock-checks is-wide" aria-label="Pre-flight check">
        {lines.map((line) => {
          const Icon = ICONS[line.level];
          return (
            <li key={line.id} data-level={line.level}>
              <Icon size={13} aria-hidden="true" />
              <span>{line.text}</span>
              {line.fix ? (
                <button
                  type="button"
                  className="dock-link"
                  onClick={() => {
                    line.fix?.run();
                    window.setTimeout(() => void run(), 500);
                  }}
                  {...(FIX_KEY[line.id] ? keyProps(FIX_KEY[line.id]!) : {})}
                >
                  {line.fix.label}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}
