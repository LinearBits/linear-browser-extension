import { useCallback, useEffect, useState } from 'react';

/** Word for word, or the points to speak from. */
export type PrompterView = 'script' | 'points';

const VIEW_KEY = 'capturePrompterView';
const readView = (value: unknown): PrompterView => (value === 'points' ? 'points' : 'script');

/** The view the creator last chose. The dock follows it, so its prompter keys say what they do. */
export function usePrompterView() {
  const [view, setView] = useState<PrompterView>('script');
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    void chrome.storage.local
      .get(VIEW_KEY)
      .then((saved) => {
        if (live) setView(readView(saved[VIEW_KEY]));
      })
      .catch(() => {})
      .finally(() => {
        if (live) setReady(true);
      });
    const onChange = (changes: ChromeStorageChanges, area: string) => {
      if (area === 'local' && changes[VIEW_KEY]) setView(readView(changes[VIEW_KEY].newValue));
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, []);
  const choose = useCallback((next: PrompterView) => {
    setView(next);
    void chrome.storage.local.set({ [VIEW_KEY]: next }).catch(() => {});
  }, []);
  return { view, ready, choose };
}
