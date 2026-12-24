// Reorders the items of one list by pointer, touch or keyboard. Items keep their
// place in the page while one is dragged; the new order is reported on drop.
// Every item carries data-sort-id and has the same size.
globalThis.LinearJobPopupSortable = function createSortable({
  list,
  onMove,
  onRest = () => {},
  isEnabled = () => true,
}) {
  const START_DISTANCE = 6;
  const LONG_PRESS_MS = 350;
  const SETTLE_MS = 160;
  const EDGE = 44;
  let drag = null;
  let settling = false;

  const items = () => [...list.children].filter((item) => item.dataset?.sortId);
  const slotOf = (item) => ({
    left: item.offsetLeft,
    top: item.offsetTop,
    width: item.offsetWidth,
    height: item.offsetHeight,
  });
  const shift = (item, from, to) => {
    item.style.transform =
      from === to ? '' : `translate(${to.left - from.left}px, ${to.top - from.top}px)`;
  };

  function begin() {
    drag.active = true;
    clearTimeout(drag.timer);
    drag.items = items();
    drag.slots = drag.items.map(slotOf);
    drag.from = drag.items.indexOf(drag.item);
    drag.to = drag.from;
    const box = list.getBoundingClientRect();
    drag.grabX = drag.startX - box.left - drag.slots[drag.from].left;
    drag.grabY = drag.startY - box.top - drag.slots[drag.from].top;
    list.classList.add('sorting');
    drag.item.classList.add('dragging');
    try {
      list.setPointerCapture(drag.pointerId);
    } catch {
      // The pointer is already gone; its cancel event ends the drag.
    }
    autoScroll();
  }

  function place() {
    const box = list.getBoundingClientRect();
    const left = drag.x - box.left - drag.grabX;
    const top = drag.y - box.top - drag.grabY;
    const own = drag.slots[drag.from];
    drag.item.style.transform = `translate(${left - own.left}px, ${top - own.top}px)`;
    let nearest = drag.to;
    let best = Infinity;
    drag.slots.forEach((slot, index) => {
      const distance = Math.hypot(slot.left - left, slot.top - top);
      if (distance < best) [nearest, best] = [index, distance];
    });
    if (nearest === drag.to) return;
    drag.to = nearest;
    drag.items.forEach((item, index) => {
      if (item === drag.item) return;
      const rest = index > drag.from ? index - 1 : index;
      shift(item, drag.slots[index], drag.slots[rest >= nearest ? rest + 1 : rest]);
    });
  }

  function autoScroll() {
    if (!drag?.active) return;
    const step = drag.y < EDGE ? -8 : drag.y > globalThis.innerHeight - EDGE ? 8 : 0;
    if (step) {
      const before = globalThis.scrollY;
      globalThis.scrollBy(0, step);
      if (globalThis.scrollY !== before) place();
    }
    globalThis.requestAnimationFrame?.(autoScroll);
  }

  function clear(done) {
    for (const item of done.items) item.style.transform = '';
    done.item.classList.remove('dragging');
    list.classList.remove('sorting');
  }

  function end(commit) {
    const done = drag;
    drag = null;
    if (!done) return;
    clearTimeout(done.timer);
    // After the click that ends a plain press, which needs the item it started on.
    setTimeout(onRest);
    if (!done.active) return;
    // The click that follows a drag must not open the site.
    const swallow = (event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    list.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => list.removeEventListener('click', swallow, { capture: true }), 60);
    if (!commit || done.to === done.from) {
      clear(done);
      return;
    }
    const finish = () => {
      settling = false;
      clear(done);
      onMove(done.item.dataset.sortId, done.to);
    };
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      finish();
      return;
    }
    settling = true;
    done.item.classList.remove('dragging');
    shift(done.item, done.slots[done.from], done.slots[done.to]);
    setTimeout(finish, SETTLE_MS);
  }

  list.addEventListener('pointerdown', (event) => {
    if (drag || settling || !isEnabled() || event.button !== 0 || event.target.closest('button'))
      return;
    const item = event.target.closest('[data-sort-id]');
    if (!item || item.parentElement !== list) return;
    drag = {
      item,
      pointerId: event.pointerId,
      touch: event.pointerType === 'touch',
      active: false,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
    };
    if (drag.touch) drag.timer = setTimeout(begin, LONG_PRESS_MS);
  });

  document.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (!drag.active) {
      if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < START_DISTANCE) return;
      // A finger that moves before the long press is scrolling the page.
      if (drag.touch) {
        end(false);
        return;
      }
      begin();
    }
    place();
  });
  document.addEventListener('pointerup', (event) => {
    if (event.pointerId === drag?.pointerId) end(true);
  });
  document.addEventListener('pointercancel', (event) => {
    if (event.pointerId === drag?.pointerId) end(false);
  });
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || !drag?.active) return;
      event.preventDefault();
      event.stopPropagation();
      end(false);
    },
    true,
  );
  list.addEventListener('dragstart', (event) => event.preventDefault());
  list.addEventListener('contextmenu', (event) => {
    if (drag?.touch) event.preventDefault();
  });
  list.addEventListener(
    'touchmove',
    (event) => {
      if (drag?.active) event.preventDefault();
    },
    { passive: false },
  );

  /** How many items share the first row: 1 in a list. */
  function columns() {
    const all = items();
    const top = all[0]?.offsetTop;
    const wrap = all.findIndex((item) => item.offsetTop !== top);
    return Math.max(1, wrap < 0 ? all.length : wrap);
  }

  list.addEventListener('keydown', (event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || !isEnabled()) return;
    const across = globalThis.getComputedStyle?.(list).direction === 'rtl' ? -1 : 1;
    const step = {
      ArrowLeft: -across,
      ArrowRight: across,
      ArrowUp: -columns(),
      ArrowDown: columns(),
    }[event.key];
    const item = event.target.closest('[data-sort-id]');
    if (!step || !item) return;
    event.preventDefault();
    const all = items();
    const from = all.indexOf(item);
    const to = Math.max(0, Math.min(all.length - 1, from + step));
    if (to !== from) onMove(item.dataset.sortId, to);
  });

  return { isBusy: () => Boolean(drag) || settling };
};
