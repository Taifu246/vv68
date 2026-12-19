// Gedeelde onderdelen van de schermen.
import * as store from '../store.js';
import { findFixture, recordFor, recordId } from '../fixtures.js';
import { POSITIONS, newPlayer, newMatch, today } from '../model.js';
import { h, button, field, select, segmented, sheet, toast, confirmSheet, suggestField } from './dom.js';

export const player = (id) => store.get().players.find((p) => p.id === id);
export const pname = (id) => player(id)?.name ?? 'Onbekend';

const newestFirst = (matches) => matches.slice().sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);

/** Eerder ingevoerde namen, de laatst gebruikte eerst. */
export function remembered(pick) {
  const seen = new Map();
  for (const m of newestFirst(store.get().matches)) {
    for (const name of [pick(m)].flat()) {
      const clean = String(name ?? '').trim();
      if (clean && !seen.has(clean.toLowerCase())) seen.set(clean.toLowerCase(), clean);
    }
  }
  return [...seen.values()];
}

/** Pas de actieve wedstrijd aan. */
export function editMatch(label, mutate, id = store.activeMatch().id) {
  store.commit(label, (d) => mutate(d.matches.find((m) => m.id === id), d), { match: id });
}

export function createMatch(extra = {}) {
  // Staat de wedstrijd al in het programma, dan is dat dezelfde wedstrijd: geen tweede aanmaken.
  const fixture = findFixture(store.fixtures(), { date: today(), home: true, opponent: '', ...extra });
  if (fixture) {
    const existing = recordFor(store.get(), fixture);
    const id = existing?.id ?? recordId(fixture);
    store.setActive(id);
    if (extra.manual && (!existing || existing.status === 'gepland')) {
      editMatch('Achteraf invoeren', (m) => Object.assign(m, { status: 'klaar', manual: true, endMinute: extra.endMinute }), id);
    } else toast('Deze staat al in het programma.');
    return id;
  }
  let id;
  store.commit('Nieuwe wedstrijd', (d) => {
    // Uitgangspunt is de laatste wedstrijd met een opstelling, niet de wedstrijd die toevallig open staat.
    const prev = newestFirst(d.matches).find((x) => x.lineup.some(Boolean)) ?? store.activeMatch();
    const active = d.players.filter((p) => p.active).map((p) => p.id);
    const m = newMatch(d, {
      formation: prev.formation, freeSlots: prev.freeSlots && structuredClone(prev.freeSlots), leaders: prev.leaders.slice(),
      captain: active.includes(prev.captain) ? prev.captain : null,
      lineup: prev.lineup.map((x) => (active.includes(x) ? x : null)), present: active, ...extra,
    });
    id = m.id;
    d.matches.push(m);
  });
  store.setActive(id);
  return id;
}

