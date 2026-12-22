import { Download, Mic, Pause, Play, Square, X } from 'lucide-react';
import { clock } from './teleprompterModalHelpers';

export interface RecorderCapture {
  status: string;
  supported: boolean;
  error: string | null;
  elapsed: number;
  hasClip: boolean;
  surface: 'browser' | 'window' | 'monitor' | null;
  download: () => void;
  dismissClip: () => void;
}

/** The prompter's own screen recorder: start, pause, stop and save a take. */
export function TeleprompterRecorder({
  capture,
  popped,
  recordMic,
  onStart,
  onPause,
  onResume,
  onStop,
  onToggleMic,
}: {
  capture: RecorderCapture;
  /** The prompter is in its own always-on-top window, so a tab or window capture leaves it out. */
  popped: boolean;
  recordMic: boolean;
  onStart: () => Promise<void>;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onToggleMic: () => void;
}) {
  return (
    <div className="yt-tp-capture" role="group" aria-label="Screen recorder">
      {capture.status === 'idle' || capture.status === 'ready' ? (
        <>
          <button
            type="button"
            className="yt-tp-capture-record"
            onClick={() => void onStart()}
            disabled={!capture.supported}
            aria-label="Record Chrome screen"
            title={
              !capture.supported
                ? 'Screen recording is unavailable in this browser'
                : popped
                  ? 'Choose a Chrome tab or window to keep the prompter out of the recording'
                  : 'Pop out first to keep the prompter out of the recording'
            }
          >
            <span className="yt-tp-capture-dot" /> Record
          </button>
          <button
            type="button"
            className={`yt-tp-footer-keys ${recordMic ? 'is-active' : ''}`}
            onClick={onToggleMic}
            aria-label="Include microphone in recording"
            aria-pressed={recordMic}
            title={recordMic ? 'Microphone included' : 'Include microphone audio'}
          >
            <Mic size={11} />
          </button>
          {capture.hasClip ? (
            <>
              <button
                type="button"
                className="yt-tp-footer-keys"
                onClick={capture.download}
                aria-label="Save recording again"
                title="Save the last recording again"
              >
                <Download size={11} />
              </button>
              <button
                type="button"
                className="yt-tp-footer-keys"
                onClick={capture.dismissClip}
                aria-label="Clear saved take"
                title="Saved it — clear the take from memory"
              >
                <X size={11} />
              </button>
            </>
          ) : null}
        </>
      ) : capture.status === 'choosing' || capture.status === 'saving' ? (
        <span className="yt-tp-capture-state" role="status">
          {capture.status === 'choosing' ? 'Choosing…' : 'Saving…'}
        </span>
      ) : (
        <>
          <span
            className={`yt-tp-capture-timer ${capture.status === 'paused' ? 'is-paused' : ''}`}
            role="status"
            title={
              capture.surface === 'monitor'
                ? 'Whole-screen capture includes the prompter'
                : 'Recording locally'
            }
          >
            <span className="yt-tp-capture-dot" /> {clock(capture.elapsed)}
          </span>
          <button
            type="button"
            className="yt-tp-footer-keys"
            onClick={capture.status === 'paused' ? onResume : onPause}
            aria-label={capture.status === 'paused' ? 'Resume recording' : 'Pause recording'}
            title="Pause / resume · Alt+Shift+J"
          >
            {capture.status === 'paused' ? <Play size={11} /> : <Pause size={11} />}
          </button>
          <button
            type="button"
            className="yt-tp-footer-keys"
            onClick={onStop}
            aria-label="Stop and save recording"
            title="Stop and save · Alt+Shift+K"
          >
            <Square size={10} />
          </button>
          {capture.surface === 'monitor' ? (
            <span
              className="yt-tp-capture-warning"
              title="Whole-screen capture includes the floating prompter"
            >
              Prompt visible
            </span>
          ) : null}
        </>
      )}
    </div>
  );
}
