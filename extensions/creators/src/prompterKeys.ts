// Remote prompter keys: the dock and the shortcuts drive the teleprompter by sending it the
// keys it already understands, in whichever window hosts it.

const REMOTE_KEYS: Record<string, KeyboardEventInit> = {
  ' ': { key: ' ' },
  ArrowDown: { key: 'ArrowDown' },
  ArrowUp: { key: 'ArrowUp' },
  '=': { key: '=' },
  '-': { key: '-' },
  '+': { key: '+' },
  _: { key: '_' },
  '[': { key: '[' },
  ']': { key: ']' },
  b: { key: 'b' },
  r: { key: 'r' },
  g: { key: 'g' },
  m: { key: 'm' },
  f: { key: 'f' },
  v: { key: 'v' },
  n: { key: 'n' },
  // The prompter's own Option+Shift+P: hide its controls so the strip is all script.
  'text-only': { key: 'P', code: 'KeyP', altKey: true, shiftKey: true },
};

/** Send one remote prompter key (play, speed, lines, notes) to the window hosting the prompter. */
export function dispatchPrompterKey(key: string, hosts: Array<Window | null | undefined>): boolean {
  const init = Object.hasOwn(REMOTE_KEYS, key) ? REMOTE_KEYS[key] : undefined;
  if (!init) return false;
  for (const host of hosts) {
    if (!host) continue;
    const KeyboardEventCtor = (host as Window & typeof globalThis).KeyboardEvent;
    host.dispatchEvent(
      new KeyboardEventCtor('keydown', { ...init, bubbles: true, cancelable: true }),
    );
  }
  return true;
}

export function pictureInPictureWindow(): Window | null {
  return (
    (window as Window & { documentPictureInPicture?: { window: Window | null } })
      .documentPictureInPicture?.window ?? null
  );
}