/** Profiel van een speler; zonder id een nieuwe speler. */
export function playerSheet(id, onDone) {
  const existing = id && player(id);
  const draft = structuredClone(existing || { ...newPlayer(''), pos: null });
  const positions = [['', 'Onbekend'], ...Object.entries(POSITIONS)];
  sheet(existing ? 'Speler' : 'Nieuwe speler', (redraw, close) => [
    field('Naam', h('input', { value: draft.name, maxlength: 40, oninput: (e) => { draft.name = e.target.value; } })),
    h('div', { class: 'grid2' },
      field('Rugnummer (mag leeg)', h('input', { type: 'number', min: 0, max: 99, inputmode: 'numeric', value: draft.number ?? '', oninput: (e) => { draft.number = e.target.value === '' ? null : Math.max(0, Math.min(99, Math.round(+e.target.value))); } })),
      field('Max. minuten (mag leeg)', h('input', { type: 'number', min: 0, max: 130, inputmode: 'numeric', value: draft.maxMinutes ?? '', oninput: (e) => { draft.maxMinutes = e.target.value === '' ? null : Math.max(0, Math.round(+e.target.value)); } }))),
    field('Vaste positie', select(positions, draft.pos ?? '', (v) => {
      draft.pos = v || null;
      if (v === 'K') draft.keeper = true;
      draft.alt = draft.alt.filter((a) => a !== v);
      redraw();
    })),
    h('div', { class: 'field' }, h('span', {}, 'Kan ook spelen als'),
      h('div', { class: 'chips' }, Object.entries(POSITIONS).filter(([k]) => k !== draft.pos).map(([k, label]) => {
        const on = draft.alt.includes(k);
        return h('button', { type: 'button', class: 'chip' + (on ? ' on' : ''), 'aria-pressed': String(on), title: label, onclick: () => {
          draft.alt = on ? draft.alt.filter((a) => a !== k) : [...draft.alt, k];
          redraw();
        } }, label);
      }))),
    h('div', { class: 'field' }, h('span', {}, 'Keeper'), segmented([[true, 'Ja'], [false, 'Nee']], draft.keeper, (v) => { draft.keeper = v; redraw(); })),
    existing && h('div', { class: 'field' }, h('span', {}, 'Status'),
      segmented([[true, 'Actief'], [false, 'Gearchiveerd']], draft.active, (v) => { draft.active = v; redraw(); }),
      h('small', {}, 'Gearchiveerde spelers houden al hun statistieken.')),
    h('div', { class: 'row end' }, button('Annuleren', close), button('Bewaren', () => {
      draft.name = draft.name.trim();
      if (!draft.name) return toast('Vul een naam in.');
      close();
      store.commit(existing ? 'Speler gewijzigd' : 'Speler toegevoegd', (d) => {
        const i = d.players.findIndex((p) => p.id === draft.id);
        if (i >= 0) d.players[i] = draft;
        else {
          draft.order = d.players.reduce((n, p) => Math.max(n, p.order ?? 0), 0) + 1;
          d.players.push(draft);
          const m = d.matches.find((x) => x.id === store.activeMatch().id);
          if (m && m.status !== 'klaar') m.present.push(draft.id);
        }
        // Een gearchiveerde speler verdwijnt uit wedstrijden die nog moeten beginnen.
        if (!draft.active) for (const m of d.matches) if (m.status === 'gepland') {
          m.present = m.present.filter((x) => x !== draft.id);
          m.lineup = m.lineup.map((x) => (x === draft.id ? null : x));
        }
      });
      onDone?.();
    }, 'primary')),
  ]);
}

export function newMatchSheet({ afterwards = false } = {}) {
  const draft = { opponent: '', date: today(), home: true };
  sheet(afterwards ? 'Wedstrijd achteraf invoeren' : 'Nieuwe wedstrijd', (redraw, close) => [
    afterwards && h('p', {}, 'Vul de gegevens in. Daarna zet je de basisopstelling goed en voeg je doelpunten en wissels toe.'),
    suggestField('Tegenstander', { value: draft.opponent, options: remembered((m) => m.opponent), onInput: (v) => { draft.opponent = v; } }),
    field('Datum', h('input', { type: 'date', value: draft.date, onchange: (e) => { draft.date = e.target.value || today(); } })),
    segmented([[true, 'Thuis'], [false, 'Uit']], draft.home, (v) => { draft.home = v; redraw(); }),
    h('div', { class: 'row end' }, button('Annuleren', close), button('Aanmaken', () => {
      close();
      const extra = { ...draft, opponent: draft.opponent.trim() };
      if (afterwards) Object.assign(extra, { status: 'klaar', manual: true, endMinute: store.get().settings.duration });
      createMatch(extra);
    }, 'primary')),
  ]);
}

export function deleteMatch(match) {
  const text = match.fixtureId
    ? 'De registratie met alle gebeurtenissen wordt gewist, voor alle coaches en uit de statistieken. De wedstrijd zelf blijft in het programma staan.'
    : 'De wedstrijd met alle gebeurtenissen verdwijnt voor alle coaches en uit de statistieken.';
  confirmSheet('Wedstrijd verwijderen', text, 'Verwijderen', () => {
    store.commit('Wedstrijd verwijderd', (d) => {
      d.matches = d.matches.filter((m) => m.id !== match.id);
      if (!d.matches.length) d.matches.push(newMatch(d, { present: d.players.filter((p) => p.active).map((p) => p.id) }));
    });
    toast('Wedstrijd verwijderd', ['Herstellen', () => store.undo()]);
  }, true);
}
