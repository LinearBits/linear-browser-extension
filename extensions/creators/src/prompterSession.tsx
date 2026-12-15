import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Block } from './scriptBlocks';
import type { CaptureScriptTransfer } from './teleprompter/captureTransfer';
import {
  calculateTranscriptTelemetry,
  extractChaptersFromTranscript,
  transcriptToEditorBlocks,
} from './teleprompter/scriptSerialization';
import { TeleprompterModal } from './teleprompter/TeleprompterModal';
import type { PopOutHost } from './teleprompter/usePromptPopOut';
import type {
  YouTubeScriptBookmark,
  YouTubeScriptItem,
  YouTubeScriptRetake,
  YouTubeScriptVersion,
} from './teleprompter/types';
import { dispatchPrompterKey, pictureInPictureWindow } from './prompterKeys';
import './extension-utilities.css';
import './prompter.css';

// The prompter's scripts and teleprompter wiring, shared by the floating prompter window
// (prompter.html) and the dock, which pins the teleprompter on top in Picture-in-Picture.

export interface CaptureScript {
  id: string;
  title: string;
  transcript: string;
  blocks?: Block[];
  bookmarks: YouTubeScriptBookmark[];
  retakes: YouTubeScriptRetake[];
  metadata?: CaptureScriptTransfer['metadata'];
  createdAt: string;
  updatedAt: string;
  source?: {
    key: string;
    origin: string;
    accountId: string;
    scriptId: string;
    versionId: string;
    versionLabel: string;
    studioPath?: string;
    updatedAt: string;
    importedAt: string;
  };
}

const SCRIPT_PREFIX = 'captureScriptV2:';
const SELECTED_KEY = 'captureSelectedScriptV2';
const LEGACY_STORAGE_KEY = 'captureScriptsV1';
const LEGACY_SELECTED_KEY = 'captureSelectedScriptV1';
const MIGRATION_KEY = 'captureScriptsV2Migrated';
const EMPTY_METADATA: NonNullable<CaptureScriptTransfer['metadata']> = {
  categoryId: 'archive',
  series: '',
  pattern: '',
  productionStatus: 'draft',
  keyConcept: '',
  thumbnailIdea: '',
  youtubeDesc: '',
  tags: [],
  visualCues: [],
};

function isCaptureSource(value: unknown): value is NonNullable<CaptureScript['source']> {
  if (!value || typeof value !== 'object') return false;
  const source = value as Record<string, unknown>;
  const fields = ['key', 'origin', 'accountId', 'scriptId', 'versionId', 'versionLabel'];
  if (![...fields, 'updatedAt', 'importedAt'].every((key) => typeof source[key] === 'string'))
    return false;
  try {
    const url = new URL(source.origin as string);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      url.origin === source.origin &&
      (source.studioPath === undefined ||
        ['/', '/creatives', '/admin/youtube', '/learn/youtube-studio', '/interview'].includes(
          source.studioPath as string,
        ))
    );
  } catch {
    return false;
  }
}

function isCaptureScript(value: unknown): value is CaptureScript {
  if (!value || typeof value !== 'object') return false;
  const script = value as Partial<CaptureScript>;
  return (
    typeof script.id === 'string' &&
    typeof script.title === 'string' &&
    typeof script.transcript === 'string' &&
    Array.isArray(script.bookmarks) &&
    Array.isArray(script.retakes) &&
    (script.createdAt === undefined ||
      (typeof script.createdAt === 'string' && Number.isFinite(Date.parse(script.createdAt)))) &&
    typeof script.updatedAt === 'string' &&
    Number.isFinite(Date.parse(script.updatedAt)) &&
    (script.source === undefined || isCaptureSource(script.source))
  );
}
const sortScripts = (scripts: CaptureScript[]) =>
  scripts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

