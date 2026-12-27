import { useState } from 'react';
import {
  Bell,
  Camera,
  Captions,
  Eraser,
  FlipHorizontal2,
  Footprints,
  Keyboard,
  Link2,
  ListOrdered,
  MousePointer2,
  PartyPopper,
  Pipette,
  Play,
  RectangleHorizontal,
  Sparkles,
  Square,
  ThumbsUp,
  Type,
  Volume2,
  VolumeX,
  ZoomIn,
} from 'lucide-react';
import { Cell, Field, Section } from './dockPrimitives';
import { TextArea, TrayList, TrayTabs, cycle, useArmed } from './deskPrimitives';
import {
  clockLabel,
  type CameraCorner,
  type CameraShape,
  type CameraSize,
  type PointerSize,
} from './deskTypes';
import type { DockTrayProps } from './dockTrayTypes';

type StudioTab = 'camera' | 'overlays' | 'pointer' | 'guide';

const SHAPES: ReadonlyArray<readonly [CameraShape, string, string]> = [
  ['circle', 'Circle', 'o'],
  ['rounded', 'Wide', 'r'],
  ['tall', 'Tall', 't'],
];
const SIZES: ReadonlyArray<readonly [CameraSize, string, string]> = [
  ['s', 'Small', 'j'],
  ['m', 'Medium', 'k'],
  ['l', 'Large', 'l'],
];
// Laid out like the corners of the screen: Q W above A S.
const CORNERS: ReadonlyArray<readonly [CameraCorner, string, string]> = [
  ['tl', 'Top left', 'q'],
  ['tr', 'Top right', 'w'],
  ['bl', 'Bottom left', 'a'],
  ['br', 'Bottom right', 's'],
];
const POINTERS: ReadonlyArray<readonly [PointerSize, string, string]> = [
  [1, 'Normal', 'n'],
  [1.5, '1.5×', 'm'],
  [2, '2×', 'b'],
  [3, '3×', 'h'],
];
const ZOOM_SCALES = [1.2, 1.35, 1.6] as const;
const TEXT_SIZES = [1, 1.1, 1.25, 1.5, 1.75, 2] as const;
const SPEEDS = ['slow', 'natural', 'fast'] as const;
const REACTIONS = ['👍', '👏', '🔥', '❤️', '🎉', '😂'] as const;

const CAPTION_NOTES = {
  off: 'Captions put your words at the bottom of the picture as you speak.',
  listening: 'Listening. Your words appear at the bottom of the picture.',
  paused: 'Captions paused: Chrome stopped listening. Switch them off and on again.',
  blocked:
    'Chrome blocked the microphone. Allow it for this window, then switch captions on again.',
  unavailable: 'This browser has no speech recognition, so captions cannot run here.',
} as const;

/** The studio: what goes inside the picture, and how the page behaves while you record. */
export function DockStudioTray(props: DockTrayProps) {
  const [tab, setTab] = useState<StudioTab>('camera');
  if (!props.desk.kit)
    return (
      <p className="dock-note is-wide" role="status">
        Connecting…
      </p>
    );
  return (
    <>
      <TrayTabs
        label="Studio"
        current={tab}
        onPick={setTab}
        tabs={[
          ['camera', 'On camera', Camera],
          ['overlays', 'Cards & pop-ups', Sparkles],
          ['pointer', 'Pointer & page', MousePointer2],
          ['guide', 'Type & steps', Keyboard],
        ]}
      />
      {tab === 'camera' ? <CameraTab {...props} /> : null}
      {tab === 'overlays' ? <OverlaysTab {...props} /> : null}
      {tab === 'pointer' ? <PointerTab {...props} /> : null}
      {tab === 'guide' ? <GuideTab {...props} /> : null}
    </>
  );
}

