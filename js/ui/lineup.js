// Opstellingsacties: formatie, ruilen, aanwezigheid, wisselschema en delen.
import * as store from '../store.js';
import { FORMATIONS, slotsOf } from '../model.js';
import { planSubs, assign, subMoments } from '../planner.js';
import { h, button, sheet, toast, matchTitle } from './dom.js';
import { dropTarget } from './pitch.js';
import { editMatch, playerSheet } from './common.js';
import { lineupImage, shareFile } from './image.js';

const keeperLast = (slot) => (slot === 10 ? 'K' : null);

/** Zet spelers over naar een andere formatie: ieder naar de dichtstbijzijnde plek. */
export function changeFormation(id) {
  editMatch('Formatie', (m) => {
    const old = slotsOf(m);
    if (id === 'vrij') m.freeSlots = old.map((s) => ({ x: s.x, y: s.y }));
    const next = id === 'vrij' ? old : FORMATIONS[id].slots;
    const cost = old.map((o, i) => next.map((n, j) => (keeperLast(i) || n.role === 'K' ? (i === 10 && n.role === 'K' ? -1e6 : 1e6) : (o.x - n.x) ** 2 + (o.y - n.y) ** 2)));
    const to = assign(cost);
    const lineup = Array(11).fill(null);
    m.lineup.forEach((pid, i) => { lineup[to[i]] = pid; });
    m.lineup = lineup;
    m.formation = id;
  });
}

export function formationSheet(match) {
  sheet('Formatie', (redraw, close) => h('div', { class: 'formations' }, Object.entries(FORMATIONS).map(([id, f]) =>
    h('button', { type: 'button', class: 'formation' + (match.formation === id ? ' on' : ''), onclick: () => { close(); changeFormation(id); } },
      h('span', { class: 'mini' }, (f.slots || slotsOf(match)).map((s) => h('i', { class: s.role === 'K' ? 'gk' : '', style: `left:${s.x}%;top:${s.y}%` }))),
      h('b', {}, f.label)))));
}

// ---------- Verplaatsen ----------
/** a en b zijn {slot} (veld) of {player} (bank). */
export function swap(a, b) {
  editMatch('Opstelling', (m) => {
    if (a.slot != null && b.slot != null) [m.lineup[a.slot], m.lineup[b.slot]] = [m.lineup[b.slot], m.lineup[a.slot]];
    else if (a.slot != null && b.player) m.lineup[a.slot] = b.player;
    else if (b.slot != null && a.player) m.lineup[b.slot] = a.player;
    else if (a.player && b.player) {
      const i = m.present.indexOf(a.player), j = m.present.indexOf(b.player);
      [m.present[i], m.present[j]] = [m.present[j], m.present[i]];
    }
  });
}

export function drop(source, hit, x, y, match) {
  const to = dropTarget(hit);
  if (!to) return;
  if (to.slot != null || to.player) return swap(source, to);
  if (to.bench && source.slot != null) return editMatch('Naar de bank', (m) => { m.lineup[source.slot] = null; });
  if (to.pitch && match.formation === 'vrij' && source.slot != null && source.slot !== 10) {
    editMatch('Positie verplaatst', (m) => {
      m.freeSlots[source.slot] = { x: Math.round(Math.max(9, Math.min(91, x))), y: Math.round(Math.max(8, Math.min(78, y))) };
    });
  }
}

// ---------- Aanwezigheid ----------
export function setPresent(m, id, on) {
  if (on && !m.present.includes(id)) m.present.push(id);
  if (!on) {
    m.present = m.present.filter((x) => x !== id);
    m.lineup = m.lineup.map((x) => (x === id ? null : x));
    m.locked = m.locked.filter((x) => x !== id);
    if (m.captain === id) m.captain = null;
  }
}

export function attendanceSheet() {
  sheet(() => `Aanwezig: ${store.activeMatch().present.length} spelers`, (redraw) => {
    const m = store.activeMatch();
    const list = store.get().players.filter((p) => p.active || m.present.includes(p.id));
    return [
      h('div', { class: 'toggles' }, list.map((p) => {
        const on = m.present.includes(p.id);
        return h('button', { type: 'button', class: 'toggle' + (on ? ' on' : ''), 'aria-pressed': String(on), onclick: () => {
          editMatch('Aanwezigheid', (match) => setPresent(match, p.id, !on));
          redraw();
        } }, h('i', {}, on ? '✓' : '–'), h('span', {}, p.name), h('small', {}, on ? 'aanwezig' : 'afwezig'));
      })),
      h('div', { class: 'row' }, button('+ Nieuwe speler', () => playerSheet(null, attendanceSheet))),
    ];
  });
}

export const signature = (m) => m.lineup.join() + '|' + m.present.join() + '|' + m.formation;

export function buildPlan(data, match, from = 0, keep = []) {
  const res = planSubs(data, match, { from, moments: match.plan?.count ? subMoments(match.duration, match.plan.count) : undefined });
  return { count: match.plan?.count ?? data.settings.subMoments, subs: [...keep, ...res.subs], warnings: res.warnings, basis: signature(match), from };
}

// ---------- Acties ----------
export function reusePrevious(match, data) {
  const prev = data.matches.filter((m) => m.id !== match.id && m.lineup.some(Boolean) && (m.date < match.date || (m.date === match.date && m.created < match.created)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created).at(-1);
  if (!prev) return toast('Er is nog geen eerdere opstelling.');
  let missing = 0;
  editMatch('Vorige opstelling', (m) => {
    m.formation = prev.formation;
    m.freeSlots = prev.freeSlots && structuredClone(prev.freeSlots);
    m.lineup = prev.lineup.map((id) => {
      if (id && !m.present.includes(id)) { missing++; return null; }
      return id;
    });
    m.captain = m.present.includes(prev.captain) ? prev.captain : m.captain;
  });
  toast(missing ? `Overgenomen; ${missing} speler(s) zijn nu afwezig.` : 'Vorige opstelling overgenomen', ['Ongedaan maken', () => store.undo()]);
}

export async function exportImage(data, match) {
  const blob = await lineupImage(data, match);
  const result = await shareFile(blob, `opstelling-${match.date}.png`, matchTitle(match));
  if (result === 'gedownload') toast('Afbeelding opgeslagen. Deel hem via WhatsApp.');
}

