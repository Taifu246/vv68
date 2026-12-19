// Wedstrijdacties: doelpunten, wissels, klok, gebeurtenissen en wie er beheert.
import * as store from '../store.js';
import * as cloud from '../cloud.js';
import { slotsOf, uid } from '../model.js';
import { replay, clockNow, clockLabel, minuteText, compareEvents, nextSeq, checkEvents, halfForMinute, halfLength, possibleDuplicates } from '../engine.js';
import { h, button, field, select, segmented, sheet, closeSheet, confirmSheet, toast, matchTitle } from './dom.js';
import { player, pname, editMatch } from './common.js';
import { buildPlan } from './lineup.js';

let rerender = () => {};
const ui = { log: null, logFor: null };
export const setRerender = (fn) => { rerender = fn; };

// ---------- Wie beheert ----------
export const presence = { matchId: null, managing: true, others: [], at: 0 };
let beating = false;
// Alleen wie zelf iets registreert, claimt het beheer; meekijken claimt niets.
const acted = new Set();
export async function heartbeat(match, claim = false) {
  if (!cloud.configured || beating || !match) return;
  if (!claim && presence.matchId === match.id && Date.now() - presence.at < 14000) return;
  beating = true;
  const before = JSON.stringify([presence.managing, presence.others]);
  try {
    const res = await cloud.rpc('heartbeat', { device: store.deviceId(), match: match.id, wants_manage: match.status === 'live' && (claim || acted.has(match.id)), claim });
    Object.assign(presence, { managing: res.managing, others: res.others });
  } catch {
    Object.assign(presence, { managing: true, others: [] }); // offline: gewoon doorwerken
  }
  Object.assign(presence, { matchId: match.id, at: Date.now() });
  beating = false;
  if (before !== JSON.stringify([presence.managing, presence.others])) rerender();
}
export const manager = (match) => (presence.matchId === match.id && !presence.managing ? presence.others.find((o) => o.managing) : null);

export function presenceBanner(match) {
  if (!cloud.configured || presence.matchId !== match.id) return null;
  const other = manager(match);
  if (other) {
    return h('div', { class: 'strip warn banner' }, h('span', {}, h('b', {}, `${other.name} beheert deze wedstrijd.`), ' Je kijkt mee.'),
      button('Overnemen', () => confirmSheet('Wedstrijd overnemen', `Spreek even af met ${other.name}, zodat jullie niet dubbel registreren.`, 'Overnemen', () => { acted.add(match.id); heartbeat(match, true); }), 'tiny'));
  }
  const names = [...new Set(presence.others.map((o) => o.name))];
  return names.length && match.status === 'live' ? h('div', { class: 'strip' }, h('span', {}, `${names.join(' en ')} kijkt mee.`)) : null;
}

// ---------- Gebeurtenissen ----------
export function momentNow(match) {
  const t = clockNow(match, store.now());
  return { half: t.half, minute: t.minute, extra: t.extra };
}

/** Voeg gebeurtenissen toe na controle. Geeft true als het gelukt is. */
export function addEvents(match, list, label, { quiet = false } = {}) {
  let seq = nextSeq(match);
  const events = list.map((e) => ({ id: uid(), seq: seq++, by: store.me()?.userId ?? null, extra: 0, ...e }));
  const check = checkEvents(match, [...match.events, ...events], events.map((e) => e.id), store.get().players);
  if (check.own.length) { toast(check.own[0]); return false; }
  acted.add(match.id);
  editMatch(label, (m) => { m.events.push(...events); }, match.id);
  if (!quiet) toast(`${label} opgeslagen`, ['Ongedaan maken', () => store.undo()]);
  return true;
}

export const stateOf = (match) => replay(match, { players: store.get().players, now: store.now() });

