// The slice of the Chrome extension API that the dock and prompter pages use.
// (The repo has no @types/chrome; the service worker and content script are plain JS.)

interface ChromeEvent<Listener extends (...args: never[]) => unknown> {
  addListener(listener: Listener): void;
  removeListener(listener: Listener): void;
}

interface ChromePort {
  name: string;
  postMessage(message: unknown): void;
  disconnect(): void;
  onMessage: ChromeEvent<(message: unknown) => void>;
  onDisconnect: ChromeEvent<() => void>;
}

interface ChromeWindow {
  id: number;
  left: number;
  top: number;
  width: number;
  height: number;
  focused: boolean;
  type?: string;
  state?: string;
}

type ChromeStorageChanges = Record<string, { newValue?: unknown; oldValue?: unknown }>;

interface ChromeStorageArea {
  get(keys: string[] | string | null): Promise<Record<string, unknown>>;
  set(values: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

declare const chrome: {
  runtime: {
    lastError?: { message?: string };
    connect(info: { name: string }): ChromePort;
    sendMessage<T = { ok?: boolean; error?: string }>(message: unknown): Promise<T>;
    getURL(path: string): string;
    openOptionsPage(): Promise<void>;
    onMessage: ChromeEvent<
      (message: unknown, sender: unknown, sendResponse: (response?: unknown) => void) => unknown
    >;
  };
  storage: {
    local: ChromeStorageArea;
    session?: ChromeStorageArea;
    onChanged: ChromeEvent<(changes: ChromeStorageChanges, areaName: string) => void>;
  };
  windows: {
    getCurrent(): Promise<ChromeWindow>;
    update(
      windowId: number,
      info: Partial<Pick<ChromeWindow, 'left' | 'top' | 'width' | 'height' | 'focused'>>,
    ): Promise<ChromeWindow>;
    onBoundsChanged?: ChromeEvent<(window: ChromeWindow) => void>;
  };
  commands?: {
    getAll(): Promise<Array<{ name?: string; description?: string; shortcut?: string }>>;
  };
};