function toStudioScript(source: CaptureScript): {
  script: YouTubeScriptItem;
  version: YouTubeScriptVersion;
} {
  const telemetry = calculateTranscriptTelemetry(source.transcript);
  const metadata = source.metadata ?? EMPTY_METADATA;
  const version: YouTubeScriptVersion = {
    id: `${source.id}:v1`,
    scriptId: source.id,
    versionNumber: 1,
    versionLabel: source.source?.versionLabel || 'Current draft',
    stage: 'raw',
    title: source.title,
    durationLabel: telemetry.durationLabel,
    estSeconds: telemetry.estSeconds,
    spokenWords: telemetry.spokenWords,
    transcript: source.transcript,
    ...(source.blocks ? { blocks: source.blocks } : {}),
    chapters: extractChaptersFromTranscript(telemetry.lines),
    createdAt: source.updatedAt,
  };
  return {
    version,
    script: {
      id: source.id,
      title: source.title,
      categoryId: metadata.categoryId,
      series: metadata.series,
      pattern: metadata.pattern,
      difficulty: 'All Levels',
      productionStatus: metadata.productionStatus,
      activeVersionId: version.id,
      activeVersionNumber: 1,
      isBookmarked: false,
      isPinned: false,
      keyConcept: metadata.keyConcept,
      thumbnailIdea: metadata.thumbnailIdea,
      youtubeDesc: metadata.youtubeDesc,
      visualCues: metadata.visualCues,
      versions: [version],
      tags: metadata.tags.map((tag, index) => ({
        id: `${source.id}:tag:${index}`,
        scriptId: source.id,
        tag,
        color: 'violet',
      })),
      bookmarks: source.bookmarks,
      retakes: source.retakes,
      createdAt: source.createdAt || source.updatedAt,
      updatedAt: source.updatedAt,
    },
  };
}

function quickScript(text: string): CaptureScript {
  const now = new Date().toISOString();
  const transcript = text.trim();
  const firstLine = transcript.split('\n').find((line) => line.trim()) ?? 'Quick script';
  return {
    id: crypto.randomUUID(),
    title: firstLine.replace(/^chapter\s*\d*\s*:\s*/i, '').slice(0, 80) || 'Quick script',
    transcript,
    blocks: transcriptToEditorBlocks(transcript),
    bookmarks: [],
    retakes: [],
    createdAt: now,
    updatedAt: now,
  };
}

export const openStudio = () =>
  void chrome.runtime.sendMessage({ type: 'capture-menu-action', action: 'open-editor' });

/** Keys the dock forwards (play, speed, lines, notes) land on whichever window hosts the prompter. */
export function useRemoteKeys(enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onMessage = (message: unknown) => {
      const data = message as { type?: unknown; key?: unknown };
      if (data?.type !== 'capture-prompter-key' || typeof data.key !== 'string') return;
      dispatchPrompterKey(data.key, [window, pictureInPictureWindow()]);
    };
    chrome.runtime.onMessage.addListener(onMessage);
    return () => chrome.runtime.onMessage.removeListener(onMessage);
  }, [enabled]);
}

