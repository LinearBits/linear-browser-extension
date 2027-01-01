import { Copy, Keyboard, ShieldAlert } from 'lucide-react';
import {
  CaptionsDeckPanel,
  OpticsDeckPanel,
  PacingDeckPanel,
  TakesDeckPanel,
} from './TeleprompterDeckTabs';
import { THEMES, type SettingsDeckTab } from './teleprompterModalHelpers';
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
    <div
      id="tp-panel-settings"
      role="tabpanel"
      aria-labelledby="tp-tab-settings"
      className="yt-tp-drawer"
      aria-label="Teleprompter visual settings"
    >
      <div className="yt-tp-drawer-row">
        {versions.length > 1 && (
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
        )}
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
        <PacingDeckPanel
          settings={settings}
          activeLineIdx={activeLineIdx}
          onUpdateSetting={onUpdateSetting}
          onTapTempo={onTapTempo}
          onAutoFitTargetDuration={onAutoFitTargetDuration}
        />
      ) : null}

      {settingsTab === 'optics' ? (
        <OpticsDeckPanel settings={settings} onUpdateSetting={onUpdateSetting} />
      ) : null}

      {settingsTab === 'takes' ? (
        <TakesDeckPanel
          settings={settings}
          currentLine={currentLine}
          takeNumber={takeNumber}
          fillerCount={fillerCount}
          onTriggerSlateFlash={onTriggerSlateFlash}
          onNextTake={onNextTake}
          onMarkGoldenTake={onMarkGoldenTake}
          onBeginInlineEdit={onBeginInlineEdit}
          onUpdateSetting={onUpdateSetting}
          onResetFillers={onResetFillers}
        />
      ) : null}

      {settingsTab === 'captions' ? (
        <CaptionsDeckPanel
          settings={settings}
          onExportSrt={onExportSrt}
          onExportVtt={onExportVtt}
          onCopyChapters={onCopyChapters}
          onUpdateSetting={onUpdateSetting}
        />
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
