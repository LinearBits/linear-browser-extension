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
import { Chip, Palette, Section, Toggle, ToolGrid } from './dockPrimitives';
import type { DockTrayProps } from './dockTrayTypes';

type DockToolGroupTrayProps = Pick<
  DockTrayProps,
  | 'snapshot'
  | 'tool'
  | 'callout'
  | 'onChangeCallout'
  | 'darkness'
  | 'onChangeDarkness'
  | 'send'
  | 'pickAndClose'
> & { id: GroupId };

/** Drawing, shape/callout, zoom/spotlight, and privacy/blur tool group trays. */
export function DockToolGroupTray({
  id,
  snapshot,
  tool,
  callout,
  onChangeCallout,
  darkness,
  onChangeDarkness,
  send,
  pickAndClose,
}: DockToolGroupTrayProps) {
  const group = GROUPS.find((entry) => entry.id === id)!;
  return (
    <>
      <Section title="Tools" wide>
        <ToolGrid tools={group.tools} current={tool} onPick={pickAndClose} />
      </Section>
      {id === 'mark' ? (
        <>
          <Section title="Ink">
            <Palette snapshot={snapshot} send={send} />
          </Section>
          <Section title="Vanishing ink duration">
            <div className="dock-chips">
              {VANISH_DURATIONS.map(([sec, label]) => (
                <Chip
                  key={sec}
                  active={(snapshot?.vanishDuration ?? 3) === sec}
                  onClick={() => send({ type: 'vanish-duration', duration: sec })}
                >
                  {label}
                </Chip>
              ))}
            </div>
          </Section>
          <Section title="Highlight blend mode">
            <div className="dock-chips">
              {HIGHLIGHT_BLENDS.map(([mode, label]) => (
                <Chip
                  key={mode}
                  active={(snapshot?.highlightBlend ?? 'multiply') === mode}
                  onClick={() => send({ type: 'highlight-blend', mode })}
                >
                  {label}
                </Chip>
              ))}
            </div>
          </Section>
        </>
      ) : null}
      {id === 'shape' ? (
        <>
          <Section title="Arrow style">
            <div className="dock-chips">
              {ARROW_STYLES.map(([style, label]) => (
                <Chip
                  key={style}
                  active={(snapshot?.arrowStyle ?? 'straight') === style}
                  onClick={() => send({ type: 'arrow-style', style })}
                >
                  {label}
                </Chip>
              ))}
            </div>
          </Section>
          <Section title="Stamp">
            <div className="dock-stamps" role="group" aria-label="Stamps">
              {STAMP_PRESETS.map((stamp) => (
                <button
                  key={stamp}
                  type="button"
                  className={`dock-stamp ${snapshot?.activeStamp === stamp ? 'is-active' : ''}`}
                  aria-label={`Stamp ${stamp}`}
                  aria-pressed={snapshot?.activeStamp === stamp}
                  onClick={() => {
                    send({ type: 'stamp-char', stamp });
                    pickAndClose('stamp');
                  }}
                >
                  {stamp}
                </button>
              ))}
            </div>
          </Section>
          <Section title="Callout text">
            <form
              className="dock-inline-form"
              onSubmit={(event) => {
                event.preventDefault();
                send({ type: 'text-prompt', text: callout.slice(0, 200) });
                pickAndClose('text');
              }}
            >
              <input
                value={callout}
                maxLength={200}
                aria-label="Callout text"
                onChange={(event) => onChangeCallout(event.target.value)}
              />
              <button type="submit" className="dock-chip">
                Place
              </button>
            </form>
            <div className="dock-row" style={{ marginTop: 6 }}>
              <div className="dock-chips" role="group" aria-label="Callout size">
                {CALLOUT_SIZES.map(([sz, label]) => (
                  <Chip
                    key={sz}
                    active={(snapshot?.calloutSize ?? 'standard') === sz}
                    onClick={() => send({ type: 'callout-style', size: sz })}
                  >
                    {label}
                  </Chip>
                ))}
              </div>
              <div className="dock-chips" role="group" aria-label="Callout theme">
                {CALLOUT_THEMES.map(([th, label]) => (
                  <Chip
                    key={th}
                    active={(snapshot?.calloutTheme ?? 'dark') === th}
                    onClick={() => send({ type: 'callout-style', theme: th })}
                  >
                    {label}
                  </Chip>
                ))}
              </div>
            </div>
            <Palette snapshot={snapshot} send={send} compact />
          </Section>
        </>
      ) : null}
      {id === 'focus' ? (
        <>
          <Section title="Zoom">
            <div className="dock-chips">
              {([1.5, 2, 3] as const).map((scale) => (
                <Chip
                  key={scale}
                  active={snapshot?.zoomScale === scale}
                  onClick={() => send({ type: 'zoom-preset', scale })}
                >
                  {scale}×
                </Chip>
              ))}
              <Chip onClick={() => send({ type: 'reset-zoom' })} title="Reset zoom (0)">
                Reset
              </Chip>
            </div>
          </Section>
          <Section title="Magnifier loupe zoom">
            <div className="dock-chips">
              {LOUPE_FACTORS.map(([factor, label]) => (
                <Chip
                  key={factor}
                  active={(snapshot?.loupeFactor ?? 2.5) === factor}
                  onClick={() => send({ type: 'loupe-config', factor })}
                >
                  {label}
                </Chip>
              ))}
            </div>
          </Section>
          <Section title="Spotlight">
            <div className="dock-chips">
              {(
                [
                  ['rounded', 'Rounded'],
                  ['rect', 'Square'],
                  ['circle', 'Circle'],
                ] as const
              ).map(([shape, label]) => (
                <Chip
                  key={shape}
                  active={snapshot?.spotlightShape === shape}
                  onClick={() => send({ type: 'spotlight-shape', shape })}
                >
                  {label}
                </Chip>
              ))}
              <Toggle
                on={snapshot?.spotlightPulse}
                label="Pulse animation"
                title="Subtle rhythmic breathing pulse to draw viewer focus"
                onClick={() => send({ type: 'toggle-spotlight-pulse' })}
              />
            </div>
            <label className="dock-range">
              <span>Dim {darkness}%</span>
              <input
                type="range"
                min={20}
                max={95}
                step={5}
                value={darkness}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  onChangeDarkness(value);
                  send({ type: 'spotlight-darkness', darkness: value });
                }}
              />
            </label>
          </Section>
          <Section title="Guides">
            <div className="dock-chips">
              <Toggle
                on={snapshot?.readingGuide}
                label="Reading guide"
                onClick={() => send({ type: 'toggle-reading-guide' })}
              />
              <Toggle
                on={snapshot?.crosshair}
                label="Crosshair"
                onClick={() => send({ type: 'toggle-crosshair' })}
              />
            </div>
          </Section>
        </>
      ) : null}
      {id === 'privacy' ? (
        <>
          <Section title="Blur style">
            <div className="dock-chips">
              {BLUR_STYLES.map(([style, label]) => (
                <Chip
                  key={style}
                  active={(snapshot?.blurStyle ?? 'gaussian') === style}
                  onClick={() => send({ type: 'blur-style', style })}
                >
                  {label}
                </Chip>
              ))}
            </div>
          </Section>
          <Section title="Hide private details">
            <div className="dock-chips">
              <Chip
                onClick={() => send({ type: 'auto-redact-secrets' })}
                title="Blur emails, keys and tokens on the page"
              >
                Blur secrets
                {snapshot?.autoRedactedCount ? ` · ${snapshot.autoRedactedCount}` : ''}
              </Chip>
              <Chip
                onClick={() => send({ type: 'restore-zapped' })}
                disabled={!snapshot?.zappedCount}
                title="Bring back elements hidden with the zapper"
              >
                Restore hidden{snapshot?.zappedCount ? ` · ${snapshot.zappedCount}` : ''}
              </Chip>
            </div>
          </Section>
          <Section title="Page">
            <div className="dock-chips">
              <Toggle
                on={snapshot?.freezeAnimations}
                label="Freeze motion"
                onClick={() => send({ type: 'toggle-freeze-animations' })}
              />
              <Toggle
                on={snapshot?.scrollLock}
                label="Lock scroll"
                onClick={() => send({ type: 'toggle-scroll-lock' })}
              />
              <Toggle
                on={snapshot?.autoScroll}
                label="Auto-scroll"
                onClick={() => send({ type: 'toggle-auto-scroll' })}
              />
              <Toggle
                on={snapshot?.designMode}
                label="Edit text"
                title="Type over page text for a take; Clear everything restores it"
                onClick={() => send({ type: 'toggle-design-mode' })}
              />
            </div>
            <div className="dock-chips" role="group" aria-label="Page filter">
              {PAGE_FILTERS.map(([filter, label]) => (
                <Chip
                  key={filter}
                  active={(snapshot?.pageFilter ?? 'none') === filter}
                  onClick={() => send({ type: 'page-filter', filter })}
                >
                  {label}
                </Chip>
              ))}
            </div>
          </Section>
        </>
      ) : null}
    </>
  );
}
