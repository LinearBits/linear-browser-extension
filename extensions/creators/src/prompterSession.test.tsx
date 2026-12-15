// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { usePrompterScripts, type CaptureScript } from './prompterSession';

afterEach(() => {
  vi.unstubAllGlobals();
});

test('F078: captures storage.onChanged imports that arrive while initial storage hydration is in flight', async () => {
  let resolveGet!: (value: Record<string, unknown>) => void;
  const getPromise = new Promise<Record<string, unknown>>((resolve) => {
    resolveGet = resolve;
  });
  let storageListener: ((changes: Record<string, { newValue?: unknown }>, area: string) => void) | null =
    null;
  const sendMessage = vi.fn(async () => ({ ok: true }));

  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: vi.fn(() => getPromise),
        set: vi.fn(async () => {}),
      },
      onChanged: {
        addListener: vi.fn((fn) => {
          storageListener = fn;
        }),
        removeListener: vi.fn(),
      },
    },
    runtime: {
      sendMessage,
    },
  });

  const { result, unmount } = renderHook(() => usePrompterScripts());
  expect(storageListener).not.toBeNull();

  // An import arrives while get(null) is still pending.
  const imported: CaptureScript = {
    id: 'imported-during-hydration',
    title: 'Fresh Studio Script',
    transcript: 'Hello world',
    bookmarks: [],
    retakes: [],
    createdAt: '2026-11-01T12:00:00.000Z',
    updatedAt: '2026-11-01T12:00:00.000Z',
  };
  act(() => {
    storageListener?.(
      {
        'captureScriptV2:imported-during-hydration': { newValue: imported },
        captureSelectedScriptV2: { newValue: imported.id },
      },
      'local',
    );
  });

  await act(async () => {
    resolveGet({ captureScriptsV2Migrated: true });
    await getPromise;
  });

  expect(result.current.ready).toBe(true);
  expect(result.current.scripts.map((s) => s.id)).toEqual(['imported-during-hydration']);
  expect(result.current.selected?.title).toBe('Fresh Studio Script');

  // Updating retakes routes through serialized save-prompter-script with patch.
  await act(async () => {
    result.current.updateSelected({ retakes: [{ id: 'r1', lineIndex: 0, note: 'retry' }] as never });
    await Promise.resolve();
  });
  expect(sendMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'save-prompter-script',
      patch: { retakes: [{ id: 'r1', lineIndex: 0, note: 'retry' }] },
    }),
  );
  unmount();
});
