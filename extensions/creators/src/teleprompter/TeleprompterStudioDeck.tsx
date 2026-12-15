import {
  Clapperboard,
  Copy,
  Edit3,
  FileText,
  Gamepad2,
  Hash,
  Keyboard,
  Plus,
  ShieldAlert,
  Star,
  Timer,
} from 'lucide-react';
import { THEMES, clock, type SettingsDeckTab } from './teleprompterModalHelpers';
import type { ParsedTranscriptLine, TeleprompterSettings, YouTubeScriptVersion } from './types';

export interface TeleprompterStudioDeckProps {
  settings: TeleprompterSettings;
  settingsTab: SettingsDeckTab;
  onSelectSettingsTab: (tab: SettingsDeckTab) => void;
  activeVersion: YouTubeScriptVersion;
  versions: YouTubeScriptVersion[];
  hasHost: boolean;
  activeLineIdx: number;
  currentLine: ParsedTranscriptLine | undefined;
  captureRecordingLocked: boolean;
  takeNumber: number;
  fillerCount: number;
  showObsTestBanner: boolean;
  onSwitchVersion: (versionId: string) => void;
  onUpdateSetting: <K extends keyof TeleprompterSettings>(
    key: K,
    value: TeleprompterSettings[K],
  ) => void;
  onSetOpaqueTheme: (theme: TeleprompterSettings['theme']) => void;
  onTapTempo: () => void;
  onAutoFitTargetDuration: (sec: number) => void;
  onTriggerSlateFlash: () => void;
  onNextTake: () => void;
  onMarkGoldenTake: () => void;
  onBeginInlineEdit: (lineIndex: number, raw: string) => void;
  onResetFillers: () => void;
  onExportSrt: () => void;
  onExportVtt: () => void;
  onCopyChapters: () => void;
  onToggleObsTestBanner: () => void;
  onCopySpoken: () => void;
  onOpenShortcuts: () => void;
}

