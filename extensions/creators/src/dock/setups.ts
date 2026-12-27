import {
  DOCK_EDGES,
  RECORDING_SIZES,
  SAFE_FRAMES,
  isDockEdge,
  type DockEdge,
  type RecordingSize,
} from './catalog';
import type { CameraCorner, CameraShape, CameraSize, PointerSize } from './deskTypes';

// A setup is the choices a creator makes before every take, kept under one name.

export const SETUPS_KEY = 'captureDockSetupsV1';
export const MAX_SETUPS = 12;

type SafeFrame = (typeof SAFE_FRAMES)[number][0];
export type CountIn = 0 | 1 | 3 | 5 | 10;

export interface SetupLook {
  edge: DockEdge;
  size: RecordingSize;
  hideTabs: boolean;
  frame: SafeFrame;
  camera: { on: boolean; shape: CameraShape; size: CameraSize; corner: CameraCorner };
  captions: boolean;
  pointer: PointerSize;
  countIn: CountIn;
}

export interface DockSetup {
  id: string;
  name: string;
  look: SetupLook;
}

const PLAIN: SetupLook = {
  edge: 'bottom-center',
  size: 'fit',
  hideTabs: false,
  frame: 'off',
  camera: { on: false, shape: 'circle', size: 'm', corner: 'br' },
  captions: false,
  pointer: 1,
  countIn: 0,
};

export const READY_SETUPS: readonly DockSetup[] = [
  {
    id: 'code-lesson',
    name: 'Code lesson',
    look: {
      ...PLAIN,
      edge: 'left',
      size: '1080p',
      hideTabs: true,
      camera: { on: true, shape: 'circle', size: 's', corner: 'br' },
      pointer: 1.5,
      countIn: 3,
    },
  },
  {
    id: 'product-demo',
    name: 'Product demo',
    look: { ...PLAIN, size: '1080p', hideTabs: true, pointer: 2, countIn: 3 },
  },
  {
    id: 'talking-head',
    name: 'Talking head',
    look: {
      ...PLAIN,
      size: '1080p',
      hideTabs: true,
      camera: { on: true, shape: 'tall', size: 'l', corner: 'br' },
      captions: true,
      countIn: 5,
    },
  },
  {
    id: 'vertical-clip',
    name: 'Vertical clip',
    look: {
      ...PLAIN,
      edge: 'right',
      size: '1080p',
      hideTabs: true,
      frame: '9:16',
      captions: true,
      pointer: 2,
      countIn: 3,
    },
  },
  {
    id: 'small-screen',
    name: 'Small screen',
    look: { ...PLAIN, size: '720p', hideTabs: true, pointer: 1.5, countIn: 3 },
  },
  { id: 'plain', name: 'Plain page', look: PLAIN },
];

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
const pick = <T>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

/** A saved look is rebuilt from known values only. */
function readLook(raw: unknown): SetupLook {
  const look = record(raw);
  const camera = record(look['camera']);
  return {
    edge: isDockEdge(look['edge']) ? look['edge'] : PLAIN.edge,
    size: pick(
      look['size'],
      RECORDING_SIZES.map(([id]) => id),
      PLAIN.size,
    ),
    hideTabs: look['hideTabs'] === true,
    frame: pick(
      look['frame'],
      SAFE_FRAMES.map(([id]) => id),
      PLAIN.frame,
    ),
    camera: {
      on: camera['on'] === true,
      shape: pick(camera['shape'], ['circle', 'rounded', 'tall'], PLAIN.camera.shape),
      size: pick(camera['size'], ['s', 'm', 'l'], PLAIN.camera.size),
      corner: pick(camera['corner'], ['br', 'bl', 'tl', 'tr'], PLAIN.camera.corner),
    },
    captions: look['captions'] === true,
    pointer: pick(look['pointer'], [1, 1.5, 2, 3], PLAIN.pointer),
    countIn: pick(look['countIn'], [0, 1, 3, 5, 10], PLAIN.countIn),
  };
}

export const cleanName = (name: string) => name.replace(/\s+/g, ' ').trim().slice(0, 40);

export function readSetups(raw: unknown): DockSetup[] {
  const seen = new Set<string>();
  return (Array.isArray(raw) ? raw : [])
    .map(record)
    .map((item) => ({
      id: typeof item['id'] === 'string' ? item['id'].slice(0, 80) : '',
      name: typeof item['name'] === 'string' ? cleanName(item['name']) : '',
      look: readLook(item['look']),
    }))
    .filter(({ id, name }) => {
      if (!id || !name || seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .slice(0, MAX_SETUPS);
}

/** How a hidden camera would look changes nothing on the page, so it does not count. */
export function sameLook(a: SetupLook, b: SetupLook): boolean {
  const seen = ({ camera, ...look }: SetupLook) =>
    JSON.stringify([
      look.edge,
      look.size,
      look.hideTabs,
      look.frame,
      look.captions,
      look.pointer,
      look.countIn,
      camera.on && [camera.shape, camera.size, camera.corner],
    ]);
  return seen(a) === seen(b);
}

const CAMERA_WORDS = { circle: 'round', rounded: 'wide', tall: 'tall' } as const;

/** What a setup does, in words, so nobody has to press it to find out. */
export function describeLook(look: SetupLook): string {
  const edge = DOCK_EDGES.find(([id]) => id === look.edge)![1].toLowerCase();
  const size = RECORDING_SIZES.find(([id]) => id === look.size)![1];
  return [
    size,
    look.hideTabs ? 'no tabs' : '',
    look.frame === 'off' ? '' : `${look.frame} guide`,
    look.camera.on ? `${CAMERA_WORDS[look.camera.shape]} camera` : 'no camera',
    look.captions ? 'captions' : '',
    look.pointer === 1 ? '' : `${look.pointer}× pointer`,
    look.countIn ? `${look.countIn} s count-in` : '',
    `dock ${look.edge === 'left' || look.edge === 'right' ? 'on the' : 'at the'} ${edge}`,
  ]
    .filter(Boolean)
    .join(', ');
}