const playerGrid = (ids, onPick, selected, sub) => h('div', { class: 'picks' }, ids.map((id) => {
  const p = player(id);
  return h('button', { type: 'button', class: 'pick' + (selected?.includes(id) ? ' on' : ''), onclick: () => onPick(id) },
    h('b', {}, p?.name ?? '?'), sub && h('small', {}, sub(id)));
}));

export function goalSheet(match, preset) {
  const draft = { scorer: preset, step: preset === undefined ? 1 : 2, penalty: false, ownGoal: false, at: momentNow(match) };
  const field_ = stateOf(match).field.filter(Boolean);
  const save = (assist) => {
    closeSheet();
    addEvents(match, [{ type: 'doelpunt', ...draft.at, player: draft.ownGoal ? null : draft.scorer ?? null, assist, penalty: draft.penalty, ownGoal: draft.ownGoal }], 'Doelpunt');
  };
  sheet(() => `Doelpunt ${minuteText(draft.at)}`, (redraw) => (draft.step === 1 ? [
    h('div', { class: 'row' }, h('h3', {}, 'Wie scoorde?'), button('Tegendoelpunt', () => concededSheet(match), 'small against')),
    playerGrid(field_, (id) => { draft.scorer = id; draft.step = 2; redraw(); }),
    h('div', { class: 'row wrap' },
      h('button', { type: 'button', class: 'chip' + (draft.penalty ? ' on' : ''), onclick: () => { draft.penalty = !draft.penalty; redraw(); } }, 'Strafschop'),
      button('Eigen doelpunt van tegenstander', () => { draft.ownGoal = true; save(null); }, 'small'),
      button('Onbekend', () => { draft.scorer = null; save(null); }, 'small')),
  ] : [
    h('h3', {}, `${pname(draft.scorer)} scoorde. Wie gaf de assist?`),
    button('Geen assist', () => save(null), 'primary wide'),
    !draft.penalty && playerGrid(field_.filter((id) => id !== draft.scorer), save),
  ]));
}

export function concededSheet(match) {
  const at = momentNow(match);
  const draft = { penalty: false };
  sheet(`Tegendoelpunt ${minuteText(at)}`, (redraw, close) => [
    button('Tegendoelpunt opslaan', () => { close(); addEvents(match, [{ type: 'tegendoelpunt', ...at, penalty: draft.penalty }], 'Tegendoelpunt'); }, 'primary wide'),
    h('div', { class: 'row wrap' },
      h('button', { type: 'button', class: 'chip' + (draft.penalty ? ' on' : ''), onclick: () => { draft.penalty = !draft.penalty; redraw(); } }, 'Strafschop'),
      button('Eigen doelpunt van ons', () => { close(); addEvents(match, [{ type: 'tegendoelpunt', ...at, ownGoal: true }], 'Eigen doelpunt'); }, 'small')),
  ]);
}

