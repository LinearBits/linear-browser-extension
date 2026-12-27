import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { DOCK_EDGES, MENU_TITLES, TOOLS, type MenuId } from './catalog';
import { DOCK_KEYS, MENU_KEYS, PAGE_MENUS, keycap } from './shortcuts';
import { READY_SETUPS, describeLook } from './setups';
import type { DockTrayProps } from './dockTrayTypes';

export interface PaletteCommand {
  id: string;
  label: string;
  group: 'Take' | 'Studio' | 'Page' | 'Tool' | 'Menu' | 'Window';
  keys?: string;
  /** Other words people look for it by. */
  words?: string;
  disabled?: boolean;
  /** Opens another menu, so the palette must not close it again. */
  opens?: boolean;
  run: () => void;
}

const SHOWN = 9;

/** Every command the dock has, best first: this order is what an empty search shows. */
export function paletteCommands(props: DockTrayProps): PaletteCommand[] {
  const { desk, action, send, linked, toggleMenu, pickAndClose, mic } = props;
  const kit = desk.kit;
  const session = desk.session;
  const page = !linked;
  // Read at the moment of copying: what the dock last showed may be older than the take.
  const copy = async (part: 'notes' | 'chapters' | 'links' | 'steps', what: string) => {
    const source = (await action('session:read')).exports as
      | { notes: string; links: string; steps: string; chapters: { text: string } }
      | undefined;
    if (!source) return;
    await desk.copy(part === 'chapters' ? source.chapters.text : source[part], what);
  };
  const take: PaletteCommand[] = [
    {
      id: 'clock',
      label: session?.running ? 'Pause the take clock' : 'Start the take clock',
      group: 'Take',
      keys: DOCK_KEYS.clock,
      words: 'record timer rec resume stop',
      run: () => void desk.toggleClock(),
    },
    {
      id: 'chapter',
      label: 'Mark a chapter here',
      group: 'Take',
      keys: DOCK_KEYS.chapter,
      words: 'timestamp youtube section',
      run: () => void desk.markChapter(),
    },
    {
      id: 'copy-notes',
      label: 'Copy the video description',
      group: 'Take',
      words: 'show notes youtube publish chapters links',
      run: () => void copy('notes', 'the description'),
    },
    {
      id: 'copy-chapters',
      label: 'Copy YouTube chapters',
      group: 'Take',
      words: 'timestamps',
      run: () => void copy('chapters', 'the chapters'),
    },
    {
      id: 'copy-links',
      label: 'Copy links to the pages shown',
      group: 'Take',
      words: 'history visits urls sources',
      run: () => void copy('links', 'the links'),
    },
    {
      id: 'copy-steps',
      label: 'Copy the step guide',
      group: 'Take',
      words: 'tutorial how to instructions',
      run: () => void copy('steps', 'the steps'),
    },
    {
      id: 'run-next',
      label: 'Run sheet: next page',
      group: 'Take',
      keys: DOCK_KEYS.runNext,
      words: 'open go forward',
      disabled: page || !session?.run.total,
      run: () => void desk.runGo('next'),
    },
    {
      id: 'run-prev',
      label: 'Run sheet: previous page',
      group: 'Take',
      keys: DOCK_KEYS.runPrev,
      words: 'back',
      disabled: page || !session?.run.total,
      run: () => void desk.runGo('prev'),
    },
    {
      id: 'run-add',
      label: 'Run sheet: add this page',
      group: 'Take',
      words: 'plan queue',
      disabled: page,
      run: () => void action('run:add-current'),
    },
    {
      id: 'retake',
      label: 'Flag a retake',
      group: 'Take',
      keys: DOCK_KEYS.retake,
      words: 'mistake redo marker',
      run: () => props.addRetake('retake'),
    },
    {
      id: 'good',
      label: 'Mark a good take',
      group: 'Take',
      keys: DOCK_KEYS.good,
      words: 'keep marker star',
      run: () => props.addRetake('good'),
    },
    {
      id: 'finish',
      label: 'Finish and save this session',
      group: 'Take',
      words: 'history done end',
      run: () => void desk.finish(),
    },
  ];
  const set = (part: Parameters<typeof desk.setKit>[0], value: unknown) => () =>
    void desk.setKit(part, value);
  const studio: PaletteCommand[] = kit
    ? [
        {
          id: 'camera',
          label: kit.camera.on ? 'Hide the camera bubble' : 'Show the camera bubble',
          group: 'Studio',
          words: 'webcam face cam picture in picture',
          disabled: page,
          run: set('camera', { on: !kit.camera.on }),
        },
        {
          id: 'captions',
          label: kit.captions.on ? 'Stop live captions' : 'Show live captions',
          group: 'Studio',
          words: 'subtitles speech text',
          disabled: page,
          run: set('captions', { on: !kit.captions.on }),
        },
        {
          id: 'card-title',
          label: 'Show the title card',
          group: 'Studio',
          words: 'intro opening slide',
          disabled: page,
          run: () => void action('kit:card', { which: 'title' }),
        },
        {
          id: 'card-chapter',
          label: 'Show the chapter card',
          group: 'Studio',
          words: 'section slide',
          disabled: page,
          run: () => void action('kit:card', { which: 'chapter' }),
        },
        {
          id: 'card-end',
          label: 'Show the end card',
          group: 'Studio',
          words: 'outro thanks closing',
          disabled: page,
          run: () => void action('kit:card', { which: 'end' }),
        },
        {
          id: 'card-hide',
          label: 'Hide the card',
          group: 'Studio',
          disabled: page,
          run: () => void action('kit:card', { which: 'hide' }),
        },
        ...(
          [
            ['subscribe', 'Pop up: Subscribe', 'bell call to action cta'],
            ['like', 'Pop up: Like this video', 'thumbs call to action cta'],
            ['link', 'Pop up: Link in the description', 'below call to action cta'],
          ] as const
        ).map(([kind, label, words]): PaletteCommand => ({
          id: `pop-${kind}`,
          label,
          group: 'Studio',
          words,
          disabled: page,
          run: () => void action('kit:pop', { kind }),
        })),
        {
          id: 'confetti',
          label: 'Confetti',
          group: 'Studio',
          words: 'celebrate party reaction',
          disabled: page,
          run: () => void action('kit:react', { emoji: 'confetti' }),
        },
        {
          id: 'tidy',
          label: kit.tidy.on ? 'Stop tidying the page' : 'Tidy the page',
          group: 'Studio',
          words: 'cookie banner chat widget scrollbar clean hide',
          disabled: page,
          run: set('tidy', { on: !kit.tidy.on }),
        },
        {
          id: 'click-zoom',
          label: kit.clickZoom.on ? 'Stop zooming on click' : 'Zoom on every click',
          group: 'Studio',
          words: 'auto zoom follow cursor',
          disabled: page,
          run: set('clickZoom', { on: !kit.clickZoom.on }),
        },
        {
          id: 'pointer-big',
          label: kit.pointer.size === 1 ? 'Make the pointer bigger' : 'Pointer back to normal size',
          group: 'Studio',
          words: 'cursor large mouse',
          disabled: page,
          run: set('pointer', { size: kit.pointer.size === 1 ? 2 : 1 }),
        },
        {
          id: 'pointer-hide',
          label: kit.pointer.hideWhenStill
            ? 'Keep the pointer visible'
            : 'Hide the pointer when still',
          group: 'Studio',
          words: 'cursor mouse idle',
          disabled: page,
          run: set('pointer', { hideWhenStill: !kit.pointer.hideWhenStill }),
        },
        {
          id: 'progress',
          label: kit.progress.on ? 'Hide the progress bar' : 'Show the progress bar',
          group: 'Studio',
          words: 'timeline length',
          disabled: page,
          run: set('progress', { on: !kit.progress.on }),
        },
        {
          id: 'steps',
          label: kit.steps.on ? 'Stop noting my steps' : 'Note my steps as a guide',
          group: 'Studio',
          words: 'tutorial how to record clicks scribe',
          disabled: page,
          run: set('steps', { on: !kit.steps.on }),
        },
        {
          id: 'type',
          label: kit.typing ? 'Stop the typewriter' : 'Type my saved text',
          group: 'Studio',
          words: 'typewriter auto type code snippet',
          disabled: page,
          run: () => void action(kit.typing ? 'kit:type-stop' : 'kit:type'),
        },
        {
          id: 'mute',
          label: kit.muted ? 'Unmute the page' : 'Mute the page’s sound',
          group: 'Studio',
          words: 'audio silence volume',
          disabled: page,
          run: set('muted', !kit.muted),
        },
        {
          id: 'text-size',
          label: kit.zoom === 1 ? 'Make the page text bigger' : 'Page text back to 100%',
          group: 'Studio',
          words: 'zoom font larger readable',
          disabled: page,
          run: set('zoom', kit.zoom === 1 ? 1.25 : 1),
        },
      ]
    : [];
  const pageCommands: PaletteCommand[] = (
    [
      ['undo', 'Undo', DOCK_KEYS.undo, () => send({ type: 'undo' })],
      ['redo', 'Redo', DOCK_KEYS.redo, () => send({ type: 'redo' })],
      ['clear', 'Clear annotations', DOCK_KEYS.clear, () => send({ type: 'clear' })],
      ['reset', 'Clear everything on the page', DOCK_KEYS.reset, () => void props.resetAll()],
      ['zoom-reset', 'Reset zoom', '0', () => send({ type: 'reset-zoom' })],
      [
        'snapshot',
        'Save a snapshot PNG',
        DOCK_KEYS.snapshot,
        () => send({ type: 'request-snapshot' }),
      ],
    ] as const
  ).map(([id, label, keys, run]) => ({ id, label, group: 'Page', keys, disabled: page, run }));
  const tools: PaletteCommand[] = Object.values(TOOLS).map((tool) => ({
    id: `tool-${tool.id}`,
    label: tool.label,
    group: 'Tool',
    keys: tool.key.toLowerCase(),
    words: tool.hint,
    disabled: page,
    // Picking a tool closes the menu itself.
    opens: true,
    run: () => pickAndClose(tool.id),
  }));
  const menus: PaletteCommand[] = (Object.keys(MENU_TITLES) as MenuId[])
    .filter((id) => id !== 'palette')
    .map((id) => ({
      id: `menu-${id}`,
      label: `Open ${MENU_TITLES[id]}`,
      group: 'Menu',
      keys: MENU_KEYS[id],
      opens: true,
      disabled: PAGE_MENUS.has(id) && page,
      run: () => toggleMenu(id),
    }));
  const windows: PaletteCommand[] = [
    {
      id: 'prompter',
      label: props.prompterShown ? 'Close the prompter' : 'Open the prompter',
      group: 'Window',
      keys: DOCK_KEYS.prompter,
      words: 'teleprompter script',
      run: props.prompterShown ? props.closePrompter : props.openPrompter,
    },
    {
      id: 'arrange',
      label: 'Arrange windows for recording',
      group: 'Window',
      keys: DOCK_KEYS.arrange,
      words: 'layout size 1080p 720p',
      disabled: page,
      run: () => void props.arrange(),
    },
    {
      id: 'show-page',
      label: 'Show the page being recorded',
      group: 'Window',
      keys: DOCK_KEYS.page,
      disabled: page,
      run: () => void action('focus-target'),
    },
    {
      id: 'mic',
      label: mic.active ? 'Stop the mic meter' : 'Start the mic meter',
      group: 'Window',
      keys: DOCK_KEYS.mic,
      words: 'microphone level audio',
      run: () => (mic.active ? mic.stopMic() : void mic.startMic()),
    },
    ...[...props.setups.own, ...READY_SETUPS].map((setup): PaletteCommand => ({
      id: `setup-${setup.id}`,
      label: `Use setup: ${setup.name}`,
      group: 'Window',
      words: `layout preset ${describeLook(setup.look)}`,
      disabled: page,
      run: () => void props.setups.apply(setup),
    })),
    ...DOCK_EDGES.map(([edge, label, keys]): PaletteCommand => ({
      id: `edge-${edge}`,
      label: `Dock on the ${label.toLowerCase()}`,
      group: 'Window',
      keys,
      words: 'move position edge',
      run: () => props.handleSnapEdge(edge),
    })),
    {
      id: 'settings',
      label: 'Open settings',
      group: 'Window',
      keys: DOCK_KEYS.settings,
      words: 'options preferences',
      run: () => void action('open-options'),
    },
  ];
  return [
    ...take.slice(0, 3),
    ...studio.slice(0, 3),
    ...take.slice(3),
    ...studio.slice(3),
    ...pageCommands,
    ...tools,
    ...menus,
    ...windows,
  ];
}

