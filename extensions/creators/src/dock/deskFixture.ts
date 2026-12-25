import type { KitPrefs, KitView, SessionDetail, SessionView } from './deskTypes';

/** A take in progress, as the service worker reports it. Shared by the dock's tests. */
const session: SessionView = {
  rev: 3,
  running: false,
  elapsed: 95_000,
  asOf: Date.now(),
  planned: 300,
  title: 'Two Sum in one pass',
  pages: 2,
  chapters: 1,
  lastChapter: 'The hash map',
  steps: 1,
  run: { total: 2, index: 0, title: 'Home', cue: 'Say hello', next: 'Pricing' },
};

const kit: KitView = {
  camera: { on: false, shape: 'circle', size: 'm', corner: 'br', mirror: true },
  captions: { on: false },
  pointer: { size: 1, hideWhenStill: false },
  tidy: { on: false },
  clickZoom: { on: false, scale: 1.35 },
  steps: { on: false },
  progress: { on: false },
  zoom: 1,
  muted: false,
  typing: false,
  cameraFault: '',
  active: false,
};

const prefs: KitPrefs = {
  card: {
    title: '',
    subtitle: 'A hash map, and why it works',
    endTitle: 'Thanks for watching',
    endSubtitle: '',
    tone: 'dark',
  },
  pop: 'Free cheat sheet below',
  typewriter: { text: 'npm install', speed: 'natural' },
};

const detail: SessionDetail & { ok: true } = {
  ok: true,
  rev: 3,
  session: {
    title: 'Two Sum in one pass',
    running: false,
    planned: 300,
    logPages: true,
    visits: [
      { at: 0, url: 'https://example.com/', host: 'example.com', title: 'Home' },
      { at: 42_000, url: 'https://example.com/pricing', host: 'example.com', title: 'Pricing' },
    ],
    marks: [{ id: 1, at: 30_000, kind: 'chapter', label: 'The hash map' }],
    steps: [{ at: 50_000, text: 'Click “Create project”' }],
  },
  prefs: { logPages: true, usePages: false, planned: 300, intro: '', outro: '' },
  exports: {
    chapters: {
      items: [
        { at: 0, title: 'Intro' },
        { at: 30_000, title: 'The hash map' },
      ],
      problems: ['YouTube shows chapters from 3 up. Mark 1 more.'],
      text: '0:00 Intro\n0:30 The hash map',
    },
    links: 'Home: https://example.com/\nPricing: https://example.com/pricing',
    steps: '1. Click “Create project”',
    notes: '0:00 Intro\n0:30 The hash map\n\nHome: https://example.com/',
  },
  history: [
    {
      id: 'ses_1',
      title: 'Earlier take',
      startedAt: 1_700_000_000_000,
      duration: 600_000,
      pages: 4,
      chapters: 3,
      good: 1,
      retakes: 0,
      steps: 0,
    },
  ],
  run: {
    items: [
      {
        id: 'run_1',
        url: 'https://example.com/',
        host: 'example.com',
        title: 'Home',
        cue: 'Say hello',
      },
      {
        id: 'run_2',
        url: 'https://example.com/pricing',
        host: 'example.com',
        title: 'Pricing',
        cue: '',
      },
    ],
    index: 0,
  },
};

export const deskFixture = { session, kit, prefs, detail };