/** Eén of meer wissels tegelijk: tik eruit, tik erin. */
export function subSheet(match, preset = [], presetOut = null, presetIn = null) {
  const at = momentNow(match);
  const state = stateOf(match);
  const pairs = preset.map((p) => ({ ...p }));
  let out = presetOut;
  let inn = presetIn;
  const mins = (id) => `${state.minutes.get(id) || 0}'${state.injured.has(id) ? ' · blessure' : ''}`;
  sheet(`Wissel ${minuteText(at)}`, (redraw, close) => {
    const usedOut = pairs.map((p) => p.out), usedIn = pairs.map((p) => p.in);
    const onField = state.field.filter((id) => id && !usedOut.includes(id) && !state.suspended.has(id));
    const onBench = state.bench.filter((id) => !usedIn.includes(id) && !state.sentOff.has(id));
    const openSlot = state.field.some((id) => !id) && state.field.filter(Boolean).length + state.sentOff.size < 11;
    const confirm = () => {
      close();
      addEvents(match, pairs.map((p) => ({ type: 'wissel', ...at, out: p.out, in: p.in })), pairs.length > 1 ? `${pairs.length} wissels` : 'Wissel');
    };
    return [
      pairs.length ? h('ul', { class: 'pairs' }, pairs.map((p, i) => h('li', {},
        h('span', {}, p.out ? h('span', { class: 'out' }, `↓ ${pname(p.out)}`) : null, ' ', p.in ? h('span', { class: 'in' }, `↑ ${pname(p.in)}`) : 'zonder vervanger'),
        button('✕', () => { pairs.splice(i, 1); redraw(); }, 'ghost small', { 'aria-label': 'Verwijder' })))) : null,
      inn ? h('p', {}, h('b', {}, `${pname(inn)} erin.`), ' Wie gaat eruit?') : null,
      pairs.length ? button(pairs.length > 1 ? `Bevestig ${pairs.length} wissels` : 'Bevestig wissel', confirm, 'primary wide') : null,
      h('div', { class: 'twocol' },
        h('div', {}, h('h3', { class: 'out' }, 'Eruit'),
          playerGrid(onField, (id) => {
            if (inn) { pairs.push({ out: id, in: inn }); inn = null; } else out = out === id ? null : id;
            redraw();
          }, [out], mins),
          openSlot && h('p', {}, h('small', {}, 'Er is een plek vrij: kies alleen een invaller.'))),
        h('div', {}, h('h3', { class: 'in' }, 'Erin'),
          playerGrid(onBench, (id) => {
            if (out) pairs.push({ out, in: id });
            else if (openSlot && pairs.filter((p) => !p.out).length < state.field.filter((x) => !x).length) pairs.push({ out: null, in: id });
            else return toast('Kies eerst wie eruit gaat.');
            out = null;
            redraw();
          }, [], mins))),
      out ? button(`${pname(out)} eruit zonder vervanger`, () => { pairs.push({ out, in: null }); out = null; redraw(); }, 'small') : null,
    ];
  });
}

export function positionSheet(match, a) {
  const state = stateOf(match);
  const at = momentNow(match);
  const slots = slotsOf(match);
  sheet(`${pname(a)}: positie ruilen met`, (redraw, close) => [
    playerGrid(state.field.filter((id) => id && id !== a), (b) => { close(); addEvents(match, [{ type: 'positie', ...at, a, b }], 'Positiewissel'); }, [], (id) => slots[state.field.indexOf(id)].role),
  ]);
}

// ---------- Klok ----------
export function setClock(label, mutate) {
  acted.add(store.activeMatch().id);
  editMatch(label, (m) => mutate(m.clock ??= {}, m));
}

export function startMatch(match) {
  const other = store.get().matches.find((m) => m.status === 'live' && m.id !== match.id);
  if (other) return toast(`Er loopt al een wedstrijd: ${matchTitle(other)}.`, ['Openen', () => store.setActive(other.id)]);
  const count = match.lineup.filter(Boolean).length;
  const start = () => {
    acted.add(match.id);
    editMatch('Start wedstrijd', (m) => {
      m.status = 'live';
      m.clock = { phase: 'h1', h1Start: store.now() };
    });
    heartbeat(store.activeMatch(), true);
  };
  if (count < 11) confirmSheet('Minder dan 11 spelers', `Er staan ${count} spelers in het veld. Toch starten?`, 'Start', start);
  else start();
}

export function finish(match, endMinute) {
  setClock('Einde wedstrijd', (c, m) => {
    const t = store.now();
    if (c.phase === 'h1') c.h1End = t;
    if (c.phase === 'h2') c.h2End = t;
    c.phase = 'einde';
    m.status = 'klaar';
    m.endMinute = endMinute;
  });
}

