// Het voetbalveld met shirts, slepen en aantikken.
import { h, shirt } from './dom.js';

/**
 * Tikken, slepen, lang indrukken en rechtsklikken op één element, zonder dat ze elkaar hinderen:
 * bewegen is slepen, stilhouden is het menu, loslaten zonder beide is tikken.
 * `onDrop(doel, x, y)` krijgt het element onder de vinger en de positie in procenten van het veld.
 */
export function draggable(el, { onTap, onDrop, onMenu }) {
  el.addEventListener('click', (e) => { if (e.detail === 0) onTap?.(); }); // toetsenbord
  el.classList.add('press');
  if (onDrop) el.classList.add('drag');
  let menuAt = 0, abort = null;
  const menu = () => {
    if (!onMenu || Date.now() - menuAt < 800) return; // aanraakschermen melden lang indrukken soms dubbel
    menuAt = Date.now();
    onMenu();
  };
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); abort?.(); menu(); });
  el.addEventListener('pointerdown', (start) => {
    if (start.button) return;
    let ghost = null, moved = false, held = false;
    const timer = onMenu && setTimeout(() => { held = true; menu(); }, 500);
    abort = () => { held = true; clearTimeout(timer); ghost?.remove(); ghost = null; };
    const move = (e) => {
      if (held || (!moved && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < 9)) return;
      moved = true;
      clearTimeout(timer);
      if (!onDrop) return;
      if (!ghost) {
        ghost = el.cloneNode(true);
        ghost.classList.add('dragging');
        ghost.removeAttribute('data-pid');
        ghost.style.width = el.offsetWidth + 'px';
        document.body.append(ghost);
      }
      ghost.style.left = e.clientX + 'px';
      ghost.style.top = e.clientY + 'px';
    };
    const done = (e) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', done);
      removeEventListener('pointercancel', done);
      clearTimeout(timer);
      abort = null;
      const dragged = !!ghost;
      ghost?.remove();
      if (e.type === 'pointercancel' || held) return;
      if (!moved) return onTap?.();
      if (!dragged) return;
      const hit = document.elementFromPoint(e.clientX, e.clientY);
      const pitch = hit?.closest('.pitch');
      const r = pitch?.getBoundingClientRect();
      onDrop(hit, r && ((e.clientX - r.left) / r.width) * 100, r && ((e.clientY - r.top) / r.height) * 100);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', done);
    addEventListener('pointercancel', done);
  });
  return el;
}

/**
 * slots: [{x,y,role}], field: [spelerId|null]
 * info(id) -> { name, number, sub, marks: [], dim }
 */
export function pitch({ slots, field, info, selected, ready, onTap, onDrop, onMenu }) {
  const spots = slots.map((slot, i) => {
    const id = field[i];
    const p = id ? info(id) : null;
    const el = h('button', {
      type: 'button',
      class: `spot${id ? '' : ' empty'}${selected === i ? ' selected' : ''}${ready?.(i) ? ' ready' : ''}${p?.dim ? ' dim' : ''}`,
      'data-pid': id,
      style: `left:${slot.x}%;top:${slot.y}%`,
      'data-slot': i,
      'aria-label': p ? `${p.name}, ${slot.role}` : `Vrije positie ${slot.role}`,
    },
      h('span', { class: 'kit' },
        shirt(slot.role === 'K', !id),
        h('span', { class: 'num' }, p ? p.number ?? '' : slot.role),
        p?.marks),
      h('span', { class: 'plate' }, p ? p.name : 'Vrij'),
      p?.sub && h('span', { class: 'sub' }, p.sub));
    return draggable(el, { onTap: () => onTap(id, i), onMenu: id && onMenu ? () => onMenu(id, i) : null, onDrop: onDrop && id ? (hit, x, y) => onDrop({ id, slot: i }, hit, x, y) : null });
  });
  return h('div', { class: 'pitch' },
    h('div', { class: 'lines', 'aria-hidden': 'true' }, ['outer', 'half', 'circle', 'spotmark', 'box up', 'box down', 'goal up', 'goal down', 'arc up', 'arc down', 'corner tl', 'corner tr', 'corner bl', 'corner br'].map((c) => h('i', { class: c }))),
    spots);
}

/** Waar is er losgelaten? */
export function dropTarget(hit) {
  const spot = hit?.closest('[data-slot]');
  if (spot) return { slot: +spot.dataset.slot };
  const player = hit?.closest('[data-player]');
  if (player) return { player: player.dataset.player };
  if (hit?.closest('[data-bench]')) return { bench: true };
  if (hit?.closest('.pitch')) return { pitch: true };
  return null;
}
