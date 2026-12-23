import {
  Clapperboard,
  Edit3,
  FileText,
  Gamepad2,
  Hash,
  Plus,
  Star,
  Timer,
} from 'lucide-react';
import { clock } from './teleprompterModalHelpers';
import type { ParsedTranscriptLine, TeleprompterSettings } from './types';

type UpdateSettingFn = <K extends keyof TeleprompterSettings>(
  key: K,
  value: TeleprompterSettings[K],
) => void;

export function PacingDeckPanel({
  settings,
  activeLineIdx,
  onUpdateSetting,
  onTapTempo,
  onAutoFitTargetDuration,
}: {
  settings: TeleprompterSettings;
  activeLineIdx: number;
  onUpdateSetting: UpdateSettingFn;
  onTapTempo: () => void;
  onAutoFitTargetDuration: (sec: number) => void;
}) {
  return (
    <div className="yt-tp-deck-panel" data-testid="tp-deck-pacing">
      <div className="yt-tp-drawer-row">
        <button
          type="button"
          className="yt-tp-btn is-accent"
          onClick={onTapTempo}
          title="Tap 3+ times at your natural speaking cadence"
        >
          <Timer size={12} />
          <span>Tap Tempo WPM</span>
        </button>
        <div className="yt-tp-seg">
          <span>Auto-Fit Runtime</span>
          {[120, 180, 300, 600].map((sec) => (
            <button
              key={sec}
              type="button"
              className={`yt-tp-chip ${settings.targetDurationSec === sec ? 'is-active' : ''}`}
              onClick={() => onAutoFitTargetDuration(sec)}
            >
              {clock(sec)}
            </button>
          ))}
        </div>
        <div className="yt-tp-seg">
          <span>Punctuation Pause</span>
          {(['off', 'natural', 'dramatic'] as const).map((pp) => (
            <button
              key={pp}
              type="button"
              className={`yt-tp-chip ${
                (settings.punctuationPause ?? 'natural') === pp ? 'is-active' : ''
              }`}
              onClick={() => onUpdateSetting('punctuationPause', pp)}
            >
              {pp}
            </button>
          ))}
        </div>
        <div className="yt-tp-seg">
          <span>Phrase Chunk</span>
          {([1, 2, 3] as const).map((chunk) => (
            <button
              key={chunk}
              type="button"
              className={`yt-tp-chip ${
                (settings.phraseChunkWords ?? 1) === chunk ? 'is-active' : ''
              }`}
              onClick={() => onUpdateSetting('phraseChunkWords', chunk)}
            >
              {chunk}w
            </button>
          ))}
        </div>
      </div>
      <div className="yt-tp-drawer-row">
        <label className="yt-tp-toggle">
          <input
            type="checkbox"
            checked={Boolean(settings.speedRamp)}
            onChange={(e) => onUpdateSetting('speedRamp', e.target.checked)}
          />
          <span>Warmup Speed Ramp (first 5 lines)</span>
        </label>
        <label className="yt-tp-toggle">
          <input
            type="checkbox"
            checked={Boolean(settings.autoPauseOnDemo)}
            onChange={(e) => onUpdateSetting('autoPauseOnDemo', e.target.checked)}
          />
          <span>Auto-pause on [DEMO] cues</span>
        </label>
        <label className="yt-tp-toggle">
          <input
            type="checkbox"
            checked={Boolean(settings.countInBeep)}
            onChange={(e) => onUpdateSetting('countInBeep', e.target.checked)}
          />
          <span>Count-in sync beep</span>
        </label>
        <div className="yt-tp-seg">
          <span>Loop A–B</span>
          <button
            type="button"
            className={`yt-tp-chip ${
              settings.loopStartLine !== null && settings.loopStartLine !== undefined
                ? 'is-active'
                : ''
            }`}
            onClick={() => onUpdateSetting('loopStartLine', activeLineIdx)}
          >
            Set A ({(settings.loopStartLine ?? 0) + 1})
          </button>
          <button
            type="button"
            className={`yt-tp-chip ${
              settings.loopEndLine !== null && settings.loopEndLine !== undefined
                ? 'is-active'
                : ''
            }`}
            onClick={() => onUpdateSetting('loopEndLine', activeLineIdx)}
          >
            Set B ({(settings.loopEndLine ?? activeLineIdx) + 1})
          </button>
          {settings.loopStartLine !== null || settings.loopEndLine !== null ? (
            <button
              type="button"
              className="yt-tp-chip"
              onClick={() => {
                onUpdateSetting('loopStartLine', null);
                onUpdateSetting('loopEndLine', null);
              }}
            >
              Clear Loop
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function OpticsDeckPanel({
  settings,
  onUpdateSetting,
}: {
  settings: TeleprompterSettings;
  onUpdateSetting: UpdateSettingFn;
}) {
  return (
    <div className="yt-tp-deck-panel" data-testid="tp-deck-optics">
      <div className="yt-tp-drawer-row">
        <label className="yt-tp-toggle">
          <input
            type="checkbox"
            checked={Boolean(settings.bionicReading)}
            onChange={(e) => onUpdateSetting('bionicReading', e.target.checked)}
          />
          <span>Bionic Reading (bold prefixes)</span>
        </label>
        <label className="yt-tp-toggle">
          <input
            type="checkbox"
            checked={Boolean(settings.highlightNumbers)}
            onChange={(e) => onUpdateSetting('highlightNumbers', e.target.checked)}
          />
          <span>Highlight numbers & O(n)</span>
        </label>
        <label className="yt-tp-toggle">
          <input
            type="checkbox"
            checked={Boolean(settings.readingRuler)}
            onChange={(e) => onUpdateSetting('readingRuler', e.target.checked)}
          />
          <span>Reading ruler bar</span>
        </label>
        <label className="yt-tp-toggle">
          <input
            type="checkbox"
            checked={Boolean(settings.showPhonetics)}
            onChange={(e) => onUpdateSetting('showPhonetics', e.target.checked)}
          />
          <span>Breath // & phonetics</span>
        </label>
      </div>
      <div className="yt-tp-drawer-row">
        <div className="yt-tp-seg">
          <span>Font</span>
          {(['sans', 'mono', 'serif', 'dyslexia'] as const).map((ff) => (
            <button
              key={ff}
              type="button"
              className={`yt-tp-chip ${(settings.fontFamily ?? 'sans') === ff ? 'is-active' : ''}`}
              onClick={() => onUpdateSetting('fontFamily', ff)}
            >
              {ff}
            </button>
          ))}
        </div>
        <div className="yt-tp-seg">
          <span>Weight</span>
          {(['normal', 'medium', 'bold'] as const).map((fw) => (
            <button
              key={fw}
              type="button"
              className={`yt-tp-chip ${
                (settings.fontWeight ?? 'medium') === fw ? 'is-active' : ''
              }`}
              onClick={() => onUpdateSetting('fontWeight', fw)}
            >
              {fw}
            </button>
          ))}
        </div>
        <div className="yt-tp-seg">
          <span>Align</span>
          {(['left', 'center', 'justify'] as const).map((align) => (
            <button
              key={align}
              type="button"
              className={`yt-tp-chip ${
                (settings.textAlign ?? 'left') === align ? 'is-active' : ''
              }`}
              onClick={() => onUpdateSetting('textAlign', align)}
            >
              {align}
            </button>
          ))}
        </div>
        <div className="yt-tp-seg">
          <span>Camera Bullseye</span>
          {(['off', 'top-center', 'top-left', 'top-right'] as const).map((pos) => (
            <button
              key={pos}
              type="button"
              className={`yt-tp-chip ${
                (settings.cameraTargetPosition ?? 'off') === pos ? 'is-active' : ''
              }`}
              onClick={() => onUpdateSetting('cameraTargetPosition', pos)}
            >
              {pos}
            </button>
          ))}
        </div>
        <div className="yt-tp-seg">
          <span>Focus Window</span>
          {([1, 3, 5] as const).map((win) => (
            <button
              key={win}
              type="button"
              className={`yt-tp-chip ${
                (settings.focusWindowSize ?? 3) === win ? 'is-active' : ''
              }`}
              onClick={() => onUpdateSetting('focusWindowSize', win)}
            >
              {win}L
            </button>
          ))}
        </div>
        <label className="yt-tp-slider-group">
          <span>Line height {settings.lineHeight}</span>
          <input
            type="range"
            min={1.2}
            max={2.1}
            step={0.05}
            value={settings.lineHeight}
            onChange={(e) => onUpdateSetting('lineHeight', Number(e.target.value))}
            aria-label="Prompter line height"
          />
        </label>
      </div>
    </div>
  );
}

export function TakesDeckPanel({
  settings,
  currentLine,
  takeNumber,
  fillerCount,
  onTriggerSlateFlash,
  onNextTake,
  onMarkGoldenTake,
  onBeginInlineEdit,
  onUpdateSetting,
  onResetFillers,
}: {
  settings: TeleprompterSettings;
  currentLine: ParsedTranscriptLine | undefined;
  takeNumber: number;
  fillerCount: number;
  onTriggerSlateFlash: () => void;
  onNextTake: () => void;
  onMarkGoldenTake: () => void;
  onBeginInlineEdit: (lineIndex: number, raw: string) => void;
  onUpdateSetting: UpdateSettingFn;
  onResetFillers: () => void;
}) {
  return (
    <div className="yt-tp-deck-panel" data-testid="tp-deck-takes">
      <div className="yt-tp-drawer-row">
        <button
          type="button"
          className="yt-tp-btn is-accent"
          onClick={onTriggerSlateFlash}
          data-testid="tp-slate-btn"
        >
          <Clapperboard size={13} />
          <span>Flash Clapperboard Slate (Take #{takeNumber})</span>
        </button>
        <button type="button" className="yt-tp-btn" onClick={onNextTake}>
          <Plus size={12} />
          <span>Next Take (#{takeNumber + 1})</span>
        </button>
        <button type="button" className="yt-tp-btn" onClick={onMarkGoldenTake}>
          <Star size={12} />
          <span>Mark Golden Take (G)</span>
        </button>
        <button
          type="button"
          className="yt-tp-btn"
          onClick={() => {
            if (currentLine) onBeginInlineEdit(currentLine.index, currentLine.raw);
          }}
        >
          <Edit3 size={12} />
          <span>Edit Current Line (E)</span>
        </button>
      </div>
      <div className="yt-tp-drawer-row">
        <label className="yt-tp-toggle">
          <input
            type="checkbox"
            checked={Boolean(settings.fillerDetector)}
            onChange={(e) => onUpdateSetting('fillerDetector', e.target.checked)}
          />
          <span>Filler-word detector ({fillerCount} detected)</span>
        </label>
        {fillerCount > 0 ? (
          <button type="button" className="yt-tp-chip" onClick={onResetFillers}>
            Reset fillers
          </button>
        ) : null}
        <div className="yt-tp-seg">
          <span>Overtime Alert</span>
          {[0, 5, 10, 15, 20].map((min) => (
            <button
              key={min}
              type="button"
              className={`yt-tp-chip ${
                (settings.overtimeAlertMin ?? 0) === min ? 'is-active' : ''
              }`}
              onClick={() => onUpdateSetting('overtimeAlertMin', min)}
            >
              {min === 0 ? 'Off' : `${min}m`}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function CaptionsDeckPanel({
  settings,
  onExportSrt,
  onExportVtt,
  onCopyChapters,
  onUpdateSetting,
}: {
  settings: TeleprompterSettings;
  onExportSrt: () => void;
  onExportVtt: () => void;
  onCopyChapters: () => void;
  onUpdateSetting: UpdateSettingFn;
}) {
  return (
    <div className="yt-tp-deck-panel" data-testid="tp-deck-captions">
      <div className="yt-tp-drawer-row">
        <button
          type="button"
          className="yt-tp-btn is-accent"
          onClick={onExportSrt}
          data-testid="tp-export-srt-btn"
        >
          <FileText size={12} />
          <span>Export .SRT Subtitles</span>
        </button>
        <button
          type="button"
          className="yt-tp-btn is-accent"
          onClick={onExportVtt}
          data-testid="tp-export-vtt-btn"
        >
          <FileText size={12} />
          <span>Export .VTT Captions</span>
        </button>
        <button
          type="button"
          className="yt-tp-btn"
          onClick={onCopyChapters}
          data-testid="tp-copy-chapters-btn"
        >
          <Hash size={12} />
          <span>Copy YouTube Chapters</span>
        </button>
        <div className="yt-tp-seg">
          <span>PiP Size</span>
          {(['compact', 'webcam', 'standard', 'tall'] as const).map((sz) => (
            <button
              key={sz}
              type="button"
              className={`yt-tp-chip ${
                (settings.pipPresetSize ?? 'standard') === sz ? 'is-active' : ''
              }`}
              onClick={() => onUpdateSetting('pipPresetSize', sz)}
            >
              {sz}
            </button>
          ))}
        </div>
      </div>
      <div className="yt-tp-drawer-row">
        <label className="yt-tp-toggle">
          <input
            type="checkbox"
            checked={Boolean(settings.gamepadEnabled)}
            onChange={(e) => onUpdateSetting('gamepadEnabled', e.target.checked)}
          />
          <span>
            <Gamepad2 size={11} /> Gamepad / Clicker polling
          </span>
        </label>
        <label className="yt-tp-toggle">
          <input
            type="checkbox"
            checked={Boolean(settings.showSubChapterMinimap)}
            onChange={(e) => onUpdateSetting('showSubChapterMinimap', e.target.checked)}
          />
          <span>Cue density minimap on rail</span>
        </label>
        <label className="yt-tp-toggle">
          <input
            type="checkbox"
            checked={Boolean(settings.autoHideControlsOnPlay)}
            onChange={(e) => onUpdateSetting('autoHideControlsOnPlay', e.target.checked)}
          />
          <span>Auto-dim header while playing</span>
        </label>
      </div>
    </div>
  );
}
