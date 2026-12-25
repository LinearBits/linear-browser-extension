import { createSpeechSession, type Recognizer } from '@linearbits/recording-tools/browser-media';
import { useEffect, useRef, useState } from 'react';
import { speechRecognitionCtor } from '../teleprompter/teleprompterModalHelpers';
import type { DockActionResult } from './useCaptureLink';

export type CaptionsState = 'off' | 'listening' | 'paused' | 'blocked' | 'unavailable';

const KEEP_WORDS = 24;
const SEND_EVERY_MS = 140;

/**
 * Live captions: Chrome's speech recognition runs here in the dock, and the words are drawn on
 * the recorded page. Nothing is kept; each line replaces the last.
 */
export function useDockCaptions({
  on,
  action,
}: {
  on: boolean;
  action: (name: string, extra?: Record<string, unknown>) => Promise<DockActionResult>;
}): CaptionsState {
  const [state, setState] = useState<CaptionsState>('off');
  const actionRef = useRef(action);
  actionRef.current = action;

  useEffect(() => {
    if (!on) {
      setState('off');
      return;
    }
    const SpeechRecognition = speechRecognitionCtor();
    if (!SpeechRecognition) {
      setState('unavailable');
      return;
    }
    let firm: string[] = [];
    let latest = { text: '', interim: '' };
    let timer = 0;
    let lastSent = 0;
    const flush = () => {
      timer = 0;
      lastSent = Date.now();
      void actionRef.current('kit:caption', latest);
    };
    const session = createSpeechSession({
      create: () => new SpeechRecognition() as Recognizer,
      onStart: () => setState('listening'),
      onPause: () => setState((current) => (current === 'blocked' ? current : 'paused')),
      onError: (error) =>
        setState(error === 'not-allowed' || error === 'service-not-allowed' ? 'blocked' : 'paused'),
      restartDelay: (attempt) => (attempt > 8 ? null : Math.min(4000, 250 * 2 ** (attempt - 1))),
      onResult({ interim, finals }) {
        const said = finals.flatMap((text) => text.trim().split(/\s+/).filter(Boolean));
        // A finished sentence starts a new line once the line is long enough to read as one.
        firm = [...(firm.length > 14 && said.length ? [] : firm), ...said].slice(-KEEP_WORDS);
        latest = { text: firm.join(' '), interim: interim.trim() };
        if (timer) return;
        timer = window.setTimeout(flush, Math.max(0, SEND_EVERY_MS - (Date.now() - lastSent)));
      },
    });
    session.start();
    return () => {
      window.clearTimeout(timer);
      session.stop();
    };
  }, [on]);

  return state;
}
