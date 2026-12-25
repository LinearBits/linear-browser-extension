import { LIMITS, cleanMultiline, cleanText } from './session-kit.js';
import { pageUrl } from './background-snapshot.js';

// The kit is what the dock puts inside the picture: a camera bubble, captions, cards and the
// like. What is switched on lives in session storage and follows the page being recorded, so a
// camera bubble survives a click on a link. How things look is kept in this Chrome profile.
export const KIT_KEY = 'creatorsKit';
export const KIT_PREFS_KEY = 'creatorsKitPrefsV1';
export const KIT_SCRIPTS = ['stage-kit-page.js', 'stage-kit.js'];
export const CAMERA_PAGE = 'camera.html';

const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const unit = (value) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null);
export const ZOOM_STEPS = [1, 1.1, 1.25, 1.5, 1.75, 2];

/** Kit state is rebuilt from known fields only, whoever wrote it. */
export function normalizeKit(value) {
  const kit = value && typeof value === 'object' ? value : {};
  const camera = kit.camera ?? {};
  const at =
    camera.at && unit(camera.at.x) !== null && unit(camera.at.y) !== null
      ? { x: unit(camera.at.x), y: unit(camera.at.y) }
      : null;
  return {
    camera: {
      on: camera.on === true,
      shape: pick(camera.shape, ['circle', 'rounded', 'tall'], 'circle'),
      size: pick(camera.size, ['s', 'm', 'l'], 'm'),
      corner: pick(camera.corner, ['br', 'bl', 'tl', 'tr'], 'br'),
      mirror: camera.mirror !== false,
      at,
    },
    captions: { on: kit.captions?.on === true },
    pointer: {
      size: pick(kit.pointer?.size, [1, 1.5, 2, 3], 1),
      hideWhenStill: kit.pointer?.hideWhenStill === true,
    },
    tidy: { on: kit.tidy?.on === true },
    clickZoom: {
      on: kit.clickZoom?.on === true,
      scale: pick(kit.clickZoom?.scale, [1.2, 1.35, 1.6], 1.35),
    },
    steps: { on: kit.steps?.on === true },
    progress: { on: kit.progress?.on === true },
    zoom: pick(kit.zoom, ZOOM_STEPS, 1),
    muted: kit.muted === true,
  };
}

export function normalizeKitPrefs(value) {
  const prefs = value && typeof value === 'object' ? value : {};
  const look = normalizeKit({
    camera: prefs.camera,
    pointer: prefs.pointer,
    clickZoom: prefs.clickZoom,
  });
  return {
    camera: {
      shape: look.camera.shape,
      size: look.camera.size,
      corner: look.camera.corner,
      mirror: look.camera.mirror,
    },
    pointer: look.pointer,
    clickZoom: { scale: look.clickZoom.scale },
    card: {
      title: cleanText(prefs.card?.title, LIMITS.title),
      subtitle: cleanText(prefs.card?.subtitle, LIMITS.title),
      endTitle: cleanText(prefs.card?.endTitle, LIMITS.title) || 'Thanks for watching',
      endSubtitle: cleanText(prefs.card?.endSubtitle, LIMITS.title),
      tone: pick(prefs.card?.tone, ['dark', 'light'], 'dark'),
    },
    pop: cleanText(prefs.pop, 60),
    typewriter: {
      text:
        typeof prefs.typewriter?.text === 'string'
          ? prefs.typewriter.text.replace(/\r\n?/g, '\n').slice(0, LIMITS.snippet)
          : '',
      speed: pick(prefs.typewriter?.speed, ['slow', 'natural', 'fast'], 'natural'),
    },
  };
}

/** Does this state put anything on, or change anything about, the page? */
export const kitActive = (kit) =>
  kit.camera.on ||
  kit.captions.on ||
  kit.tidy.on ||
  kit.clickZoom.on ||
  kit.steps.on ||
  kit.progress.on ||
  kit.pointer.size !== 1 ||
  kit.pointer.hideWhenStill ||
  kit.zoom !== 1 ||
  kit.muted;