export function endSheet(match) {
  const t = clockNow(match, store.now());
  const D = match.duration;
  if (t.half === 2 && t.minute >= D - 5) {
    return confirmSheet('Einde wedstrijd', 'Wedstrijd afsluiten?', 'Einde', () => finish(match, D));
  }
  let minute = Math.max(1, t.minute);
  sheet('Wedstrijd nu beëindigen?', (redraw, close) => [
    field('Gestaakt in minuut', h('input', { type: 'number', min: 1, max: D, value: minute, oninput: (e) => { minute = Math.max(1, Math.min(D, Math.round(+e.target.value) || 1)); } })),
    button('Voortijdig beëindigen', () => { close(); finish(match, minute); }, 'danger wide'),
    button(`Toch volledig gespeeld (${D} min)`, () => { close(); finish(match, D); }, 'wide'),
  ]);
}

export function clockSheet(match) {
  const half = match.clock.phase === 'h2' ? 2 : 1;
  const H = halfLength(match);
  const shift = (seconds) => setClock('Klok aangepast', (c) => { c[`h${half}Adj`] = (c[`h${half}Adj`] || 0) + seconds * 1000; });
  let value = '';
  sheet('Klok corrigeren', (redraw, close) => [
    h('p', { class: 'bigclock' }, h('span', { 'data-clock': 'main' }, clockLabel(store.activeMatch(), store.now()).main), ' ', h('em', { 'data-clock': 'extra' }, clockLabel(store.activeMatch(), store.now()).extra)),
    h('div', { class: 'row wrap' }, [[-60, '−1 min'], [-10, '−10 sec'], [10, '+10 sec'], [60, '+1 min']].map(([s, label]) => button(label, () => { shift(s); redraw(); }))),
    field(`Of zet de klok op minuut (${half === 2 ? H + ' of later' : '0 of later'})`, h('input', { type: 'number', inputmode: 'numeric', min: half === 2 ? H : 0, oninput: (e) => { value = e.target.value; } })),
    button('Zet klok', () => {
      if (value === '') return;
      const target = Math.max(0, Math.round(+value) - (half === 2 ? H : 0)) * 60;
      const current = clockNow(store.activeMatch(), store.now()).seconds - (half === 2 ? H * 60 : 0);
      shift(target - current);
      close();
    }, 'primary wide'),
    button('Wedstrijd beëindigen', () => endSheet(store.activeMatch()), 'ghost small'),
  ]);
}

// ---------- Gebeurtenis toevoegen of wijzigen ----------
const TYPES = [['doelpunt', 'Doelpunt'], ['tegendoelpunt', 'Tegendoelpunt'], ['wissel', 'Wissel'], ['positie', 'Positiewissel'], ['kaart', 'Kaart'], ['tijdstraf', 'Tijdstraf'], ['blessure', 'Blessure']];

