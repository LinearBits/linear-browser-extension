import type { MenuId } from './catalog';

/**
 * Dock shortcuts are written as `h`, `shift+h`, `shift+1`, `ArrowUp`, `?`. A control inside an
 * open menu carries its shortcut in `data-key`, so the key and the button cannot drift apart.
 */
export const MENU_KEYS: Record<MenuId, string> = {
  mark: 'shift+m',
  shape: 'shift+s',
  focus: 'shift+f',
  privacy: 'shift+x',
  color: 'shift+i',
  stage: 'shift+g',
  scenes: 'shift+t',
  session: 'shift+e',
  studio: 'shift+d',
  prompter: 'shift+p',
  layout: 'shift+l',
  retakes: 'shift+k',
  more: 'shift+o',
  keys: '?',
  palette: '/',
};

/** Menus that only make sense with a page to draw on. */
export const PAGE_MENUS: ReadonlySet<MenuId> = new Set([
  'mark',
  'shape',
  'focus',
  'privacy',
  'color',
  'stage',
  'scenes',
  'studio',
]);

export const DOCK_KEYS = {
  prompter: 'j',
  page: 'q',
  clear: 'c',
  reset: 'shift+c',
  undo: 'mod+z',
  redo: 'mod+shift+z',
  snapshot: 'shift+n',
  mic: 'shift+v',
  mute: 'shift+u',
  arrange: 'shift+a',
  settings: ',',
  slim: '`',
  retake: 'r',
  good: 'shift+r',
  clock: '.',
  chapter: 'w',
  runNext: '>',
  runPrev: '<',
} as const;

const isMac = () => /Mac/.test(navigator.platform);

const CAPS: Record<string, string> = {
  ' ': 'Space',
  escape: 'Esc',
  arrowup: '↑',
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
  backspace: '⌫',
};

function split(key: string) {
  const mod = key.startsWith('mod+');
  const rest = mod ? key.slice(4) : key;
  const shift = rest.startsWith('shift+');
  return { mod, shift, base: shift ? rest.slice(6) : rest };
}

/** `shift+c` → `⇧C`, for labels. */
export function keycap(key: string): string {
  const { mod, shift, base } = split(key);
  const command = mod ? (isMac() ? '⌘' : 'Ctrl+') : '';
  const caps = shift ? '⇧' : '';
  return `${isMac() ? caps + command : command + caps}${CAPS[base.toLowerCase()] ?? base.toUpperCase()}`;
}

function ariaKey(key: string): string {
  const { mod, shift, base } = split(key);
  const name = base === ' ' ? 'Space' : base === '+' ? 'Plus' : base;
  return [
    mod && (isMac() ? 'Meta' : 'Control'),
    shift && 'Shift',
    name.length === 1 ? name.toUpperCase() : name,
  ]
    .filter(Boolean)
    .join('+');
}

/** Attributes that give a control its shortcut inside an open menu, and show it. */
export function keyProps(key: string) {
  return { 'data-key': key, 'data-keycap': keycap(key), 'aria-keyshortcuts': ariaKey(key) };
}

export function barKeyProps(key: string | undefined) {
  return key ? { 'aria-keyshortcuts': ariaKey(key) } : {};
}

/** The shortcut an event stands for; Shift counts only where it does not already change the symbol. */
export function eventKey(event: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey'>): string {
  const { key, code, shiftKey } = event;
  if (/^[a-z]$/i.test(key)) return `${shiftKey ? 'shift+' : ''}${key.toLowerCase()}`;
  if (shiftKey && /^Digit\d$/.test(code) && !/^\d$/.test(key)) return `shift+${code.slice(5)}`;
  return shiftKey && key.length > 1 ? `shift+${key}` : key;
}

export const KEY_HELP: ReadonlyArray<readonly [keys: string[], label: string]> = [
  [['Escape'], 'Interact / close menu'],
  [['1', '8'], 'Ink color (1 to 8)'],
  [['mod+z', 'u'], 'Undo'],
  [['mod+shift+z', 'y'], 'Redo'],
  [['c'], 'Clear annotations'],
  [['shift+c'], 'Clear everything'],
  [['0'], 'Reset zoom'],
  [['shift+n'], 'Snapshot PNG'],
  [['/', 'mod+k'], 'Search every command'],
  [['.'], 'Start / pause the take clock'],
  [['w'], 'Mark a chapter'],
  [['<', '>'], 'Run sheet: previous / next page'],
  [['r'], 'Flag retake'],
  [['shift+r'], 'Good take'],
  [[' '], 'Play, next point, or open prompter'],
  [['j'], 'Open / close prompter'],
  [['shift+v'], 'Mic meter'],
  [['shift+u'], 'Mute mic meter'],
  [['q'], 'Show the page'],
  [['shift+a'], 'Arrange windows'],
  [['shift+ArrowUp', 'shift+ArrowDown'], 'Dock top / bottom'],
  [['shift+ArrowLeft', 'shift+ArrowRight'], 'Dock left / right'],
  [['`'], 'Slim / full dock'],
  [[','], 'Settings'],
];