/** 4-tab visual/pacing/takes/captions configuration drawer inside the teleprompter. */
export function TeleprompterStudioDeck({
  settings,
  settingsTab,
  onSelectSettingsTab,
  activeVersion,
  versions,
  hasHost,
  activeLineIdx,
  currentLine,
  captureRecordingLocked,
  takeNumber,
  fillerCount,
  showObsTestBanner,
  onSwitchVersion,
  onUpdateSetting,
  onSetOpaqueTheme,
  onTapTempo,
  onAutoFitTargetDuration,
  onTriggerSlateFlash,
  onNextTake,
  onMarkGoldenTake,
  onBeginInlineEdit,
  onResetFillers,
  onExportSrt,
  onExportVtt,
  onCopyChapters,
  onToggleObsTestBanner,
  onCopySpoken,
  onOpenShortcuts,
}: TeleprompterStudioDeckProps) {
  return (
    <div className="yt-tp-drawer" aria-label="Teleprompter visual settings">
      <div className="yt-tp-drawer-row">
        <select
          className="yt-tp-select"
          value={activeVersion.id}
          onChange={(e) => onSwitchVersion(e.target.value)}
          aria-label="Teleprompter script version"
        >
          {versions.map((v) => (
            <option key={v.id} value={v.id}>
              {v.versionLabel} ({v.durationLabel})
            </option>
          ))}
        </select>
        <select
          className="yt-tp-select"
          value={settings.mode}
          onChange={(e) => onUpdateSetting('mode', e.target.value as TeleprompterSettings['mode'])}
          aria-label="Pacing mode"
        >
          <option value="Auto WPM Karaoke">Auto WPM karaoke</option>
          <option value="Voice Follow (Web Speech)">Voice follow</option>
          <option value="Smooth Scroll">Smooth scroll</option>
          <option value="Manual Step">Manual step</option>
        </select>
        <select
          className="yt-tp-select"
          value={settings.countInSeconds}
          onChange={(event) =>
            onUpdateSetting(
              'countInSeconds',
              Number(event.target.value) as TeleprompterSettings['countInSeconds'],
            )
          }
          aria-label="Teleprompter count-in"
        >
          <option value={0}>No count-in</option>
          <option value={1}>1 s count-in</option>
          <option value={3}>3 s count-in</option>
          <option value={5}>5 s count-in</option>
          <option value={10}>10 s count-in</option>
        </select>
        <label className="yt-tp-slider-group">
          <span>{settings.wpm} wpm</span>
          <input
            type="range"
            min={90}
            max={220}
            step={5}
            value={settings.wpm}
            onChange={(e) => onUpdateSetting('wpm', Number(e.target.value))}
            aria-label="Words per minute speed"
          />
        </label>
        <label className="yt-tp-slider-group">
          <span>{settings.fontSize}px</span>
          <input
            type="range"
            min={22}
            max={64}
            step={2}
            value={settings.fontSize}
            onChange={(e) => onUpdateSetting('fontSize', Number(e.target.value))}
            aria-label="Prompter font size"
          />
        </label>
        <label className="yt-tp-slider-group">
          <span>Eye-line {settings.eyeLinePercent}%</span>
          <input
            type="range"
            min={10}
            max={70}
            step={2}
            value={settings.eyeLinePercent}
            onChange={(e) => onUpdateSetting('eyeLinePercent', Number(e.target.value))}
            aria-label="Eye-line position"
          />
        </label>
      </div>

      <div className="yt-tp-drawer-row">
        {(
          [
            ['showEyeLine', 'Eye-line band'],
            ['showCues', 'Stage cues'],
            ['focusLines', 'Focus lines'],
            ['uppercase', 'All caps'],
            ['mirrorX', 'Mirror ↔'],
            ['mirrorY', 'Mirror ↕'],
            ['popOut', 'Open popped out'],
            ['recordMic', 'Record microphone'],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="yt-tp-toggle">
            <input
              type="checkbox"
              checked={Boolean(settings[key])}
              disabled={key === 'recordMic' && captureRecordingLocked}
              onChange={(e) => onUpdateSetting(key, e.target.checked)}
            />
            <span>{label}</span>
          </label>
        ))}
      </div>

      <div className="yt-tp-drawer-row">
        {settings.theme === 'transparent' ? (
          <label className="yt-tp-slider-group">
            <span>Panel opacity {settings.surfaceOpacity}%</span>
            <input
              type="range"
              min={20}
              max={90}
              step={5}
              value={settings.surfaceOpacity}
              onChange={(e) => onUpdateSetting('surfaceOpacity', Number(e.target.value))}
              aria-label="Transparent panel opacity"
            />
          </label>
        ) : null}
        <div className="yt-tp-seg" role="group" aria-label="Column width">
          <span>Column</span>
          {(['webcam-strip', 'narrow', 'medium', 'wide'] as const).map((width) => (
            <button
              key={width}
              type="button"
              className={`yt-tp-chip ${settings.columnWidth === width ? 'is-active' : ''}`}
              onClick={() => onUpdateSetting('columnWidth', width)}
              aria-pressed={settings.columnWidth === width}
            >
              {width === 'webcam-strip' ? 'Webcam' : width[0]!.toUpperCase() + width.slice(1)}
            </button>
          ))}
        </div>
        <div className="yt-tp-seg" role="group" aria-label="Prompter theme">
          <span>Theme</span>
          {THEMES.map(([theme, label]) => (
            <button
              key={theme}
              type="button"
              className={`yt-tp-chip ${settings.theme === theme ? 'is-active' : ''}`}
              onClick={() => {
                if (theme !== 'transparent') onSetOpaqueTheme(theme);
                onUpdateSetting('theme', theme);
              }}
              aria-pressed={settings.theme === theme}
            >
              {label}
            </button>
          ))}
        </div>
        {hasHost ? null : (
          <div className="yt-tp-seg" role="group" aria-label="In-page layout">
            <span>Layout</span>
            {(['docked', 'floating', 'pill'] as const).map((wm) => (
              <button
                key={wm}
                type="button"
                className={`yt-tp-chip ${settings.windowMode === wm ? 'is-active' : ''}`}
                onClick={() => onUpdateSetting('windowMode', wm)}
                aria-pressed={settings.windowMode === wm}
              >
                {wm === 'docked' ? 'Full' : wm === 'floating' ? 'Under webcam' : 'Pill'}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="yt-tp-deck-tabs" role="tablist" aria-label="Teleprompter studio deck">
        {(
          [
            ['pacing', '1. Pacing & Flow'],
            ['optics', '2. Optics & Bionic'],
            ['takes', '3. Takes & Coaching'],
            ['captions', '4. Captions & Hardware'],
          ] as const
        ).map(([tabId, label]) => (
          <button
            key={tabId}
            type="button"
            role="tab"
            aria-selected={settingsTab === tabId}
            className={`yt-tp-deck-tab ${settingsTab === tabId ? 'is-active' : ''}`}
            onClick={() => onSelectSettingsTab(tabId)}
          >
            {label}
          </button>
        ))}
      </div>

      {settingsTab === 'pacing' ? (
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
      ) : null}

      {settingsTab === 'optics' ? (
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
      ) : null}

      {settingsTab === 'takes' ? (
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
      ) : null}

      {settingsTab === 'captions' ? (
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
      ) : null}

      <div className="yt-tp-drawer-row">
        <button
          type="button"
          className={`yt-tp-btn ${showObsTestBanner ? 'is-active' : ''}`}
          onClick={onToggleObsTestBanner}
          title="Show a loud banner, then check it is missing from your capture preview"
          data-testid="tp-obs-test-btn"
        >
          <ShieldAlert size={13} />
          <span>Capture test</span>
        </button>
        <button
          type="button"
          className="yt-tp-btn"
          onClick={onCopySpoken}
          title="Copy clean spoken script"
        >
          <Copy size={13} />
          <span>Copy script</span>
        </button>
        <button
          type="button"
          className="yt-tp-btn"
          onClick={onOpenShortcuts}
          title="Keyboard shortcuts · ?"
        >
          <Keyboard size={13} />
          <span>Shortcuts</span>
        </button>
        <p className="yt-tp-capture-help">
          Pop out, then record a Chrome tab or window to keep the prompter out of the video.
          Whole-screen capture includes it. Chrome controls tab audio; Mic adds narration. Drawing
          tools appear when recording the Studio tab.
        </p>
      </div>
    </div>
  );
}
