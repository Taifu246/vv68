// Kleine DOM-hulpjes. Teksten gaan altijd via textNodes (nooit innerHTML met gebruikersdata).

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') continue;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false).map((c) => (c instanceof Node ? c : String(c))));
  if (props?.value != null) el.value = props.value;
  return el;
}

const NS = 'http://www.w3.org/2000/svg';
export function svg(tag, attrs, ...children) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
  el.append(...children.flat().filter((c) => c != null));
  return el;
}

const ICONS = {
  lineup: 'M4 3h16v18H4zM4 12h16M9 3v3h6V3M9 21v-3h6v3M12 12m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0',
  match: 'M12 21a8 8 0 1 0 0-16a8 8 0 0 0 0 16zM12 9v4l3 2M9 2h6',
  undo: 'M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6',
  redo: 'M15 7l5 5-5 5M20 12H10a6 6 0 0 0-6 6',
  share: 'M12 15V3M8 7l4-4 4 4M5 12v8h14v-8',
  swap: 'M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4',
  plus: 'M12 5v14M5 12h14',
  lock: 'M6 11h12v10H6zM8 11V8a4 4 0 0 1 8 0v3',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14',
  ball: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 8.5l3.5 2.5-1.4 4h-4.2l-1.4-4zM12 3v5.5M20.6 9.5l-5.1 1.5M17.3 19.3l-3.2-4.3M6.7 19.3l3.2-4.3M3.4 9.5L8.5 11',
  assist: 'M4 17l8-2.5 3-8.5 3 1v7l2 3v2H4zM4 7h6M3 11h5',
  move: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3',
  remove: 'M6 6l12 12M18 6L6 18',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  card: 'M7 4h10v16H7z',
  injury: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
  captain: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM15 9.5a4 4 0 1 0 0 5',
  bench: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  user: 'M12 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8zM4 21c1-6 15-6 16 0',
  back: 'M15 5l-7 7 7 7',
  wand: 'M4 20L15 9M13 7l4 4M18 3v4M16 5h4M7 4v3M5.5 5.5h3M19 14v3M17.5 15.5h3',
  stats: 'M5 20v-8M12 20V4M19 20v-11',
  gear: 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6zM19.4 13.5l2 1.5-2 3.5-2.4-1a7 7 0 0 1-2.4 1.4L14.2 21h-4l-.4-2.1a7 7 0 0 1-2.4-1.4l-2.4 1-2-3.5 2-1.5a7 7 0 0 1 0-3l-2-1.5 2-3.5 2.4 1a7 7 0 0 1 2.4-1.4L10.2 3h4l.4 2.1a7 7 0 0 1 2.4 1.4l2.4-1 2 3.5-2 1.5a7 7 0 0 1 0 3z',
};
export const icon = (name) => svg('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' }, svg('path', { d: ICONS[name] }));

/** Shirt uit de bestaande app: blauw met witte mouwen, keeper rood. */
export function shirt(keeper, empty) {
  const body = empty ? 'rgba(255,255,255,.16)' : keeper ? '#e11515' : '#1d54c4';
  const sleeve = empty ? 'rgba(255,255,255,.22)' : keeper ? '#e11515' : '#fff';
  const yoke = empty ? 'rgba(255,255,255,.1)' : '#fff';
  const p = (d, fill, stroke = true) => svg('path', { d, fill, ...(stroke && { stroke: '#0a2260', 'stroke-width': 1.8, 'stroke-linejoin': 'round' }) });
  return svg('svg', { viewBox: '10 6 100 106', class: 'shirt', 'aria-hidden': 'true' },
    p('M32,20 L14,36 L23,60 L38,53 L36,32 Z', sleeve),
    p('M88,20 L106,36 L97,60 L82,53 L84,32 Z', sleeve),
    p('M32,20 C39,15 43,13 47,11 C52,21 68,21 73,11 C77,13 81,15 88,20 L85,52 L87,106 C69,111 51,111 33,106 L35,52 Z', body),
    p('M32,20 C39,15 43,13 47,11 L43,40 L34,40 Z', yoke, false),
    p('M88,20 C81,15 77,13 73,11 L77,40 L86,40 Z', yoke, false),
    p('M35,52 L38,52 L39,105 L34,104 Z', yoke, false),
    p('M85,52 L82,52 L81,105 L86,104 Z', yoke, false),
    p('M47,11 C52,21 68,21 73,11 L69,9 C65,17 55,17 51,9 Z', '#fff'),
    svg('rect', { x: 47, y: 33, width: 9, height: 7, rx: 1.6, fill: empty ? 'none' : '#fff' }));
}

export function button(label, onclick, cls = '', props = {}) {
  return h('button', { type: 'button', class: 'btn ' + cls, onclick, ...props }, label);
}

export function segmented(options, value, onChange) {
  return h('div', { class: 'seg', role: 'group' }, options.map(([v, label]) =>
    h('button', { type: 'button', class: v === value ? 'on' : '', 'aria-pressed': String(v === value), onclick: () => onChange(v) }, label)));
}

