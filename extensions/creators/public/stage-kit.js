// The Creators kit on the recorded page: what a creator wants inside the picture. A camera
// bubble, captions, title cards, pop-ups, reactions and a progress bar are drawn here, in a
// closed shadow root, so the page's own styles cannot reach them. Every control stays in the dock.
(() => {
  if (window.top !== window) return;
  const page = globalThis.__linearbitsCreatorsKitPage;
  if (!page) return;

  // A newer copy (after an extension update) takes over; the older one cleans up and goes quiet.
  const RETIRE_EVENT = 'linearbits:creators-kit-retire';
  window.dispatchEvent(new Event(RETIRE_EVENT));
  let retired = false;

  const alive = () => {
    try {
      return Boolean(chrome.runtime?.id);
    } catch {
      return false;
    }
  };
  const tell = (event, detail = {}) => {
    if (retired || !alive()) return;
    void chrome.runtime
      .sendMessage({ type: 'creators-kit-event', event, ...detail })
      .catch(() => {});
  };

  const CSS_TEXT = `
    :host { all: initial; }
    .kit { position: fixed; inset: 0; z-index: 2147483600; pointer-events: none; overflow: hidden;
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
      --accent: #3ecf8e; --ink: #0b1210; color: #fff; }
    .kit * { box-sizing: border-box; }
    .progress { position: absolute; left: 0; right: 0; top: 0; height: 5px; background: rgba(15, 15, 15, 0.28); }
    .progress i { position: absolute; inset: 0 auto 0 0; width: 0; background: var(--accent);
      border-radius: 0 3px 3px 0; transition: width 300ms linear; }
    .progress b { position: absolute; top: 0; bottom: 0; width: 2px; background: rgba(255, 255, 255, 0.85); }
    .progress.is-over i { background: #f97066; }
    .camera { position: absolute; width: var(--size); height: var(--size); overflow: hidden;
      border-radius: 50%; background: #111; pointer-events: auto; cursor: grab; touch-action: none;
      box-shadow: 0 0 0 3px var(--accent), 0 14px 40px rgba(0, 0, 0, 0.38); }
    .camera[data-shape='rounded'] { border-radius: 22px; height: calc(var(--size) * 0.75); }
    .camera[data-shape='tall'] { border-radius: 22px; height: calc(var(--size) * 1.3); }
    .camera.is-dragging { cursor: grabbing; }
    .camera iframe { width: 100%; height: 100%; border: 0; pointer-events: none; }
    .captions { position: absolute; left: 50%; bottom: 7%; max-width: min(82%, 1100px); padding: 10px 18px;
      transform: translateX(-50%); border-radius: 12px; background: rgba(10, 10, 10, 0.82);
      font-weight: 650; font-size: clamp(18px, 2.4vw, 34px); line-height: 1.28; text-align: center;
      text-wrap: balance; opacity: 0; transition: opacity 180ms ease; }
    .captions.is-on { opacity: 1; }
    .captions em { font-style: normal; opacity: 0.62; }
    .card { position: absolute; inset: 0; display: grid; place-items: center; padding: 8vmin;
      background: radial-gradient(120% 90% at 20% 0%, color-mix(in srgb, var(--accent) 26%, #0d0f0e), #0d0f0e 62%);
      opacity: 0; transition: opacity 320ms ease; }
    .card.is-on { opacity: 1; }
    .card[data-tone='light'] { background: radial-gradient(120% 90% at 20% 0%, color-mix(in srgb, var(--accent) 22%, #fff), #fafafa 62%); color: #141414; }
    .card-in { max-width: 1100px; transform: translateY(14px); transition: transform 420ms cubic-bezier(0.2, 0.9, 0.2, 1); }
    .card.is-on .card-in { transform: none; }
    .card small { display: block; margin-bottom: 18px; color: var(--accent); font-weight: 750;
      font-size: clamp(13px, 1.5vw, 20px); letter-spacing: 0.14em; text-transform: uppercase; }
    .card[data-tone='light'] small { color: color-mix(in srgb, var(--accent) 60%, #063321); }
    .card h1 { margin: 0; font-weight: 800; font-size: clamp(34px, 6.2vw, 92px); line-height: 1.02;
      letter-spacing: -0.03em; text-wrap: balance; }
    .card p { margin: 22px 0 0; opacity: 0.78; font-weight: 500; font-size: clamp(16px, 2.1vw, 30px);
      line-height: 1.35; text-wrap: balance; }
    .pops { position: absolute; left: 28px; bottom: 28px; display: grid; gap: 10px; justify-items: start; }
    .pop { display: flex; align-items: center; gap: 12px; padding: 10px 20px 10px 10px; border-radius: 999px;
      background: #111; color: #fff; font-weight: 700; font-size: 20px; line-height: 1;
      box-shadow: 0 12px 34px rgba(0, 0, 0, 0.34), 0 0 0 1px rgba(255, 255, 255, 0.1);
      animation: pop-in 420ms cubic-bezier(0.2, 1.3, 0.3, 1) both; }
    .pop.is-out { animation: pop-out 260ms ease-in both; }
    .pop span { display: grid; place-items: center; width: 40px; height: 40px; border-radius: 50%;
      background: var(--accent); color: var(--ink); }
    .pop svg { width: 22px; height: 22px; }
    .pop[data-kind='subscribe'] span { background: #ff3b30; color: #fff; }
    @keyframes pop-in { from { opacity: 0; transform: translateY(26px) scale(0.92); } }
    @keyframes pop-out { to { opacity: 0; transform: translateY(14px) scale(0.96); } }
    .fx { position: absolute; inset: 0; }
    .fx span { position: absolute; bottom: 12%; font-size: 52px; line-height: 1; will-change: transform, opacity; }
    .fx i { position: absolute; top: -20px; width: 9px; height: 15px; border-radius: 2px; will-change: transform; }
    @media (prefers-reduced-motion: reduce) {
      .card, .card-in, .captions, .progress i { transition: none; }
      .pop, .pop.is-out { animation: none; }
    }
  `;
  const ICONS = {
    subscribe:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>',
    like: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="m19 12-7 7-7-7"/></svg>',
    custom:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z"/></svg>',
  };
  const POP_TEXT = {
    subscribe: 'Subscribe',
    like: 'Like this video',
    link: 'Link in the description',
  };
  const CONFETTI = ['#3ecf8e', '#62e9ff', '#ffe66d', '#ff8dc6', '#c084fc', '#fb923c'];
  const CAMERA_SIZES = { s: 132, m: 196, l: 280 };
  // randomUUID needs a secure page, and plain http pages are recorded too.
  const cameraTicket = [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');

  let host = null;
  let root = null;
  let layer = null;
  let desired = {};
  const timers = new Set();
  const later = (task, ms) => {
    const id = window.setTimeout(() => {
      timers.delete(id);
      task();
    }, ms);
    timers.add(id);
    return id;
  };

  function mount() {
    if (layer?.isConnected) return layer;
    host = document.createElement('div');
    host.id = page.KIT_HOST;
    root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS_TEXT;
    layer = document.createElement('div');
    layer.className = 'kit';
    root.append(style, layer);
    document.documentElement.append(host);
    return layer;
  }
  const part = (name, tag = 'div') => {
    const existing = layer?.querySelector(`:scope > .${name}`);
    if (existing) return existing;
    const element = document.createElement(tag);
    element.className = name;
    mount().append(element);
    return element;
  };
  const drop = (name) => layer?.querySelector(`:scope > .${name}`)?.remove();

  // ── Camera ──────────────────────────────────────────────────────────────────────────
  let cameraAt = null;
  function placeCamera(bubble, camera) {
    const width = CAMERA_SIZES[camera.size] ?? CAMERA_SIZES.m;
    bubble.style.setProperty('--size', `${width}px`);
    bubble.dataset.shape = camera.shape;
    const height = bubble.offsetHeight || width;
    const gap = 24;
    const corner = camera.corner ?? 'br';
    const free = cameraAt ?? camera.at;
    const left = free
      ? free.x * (window.innerWidth - width)
      : corner.endsWith('l')
        ? gap
        : window.innerWidth - width - gap;
    const top = free
      ? free.y * (window.innerHeight - height)
      : corner.startsWith('t')
        ? gap
        : window.innerHeight - height - gap;
    bubble.style.left = `${Math.max(0, Math.round(left))}px`;
    bubble.style.top = `${Math.max(0, Math.round(top))}px`;
  }
  function renderCamera(camera) {
    if (!camera?.on) {
      drop('camera');
      cameraAt = null;
      return;
    }
    const fresh = !layer?.querySelector(':scope > .camera');
    const bubble = part('camera');
    const source = `${chrome.runtime.getURL('camera.html')}#${camera.mirror === false ? 'plain' : 'mirror'}`;
    if (fresh) {
      const frame = document.createElement('iframe');
      frame.title = 'Camera';
      // Only this frame can read its own name: the website cannot, so it cannot copy the frame.
      frame.name = cameraTicket;
      frame.src = source;
      bubble.append(frame);
      bubble.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const box = bubble.getBoundingClientRect();
        const grab = { x: event.clientX - box.left, y: event.clientY - box.top };
        bubble.setPointerCapture(event.pointerId);
        bubble.classList.add('is-dragging');
        const move = (moved) => {
          const maxX = Math.max(1, window.innerWidth - box.width);
          const maxY = Math.max(1, window.innerHeight - box.height);
          cameraAt = {
            x: Math.min(1, Math.max(0, (moved.clientX - grab.x) / maxX)),
            y: Math.min(1, Math.max(0, (moved.clientY - grab.y) / maxY)),
          };
          placeCamera(bubble, desired.camera ?? camera);
        };
        const up = () => {
          bubble.classList.remove('is-dragging');
          bubble.removeEventListener('pointermove', move);
          if (cameraAt) tell('camera-moved', { at: cameraAt });
        };
        bubble.addEventListener('pointermove', move);
        bubble.addEventListener('pointerup', up, { once: true });
        bubble.addEventListener('pointercancel', up, { once: true });
      });
    } else {
      const frame = bubble.querySelector('iframe');
      if (frame && frame.src !== source) frame.src = source;
    }
    // A corner picked in the dock wins over where the bubble was dragged to.
    if (!camera.at) cameraAt = null;
    placeCamera(bubble, camera);
  }
  const onResize = () => {
    const bubble = layer?.querySelector(':scope > .camera');
    if (bubble && desired.camera?.on) placeCamera(bubble, desired.camera);
  };

  // ── Captions ────────────────────────────────────────────────────────────────────────
  let captionTimer = 0;
  function showCaption({ text = '', interim = '' }) {
    if (!desired.captions?.on) return;
    const bar = part('captions');
    const said = `${text} ${interim}`.replace(/\s+/g, ' ').trim();
    if (!said) {
      bar.classList.remove('is-on');
      return;
    }
    // Two lines is all a viewer reads; keep the newest words.
    const words = said.split(' ');
    const shown = words.slice(-16).join(' ');
    const firm = Math.max(0, shown.length - interim.trim().length);
    bar.textContent = '';
    bar.append(shown.slice(0, firm));
    if (firm < shown.length) {
      const soft = document.createElement('em');
      soft.textContent = shown.slice(firm);
      bar.append(soft);
    }
    bar.classList.add('is-on');
    window.clearTimeout(captionTimer);
    captionTimer = window.setTimeout(() => bar.classList.remove('is-on'), 4000);
  }

  // ── Cards, pop-ups and reactions ────────────────────────────────────────────────────
  let cardTimer = 0;
  // A card fills the picture, so ink drawn on the page waits underneath until it goes.
  function coverInk(covered) {
    for (const ink of document.querySelectorAll(
      '#linearbits-cross-site-tools, .recording-tools-root',
    ))
      ink.style.visibility = covered ? 'hidden' : '';
  }
  function hideCard() {
    window.clearTimeout(cardTimer);
    const card = layer?.querySelector(':scope > .card');
    if (!card) return;
    card.classList.remove('is-on');
    later(() => {
      if (card.classList.contains('is-on')) return;
      card.remove();
      if (!layer?.querySelector(':scope > .card')) coverInk(false);
    }, 360);
  }
  function showCard({ kicker = '', title = '', subtitle = '', seconds = 4, tone = 'dark' }) {
    if (!title) return { ok: false, error: 'Write a title for the card first.' };
    drop('card');
    const card = part('card');
    card.dataset.tone = tone === 'light' ? 'light' : 'dark';
    const inner = document.createElement('div');
    inner.className = 'card-in';
    for (const [tag, text] of [
      ['small', kicker],
      ['h1', title],
      ['p', subtitle],
    ]) {
      if (!text) continue;
      const element = document.createElement(tag);
      element.textContent = text;
      inner.append(element);
    }
    card.append(inner);
    coverInk(true);
    // Read a layout value so the first frame is painted before the fade starts.
    void card.offsetWidth;
    card.classList.add('is-on');
    window.clearTimeout(cardTimer);
    if (seconds > 0) cardTimer = window.setTimeout(hideCard, seconds * 1000);
    return { ok: true };
  }

  function showPop({ kind = 'custom', text = '' }) {
    const label = (text || POP_TEXT[kind] || '').slice(0, 60);
    if (!label) return { ok: false, error: 'Write the pop-up text first.' };
    const pops = part('pops');
    while (pops.children.length >= 3) pops.firstElementChild.remove();
    const pop = document.createElement('div');
    pop.className = 'pop';
    pop.dataset.kind = kind;
    const icon = document.createElement('span');
    icon.innerHTML = ICONS[kind] ?? ICONS.custom;
    const words = document.createElement('b');
    words.textContent = label;
    pop.append(icon, words);
    pops.append(pop);
    later(() => {
      pop.classList.add('is-out');
      later(() => pop.remove(), 280);
    }, 4600);
    return { ok: true };
  }

  function react({ emoji = '👍' }) {
    const fx = part('fx');
    if (fx.childElementCount > 160) return { ok: true };
    if (emoji === 'confetti') {
      for (let index = 0; index < (calm.matches ? 0 : 70); index += 1) {
        const piece = document.createElement('i');
        piece.style.left = `${Math.random() * 100}%`;
        piece.style.background = CONFETTI[index % CONFETTI.length];
        fx.append(piece);
        const fall = piece.animate(
          [
            { transform: 'translate3d(0, 0, 0) rotate(0deg)', opacity: 1 },
            {
              transform: `translate3d(${(Math.random() - 0.5) * 240}px, ${window.innerHeight + 60}px, 0) rotate(${540 + Math.random() * 540}deg)`,
              opacity: 0.9,
            },
          ],
          {
            duration: 1700 + Math.random() * 1300,
            delay: Math.random() * 280,
            easing: 'cubic-bezier(0.3, 0.6, 0.6, 1)',
          },
        );
        fall.onfinish = () => piece.remove();
      }
      return { ok: true };
    }
    const bubble = document.createElement('span');
    bubble.textContent = Array.from(String(emoji)).slice(0, 2).join('');
    bubble.style.right = `${6 + Math.random() * 16}%`;
    fx.append(bubble);
    const rise = bubble.animate(
      [
        { transform: 'translate3d(0, 0, 0) scale(0.6)', opacity: 0 },
        { transform: 'translate3d(0, -40px, 0) scale(1.15)', opacity: 1, offset: 0.14 },
        {
          transform: `translate3d(${(Math.random() - 0.5) * 120}px, -${Math.round(window.innerHeight * 0.5)}px, 0) scale(1)`,
          opacity: 0,
        },
      ],
      { duration: calm.matches ? 900 : 2300, easing: 'ease-out' },
    );
    rise.onfinish = () => bubble.remove();
    return { ok: true };
  }

  // ── Progress ────────────────────────────────────────────────────────────────────────
  let progressTimer = 0;
  function renderProgress(progress) {
    window.clearInterval(progressTimer);
    progressTimer = 0;
    if (!progress?.on || !(progress.planned > 0)) {
      drop('progress');
      return;
    }
    const bar = part('progress');
    if (!bar.firstElementChild) bar.append(document.createElement('i'));
    for (const tick of bar.querySelectorAll('b')) tick.remove();
    const total = progress.planned * 1000;
    for (const at of progress.ticks ?? []) {
      if (!(at > 0 && at < total)) continue;
      const tick = document.createElement('b');
      tick.style.left = `${(at / total) * 100}%`;
      bar.append(tick);
    }
    const draw = () => {
      const elapsed = progress.elapsed + (progress.running ? Date.now() - progress.asOf : 0);
      bar.firstElementChild.style.width = `${Math.min(100, (elapsed / total) * 100)}%`;
      bar.classList.toggle('is-over', elapsed > total);
    };
    draw();
    if (progress.running) progressTimer = window.setInterval(draw, 500);
  }

  // ── Page helpers ────────────────────────────────────────────────────────────────────
  const pointer = page.createPointer();
  const tidy = page.createTidy();
  const clickZoom = page.createClickZoom();
  const steps = page.createSteps((text) => tell('step', { text }));
  const typewriter = page.createTypewriter((finished) => tell('typed', { finished }));

  const HEX = /^#[0-9a-f]{6}$/i;
  function apply(next) {
    desired = next && typeof next === 'object' ? next : {};
    const visible =
      desired.camera?.on ||
      desired.captions?.on ||
      (desired.progress?.on && desired.progress.planned > 0);
    if (visible) mount();
    if (layer && HEX.test(desired.accent ?? ''))
      layer.style.setProperty('--accent', desired.accent);
    renderCamera(desired.camera);
    renderProgress(desired.progress);
    if (!desired.captions?.on) drop('captions');
    // Nothing left to draw: the page gets its own DOM back until something is shown again.
    if (!visible && layer && !layer.childElementCount) {
      host?.remove();
      host = null;
      root = null;
      layer = null;
    }
    pointer.apply(desired.pointer);
    tidy.apply(desired.tidy);
    clickZoom.apply(desired.clickZoom);
    steps.apply(desired.steps);
    return { ok: true, kit: true, tidied: tidy.count() };
  }

  function teardown() {
    desired = {};
    for (const id of timers) window.clearTimeout(id);
    timers.clear();
    window.clearTimeout(captionTimer);
    window.clearTimeout(cardTimer);
    window.clearInterval(progressTimer);
    for (const helper of [pointer, tidy, clickZoom, steps, typewriter]) helper.remove();
    coverInk(false);
    host?.remove();
    host = null;
    root = null;
    layer = null;
    cameraAt = null;
  }

  function run(message) {
    switch (message.op) {
      case 'camera-ticket':
        return { ok: message.ticket === cameraTicket };
      case 'ping':
        return { ok: true, kit: true };
      case 'apply':
        return apply(message.state);
      case 'caption':
        showCaption(message);
        return { ok: true };
      case 'card':
        if (HEX.test(message.accent ?? '')) mount().style.setProperty('--accent', message.accent);
        return showCard(message);
      case 'card-hide':
        hideCard();
        return { ok: true };
      case 'pop':
        if (HEX.test(message.accent ?? '')) mount().style.setProperty('--accent', message.accent);
        return showPop(message);
      case 'react':
        return react(message);
      case 'type':
        return typewriter.start(message);
      case 'type-stop':
        typewriter.stop();
        return { ok: true };
      case 'reset':
        teardown();
        return { ok: true, kit: true };
      default:
        return { ok: false, error: 'Unknown kit action.' };
    }
  }

  const onMessage = (message, _sender, sendResponse) => {
    if (retired) return;
    // Closing the dock hands the page back, exactly as it does for marks.
    if (message?.type === 'capture-remote-detached') {
      teardown();
      return;
    }
    if (message?.type !== 'creators-kit') return;
    let result;
    try {
      result = run(message);
    } catch {
      result = { ok: false, error: 'The page could not do that.' };
    }
    sendResponse(result);
  };
  chrome.runtime.onMessage.addListener(onMessage);
  window.addEventListener('resize', onResize);
  window.addEventListener(
    RETIRE_EVENT,
    () => {
      retired = true;
      window.removeEventListener('resize', onResize);
      teardown();
    },
    { once: true },
  );
})();