export function createKitHandlers({
  targetTab,
  dockOpen,
  session,
  colorOf,
  tellDock = () => {},
  broadcast,
  now = () => Date.now(),
}) {
  let cached = null;
  let typing = false;
  let cameraFault = '';
  // Camera frames on the recorded page that asked for the picture, by the id each one made up.
  const cameraFrames = new Map();
  // Tabs this worker has put the kit in, and tabs whose zoom or sound it changed.
  const kitted = new Set();
  const touched = new Set();
  let queue = Promise.resolve();
  const serial = (task) => {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  };

  const readPrefs = async () =>
    normalizeKitPrefs((await chrome.storage.local.get(KIT_PREFS_KEY))[KIT_PREFS_KEY]);

  async function read() {
    if (cached) return cached;
    const [{ [KIT_KEY]: saved }, prefs] = await Promise.all([
      chrome.storage.session.get(KIT_KEY),
      readPrefs(),
    ]);
    cached = normalizeKit(
      saved ?? { camera: prefs.camera, pointer: { size: 1 }, clickZoom: prefs.clickZoom },
    );
    return cached;
  }

  async function write(next) {
    cached = normalizeKit(next);
    await chrome.storage.session.set({ [KIT_KEY]: cached });
    return cached;
  }

  async function forPage(kit, tabId) {
    const live = await session.live();
    const at = now();
    return {
      camera: kit.camera,
      captions: kit.captions,
      pointer: kit.pointer,
      tidy: kit.tidy,
      clickZoom: kit.clickZoom,
      steps: kit.steps,
      progress: {
        on: kit.progress.on,
        planned: live.planned,
        running: live.running,
        elapsed: live.banked + (live.running && live.resumedAt ? at - live.resumedAt : 0),
        asOf: at,
        ticks: live.marks.filter((mark) => mark.kind === 'chapter').map((mark) => mark.at),
      },
      accent: colorOf(tabId) ?? '#3ecf8e',
    };
  }

  /** Sends one message to the page's kit, bringing the kit in first when the page has none. */
  async function toPage(tabId, message) {
    const payload = { type: 'creators-kit', ...message };
    try {
      const reply = await chrome.tabs.sendMessage(tabId, payload);
      if (reply && typeof reply === 'object') {
        kitted.add(tabId);
        return reply;
      }
    } catch {
      // No listener yet: the page has no bridge or no kit.
    }
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: KIT_SCRIPTS });
      kitted.add(tabId);
      return (await chrome.tabs.sendMessage(tabId, payload)) ?? { ok: false };
    } catch {
      return { ok: false, error: 'Reload the web page, then try again.' };
    }
  }

  /** Makes the page in front match what is switched on. */
  async function sync() {
    const [kit, tab] = await Promise.all([read(), targetTab()]);
    if (!tab) return { ok: false, error: 'Open a web page first.' };
    if (!kitActive(kit) && !kitted.has(tab.id)) return { ok: true };
    const pageJob = toPage(tab.id, { op: 'apply', state: await forPage(kit, tab.id) });
    if (kit.zoom !== 1 || kit.muted || touched.has(tab.id)) {
      touched.add(tab.id);
      await chrome.tabs.setZoomSettings?.(tab.id, { scope: 'per-tab' }).catch(() => {});
      await chrome.tabs.setZoom?.(tab.id, kit.zoom).catch(() => {});
      await chrome.tabs.update(tab.id, { muted: kit.muted }).catch(() => {});
    }
    return pageJob;
  }

  const view = async () => {
    const kit = await read();
    return { ...kit, typing, cameraFault, active: kitActive(kit) };
  };

  async function oneShot(message, needsDock = true) {
    const tab = await targetTab();
    if (!tab) return { ok: false, error: 'Open a web page first.' };
    if (needsDock && !(await dockOpen())) return { ok: false };
    return toPage(tab.id, { ...message, accent: colorOf(tab.id) ?? '#3ecf8e' });
  }

  async function savePrefs(update) {
    const next = normalizeKitPrefs(update(await readPrefs()));
    await chrome.storage.local.set({ [KIT_PREFS_KEY]: next });
    return next;
  }

  async function kitAction(message) {
    switch (message.action) {
      case 'kit:read':
        return { ok: true, kit: await view(), prefs: await readPrefs() };
      case 'kit:set': {
        const part = message.part;
        if (
          ![
            'camera',
            'captions',
            'pointer',
            'tidy',
            'clickZoom',
            'steps',
            'progress',
            'zoom',
            'muted',
          ].includes(part)
        )
          return { ok: false, error: 'Unknown kit setting.' };
        const kit = await serial(async () => {
          const current = await read();
          const value =
            part === 'zoom' || part === 'muted'
              ? message.value
              : {
                  ...current[part],
                  ...(message.value && typeof message.value === 'object' ? message.value : {}),
                };
          // Picking a corner puts the bubble back where the dock says.
          if (part === 'camera' && message.value?.corner) value.at = null;
          return write({ ...current, [part]: value });
        });
        if (part === 'camera') {
          cameraFault = '';
          await savePrefs((prefs) => ({ ...prefs, camera: kit.camera }));
        } else if (part === 'pointer')
          await savePrefs((prefs) => ({ ...prefs, pointer: kit.pointer }));
        else if (part === 'clickZoom')
          await savePrefs((prefs) => ({ ...prefs, clickZoom: kit.clickZoom }));
        const result = await sync();
        broadcast();
        return result?.ok === false ? result : { ok: true, tidied: result?.tidied ?? 0 };
      }
      case 'kit:prefs':
        await savePrefs((prefs) => ({
          ...prefs,
          ...(message.card && typeof message.card === 'object'
            ? { card: { ...prefs.card, ...message.card } }
            : {}),
          ...(typeof message.pop === 'string' ? { pop: message.pop } : {}),
          ...(message.typewriter && typeof message.typewriter === 'object'
            ? { typewriter: { ...prefs.typewriter, ...message.typewriter } }
            : {}),
        }));
        return { ok: true };
      case 'kit:card': {
        if (message.which === 'hide') return oneShot({ op: 'card-hide' });
        const prefs = await readPrefs();
        const live = await session.live();
        const chapters = live.marks.filter((mark) => mark.kind === 'chapter');
        const card =
          message.which === 'end'
            ? {
                kicker: '',
                title: prefs.card.endTitle,
                subtitle: prefs.card.endSubtitle,
                seconds: 0,
              }
            : message.which === 'chapter'
              ? {
                  kicker: chapters.length ? `Chapter ${chapters.length}` : '',
                  title: chapters.at(-1)?.label ?? '',
                  subtitle: '',
                  seconds: 3,
                }
              : {
                  kicker: '',
                  title: prefs.card.title || live.title,
                  subtitle: prefs.card.subtitle,
                  seconds: 4,
                };
        if (!card.title)
          return {
            ok: false,
            error:
              message.which === 'chapter'
                ? 'Mark a chapter first; its name goes on the card.'
                : 'Write a title for the card first.',
          };
        return oneShot({ op: 'card', ...card, tone: prefs.card.tone });
      }
      case 'kit:pop': {
        const kind = pick(message.kind, ['subscribe', 'like', 'link', 'custom'], 'custom');
        const text = kind === 'custom' ? (await readPrefs()).pop : '';
        return oneShot({ op: 'pop', kind, text });
      }
      case 'kit:react':
        return oneShot({ op: 'react', emoji: cleanText(message.emoji, 12) || '👍' });
      case 'kit:caption':
        if (!(await read()).captions.on) return { ok: false };
        return oneShot({
          op: 'caption',
          text: cleanText(message.text, 400),
          interim: cleanText(message.interim, 200),
        });
      case 'kit:type': {
        const prefs = await readPrefs();
        const text = prefs.typewriter.text;
        if (!cleanMultiline(text, LIMITS.snippet))
          return { ok: false, error: 'Write the text to type first.' };
        const result = await oneShot({ op: 'type', text, speed: prefs.typewriter.speed });
        typing = result?.ok === true;
        broadcast();
        return result;
      }
      case 'kit:type-stop':
        typing = false;
        broadcast();
        return oneShot({ op: 'type-stop' }, false);
      case 'kit:reset':
        return reset();
      case 'kit:camera-offer':
        return cameraOffer(message);
      case 'kit:camera-fault':
        return cameraFailed(message.fault === 'missing' ? 'missing' : 'blocked');
      case 'kit:check':
        return check();
      default:
        return { ok: false, error: 'Unknown kit action.' };
    }
  }

  async function restoreTab(tabId) {
    await chrome.tabs.setZoom?.(tabId, 0).catch(() => {});
    await chrome.tabs.setZoomSettings?.(tabId, { scope: 'per-origin' }).catch(() => {});
    await chrome.tabs.update(tabId, { muted: false }).catch(() => {});
  }

  async function restoreTabs() {
    const tabs = [...touched];
    touched.clear();
    await Promise.all(tabs.map(restoreTab));
  }

  /** Everything off, on every page the kit reached. Looks (shape, size) are kept. */
  async function reset() {
    const prefs = await readPrefs();
    await serial(() =>
      write({ camera: prefs.camera, pointer: { size: 1 }, clickZoom: prefs.clickZoom }),
    );
    typing = false;
    cameraFault = '';
    await Promise.all(
      [...kitted].map((tabId) =>
        chrome.tabs.sendMessage(tabId, { type: 'creators-kit', op: 'reset' }).catch(() => {}),
      ),
    );
    kitted.clear();
    await restoreTabs();
    broadcast();
    return { ok: true };
  }

  /**
   * The dock holds the camera and offers its picture to a frame on the recorded page. The
   * frame never opens the camera itself: inside a web page, Chrome would ask for it in that
   * website's name, and many sites forbid it outright.
   */
  async function cameraOffer(message) {
    const frame = cameraFrames.get(message.peer);
    const [kit, tab] = await Promise.all([read(), targetTab()]);
    if (!frame || !kit.camera.on || tab?.id !== frame.tabId) return { ok: false };
    if (typeof message.sdp !== 'string' || message.sdp.length > 20_000) return { ok: false };
    const reply = await chrome.tabs
      .sendMessage(
        frame.tabId,
        { type: 'creators-camera', op: 'offer', peer: message.peer, sdp: message.sdp },
        frame.documentId ? { documentId: frame.documentId } : { frameId: frame.frameId },
      )
      .catch(() => null);
    return reply?.ok === true && typeof reply.sdp === 'string'
      ? { ok: true, sdp: reply.sdp }
      : { ok: false };
  }

  /** The dock could not open the camera: an empty bubble has no place in a recording. */
  async function cameraFailed(fault) {
    await serial(async () => {
      const current = await read();
      return write({ ...current, camera: { ...current.camera, on: false } });
    });
    cameraFault = fault;
    cameraFrames.clear();
    tellDock({
      type: 'error',
      error:
        fault === 'blocked'
          ? 'Chrome blocked the camera. Allow it for LinearBits Creators, then show the camera again.'
          : 'No camera was found.',
    });
    await sync();
    broadcast();
    return { ok: true };
  }

  /** Messages from the page kit and from the camera frame. Returns undefined when not ours. */
  async function onEvent(message, sender) {
    const tabId = sender?.tab?.id;
    if (typeof tabId !== 'number') return { ok: false };
    const [kit, tab] = await Promise.all([read(), targetTab()]);
    const fromCamera =
      sender.id === chrome.runtime.id && Boolean(sender.url?.startsWith(pageUrl(CAMERA_PAGE)));
    switch (message.event) {
      case 'camera-hello': {
        const peer = message.peer;
        if (
          !fromCamera ||
          !kit.camera.on ||
          tab?.id !== tabId ||
          typeof peer !== 'string' ||
          !/^[\w-]{8,64}$/.test(peer) ||
          !(await dockOpen())
        )
          return { ok: false };
        cameraFrames.delete(peer);
        cameraFrames.set(peer, {
          tabId,
          frameId: sender.frameId,
          documentId: sender.documentId,
        });
        for (const old of [...cameraFrames.keys()].slice(0, -4)) cameraFrames.delete(old);
        tellDock({ type: 'camera', op: 'want', peer });
        return { ok: true };
      }
      case 'camera-moved': {
        const at = message.at;
        if (!kit.camera.on || tab?.id !== tabId || unit(at?.x) === null || unit(at?.y) === null)
          return { ok: false };
        await serial(async () => write({ ...(await read()), camera: { ...kit.camera, at } }));
        return { ok: true };
      }
      case 'step':
        if (!kit.steps.on || tab?.id !== tabId || typeof message.text !== 'string')
          return { ok: false };
        await session.noteStep(message.text);
        return { ok: true };
      case 'typed':
        typing = false;
        broadcast();
        return { ok: true };
      default:
        return { ok: false };
    }
  }

  /** Another tab is being recorded now: the one before gets its page, zoom and sound back. */
  async function leaveOthers(tabId) {
    const left = [...kitted].filter((id) => id !== tabId);
    const changed = [...touched].filter((id) => id !== tabId);
    for (const id of left) kitted.delete(id);
    for (const id of changed) touched.delete(id);
    await Promise.all([
      ...left.map((id) =>
        chrome.tabs.sendMessage(id, { type: 'creators-kit', op: 'reset' }).catch(() => {}),
      ),
      ...changed.map(restoreTab),
    ]);
  }

  /** The page in front changed or finished loading: give it what is switched on. */
  async function onTargetReady() {
    if (!(await dockOpen())) return;
    const tab = await targetTab();
    if (tab) await leaveOthers(tab.id);
    if (kitActive(await read())) await sync();
  }

  /** The take clock or a chapter changed: the progress bar on the page follows. */
  async function onSessionChange() {
    if ((await read()).progress.on && (await dockOpen())) await sync();
  }

  /** The dock closed: the page goes back to how it was. */
  async function release() {
    cached = null;
    typing = false;
    cameraFault = '';
    cameraFrames.clear();
    await chrome.storage.session.remove(KIT_KEY);
    await Promise.all(
      [...kitted].map((tabId) =>
        chrome.tabs.sendMessage(tabId, { type: 'creators-kit', op: 'reset' }).catch(() => {}),
      ),
    );
    kitted.clear();
    await restoreTabs();
  }

  /** What the page itself says about being ready to record. */
  async function check() {
    const tab = await targetTab();
    if (!tab) return { ok: true, linked: false };
    const [zoom, metrics, win] = await Promise.all([
      Promise.resolve(chrome.tabs.getZoom?.(tab.id)).catch(() => 1),
      chrome.tabs.sendMessage(tab.id, { type: 'capture-metrics' }).catch(() => null),
      chrome.windows.get(tab.windowId).catch(() => null),
    ]);
    return {
      ok: true,
      linked: true,
      zoom: Number.isFinite(zoom) ? zoom : 1,
      viewport:
        Number.isFinite(metrics?.innerWidth) && Number.isFinite(metrics?.innerHeight)
          ? { width: metrics.innerWidth, height: metrics.innerHeight }
          : null,
      fullscreen: win?.state === 'fullscreen',
      audible: tab.audible === true,
      muted: tab.mutedInfo?.muted === true,
    };
  }

  const forget = (tabId) => {
    kitted.delete(tabId);
    touched.delete(tabId);
  };
  /** A page that loads again has lost the kit; its tab keeps the zoom and sound it was given. */
  const reloaded = (tabId) => kitted.delete(tabId);

  return {
    kitAction,
    onEvent,
    onTargetReady,
    onSessionChange,
    release,
    forget,
    reloaded,
    view,
    sync,
  };
}