/** A script studio is optional; its buttons show only once one is set in Settings. */
export function useStudioConfigured() {
  const [configured, setConfigured] = useState(false);
  useEffect(() => {
    const read = (value: unknown) => setConfigured(typeof value === 'string' && value.length > 0);
    void chrome.storage.local
      .get('studioUrl')
      .then((saved) => read(saved.studioUrl))
      .catch(() => {});
    const onChange = (changes: ChromeStorageChanges, area: string) => {
      if (area === 'local' && changes.studioUrl) read(changes.studioUrl.newValue);
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => chrome.storage.onChanged.removeListener(onChange);
  }, []);
  return configured;
}

/** Scripts in this Chrome profile: load, migrate, follow changes, and save notes back. */
export function usePrompterScripts() {
  const [scripts, setScripts] = useState<CaptureScript[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const writeQueue = useRef(new Map<string, Promise<void>>());
  const scriptsRef = useRef<CaptureScript[]>([]);
  const selectedIdRef = useRef('');
  scriptsRef.current = scripts;
  selectedIdRef.current = selectedId;

  useEffect(() => {
    let live = true;
    let hydrated = false;
    const pendingChanges: Array<{ changes: ChromeStorageChanges; areaName: string }> = [];

    const applyStorageChanges = (changes: ChromeStorageChanges, areaName: string) => {
      if (areaName !== 'local') return;
      const scriptChanges = Object.entries(changes).filter(([key]) =>
        key.startsWith(SCRIPT_PREFIX),
      );
      if (scriptChanges.length) {
        setScripts((current) => {
          const byId = new Map(current.map((script) => [script.id, script]));
          for (const [key, change] of scriptChanges) {
            const id = key.slice(SCRIPT_PREFIX.length);
            const incoming = change.newValue;
            if (isCaptureScript(incoming) && incoming.id === id) {
              const previous = byId.get(id);
              if (
                !previous ||
                incoming.updatedAt > previous.updatedAt ||
                (incoming.updatedAt === previous.updatedAt &&
                  JSON.stringify(incoming) !== JSON.stringify(previous))
              )
                byId.set(id, { ...incoming, createdAt: incoming.createdAt || incoming.updatedAt });
            } else byId.delete(id);
          }
          const sorted = sortScripts(Array.from(byId.values()));
          scriptsRef.current = sorted;
          return sorted;
        });
      }
      const selected = changes[SELECTED_KEY]?.newValue;
      if (typeof selected === 'string') {
        selectedIdRef.current = selected;
        setSelectedId(selected);
      }
    };

    const onStorageChanged = (changes: ChromeStorageChanges, areaName: string) => {
      if (!live) return;
      if (!hydrated) {
        pendingChanges.push({ changes, areaName });
        return;
      }
      applyStorageChanges(changes, areaName);
    };

    // Register before reading storage so imports landing during hydration are never missed.
    chrome.storage.onChanged.addListener(onStorageChanged);

    void chrome.storage.local
      .get(null)
      .then(async (saved) => {
        if (!live) return;
        const stored = Object.entries(saved)
          .filter(([key]) => key.startsWith(SCRIPT_PREFIX))
          .map(([, value]) => value)
          .filter(isCaptureScript)
          .map((script) => ({ ...script, createdAt: script.createdAt || script.updatedAt }));
        const legacySource = saved[LEGACY_STORAGE_KEY];
        const legacy =
          !saved[MIGRATION_KEY] && Array.isArray(legacySource)
            ? legacySource.filter(isCaptureScript).map((script) => ({
                ...script,
                createdAt: script.createdAt || script.updatedAt,
              }))
            : [];
        const legacyOnly = legacy.filter((script) => stored.every((item) => item.id !== script.id));
        const next = sortScripts([...stored, ...legacyOnly]);
        const preferred = [saved[SELECTED_KEY], saved[LEGACY_SELECTED_KEY]].find(
          (id) => typeof id === 'string' && next.some((script) => script.id === id),
        );
        const initialSelectedId = typeof preferred === 'string' ? preferred : (next[0]?.id ?? '');
        scriptsRef.current = next;
        selectedIdRef.current = initialSelectedId;
        setScripts(next);
        setSelectedId(initialSelectedId);
        hydrated = true;
        for (const item of pendingChanges.splice(0)) {
          applyStorageChanges(item.changes, item.areaName);
        }
        setReady(true);
        if (!saved[MIGRATION_KEY]) {
          try {
            await chrome.storage.local.set({
              ...Object.fromEntries(
                legacyOnly.map((script) => [`${SCRIPT_PREFIX}${script.id}`, script]),
              ),
              [MIGRATION_KEY]: true,
            });
          } catch {
            if (live) setError('Chrome could not migrate older scripts.');
          }
        }
      })
      .catch(() => {
        if (!live) return;
        hydrated = true;
        pendingChanges.length = 0;
        setReady(true);
        setError('Could not load saved scripts from Chrome.');
      });
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(onStorageChanged);
    };
  }, []);

  const selected = scripts.find((script) => script.id === selectedId) ?? scripts[0];
  const studio = useMemo(() => (selected ? toStudioScript(selected) : null), [selected]);

  const saveScript = useCallback((next: CaptureScript, patch?: Partial<CaptureScript>) => {
    scriptsRef.current = sortScripts([
      next,
      ...scriptsRef.current.filter((script) => script.id !== next.id),
    ]);
    setScripts((current) => {
      const sorted = sortScripts([next, ...current.filter((script) => script.id !== next.id)]);
      scriptsRef.current = sorted;
      return sorted;
    });
    const previous = writeQueue.current.get(next.id) ?? Promise.resolve();
    const write = previous
      .catch(() => {})
      .then(async () => {
        const response = await chrome.runtime
          .sendMessage({
            type: 'save-prompter-script',
            script: next,
            ...(patch ? { patch } : {}),
          })
          .catch(() => undefined);
        if (response && typeof response === 'object' && 'ok' in response) {
          const reply = response as { ok?: boolean; script?: unknown };
          if (!reply.ok) throw new Error('save-failed');
          if (isCaptureScript(reply.script)) {
            const merged = {
              ...reply.script,
              createdAt: reply.script.createdAt || reply.script.updatedAt,
            };
            setScripts((current) => {
              const sorted = sortScripts([
                merged,
                ...current.filter((script) => script.id !== merged.id),
              ]);
              scriptsRef.current = sorted;
              return sorted;
            });
          }
          return;
        }
        // Fallback when running without the background worker: read-merge-write locally.
        const key = `${SCRIPT_PREFIX}${next.id}`;
        const saved = await chrome.storage.local.get(key);
        const existing = saved[key];
        const toStore =
          isCaptureScript(existing) && patch
            ? {
                ...existing,
                ...patch,
                id: next.id,
                updatedAt: new Date(
                  Math.max(Date.now(), Date.parse(existing.updatedAt) + 1, Date.parse(next.updatedAt)),
                ).toISOString(),
              }
            : next;
        await chrome.storage.local.set({ [key]: toStore });
      });
    writeQueue.current.set(next.id, write);
    write
      .then(() => {
        if (next.source)
          void chrome.runtime
            .sendMessage({ type: 'studio-notes-updated', source: next.source })
            .catch(() => {});
      })
      .catch(() => setError('Chrome could not save your notes. Try again before closing.'));
  }, []);

  const selectScript = (id: string) => {
    selectedIdRef.current = id;
    setSelectedId(id);
    void chrome.storage.local.set({ [SELECTED_KEY]: id });
  };

  const latestSelected = () =>
    scriptsRef.current.find((script) => script.id === selectedIdRef.current) ??
    scriptsRef.current[0];

  const updateSelected = (patch: Partial<CaptureScript>) => {
    const current = latestSelected();
    if (!current) return;
    const updatedAt = new Date(
      Math.max(Date.now(), Date.parse(current.updatedAt) + 1),
    ).toISOString();
    saveScript({ ...current, ...patch, updatedAt }, patch);
    setError('');
  };

  const addBookmark = (bookmark: {
    lineIndex: number;
    chapterTitle: string;
    timestampLabel: string;
    excerpt: string;
    note: string;
  }) => {
    const current = latestSelected();
    const currentStudio = current ? toStudioScript(current) : null;
    if (!current || !currentStudio) return;
    const now = new Date().toISOString();
    const existing = current.bookmarks.find(
      (item) =>
        item.versionId === currentStudio.version.id && item.lineIndex === bookmark.lineIndex,
    );
    updateSelected({
      bookmarks: [
        ...current.bookmarks.filter((item) => item.id !== existing?.id),
        {
          ...bookmark,
          id: existing?.id ?? crypto.randomUUID(),
          scriptId: current.id,
          versionId: currentStudio.version.id,
          color: 'emerald',
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        },
      ],
    });
  };

  const removeBookmark = (bookmarkId: string) => {
    const current = latestSelected();
    if (!current) return;
    updateSelected({ bookmarks: current.bookmarks.filter((item) => item.id !== bookmarkId) });
  };

  // The prompter's own recorder picked a tab or window: bring up the off-page dock for it.
  const prepareCapture = async (surface: 'browser' | 'window' | 'monitor' | null) => {
    if (surface !== 'browser' && surface !== 'window') return;
    const result = await chrome.runtime.sendMessage({
      type: 'capture-menu-action',
      action: 'prepare-clean-capture',
    });
    if (!result?.ok) throw new Error(result?.error || 'Could not open the recording dock.');
  };

  return {
    ready,
    error,
    setError,
    scripts,
    selected,
    studio,
    saveScript,
    selectScript,
    updateSelected,
    addBookmark,
    removeBookmark,
    prepareCapture,
  };
}

export type PrompterScripts = ReturnType<typeof usePrompterScripts>;

/** "No script yet": paste or write one to read it right away. */
export function PasteScript({
  session,
  studioConfigured,
  compact = false,
}: {
  session: PrompterScripts;
  studioConfigured: boolean;
  /** In the small always-on-top window: drop the explainer so the text box gets the room. */
  compact?: boolean;
}) {
  const { error, saveScript, selectScript } = session;
  const [draft, setDraft] = useState('');
  return (
    <main
      className={`capture-prompter-popup capture-empty-prompter yt-studio-shell ${compact ? 'is-compact' : ''}`}
    >
      <h1>No script to read yet</h1>
      {compact ? null : <p>Paste or write a script here to read it right away.</p>}
      <form
        className="capture-paste"
        onSubmit={(event) => {
          event.preventDefault();
          if (!draft.trim()) return;
          const script = quickScript(draft);
          saveScript(script);
          selectScript(script.id);
          setDraft('');
        }}
      >
        <textarea
          value={draft}
          aria-label="Script text"
          placeholder={'Chapter 1: Intro\nToday we solve Two Sum in one pass…'}
          onChange={(event) => setDraft(event.target.value)}
        />
        <div className="capture-paste-actions">
          <button type="submit" className="capture-primary" disabled={!draft.trim()}>
            Read this script
          </button>
          {studioConfigured ? (
            <button type="button" className="capture-secondary" onClick={openStudio}>
              Open studio
            </button>
          ) : null}
        </div>
      </form>
      {error ? (
        <p className="capture-error" role="alert">
          {error}
        </p>
      ) : null}
    </main>
  );
}

/**
 * The teleprompter for the selected script. With `host` it renders into that always-on-top
 * window (the dock's pinned prompter owns it); without, it stays in this page.
 */
export function PrompterTeleprompter({
  session,
  host = null,
  onClose,
}: {
  session: PrompterScripts;
  host?: PopOutHost | null;
  onClose: () => void;
}) {
  const { selected, studio } = session;
  if (!selected || !studio) return null;
  return (
    <TeleprompterModal
      key={selected.id}
      script={studio.script}
      activeVersion={studio.version}
      initialLineIndex={0}
      initialPopOut={false}
      pipHost={host}
      initialWindowMode="floating"
      recordingToolsEnabled={false}
      compactPopOut
      compactControls
      embedded
      onSwitchVersion={() => {}}
      onAddBookmark={session.addBookmark}
      onRemoveBookmark={session.removeBookmark}
      onUpdateRetakes={(retakes) => session.updateSelected({ retakes })}
      {...(!selected.source
        ? {
            onUpdateTranscript: (transcript: string) =>
              session.updateSelected({ transcript, blocks: transcriptToEditorBlocks(transcript) }),
          }
        : {})}
      onCaptureSourceReady={session.prepareCapture}
      onClose={onClose}
    />
  );
}
