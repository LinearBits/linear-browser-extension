import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  PasteScript,
  PrompterTeleprompter,
  usePrompterScripts,
  useStudioConfigured,
} from '../prompterSession';
import { usePromptPopOut } from '../teleprompter/usePromptPopOut';

export type PinFailure = 'blocked' | 'unsupported';

/** First open only: Chrome reopens the window where and at the size the creator last left it. */
const PINNED_SIZE = { width: 760, height: 290 };

/**
 * The prompter in Chrome's always-on-top Picture-in-Picture window. The dock mounts this from
 * the click (or key) that asked for the prompter, and the window opens at once, while that
 * gesture still counts. Everything happens inside it, pasting the first script included, so the
 * prompter is on top from the first click. Chrome allows one such window, and it goes to the
 * prompter: it sits under the camera over the page, and a window capture of the page never
 * shows it.
 */
export default function PinnedPrompter({
  onClosed,
  onFailed,
}: {
  onClosed: () => void;
  onFailed: (reason: PinFailure) => void;
}) {
  const session = usePrompterScripts();
  const studioConfigured = useStudioConfigured();
  const { host, open } = usePromptPopOut(onClosed);
  const onFailedRef = useRef(onFailed);
  onFailedRef.current = onFailed;

  useEffect(() => {
    void open(PINNED_SIZE, 'Teleprompter').then((result) => {
      if (result === 'blocked' || result === 'unsupported') onFailedRef.current(result);
      else if (result === 'embedded') onFailedRef.current('unsupported');
    });
  }, [open]);

  const title = session.selected?.title;
  useEffect(() => {
    if (host) host.win.document.title = title ? `${title} · Teleprompter` : 'Teleprompter';
  }, [host, title]);

  if (!host) return null;
  if (!session.ready)
    return createPortal(<main className="capture-loading">Loading scripts…</main>, host.mount);
  if (!session.selected?.transcript.trim())
    return createPortal(
      <PasteScript session={session} studioConfigured={studioConfigured} compact />,
      host.mount,
    );
  return <PrompterTeleprompter session={session} host={host} onClose={onClosed} />;
}