export function eventSheet(match, existing, preset = {}) {
  const H = halfLength(match);
  const draft = existing ? structuredClone(existing) : {
    type: 'doelpunt', half: 1, minute: 1, extra: 0, player: null, assist: null, out: null, in: null, a: null, b: null, color: 'geel',
    length: store.get().settings.penaltyMinutes, penalty: false, ownGoal: false,
    ...(match.status === 'live' ? momentNow(match) : {}), ...preset,
  };
  let when = draft.half === 1.5 ? 'rust' : 'spel';
  const squad = [...new Set([...match.present, ...match.lineup.filter(Boolean)])];
  const who = (label, key, none = 'Kies speler') => field(label, select([['', none], ...squad.map((id) => [id, pname(id)])], draft[key] ?? '', (v) => { draft[key] = v || null; }));
  const check = (label, key, redraw) => h('button', { type: 'button', class: 'chip' + (draft[key] ? ' on' : ''), onclick: () => { draft[key] = !draft[key]; redraw(); } }, label);
  const num = (label, key, max) => field(label, h('input', { type: 'number', inputmode: 'numeric', min: 0, max, value: draft[key], oninput: (e) => { draft[key] = Math.max(0, Math.min(max, Math.round(+e.target.value) || 0)); } }));

  sheet(existing ? 'Gebeurtenis wijzigen' : 'Gebeurtenis toevoegen', (redraw, close) => [
    field('Soort', select(TYPES, draft.type, (v) => { draft.type = v; redraw(); })),
    segmented([['spel', 'Tijdens spel'], ['rust', 'In de rust']], when, (v) => { when = v; redraw(); }),
    when === 'spel' && h('div', { class: 'grid2' }, num('Minuut', 'minute', match.duration), num('Blessuretijd (+)', 'extra', 30)),
    draft.type === 'doelpunt' && [who('Doelpuntenmaker', 'player', 'Onbekend'), who('Assist', 'assist', 'Geen assist'), h('div', { class: 'row wrap' }, check('Strafschop', 'penalty', redraw), check('Eigen doelpunt tegenstander', 'ownGoal', redraw))],
    draft.type === 'tegendoelpunt' && h('div', { class: 'row wrap' }, check('Strafschop', 'penalty', redraw), check('Eigen doelpunt van ons', 'ownGoal', redraw)),
    draft.type === 'wissel' && h('div', { class: 'grid2' }, who('Eruit', 'out', 'Niemand (lege plek)'), who('Erin', 'in', 'Niemand')),
    draft.type === 'positie' && h('div', { class: 'grid2' }, who('Speler 1', 'a'), who('Speler 2', 'b')),
    ['kaart', 'tijdstraf', 'blessure'].includes(draft.type) && who('Speler', 'player'),
    draft.type === 'kaart' && segmented([['geel', 'Geel'], ['rood', 'Rood']], draft.color, (v) => { draft.color = v; redraw(); }),
    draft.type === 'tijdstraf' && num('Duur in minuten', 'length', 45),
    h('div', { class: 'row end' }, button('Annuleren', close), button('Bewaren', () => {
      const t = draft.type;
      if (['kaart', 'tijdstraf', 'blessure'].includes(t) && !draft.player) return toast('Kies een speler.');
      if (t === 'positie' && (!draft.a || !draft.b || draft.a === draft.b)) return toast('Kies twee verschillende spelers.');
      const half = when === 'rust' ? 1.5 : halfForMinute(match, draft.minute);
      const minute = when === 'rust' ? H : draft.minute;
      const keep = {
        doelpunt: ['player', 'assist', 'penalty', 'ownGoal'], tegendoelpunt: ['penalty', 'ownGoal'], wissel: ['out', 'in', 'slot'],
        positie: ['a', 'b', 'slot'], kaart: ['player', 'color'], tijdstraf: ['player', 'length'], blessure: ['player'],
      }[t];
      const event = { id: existing?.id ?? uid(), seq: existing?.seq ?? nextSeq(match), by: existing?.by ?? store.me()?.userId ?? null, type: t, half, minute, extra: when === 'rust' ? 0 : draft.extra };
      for (const k of keep) if (draft[k] !== undefined) event[k] = draft[k];
      if (t === 'doelpunt' && event.ownGoal) event.player = null;
      const events = [...match.events.filter((e) => e.id !== event.id), event];
      const result = checkEvents(match, events, [event.id], store.get().players);
      if (result.own.length) return toast(result.own[0]);
      close();
      editMatch(existing ? 'Gebeurtenis gewijzigd' : 'Gebeurtenis toegevoegd', (m) => { m.events = events.sort((a, b) => a.seq - b.seq); }, match.id);
      if (result.others.length) toast(`Let op: ${result.others[0]}`, ['Ongedaan maken', () => store.undo()]);
      else toast('Opgeslagen; minuten zijn herberekend.');
    }, 'primary')),
  ]);
}

export function removeEvent(match, e) {
  editMatch('Verwijderd', (m) => { m.events = m.events.filter((x) => x.id !== e.id); }, match.id);
  toast('Gebeurtenis verwijderd', ['Herstellen', () => store.undo()]);
}

