import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Document Picture-in-Picture host for the teleprompter. The PiP window floats
 * above every app and is its own OS window, so tab and window shares (Meet,
 * OBS window capture, getDisplayMedia tab capture) never include it. A
 * whole-display capture still does — that needs the native InvisiblePrompter.
 */

interface DocumentPictureInPictureApi {
  requestWindow(options?: {
    width?: number;
    height?: number;
    disallowReturnToOpener?: boolean;
    preferInitialWindowPlacement?: boolean;
  }): Promise<Window>;
  window: Window | null;
}

export type PopOutSupport = 'ready' | 'embedded' | 'unsupported';
export type PopOutResult = 'opened' | 'embedded' | 'unsupported' | 'blocked' | 'cancelled';

function documentPictureInPicture(): DocumentPictureInPictureApi | null {
  if (typeof window === 'undefined') return null;
  return (
    (window as Window & { documentPictureInPicture?: DocumentPictureInPictureApi })
      .documentPictureInPicture ?? null
  );
}

export function popOutSupport(): PopOutSupport {
  if (!documentPictureInPicture()) return 'unsupported';
  try {
    // Chrome only opens a PiP window from a top-level page.
    if (window.top !== window) return 'embedded';
  } catch {
    return 'embedded';
  }
  return 'ready';
}

export function popOutFailureMessage(result: PopOutResult): string | null {
  if (result === 'embedded') return 'Always-on-top needs the studio in its own tab';
  if (result === 'unsupported') return 'This browser cannot pop out — staying in the page';
  if (result === 'blocked') return 'The browser blocked the pop-out — press P to try again';
  return null;
}

/** Copy every stylesheet and the root theme attributes into the PiP document. */
function mirrorDocumentStyles(source: Document, target: Document): void {
  for (const sheet of Array.from(source.styleSheets)) {
    try {
      const style = target.createElement('style');
      if (sheet.media?.mediaText) style.media = sheet.media.mediaText;
      style.textContent = Array.from(sheet.cssRules)
        .map((rule) => rule.cssText)
        .join('\n');
      target.head.appendChild(style);
    } catch {
      if (!sheet.href) continue;
      const link = target.createElement('link');
      link.rel = 'stylesheet';
      link.href = sheet.href;
      target.head.appendChild(link);
    }
  }
  for (const attr of Array.from(source.documentElement.attributes)) {
    if (['class', 'style', 'lang', 'dir'].includes(attr.name) || attr.name.startsWith('data-')) {
      target.documentElement.setAttribute(attr.name, attr.value);
    }
  }
}

export interface PopOutHost {
  win: Window;
  mount: HTMLElement;
}

export function usePromptPopOut(onUserClosed: () => void, preferInitialWindowPlacement = false) {
  const [host, setHost] = useState<PopOutHost | null>(null);
  const hostRef = useRef<PopOutHost | null>(null);
  const openingEpoch = useRef(0);
  // A second request while the first window is still opening shares it, so the
  // first window is never replaced and its close never reads as the user's.
  const opening = useRef<Promise<PopOutResult> | null>(null);
  const onUserClosedRef = useRef(onUserClosed);
  onUserClosedRef.current = onUserClosed;

  const open = useCallback(
    async (size: { width: number; height: number }, title: string): Promise<PopOutResult> => {
      const api = documentPictureInPicture();
      const support = popOutSupport();
      if (!api || support !== 'ready') return support === 'embedded' ? 'embedded' : 'unsupported';
      if (hostRef.current) {
        hostRef.current.win.focus();
        return 'opened';
      }
      if (opening.current) return opening.current;
      const epoch = openingEpoch.current;
      const request = (async (): Promise<PopOutResult> => {
        try {
          // No "back to tab" button: docking goes through the prompter's own control,
          // so the PiP window's close button always means "close the prompter".
          const win = await api.requestWindow({
            ...size,
            disallowReturnToOpener: true,
            ...(preferInitialWindowPlacement ? { preferInitialWindowPlacement: true } : {}),
          });
          if (epoch !== openingEpoch.current) {
            win.close();
            return 'cancelled';
          }
          win.document.title = title;
          mirrorDocumentStyles(document, win.document);
          win.document.body.className = 'yt-tp-pip-body';
          const mount = win.document.createElement('div');
          mount.className = 'yt-tp-pip-mount';
          win.document.body.appendChild(mount);
          win.addEventListener(
            'pagehide',
            () => {
              if (hostRef.current?.win !== win) return;
              hostRef.current = null;
              setHost(null);
              onUserClosedRef.current();
            },
            { once: true },
          );
          const next = { win, mount };
          hostRef.current = next;
          setHost(next);
          return 'opened';
        } catch (error) {
          if (epoch !== openingEpoch.current) return 'cancelled';
          // NotAllowedError means the gesture expired; anything else is a browser that cannot host one.
          return error instanceof DOMException && error.name === 'NotAllowedError'
            ? 'blocked'
            : 'unsupported';
        }
      })();
      opening.current = request;
      void request.finally(() => {
        if (opening.current === request) opening.current = null;
      });
      return request;
    },
    [preferInitialWindowPlacement],
  );

  const dock = useCallback(() => {
    openingEpoch.current += 1;
    opening.current = null;
    const current = hostRef.current;
    if (!current) return;
    hostRef.current = null;
    setHost(null);
    current.win.close();
  }, []);

  useEffect(
    () => () => {
      openingEpoch.current += 1;
      opening.current = null;
      const current = hostRef.current;
      if (!current) return;
      hostRef.current = null;
      current.win.close();
    },
    [],
  );

  return { host, open, dock };
}