function CameraTab({ desk, captions, camera: feed, linked }: DockTrayProps) {
  const kit = desk.kit;
  if (!kit) return null;
  const camera = kit.camera;
  return (
    <>
      <Section title="Camera bubble" cols={2}>
        <Cell
          shortcut="c"
          icon={Camera}
          primary={!camera.on}
          active={camera.on}
          disabled={!linked}
          title="Your camera in a bubble on the page, so it is part of the recording. Drag it anywhere"
          onClick={() => void desk.setKit('camera', { on: !camera.on })}
        >
          {!camera.on ? 'Show camera' : feed === 'starting' ? 'Starting…' : 'Camera on'}
        </Cell>
        <Cell
          shortcut="m"
          icon={FlipHorizontal2}
          active={camera.mirror}
          title="Mirrored looks natural to you. Switch it off when you hold up text"
          onClick={() => void desk.setKit('camera', { mirror: !camera.mirror })}
        >
          Mirror
        </Cell>
      </Section>
      <Section title="Live captions" cols={1}>
        <Cell
          shortcut="v"
          icon={Captions}
          active={kit.captions.on}
          disabled={!linked}
          title="Chrome’s speech service turns what the microphone hears into text while this is on"
          onClick={() => void desk.setKit('captions', { on: !kit.captions.on })}
        >
          {kit.captions.on ? `Captions on · ${captions}` : 'Show captions'}
        </Cell>
      </Section>
      <Section title="Shape" cols={3}>
        {SHAPES.map(([id, label, key]) => (
          <Cell
            key={id}
            shortcut={key}
            active={camera.shape === id}
            onClick={() => void desk.setKit('camera', { shape: id })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="Size" cols={3}>
        {SIZES.map(([id, label, key]) => (
          <Cell
            key={id}
            shortcut={key}
            active={camera.size === id}
            onClick={() => void desk.setKit('camera', { size: id })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="Corner" cols={4} narrow={2} wide>
        {CORNERS.map(([id, label, key]) => (
          <Cell
            key={id}
            shortcut={key}
            active={camera.corner === id}
            onClick={() => void desk.setKit('camera', { corner: id })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <p
        className={`dock-note is-wide ${kit.cameraFault || captions === 'blocked' ? 'is-warn' : ''}`}
      >
        {kit.cameraFault === 'blocked'
          ? 'Chrome blocked the camera. Allow the camera for LinearBits Creators in Chrome’s site settings, then show it again.'
          : kit.cameraFault === 'missing'
            ? 'No camera was found on this computer.'
            : kit.cameraFault === 'busy'
              ? 'The camera could not start. Close any other app that is using it, then show it again.'
              : kit.cameraFault === 'lost'
                ? 'The camera stopped. Check that it is plugged in, then show it again.'
                : camera.on && feed === 'starting'
              ? 'If Chrome asks for the camera in this window, allow it. The website never gets the camera.'
              : kit.captions.on
                ? CAPTION_NOTES[captions]
                : 'The bubble is drawn on the page, so a tab or window recording picks it up. Nothing is recorded or sent by this extension.'}
      </p>
    </>
  );
}

function OverlaysTab({ desk, action, linked }: DockTrayProps) {
  const kit = desk.kit;
  const prefs = desk.prefs;
  if (!kit || !prefs) return null;
  const card = (which: 'title' | 'chapter' | 'end' | 'hide') => {
    void desk.flushPrefs().then(() => action('kit:card', { which }));
  };
  return (
    <>
      <Section title="Cards fill the picture" cols={4} narrow={2} wide>
        <Cell shortcut="t" icon={Type} primary disabled={!linked} onClick={() => card('title')}>
          Title card
        </Cell>
        <Cell
          shortcut="h"
          icon={RectangleHorizontal}
          disabled={!linked}
          title="Shows the chapter you marked last, for three seconds"
          onClick={() => card('chapter')}
        >
          Chapter card
        </Cell>
        <Cell shortcut="e" icon={Square} disabled={!linked} onClick={() => card('end')}>
          End card
        </Cell>
        <Cell shortcut="x" icon={Eraser} disabled={!linked} onClick={() => card('hide')}>
          Hide card
        </Cell>
      </Section>
      <Section title="Card text" cols={4} narrow={2} wide>
        <Field
          shortcut="i"
          label={desk.session?.title ? `Title (${desk.session.title})` : 'Title'}
          value={prefs.card.title}
          maxLength={120}
          span={2}
          onChange={(title) => desk.savePrefs({ card: { title } })}
        />
        <Field
          shortcut="j"
          label="Line under the title"
          value={prefs.card.subtitle}
          maxLength={120}
          span={2}
          onChange={(subtitle) => desk.savePrefs({ card: { subtitle } })}
        />
        <Field
          shortcut="n"
          label="End card title"
          value={prefs.card.endTitle}
          maxLength={120}
          span={2}
          onChange={(endTitle) => desk.savePrefs({ card: { endTitle } })}
        />
        <Field
          shortcut="d"
          label="End card line"
          value={prefs.card.endSubtitle}
          maxLength={120}
          onChange={(endSubtitle) => desk.savePrefs({ card: { endSubtitle } })}
        />
        <Cell
          shortcut="k"
          title="Dark or light cards"
          onClick={() =>
            desk.savePrefs({ card: { tone: prefs.card.tone === 'dark' ? 'light' : 'dark' } })
          }
        >
          {prefs.card.tone === 'dark' ? 'Dark card' : 'Light card'}
        </Cell>
      </Section>
      <Section title="Pop-ups slide in for five seconds" cols={4} narrow={2} wide>
        <Cell
          shortcut="s"
          icon={Bell}
          disabled={!linked}
          onClick={() => void action('kit:pop', { kind: 'subscribe' })}
        >
          Subscribe
        </Cell>
        <Cell
          shortcut="l"
          icon={ThumbsUp}
          disabled={!linked}
          onClick={() => void action('kit:pop', { kind: 'like' })}
        >
          Like
        </Cell>
        <Cell
          shortcut="b"
          icon={Link2}
          disabled={!linked}
          onClick={() => void action('kit:pop', { kind: 'link' })}
        >
          Link below
        </Cell>
        <Cell
          shortcut="p"
          icon={Sparkles}
          disabled={!linked || !prefs.pop}
          onClick={() => void desk.flushPrefs().then(() => action('kit:pop', { kind: 'custom' }))}
        >
          Your own
        </Cell>
        <Field
          shortcut="o"
          label="Your own pop-up text"
          value={prefs.pop}
          maxLength={60}
          span={4}
          onChange={(pop) => desk.savePrefs({ pop })}
        />
      </Section>
      <Section title="Reactions float up the side of the picture" cols={7} narrow={4} wide>
        {REACTIONS.map((emoji, index) => (
          <Cell
            key={emoji}
            shortcut={`shift+${index + 1}`}
            label={`React with ${emoji}`}
            disabled={!linked}
            onClick={() => void action('kit:react', { emoji })}
          >
            {emoji}
          </Cell>
        ))}
        <Cell
          shortcut="f"
          icon={PartyPopper}
          label="Confetti"
          disabled={!linked}
          onClick={() => void action('kit:react', { emoji: 'confetti' })}
        />
      </Section>
    </>
  );
}

function PointerTab({ desk, send, flash, linked }: DockTrayProps) {
  const kit = desk.kit;
  if (!kit) return null;
  const pickInk = async () => {
    const Picker = (
      window as unknown as { EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> } }
    ).EyeDropper;
    if (!Picker) {
      flash('This browser has no screen color picker.');
      return;
    }
    try {
      const { sRGBHex } = await new Picker().open();
      if (/^#[0-9a-f]{6}$/i.test(sRGBHex)) {
        send({ type: 'custom-color', color: sRGBHex });
        flash(`Ink set to ${sRGBHex.toUpperCase()}.`, true);
      }
    } catch {
      // Esc cancels the picker.
    }
  };
  return (
    <>
      <Section title="Pointer size" cols={4} narrow={2} wide>
        {POINTERS.map(([size, label, key]) => (
          <Cell
            key={size}
            shortcut={key}
            active={kit.pointer.size === size}
            disabled={!linked}
            onClick={() => void desk.setKit('pointer', { size })}
          >
            {label}
          </Cell>
        ))}
      </Section>
      <Section title="While you record" cols={4} narrow={2} wide>
        <Cell
          shortcut="i"
          icon={MousePointer2}
          active={kit.pointer.hideWhenStill}
          disabled={!linked}
          title="The pointer disappears after a few seconds without moving"
          onClick={() => void desk.setKit('pointer', { hideWhenStill: !kit.pointer.hideWhenStill })}
        >
          Hide when still
        </Cell>
        <Cell
          shortcut="z"
          icon={ZoomIn}
          active={kit.clickZoom.on}
          disabled={!linked}
          title="Each click zooms the page toward the pointer for a moment"
          onClick={() => void desk.setKit('clickZoom', { on: !kit.clickZoom.on })}
        >
          Zoom on click
        </Cell>
        <Cell
          shortcut="s"
          disabled={!linked}
          title="How far a click zooms"
          onClick={() =>
            void desk.setKit('clickZoom', {
              scale: cycle(ZOOM_SCALES, kit.clickZoom.scale as never),
            })
          }
        >
          {`Zoom ${kit.clickZoom.scale}×`}
        </Cell>
        <Cell
          shortcut="t"
          icon={Eraser}
          active={kit.tidy.on}
          disabled={!linked}
          title="Hides cookie banners, chat bubbles and scrollbars on the page until you switch it off"
          onClick={() =>
            void desk.setKit('tidy', { on: !kit.tidy.on }).then((result) => {
              if (result.ok && !kit.tidy.on)
                flash(
                  result.tidied
                    ? `Hid ${String(result.tidied)} thing${result.tidied === 1 ? '' : 's'} and the scrollbars.`
                    : 'Scrollbars hidden. No banners or chat bubbles found.',
                  true,
                );
            })
          }
        >
          Tidy page
        </Cell>
      </Section>
      <Section title="Page" cols={3} narrow={1} wide>
        <Cell
          shortcut="p"
          icon={Type}
          active={kit.zoom !== 1}
          disabled={!linked}
          title="Bigger text reads better on a phone. Applies to this tab only and is undone when the dock closes"
          onClick={() => void desk.setKit('zoom', cycle(TEXT_SIZES, kit.zoom as never))}
        >
          {`Text size ${Math.round(kit.zoom * 100)}%`}
        </Cell>
        <Cell
          shortcut="q"
          icon={kit.muted ? VolumeX : Volume2}
          active={kit.muted}
          disabled={!linked}
          onClick={() => void desk.setKit('muted', !kit.muted)}
        >
          {kit.muted ? 'Page muted' : 'Mute page sound'}
        </Cell>
        <Cell
          shortcut="e"
          icon={Pipette}
          disabled={!linked}
          title="Pick any color on the screen as the ink color, such as a brand color"
          onClick={() => void pickInk()}
        >
          Ink from screen
        </Cell>
      </Section>
    </>
  );
}

function GuideTab({ desk, action, linked }: DockTrayProps) {
  const kit = desk.kit;
  const prefs = desk.prefs;
  const [sureText, clearText] = useArmed(() => desk.savePrefs({ typewriter: { text: '' } }));
  const [sureSteps, clearSteps] = useArmed(() => void action('session:clear-steps'));
  if (!kit || !prefs) return null;
  const steps = desk.detail?.session.steps ?? [];
  return (
    <>
      <Section
        title="Typewriter: types this into the field you clicked last"
        cols={3}
        narrow={2}
        wide
      >
        <Cell
          shortcut="g"
          icon={Play}
          primary={!kit.typing}
          active={kit.typing}
          disabled={!linked || (!kit.typing && !prefs.typewriter.text.trim())}
          title="Click a text field on the page, then press this. The text is typed key by key, with no typos"
          onClick={() =>
            void desk.flushPrefs().then(() => action(kit.typing ? 'kit:type-stop' : 'kit:type'))
          }
        >
          {kit.typing ? 'Stop typing' : 'Type it'}
        </Cell>
        <Cell
          shortcut="s"
          title="Typing speed"
          onClick={() =>
            desk.savePrefs({ typewriter: { speed: cycle(SPEEDS, prefs.typewriter.speed) } })
          }
        >
          {`Speed: ${prefs.typewriter.speed}`}
        </Cell>
        <Cell
          shortcut="x"
          icon={Eraser}
          disabled={!prefs.typewriter.text}
          active={sureText}
          onClick={clearText}
        >
          {sureText ? 'Clear it?' : 'Clear text'}
        </Cell>
      </Section>
      <TextArea
        shortcut="t"
        label="Text to type: a command, a prompt, a block of code"
        value={prefs.typewriter.text}
        maxLength={4000}
        rows={3}
        mono
        onChange={(text) => desk.savePrefs({ typewriter: { text } })}
      />
      <Section title={`Step guide · ${steps.length}`} cols={3} narrow={2} wide>
        <Cell
          shortcut="r"
          icon={Footprints}
          active={kit.steps.on}
          disabled={!linked}
          title="Writes a step for each click and field you fill in. What you type is never noted"
          onClick={() => void desk.setKit('steps', { on: !kit.steps.on })}
        >
          {kit.steps.on ? 'Noting steps' : 'Note my steps'}
        </Cell>
        <Cell
          shortcut="c"
          icon={ListOrdered}
          disabled={!steps.length}
          onClick={() => void desk.copy(desk.detail?.exports.steps ?? '', 'the steps')}
        >
          Copy steps
        </Cell>
        <Cell
          shortcut="d"
          icon={Eraser}
          disabled={!steps.length}
          active={sureSteps}
          onClick={clearSteps}
        >
          {sureSteps ? 'Clear them all?' : 'Clear steps'}
        </Cell>
      </Section>
      <TrayList
        label="Steps"
        empty="No steps yet. Switch on “Note my steps”, then click through the task on the page."
      >
        {steps.slice(-40).map((step, index) => (
          <div key={`${step.at}:${index}`} className="dock-row">
            <span className="dock-row-time">{clockLabel(step.at)}</span>
            <span className="dock-row-text">
              <b>{step.text}</b>
            </span>
          </div>
        ))}
      </TrayList>
    </>
  );
}
