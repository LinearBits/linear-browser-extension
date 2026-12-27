import { createSpeechSession, type Recognizer } from '@linearbits/recording-tools/browser-media';
import { useEffect, useRef, useState } from 'react';
import { speechBlocked, speechRecognitionCtor } from '../teleprompter/teleprompterModalHelpers';
import { contentWords, isHeard } from './heard';
import type { PointGroup } from './outline';

export type PointsVoiceState = 'off' | 'listening' | 'paused' | 'blocked' | 'unavailable';

const HEARD_WORDS = 120;

/**
 * Ticks points off as they are said. Hearing the next point moves the prompter to it, so the
 * creator can talk around a point for as long as they like without losing what is under it.
 */
export function usePointsVoice({
  on,
  group,
  next,
  onSaid,
  onNext,
}: {
  on: boolean;
  group: PointGroup | undefined;
  next: PointGroup | undefined;
  onSaid: (ids: string[]) => void;
  onNext: (id: string) => void;
}): PointsVoiceState {
  const [state, setState] = useState<PointsVoiceState>('off');
  const latest = useRef({ group, next, onSaid, onNext });
  latest.current = { group, next, onSaid, onNext };
  const said = useRef<string[]>([]);

  // Words from the last point must not tick off this one.
  const leadId = group?.lead.id;
  useEffect(() => {
    said.current = [];
  }, [leadId]);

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
    const session = createSpeechSession({
      create: () => new SpeechRecognition() as Recognizer,
      onStart: () => setState('listening'),
      onPause: () => setState((current) => (current === 'blocked' ? current : 'paused')),
      onError: (error) => setState(speechBlocked(error) ? 'blocked' : 'paused'),
      restartDelay: (attempt) => (attempt > 5 ? null : Math.min(4000, 250 * 2 ** (attempt - 1))),
      onResult({ spoken, finals }) {
        const now = latest.current;
        const heard = new Set([...said.current, ...contentWords(spoken)]);
        said.current = [...said.current, ...finals.flatMap(contentWords)].slice(-HEARD_WORDS);
        if (!now.group) return;
        const hits = [now.group.lead, ...now.group.detail].filter((node) =>
          isHeard(node.text, heard),
        );
        if (hits.length) now.onSaid(hits.map((node) => node.id));
        if (now.next && isHeard(now.next.lead.text, heard)) {
          now.onSaid([now.next.lead.id]);
          now.onNext(now.next.lead.id);
        }
      },
    });
    session.start();
    return session.stop;
  }, [on]);

  return state;
}
