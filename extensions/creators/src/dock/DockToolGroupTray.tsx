import { STAMP_PRESETS } from '@linearbits/recording-tools';
import {
  ARROW_STYLES,
  BLUR_STYLES,
  CALLOUT_SIZES,
  CALLOUT_THEMES,
  GROUPS,
  HIGHLIGHT_BLENDS,
  LOUPE_FACTORS,
  PAGE_FILTERS,
  VANISH_DURATIONS,
  type GroupId,
} from './catalog';
import { Cell, Field, InkSections, Section, Swatches, ToolCells } from './dockPrimitives';
import { keyProps } from './shortcuts';
import type { DockTrayProps } from './dockTrayTypes';

type ToolTrayProps = Pick<
  DockTrayProps,
  | 'snapshot'
  | 'tool'
  | 'callout'
  | 'onChangeCallout'
  | 'darkness'
  | 'onChangeDarkness'
  | 'send'
  | 'pickAndClose'
>;

const SPOTLIGHT_SHAPES = [
  ['rounded', 'Rounded', 'o'],
  ['rect', 'Square', 'b'],
  ['circle', 'Circle', 'i'],
] as const;

function MarkOptions({ snapshot, send }: ToolTrayProps) {
  return (
    <>
      <InkSections snapshot={snapshot} send={send} />
      <Section title="Highlight blend">
        {HIGHLIGHT_BLENDS.map(([mode, label, key]) => (
          <Cell
            key={mode}
            shortcut={key}
            active={(snapshot?.highlightBlend ?? 'multiply') === mode}
            onClick={() => send({ type: 'highlight-blend', mode })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="Ink vanishes after" cols={4} narrow={4}>
        {VANISH_DURATIONS.map(([duration, label, key]) => (
          <Cell
            key={duration}
            shortcut={key}
            active={(snapshot?.vanishDuration ?? 3) === duration}
            onClick={() => send({ type: 'vanish-duration', duration })}
          >
            {label}
          </Cell>
        ))}
      </Section>
    </>
  );
}

function ShapeOptions({ snapshot, send, callout, onChangeCallout, pickAndClose }: ToolTrayProps) {
  return (
    <>
      <Swatches snapshot={snapshot} send={send} />
      <Section title="Arrow style">
        {ARROW_STYLES.map(([style, label, key]) => (
          <Cell
            key={style}
            shortcut={key}
            active={(snapshot?.arrowStyle ?? 'straight') === style}
            onClick={() => send({ type: 'arrow-style', style })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="Stamp" cols={8} narrow={4} wide>
        {STAMP_PRESETS.map((stamp, index) => (
          <Cell
            key={stamp}
            shortcut={`shift+${index + 1}`}
            label={`Stamp ${stamp}`}
            active={snapshot?.activeStamp === stamp}
            onClick={() => {
              send({ type: 'stamp-char', stamp });
              pickAndClose('stamp');
            }}
          >
            {stamp}
          </Cell>
        ))}
      </Section>
      <form
        className="dock-form is-wide"
        onSubmit={(event) => {
          event.preventDefault();
          send({ type: 'text-prompt', text: callout.slice(0, 200) });
          pickAndClose('text');
        }}
      >
        <Section title="Callout" cols={4} narrow={4} wide>
          <Field
            shortcut="e"
            label="Callout text"
            value={callout}
            maxLength={200}
            span={3}
            onChange={onChangeCallout}
          />
          <Cell shortcut="p" type="submit" title="Place this callout on the page">
            Place
          </Cell>
        </Section>
      </form>
      <Section title="Callout size">
        {CALLOUT_SIZES.map(([size, label, key]) => (
          <Cell
            key={size}
            shortcut={key}
            active={(snapshot?.calloutSize ?? 'standard') === size}
            onClick={() => send({ type: 'callout-style', size })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="Callout theme">
        {CALLOUT_THEMES.map(([theme, label, key]) => (
          <Cell
            key={theme}
            shortcut={key}
            active={(snapshot?.calloutTheme ?? 'dark') === theme}
            onClick={() => send({ type: 'callout-style', theme })}
          >
            {label}
          </Cell>
        ))}
      </Section>
    </>
  );
}

function FocusOptions({ snapshot, send, darkness, onChangeDarkness }: ToolTrayProps) {
  return (
    <>
      <Section title="Zoom" cols={4} narrow={4}>
        {([1.5, 2, 3] as const).map((scale, index) => (
          <Cell
            key={scale}
            shortcut={String(index + 1)}
            active={snapshot?.zoomScale === scale}
            onClick={() => send({ type: 'zoom-preset', scale })}
          >
            {`${scale}×`}
          </Cell>
        ))}
        <Cell shortcut="0" title="Reset zoom" onClick={() => send({ type: 'reset-zoom' })}>
          Reset
        </Cell>
      </Section>
      <Section title="Magnifier" cols={4} narrow={4}>
        {LOUPE_FACTORS.map(([factor, label, key]) => (
          <Cell
            key={factor}
            shortcut={key}
            active={(snapshot?.loupeFactor ?? 2.5) === factor}
            onClick={() => send({ type: 'loupe-config', factor })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="Spotlight shape">
        {SPOTLIGHT_SHAPES.map(([shape, label, key]) => (
          <Cell
            key={shape}
            shortcut={key}
            active={snapshot?.spotlightShape === shape}
            onClick={() => send({ type: 'spotlight-shape', shape })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title={`Spotlight dim ${darkness}%`}>
        <label className="dock-range" data-keycap="M" title="Dim: press M, then ← and →">
          <input
            type="range"
            aria-label="Spotlight dim"
            min={20}
            max={95}
            step={5}
            value={darkness}
            onChange={(event) => {
              const value = Number(event.target.value);
              onChangeDarkness(value);
              send({ type: 'spotlight-darkness', darkness: value });
            }}
            {...keyProps('m')}
          />
        </label>
        <Cell
          shortcut="p"
          active={Boolean(snapshot?.spotlightPulse)}
          title="A slow pulse that draws the eye to the spotlight"
          onClick={() => send({ type: 'toggle-spotlight-pulse' })}
        >
          Pulse
        </Cell>
      </Section>
      <Section title="Guides" cols={2} wide>
        <Cell
          shortcut="l"
          active={Boolean(snapshot?.readingGuide)}
          onClick={() => send({ type: 'toggle-reading-guide' })}
        >
          Reading guide
        </Cell>
        <Cell
          shortcut="x"
          active={Boolean(snapshot?.crosshair)}
          onClick={() => send({ type: 'toggle-crosshair' })}
        >
          Crosshair
        </Cell>
      </Section>
    </>
  );
}

function PrivacyOptions({ snapshot, send }: ToolTrayProps) {
  return (
    <>
      <Section title="Blur style" cols={2}>
        {BLUR_STYLES.map(([style, label, key]) => (
          <Cell
            key={style}
            shortcut={key}
            active={(snapshot?.blurStyle ?? 'gaussian') === style}
            onClick={() => send({ type: 'blur-style', style })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="Private details" cols={2}>
        <Cell
          shortcut="s"
          title="Blur emails, keys and tokens on the page"
          onClick={() => send({ type: 'auto-redact-secrets' })}
        >
          {`Blur secrets${snapshot?.autoRedactedCount ? ` · ${snapshot.autoRedactedCount}` : ''}`}
        </Cell>
        <Cell
          shortcut="h"
          disabled={!snapshot?.zappedCount}
          title="Bring back hidden elements"
          onClick={() => send({ type: 'restore-zapped' })}
        >
          {`Restore${snapshot?.zappedCount ? ` · ${snapshot.zappedCount}` : ''}`}
        </Cell>
      </Section>
      <Section title="Page" cols={4} narrow={2} wide>
        <Cell
          shortcut="z"
          active={Boolean(snapshot?.freezeAnimations)}
          onClick={() => send({ type: 'toggle-freeze-animations' })}
        >
          Freeze motion
        </Cell>
        <Cell
          shortcut="l"
          active={Boolean(snapshot?.scrollLock)}
          onClick={() => send({ type: 'toggle-scroll-lock' })}
        >
          Lock scroll
        </Cell>
        <Cell
          shortcut="a"
          active={Boolean(snapshot?.autoScroll)}
          onClick={() => send({ type: 'toggle-auto-scroll' })}
        >
          Auto-scroll
        </Cell>
        <Cell
          shortcut="t"
          active={Boolean(snapshot?.designMode)}
          title="Type over page text for a take; Clear everything restores it"
          onClick={() => send({ type: 'toggle-design-mode' })}
        >
          Edit text
        </Cell>
      </Section>
      <Section title="Page filter" cols={5} wide>
        {PAGE_FILTERS.map(([filter, label, key]) => (
          <Cell
            key={filter}
            shortcut={key}
            active={(snapshot?.pageFilter ?? 'none') === filter}
            onClick={() => send({ type: 'page-filter', filter })}
          >
            {label}
          </Cell>
        ))}
      </Section>
    </>
  );
}

const OPTIONS: Record<GroupId, (props: ToolTrayProps) => React.JSX.Element> = {
  mark: MarkOptions,
  shape: ShapeOptions,
  focus: FocusOptions,
  privacy: PrivacyOptions,
};

/** The tools of one group and the options that belong to them. */
export function DockToolGroupTray({ id, ...props }: ToolTrayProps & { id: GroupId }) {
  const Options = OPTIONS[id];
  return (
    <>
      <ToolCells
        tools={GROUPS.find((group) => group.id === id)!.tools}
        current={props.tool}
        onPick={props.pickAndClose}
      />
      <Options {...props} />
    </>
  );
}