export function field(label, input) {
  return h('label', { class: 'field' }, h('span', {}, label), input);
}

/**
 * Tekstveld met eerder ingevoerde waarden als suggesties.
 * `onInput` bij elk teken, `onCommit` als het veld klaar is, `onPick` bij een aangetikte suggestie.
 */
export function suggestField(label, { value = '', options, placeholder, maxlength = 60, onInput, onCommit, onPick }) {
  const list = h('div', { class: 'suggest' });
  const input = h('input', { value, maxlength, placeholder, autocomplete: 'off',
    oninput: () => { onInput?.(input.value); refresh(); }, onchange: () => onCommit?.(input.value) });
  const refresh = () => {
    const q = input.value.trim().toLowerCase();
    list.replaceChildren(...options.filter((o) => o.toLowerCase() !== q && o.toLowerCase().includes(q)).slice(0, 5).map((o) =>
      h('button', { type: 'button', class: 'chip', onpointerdown: (e) => e.preventDefault(), onclick: () => {
        input.value = o;
        onInput?.(o);
        (onPick ?? onCommit)?.(o);
        refresh();
      } }, o)));
  };
  refresh();
  return h('div', { class: 'field' }, h('label', { class: 'field' }, h('span', {}, label), input), list);
}

export function select(options, value, onchange, props = {}) {
  return h('select', { ...props, value: value ?? '', onchange: (e) => onchange(e.target.value) },
    options.map(([v, label]) => h('option', { value: v }, label)));
}

// ---------- Klein contextmenu bij een speler ----------
let openPopover = null;
/** `onDismiss` wordt aangeroepen als het menu door een tik ernaast of Escape sluit. */
export function popover(anchor, content, onDismiss) {
  closePopover();
  const el = h('div', { class: 'popover', role: 'menu' }, content);
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth, hgt = el.offsetHeight;
  el.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  el.style.top = Math.max(8, r.bottom + hgt + 8 < innerHeight ? r.bottom + 4 : Math.min(r.top - hgt - 4, innerHeight - hgt - 8)) + 'px';
  const outside = (e) => {
    if (el.contains(e.target)) return;
    closePopover();
    onDismiss?.();
  };
  const esc = (e) => { if (e.key === 'Escape') { closePopover(); onDismiss?.(); } };
  addEventListener('pointerdown', outside, true);
  addEventListener('keydown', esc);
  openPopover = () => { el.remove(); removeEventListener('pointerdown', outside, true); removeEventListener('keydown', esc); };
}
export function closePopover() {
  openPopover?.();
  openPopover = null;
}

// ---------- Paneel onderin ----------
let openSheet = null;
/** `build(redraw, close)` geeft de inhoud. Eén paneel tegelijk. */
export function sheet(title, build) {
  closeSheet();
  closePopover();
  const body = h('div', { class: 'sheet-body' });
  const heading = h('h2', {});
  const panel = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' },
    h('header', {}, heading, button('Sluiten', () => closeSheet(), 'ghost small')), body);
  const back = h('div', { class: 'backdrop', onpointerdown: (e) => { if (e.target === back) closeSheet(); } }, panel);
  const redraw = () => {
    const top = panel.scrollTop;
    heading.textContent = typeof title === 'function' ? title() : title;
    body.replaceChildren(...[build(redraw, closeSheet)].flat(Infinity).filter(Boolean));
    panel.scrollTop = top;
  };
  const esc = (e) => { if (e.key === 'Escape') closeSheet(); };
  addEventListener('keydown', esc);
  openSheet = () => { back.remove(); removeEventListener('keydown', esc); };
  redraw();
  document.body.append(back);
}
export function closeSheet() {
  openSheet?.();
  openSheet = null;
}

export function confirmSheet(title, text, yes, onYes, danger = false) {
  sheet(title, (redraw, close) => [
    h('p', {}, text),
    h('div', { class: 'row end' }, button('Annuleren', close), button(yes, () => { close(); onYes(); }, danger ? 'danger' : 'primary')),
  ]);
}

let toastTimer;
export function toast(message, action) {
  document.querySelector('.toast')?.remove();
  // Een melding mag nooit een knop bedekken die je net nodig hebt. Op het hoofdscherm staat
  // ongedaan maken al op het veld; daar is de melding alleen tekst en laat ze tikken door.
  const inSheet = !!document.querySelector('.backdrop');
  if (!inSheet && action?.[0] === 'Ongedaan maken') action = null;
  const el = h('div', { class: `toast${inSheet ? ' insheet' : ''}`, role: 'status' }, h('span', {}, message),
    action && h('button', { type: 'button', onclick: () => { el.remove(); action[1](); } }, action[0]));
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), action ? 6000 : 3500);
}

export const fmtDate = (d, long = false) => new Date(d + 'T12:00').toLocaleDateString('nl-NL',
  long ? { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } : { weekday: 'short', day: 'numeric', month: 'short' });
export const matchTitle = (m) => `${m.home ? 'Thuis' : 'Uit'} tegen ${m.opponent || 'onbekend'}`;