export function describe(e) {
  switch (e.type) {
    case 'doelpunt': return `⚽ Doelpunt ${e.ownGoal ? '(eigen doelpunt tegenstander)' : e.player ? pname(e.player) : ''}${e.assist ? ` (assist ${pname(e.assist)})` : ''}${e.penalty ? ' · strafschop' : ''}`;
    case 'tegendoelpunt': return `⚽ Tegendoelpunt${e.ownGoal ? ' (eigen doelpunt)' : ''}${e.penalty ? ' · strafschop' : ''}`;
    case 'wissel': return `⇄ ${e.in ? pname(e.in) + ' erin' : ''}${e.in && e.out ? ', ' : ''}${e.out ? pname(e.out) + ' eruit' : ''}`;
    case 'positie': return `↔ ${pname(e.a)} en ${e.b ? pname(e.b) : 'een vrije plek'} ruilen`;
    case 'kaart': return `${e.color === 'geel' ? '🟨' : '🟥'} ${pname(e.player)}`;
    case 'tijdstraf': return `⏱ Tijdstraf ${pname(e.player)} (${e.length} min)`;
    case 'blessure': return `✚ Blessure ${pname(e.player)}`;
    default: return e.type;
  }
}

export function timeline(match, state, editable) {
  const issues = new Map(state.issues.map((i) => [i.eventId, i.msg]));
  const doubles = new Set(possibleDuplicates(match));
  const events = match.events.slice().sort(compareEvents).reverse();
  return h('section', { class: 'card' },
    h('div', { class: 'head' }, h('span', {}), editable && button('+ Toevoegen', () => eventSheet(match), 'small')),
    events.length ? h('ul', { class: 'timeline' }, events.map((e) => h('li', { class: issues.has(e.id) || doubles.has(e.id) ? 'problem' : '' },
      h('b', {}, e.half === 1.5 ? 'rust' : minuteText(e)),
      h('span', {}, describe(e),
        issues.has(e.id) && h('small', {}, 'Telt niet mee: ' + issues.get(e.id)),
        doubles.has(e.id) && h('small', {}, 'Mogelijk dubbel ingevoerd door twee coaches.')),
      editable && button('Wijzig', () => eventSheet(match, e), 'ghost small'),
      editable && button('✕', () => removeEvent(match, e), 'ghost small', { 'aria-label': 'Verwijderen' }))))
      : h('p', {}, 'Nog geen gebeurtenissen.'));
}

export function recalc(match) {
  const from = clockNow(match, store.now()).minute;
  editMatch('Wisselschema herberekend', (m, d) => {
    const done = (s) => m.events.some((e) => e.type === 'wissel' && e.in === s.in && e.out === s.out);
    m.plan = buildPlan(d, m, from, (m.plan?.subs || []).filter(done));
  });
  toast('Resterende wissels opnieuw berekend');
}

export function logCard(match, redraw = rerender) {
  if (!cloud.configured) return null;
  const verb = { toegevoegd: 'voegde toe', gewijzigd: 'wijzigde', verwijderd: 'verwijderde', teruggezet: 'zette terug' };
  const what = (l) => (l.kind === 'match' ? 'wedstrijdgegevens' : TYPES.find((t) => t[0] === l.detail)?.[1].toLowerCase() ?? 'gebeurtenis');
  const load = async (e) => {
    if (!e.target.open || ui.logFor === match.id) return;
    ui.logFor = match.id;
    try { ui.log = await cloud.rpc('match_log', { match: match.id }); } catch { ui.log = null; ui.logFor = null; return toast('Niet beschikbaar zonder verbinding.'); }
    redraw();
  };
  const current = ui.logFor === match.id ? ui.log : null;
  return h('section', { class: 'card' }, h('details', { open: !!current, ontoggle: load }, h('summary', {}, 'Wie heeft wat aangepast?'),
    h('ul', { class: 'log' }, (current || []).map((l) => h('li', {}, h('b', {}, l.name), ` ${verb[l.action] || l.action} ${what(l)}`,
      h('small', {}, new Date(l.at).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })))))));
}

