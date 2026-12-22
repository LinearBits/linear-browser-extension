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

test('a late reply to an earlier save does not undo a newer change', async () => {
  const replies: Array<() => void> = [];
  const script: CaptureScript = {
    id: 'one',
    title: 'One',
    transcript: 'Hello',
    bookmarks: [],
    retakes: [],
    createdAt: '2026-11-01T12:00:00.000Z',
    updatedAt: '2026-11-01T12:00:00.000Z',
  };
  let stored = script;
  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: async () => ({ captureScriptsV2Migrated: true, 'captureScriptV2:one': script }),
        set: async () => {},
      },
      onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    runtime: {
      sendMessage: ({ patch }: { patch: Partial<CaptureScript> }) =>
        new Promise((resolve) =>
          replies.push(() => {
            // A slow worker stamps the older save with a later time.
            stored = { ...stored, ...patch, updatedAt: new Date(Date.now() + 5000).toISOString() };
            resolve({ ok: true, script: stored });
          }),
        ),
    },
  });
  const { result, unmount } = renderHook(() => usePrompterScripts());
  const tick = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));
  await tick();
  act(() => result.current.updateSelected({ retakes: [] }));
  act(() => result.current.updateSelected({ points: '- New' }));
  await tick();
  replies.shift()!();
  await tick();
  expect(result.current.selected?.points).toBe('- New');
  replies.shift()!();
  await tick();
  expect(result.current.selected?.points).toBe('- New');
  unmount();
});