/** Every word typed must appear somewhere in the command; names that start with it come first. */
export function searchCommands(commands: PaletteCommand[], query: string): PaletteCommand[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return commands;
  const scored: Array<[number, number, PaletteCommand]> = [];
  commands.forEach((command, index) => {
    const label = command.label.toLowerCase();
    const all = `${label} ${command.group.toLowerCase()} ${command.words ?? ''}`.toLowerCase();
    if (!words.every((word) => all.includes(word))) return;
    const first = words[0] ?? '';
    const score = label.startsWith(first)
      ? 0
      : label.split(/[\s:]+/).some((part) => part.startsWith(first))
        ? 1
        : label.includes(first)
          ? 2
          : 3;
    scored.push([score, index, command]);
  });
  return scored.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, , command]) => command);
}

/** Search every command by name. Enter runs the first one. */
export function DockPalette(props: DockTrayProps) {
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const commands = paletteCommands(props);
  const found = useMemo(
    () => searchCommands(commands, query).filter((command) => !command.disabled),
    // The command list is rebuilt every render; what matters is what it can do now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      query,
      commands
        .map((command) => `${command.id}:${command.label}:${command.disabled ? 0 : 1}`)
        .join('|'),
    ],
  );
  const shown = found.slice(0, SHOWN);
  const index = Math.min(picked, Math.max(0, shown.length - 1));
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);

  const run = (picked: PaletteCommand | undefined) => {
    // The list on screen is kept between renders, so the command is taken from this one.
    const command = commands.find((item) => item.id === picked?.id);
    if (!command || command.disabled) return;
    command.run();
    if (!command.opens) props.toggleMenu('palette');
  };

  return (
    <div className="dock-palette is-wide">
      <label className="dock-palette-field">
        <Search size={14} aria-hidden="true" />
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label="Search every command"
          aria-expanded="true"
          aria-controls="dock-palette-list"
          aria-activedescendant={shown[index] ? `dock-palette-${shown[index].id}` : undefined}
          placeholder="Search every command…"
          value={query}
          maxLength={60}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => {
            setQuery(event.target.value);
            setPicked(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const step = event.key === 'ArrowDown' ? 1 : -1;
              setPicked((index + step + shown.length) % Math.max(1, shown.length));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              run(shown[index]);
            } else if (event.key === 'Escape') {
              props.toggleMenu('palette');
            }
          }}
        />
      </label>
      <ul id="dock-palette-list" className="dock-palette-list" role="listbox" aria-label="Commands">
        {shown.map((command, position) => (
          <li
            key={command.id}
            id={`dock-palette-${command.id}`}
            role="option"
            aria-selected={position === index}
            className={position === index ? 'is-picked' : ''}
            onMouseMove={() => setPicked(position)}
            onClick={() => run(command)}
          >
            <span>{command.label}</span>
            <i>{command.group}</i>
            {command.keys ? <kbd className="dock-kbd">{keycap(command.keys)}</kbd> : null}
          </li>
        ))}
        {shown.length === 0 ? (
          <li className="is-empty" role="presentation">
            Nothing matches “{query}”.
          </li>
        ) : null}
      </ul>
      <p className="dock-note" aria-live="polite">
        {found.length > SHOWN
          ? `${found.length} commands. Keep typing to narrow them down.`
          : '↑ ↓ to choose, Enter to run, Esc to close.'}
      </p>
    </div>
  );
}
