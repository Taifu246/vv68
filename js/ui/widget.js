// Het ene hoofdscherm: score, klok, veld, bank, knoppen en tijdlijn.
import * as store from '../store.js';
import * as cloud from '../cloud.js';
import { FORMATIONS, slotsOf, POSITIONS } from '../model.js';
import { replay, clockNow, clockLabel, minuteText, compareEvents, halfLength, possibleDuplicates } from '../engine.js';
import { generateLineup, expectedMinutes, subMoments, recommend } from '../planner.js';
import { GROUP_NAMES } from '../sync.js';
import { h, button, icon, shirt, field, select, segmented, sheet, closeSheet, confirmSheet, popover, closePopover, toast, fmtDate, matchTitle, suggestField } from './dom.js';
import { pitch, draggable, dropTarget } from './pitch.js';
import { player, pname, editMatch, playerSheet, newMatchSheet, deleteMatch, remembered } from './common.js';
import { pickerSheet, fixtureOf } from './matches.js';
import { today } from '../model.js';
import { formationSheet, swap, drop, setPresent, attendanceSheet, signature, buildPlan, reusePrevious, exportImage } from './lineup.js';
import * as match_ from './match.js';
import { statsSheet, playerStatsSheet } from './stats.js';
import { settingsSheet, accountSheet, SYNC } from './settings.js';

const { addEvents, momentNow, goalSheet, subSheet, eventSheet, startMatch, endSheet, clockSheet } = match_;
// selected: { slot | player, id, mode }  ·  mode 'pos' = er wordt een nieuwe plek gezocht
const ui = { matchId: null, status: null, selected: null, basis: false, explain: null, score: null, goal: null, drawn: null };
let rerender = () => {};

const clearSelection = () => { ui.selected = null; closePopover(); };
const goalsBy = (state, id) => state.goals.filter((g) => g.player === id && !g.ownGoal).length;
const assistsBy = (state, id) => state.goals.filter((g) => g.assist === id).length;
addEventListener('keydown', (e) => { if (e.key === 'Escape' && ui.selected) { clearSelection(); rerender(); } });

/** Wat er nu op het veld staat: de basis, of de stand uit de gebeurtenissen. */
function current(match) {
  const basis = match.status === 'gepland' || ui.basis;
  const state = replay(match, { players: store.get().players, now: store.now() });
  if (!basis) return { basis, state, field: state.field, bench: state.bench };
  return { basis, state, field: match.lineup, bench: match.present.filter((id) => !match.lineup.includes(id)) };
}

// ---------- Contextmenu (lang indrukken of rechtsklikken) ----------
const item = (name, label, onclick, cls = '') =>
  h('button', { type: 'button', role: 'menuitem', class: cls, onclick }, icon(name), h('span', {}, label));
const anchorOf = (target) => document.querySelector(target.slot != null ? `.widget .spot[data-slot="${target.slot}"]` : `.widget .benchchip[data-player="${target.player}"]`);

/** Toont alleen wat nu kan. `target` = {slot} (veld) of {player} (bank). */
function openMenu(target, id, more = false) {
  if (!id) return;
  if (ui.selected) { ui.selected = null; rerender(); }
  const match = store.activeMatch();
  const { basis, state } = current(match);
  const anchor = anchorOf(target);
  if (!anchor) return;
  const p = player(id);
  const onField = target.slot != null;
  const live = match.status === 'live' && !basis;
  const finished = match.status === 'klaar' && !basis;
  const locked = !!match_.manager(match);
  const sentOff = state.sentOff.has(id);
  const now = () => store.activeMatch();
  const done = (fn) => () => { clearSelection(); anchor.classList.remove('menuopen'); fn(); };
  const select = (mode) => () => { closePopover(); ui.selected = { ...target, id, mode }; rerender(); };
  const show = (title, items) => {
    popover(anchor, [h('b', { class: 'title' }, title), items], () => anchor.classList.remove('menuopen'));
    anchor.classList.add('menuopen');
  };
  const inPlay = (live && onField) || (finished && state.minutes.get(id) > 0);

  if (more) {
    const act = (event, label) => done(() => addEvents(now(), [{ ...momentNow(now()), ...event }], label));
    const penalty = store.get().settings.penaltyMinutes;
    const may = !locked && live && !sentOff;
    return show(p.name, [
      may && item('card', 'Gele kaart', act({ type: 'kaart', player: id, color: 'geel' }, 'Gele kaart'), 'yellow'),
      may && item('card', 'Rode kaart', act({ type: 'kaart', player: id, color: 'rood' }, 'Rode kaart'), 'red'),
      may && onField && !state.suspended.has(id) && item('match', `Tijdstraf ${penalty} min`, act({ type: 'tijdstraf', player: id, length: penalty }, 'Tijdstraf')),
      may && !state.injured.has(id) && item('injury', 'Geblesseerd', done(() => {
        if (addEvents(now(), [{ ...momentNow(now()), type: 'blessure', player: id }], 'Blessure', { quiet: true }) && onField) subSheet(now(), [], id);
      })),
      !locked && finished && item('card', 'Kaart toevoegen', done(() => eventSheet(now(), null, { type: 'kaart', player: id })), 'yellow'),
      !locked && item('captain', match.captain === id ? 'Geen aanvoerder' : 'Aanvoerder', done(() => editMatch('Aanvoerder', (m) => { m.captain = m.captain === id ? null : id; }))),
      !locked && basis && item('lock', match.locked.includes(id) ? 'Losmaken' : 'Vastzetten', done(() => editMatch('Vastzetten', (m) => { m.locked = m.locked.includes(id) ? m.locked.filter((x) => x !== id) : [...m.locked, id]; }))),
      !locked && basis && onField && item('bench', 'Naar de bank', done(() => editMatch('Naar de bank', (m) => { m.lineup[target.slot] = null; }))),
      item('user', 'Profiel', done(() => playerSheet(id))),
      item('back', 'Terug', () => openMenu(target, id)),
    ]);
  }

  const participated = match.events.some((e) => [e.player, e.assist, e.in, e.out].includes(id));
  const remove = () => {
    if (live && onField) return void addEvents(now(), [{ ...momentNow(now()), type: 'wissel', out: id, in: null }], 'Speler eruit');
    editMatch('Speler verwijderd', (m) => setPresent(m, id, false));
    toast(`${p.name} doet niet mee`, ['Ongedaan maken', () => store.undo()]);
  };
  const free = !locked && !finished && !sentOff && !state.suspended.has(id);
  return show(`${p.name}${basis ? '' : ` · ${state.minutes.get(id) || 0}'`}`, [
    !locked && inPlay && item('ball', 'Doelpunt', done(() => (live ? goalSheet(now(), id) : eventSheet(now(), null, { type: 'doelpunt', player: id })))),
    !locked && inPlay && item('assist', 'Assist', done(() => assistSheet(now(), id))),
    free && item('swap', 'Wisselen', select(null)),
    free && onField && item('move', 'Positie wijzigen', select('pos')),
    !locked && !finished && !sentOff && (onField || !participated) && item('remove', 'Speler verwijderen', done(remove), 'danger'),
    item('stats', 'Spelersstatistieken', done(() => playerStatsSheet(id))),
    item('more', 'Meer', () => openMenu(target, id, true)),
  ]);
}

function assistSheet(match, id) {
  const { state, field } = current(match);
  const open = match.events.filter((e) => e.type === 'doelpunt' && !e.assist && !e.ownGoal && e.player !== id).sort(compareEvents).at(-1);
  const create = (scorer) => {
    closeSheet();
    if (match.status === 'live') addEvents(match, [{ type: 'doelpunt', ...momentNow(match), player: scorer, assist: id }], 'Doelpunt');
    else eventSheet(match, null, { type: 'doelpunt', player: scorer, assist: id });
  };
  const scorers = (match.status === 'live' ? field : [...state.minutes.keys()]).filter((x) => x && x !== id);
  sheet(`Assist van ${pname(id)}`, () => [
    open && button(`Bij het doelpunt van ${open.player ? pname(open.player) : 'onbekend'} (${minuteText(open)})`, () => {
      closeSheet();
      editMatch('Assist', (m) => { m.events.find((e) => e.id === open.id).assist = id; }, match.id);
    }, 'primary'),
    h('h3', {}, 'Nieuw doelpunt van'),
    h('div', { class: 'picks' }, scorers.map((s) => h('button', { type: 'button', class: 'pick', onclick: () => create(s) }, h('b', {}, pname(s))))),
  ]);
}

// ---------- Aantikken en slepen ----------
/** Tijdens de wedstrijd: veld+veld = positie ruilen, veld+bank = wissel op de huidige minuut. */
function liveMove(match, a, b) {
  const other = match_.manager(match);
  if (other) return toast(`${other.name} beheert deze wedstrijd.`);
  const { field } = current(match);
  const at = momentNow(match);
  if (a.slot != null && b.slot != null) {
    const [from, to] = field[a.slot] ? [a.slot, b.slot] : [b.slot, a.slot];
    if (from === to || !field[from]) return;
    addEvents(match, [{ type: 'positie', ...at, a: field[from], ...(field[to] ? { b: field[to] } : { b: null, slot: to }) }], 'Positiewissel');
  } else if (a.slot != null || b.slot != null) {
    const slot = a.slot ?? b.slot;
    const inn = a.player ?? b.player;
    const out = field[slot];
    addEvents(match, [{ type: 'wissel', ...at, out, in: inn, ...(out ? {} : { slot }) }], 'Wissel');
  }
}

/** De selectie, zolang die nog klopt (een andere coach kan intussen iets hebben veranderd). */
function selection(view) {
  const sel = ui.selected;
  if (!sel) return null;
  const still = sel.slot != null ? (view.field[sel.slot] ?? null) === sel.id : view.bench.includes(sel.player);
  if (!still) ui.selected = null;
  return ui.selected;
}

function tap(target, id) {
  const match = store.activeMatch();
  const view = current(match);
  const { basis, state } = view;
  // Na afloop valt er niets te wisselen: dan is tikken hetzelfde als het menu.
  if (match.status === 'klaar' && !basis) return openMenu(target, id);
  const sel = selection(view);
  const onBench = (t) => t.player != null;
  if (sel && (target.slot != null ? sel.slot === target.slot : sel.player === target.player)) { clearSelection(); return rerender(); }
  // Eerste tik, of van de ene reservespeler naar de andere.
  if (!sel || (onBench(sel) && onBench(target))) {
    if (!basis && onBench(target) && state.sentOff.has(id)) return toast(`${pname(id)} heeft rood en mag niet terugkomen.`);
    ui.selected = { ...target, id };
    return rerender();
  }
  clearSelection();
  if (basis) swap(sel, target);
  else liveMove(match, sel, target);
  rerender();
}

// ---------- Toverstaf ----------
function wandSheet() {
  sheet('Slim opstellen', (redraw, close) => {
    const data = store.get();
    const match = store.activeMatch();
    const planned = match.status === 'gepland';
    const plan = match.plan;
    const count = plan?.count ?? data.settings.subMoments;
    const make = (n) => { editMatch('Wisselschema', (m, d) => { m.plan = { count: n }; m.plan = buildPlan(d, m); }, match.id); redraw(); };
    const groups = new Map();
    for (const s of plan?.subs || []) groups.set(s.minute, [...(groups.get(s.minute) || []), s]);
    return [
      planned && segmented([['posities', 'Posities voorop'], ['speeltijd', 'Eerlijke speeltijd']], data.settings.strategy,
        (v) => { store.commit('Instelling', (d) => { d.settings.strategy = v; }, { undoable: false }); redraw(); }),
      planned && h('div', { class: 'row wrap' },
        button('Maak opstelling', () => {
          ui.explain = generateLineup(store.get(), match);
          editMatch('Slimme opstelling', (m) => { m.lineup = ui.explain.lineup; });
          toast('Opstelling gemaakt', ['Ongedaan maken', () => store.undo()]);
          redraw();
        }, 'primary small'),
        button('Maak wisselschema', () => make(count), 'small')),
      match.status === 'live' && button('Herbereken de resterende wissels', () => { match_.recalc(match); redraw(); }, 'primary small', { disabled: !!match_.manager(match) }),
      match.status === 'klaar' && h('p', {}, 'Deze wedstrijd is gespeeld.'),
      planned && ui.explain && [
        ui.explain.warnings.length ? h('ul', { class: 'warnings' }, ui.explain.warnings.map((w) => h('li', {}, w))) : null,
        h('details', {}, h('summary', {}, 'Waarom deze keuzes?'), h('ul', { class: 'reasons' }, match.present.map((id) => h('li', {},
          h('b', {}, pname(id)), match.lineup.includes(id) ? ' (basis)' : ' (bank)', ui.explain.reasons[id] ? ': ' + ui.explain.reasons[id] : '')))),
      ],
      planned && plan?.basis && plan.basis !== signature(match) && h('p', { class: 'warnings' }, 'De opstelling is gewijzigd. Maak het schema opnieuw.'),
      plan?.warnings?.length ? h('ul', { class: 'warnings' }, plan.warnings.map((w) => h('li', {}, w))) : null,
      groups.size ? h('ul', { class: 'plan' }, [...groups].map(([minute, subs]) => h('li', {}, h('b', {}, `${minute}'`),
        h('span', {}, subs.map((s) => h('span', {}, `${pname(s.in)} voor ${pname(s.out)}`)))))) : null,
      plan?.basis && !groups.size && h('p', {}, 'Geen wissels nodig.'),
      plan?.subs?.length ? h('details', {}, h('summary', {}, 'Verwachte speeltijd'),
        h('ul', { class: 'minutes' }, [...expectedMinutes(data, match, plan.subs, 0)].sort((a, b) => b[1] - a[1]).map(([id, min]) =>
          h('li', {}, h('span', {}, pname(id)), h('meter', { min: 0, max: match.duration, value: min }), h('b', {}, `${min}'`))))) : null,
      planned && h('details', { class: 'options' }, h('summary', {}, 'Meer opties'),
        h('div', { class: 'grid2' },
          field('Wisselmomenten', select([1, 2, 3, 4, 5].map((n) => [n, `${n}×`]), count, (v) => {
            if (plan?.basis) return make(+v);
            editMatch('Wisselschema', (m) => { m.plan = { count: +v, subs: [], warnings: [], basis: null }; });
            redraw();
          })),
          field('Minimaal achter elkaar', select([5, 10, 15, 20, 30].map((n) => [n, `${n} min`]), data.settings.minStint,
            (v) => { store.commit('Instelling', (d) => { d.settings.minStint = +v; }, { undoable: false }); redraw(); }))),
        h('p', { class: 'muted' }, `Wisselen op minuut ${subMoments(match.duration, count).join(', ')}.`),
        h('div', { class: 'row wrap' },
          button('Vorige opstelling', () => { close(); reusePrevious(match, store.get()); }, 'small'),
          plan && button('Schema wissen', () => { editMatch('Schema gewist', (m) => { m.plan = null; }); redraw(); }, 'ghost small'))),
    ];
  });
}

// ---------- Wedstrijdgegevens (tik op de tegenstander) ----------
function matchSheet() {
  sheet('Wedstrijd', (redraw, close) => {
    const match = store.activeMatch();
    const set = (label, key, value) => editMatch(label, (m) => { m[key] = value; });
    return [
      suggestField('Tegenstander', { value: match.opponent, placeholder: 'Naam tegenstander', options: remembered((m) => m.opponent),
        onCommit: (v) => { if (v.trim() !== store.activeMatch().opponent) set('Tegenstander', 'opponent', v.trim()); } }),
      segmented([[true, 'Thuis'], [false, 'Uit']], match.home, (v) => { set('Thuis/uit', 'home', v); redraw(); }),
      h('div', { class: 'grid2' },
        field('Datum', h('input', { type: 'date', value: match.date, onchange: (e) => e.target.value && set('Datum', 'date', e.target.value) })),
        field('Speelduur', select([50, 60, 70, 80, 90].map((n) => [n, `${n} min`]), match.duration,
          (v) => editMatch('Speelduur', (m) => { m.duration = +v; if (m.status === 'klaar') m.endMinute = +v; }), { disabled: match.status === 'live' }))),
      match.status === 'klaar' && field('Eindtijd (minuten gespeeld)', h('input', { type: 'number', min: 1, max: match.duration, value: match.endMinute ?? match.duration,
        onchange: (e) => editMatch('Eindtijd', (m) => { m.endMinute = Math.max(1, Math.min(m.duration, Math.round(+e.target.value) || m.duration)); }) })),
      match.status === 'gepland' && button('Uitslag achteraf invoeren', () => confirmSheet('Achteraf invoeren', 'Deze wedstrijd is al gespeeld? Je voegt daarna doelpunten en wissels met de hand toe.', 'Doorgaan',
        () => editMatch('Achteraf invoeren', (m) => { m.status = 'klaar'; m.manual = true; m.endMinute = m.duration; })), 'small'),
      match.status !== 'gepland' && button(ui.basis ? 'Basisopstelling sluiten' : 'Basisopstelling corrigeren', () => { close(); ui.basis = !ui.basis; clearSelection(); rerender(); }, 'small'),
      match_.logCard(match, redraw),
      h('div', { class: 'row wrap' },
        button('+ Nieuwe wedstrijd', () => newMatchSheet(), 'small'),
        store.get().matches.some((m) => m.id === match.id) && button('Verwijderen', () => deleteMatch(match), 'ghost small')),
    ];
  });
}

// ---------- Doelpunten (tik op de score) en tijdlijn ----------
function addByHand(match, type) {
  if (match.status === 'live') return type === 'tegendoelpunt' ? match_.concededSheet(match) : goalSheet(match);
  eventSheet(match, null, { type });
}

function notStarted() {
  const match = store.activeMatch();
  sheet('Nog niet gestart', (redraw, close) => [
    h('p', {}, 'Start de wedstrijd, of voer een gespeelde wedstrijd achteraf in. Spelers ruilen doe je door ze aan te tikken.'),
    h('div', { class: 'row wrap' },
      button('Start wedstrijd', () => { close(); startMatch(match); }, 'primary small'),
      button('Achteraf invoeren', () => { close(); editMatch('Achteraf invoeren', (m) => { m.status = 'klaar'; m.manual = true; m.endMinute = m.duration; }); }, 'small')),
  ]);
}

function scoreSheet() {
  if (store.activeMatch().status === 'gepland') return notStarted();
  sheet('Doelpunten', () => {
    const match = store.activeMatch();
    const locked = !!match_.manager(match);
    const goals = match.events.filter((e) => e.type === 'doelpunt' || e.type === 'tegendoelpunt').sort(compareEvents);
    return [
      h('ul', { class: 'timeline' }, goals.map((e) => h('li', {}, h('b', {}, minuteText(e)), h('span', {}, match_.describe(e)),
        !locked && button('Wijzig', () => eventSheet(match, e), 'ghost small'),
        !locked && button('✕', () => match_.removeEvent(match, e), 'ghost small', { 'aria-label': 'Verwijderen' })))),
      !goals.length && h('p', {}, 'Nog geen doelpunten.'),
      h('div', { class: 'row wrap' },
        button('+ Doelpunt', () => addByHand(match, 'doelpunt'), 'primary small', { disabled: locked }),
        button('+ Tegendoelpunt', () => addByHand(match, 'tegendoelpunt'), 'small', { disabled: locked })),
    ];
  });
}

function timelineSheet() {
  sheet('Tijdlijn', (redraw) => {
    const match = store.activeMatch();
    const state = replay(match, { players: store.get().players, now: store.now() });
    return [
      state.issues.filter((i) => !i.eventId).map((i) => h('p', { class: 'warnings' }, i.msg)),
      match_.timeline(match, state, match.status !== 'gepland' && !match_.manager(match)),
      match_.logCard(match, redraw),
    ];
  });
}

function timelineBox(match, state) {
  const D = match.duration;
  const at = (minute) => `left:${2 + (Math.min(minute, D) / D) * 96}%`;
  const events = match.events.slice().sort(compareEvents);
  const problems = new Set([...state.issues.map((i) => i.eventId), ...possibleDuplicates(match)]);
  const short = (e) => {
    switch (e.type) {
      case 'doelpunt': return `⚽ ${e.ownGoal ? 'eigen doelpunt' : e.player ? pname(e.player) : 'doelpunt'}`;
      case 'tegendoelpunt': return `⚽ ${match.opponent || 'tegendoelpunt'}`;
      case 'wissel': return `⇄ ${e.in ? pname(e.in) : ''}${e.out ? ' ← ' + pname(e.out) : ''}`;
      case 'positie': return `✥ ${pname(e.a)}`;
      case 'kaart': return `${e.color === 'geel' ? '🟨' : '🟥'} ${pname(e.player)}`;
      case 'tijdstraf': return `⏱ ${pname(e.player)}`;
      default: return `✚ ${pname(e.player)}`;
    }
  };
  const latest = events.slice(-2);
  const ticks = [0, 1, 2, 3, 4, 5, 6].map((i) => Math.round((i * D) / 6));
  return h('button', { type: 'button', class: 'wtl', onclick: timelineSheet, 'aria-label': 'Tijdlijn openen' },
    h('span', { class: 'ruler' },
      ticks.map((t) => h('span', { class: 'tick', style: at(t) }, t)),
      events.map((e) => h('i', { class: e.type === 'doelpunt' ? 'us' : e.type === 'tegendoelpunt' ? 'them' : '', style: at(e.minute) }))),
    h('span', { class: 'pills' }, events.length ? [
      events.length > 2 && h('span', { class: 'pill more' }, `+${events.length - 2}`),
      latest.map((e) => h('span', { class: `pill${problems.has(e.id) ? ' problem' : ''}` }, h('b', {}, e.half === 1.5 ? 'rust' : minuteText(e)), ' ', short(e))),
    ] : h('span', { class: 'none' }, 'Nog geen doelpunten of wissels')));
}

// ---------- Meldingen (alleen als het nodig is) ----------
function conflictSheet() {
  sheet('Twee coaches wijzigden hetzelfde', (redraw, close) => {
    const list = store.conflicts();
    if (!list.length) { close(); return []; }
    const data = store.get();
    return [
      h('p', {}, 'Nu geldt de versie van de ander. Kies wat je wilt houden.'),
      list.map((c, i) => {
        const [kind, id] = c.key.split(':');
        const m = data.matches.find((x) => x.id === id || x.events.some((e) => e.id === id));
        const thing = kind === 'player' ? `speler ${data.players.find((p) => p.id === id)?.name ?? ''}` : m ? matchTitle(m) : 'instellingen';
        const who = store.coachName(c.by);
        return h('div', { class: 'choice' },
          h('p', {}, h('b', {}, GROUP_NAMES[c.group] ?? c.group), ` van ${thing}, ook aangepast door ${who}.`),
          h('div', { class: 'row wrap' },
            button(`Houd die van ${who}`, () => { store.resolve(i, 'theirs'); redraw(); }, 'small'),
            button('Gebruik de mijne', () => { store.resolve(i, 'mine'); redraw(); }, 'primary small')));
      }),
    ];
  });
}

function nextSub(match, state) {
  const subs = match.plan?.subs;
  if (match.status !== 'live' || !subs?.length) return null;
  const open = subs.filter((s) => !match.events.some((e) => e.type === 'wissel' && e.in === s.in && e.out === s.out));
  if (!open.length) return null;
  const minute = open[0].minute;
  const group = open.filter((s) => s.minute === minute);
  const possible = group.filter((s) => state.field.includes(s.out) && state.bench.includes(s.in) && !state.sentOff.has(s.in));
  const locked = !!match_.manager(match);
  const skip = () => editMatch('Wissel overgeslagen', (m) => { m.plan.subs = m.plan.subs.filter((s) => !group.some((g) => g.minute === s.minute && g.in === s.in && g.out === s.out)); });
  return h('div', { class: `strip next${state.end >= minute ? ' due' : ''}` },
    h('span', {}, h('b', {}, `${minute}' `), group.map((s) => `${pname(s.in)} voor ${pname(s.out)}`).join(', '), possible.length < group.length && ' (kan niet meer: herbereken)'),
    possible.length ? button('Uitvoeren', () => subSheet(match, possible), 'tiny', { disabled: locked }) : button('Herbereken', () => match_.recalc(match), 'tiny', { disabled: locked }),
    button('✕', skip, 'tiny ghost', { disabled: locked, 'aria-label': 'Sla deze wissel over' }));
}

function strips(match, state) {
  const data = store.get();
  const live = data.matches.find((m) => m.status === 'live' && m.id !== match.id);
  const bad = ['login', 'geweigerd', 'fout'].includes(store.sync.state);
  const fixture = match.status === 'gepland' && fixtureOf(match);
  const official = match.status === 'klaar' && fixtureOf(match)?.score;
  const ours = match.home ? [state.score.us, state.score.them] : [state.score.them, state.score.us];
  return [
    official && official.join() !== ours.join() && h('div', { class: 'strip' }, h('span', {}, `Uitslag volgens de clubsite: ${official.join('–')}. Voeg de doelpunten toe.`)),
    fixture && fixture.status !== 'gepland' && h('div', { class: 'strip warn' }, h('span', {}, fixture.status === 'afgelast' ? 'Afgelast volgens de clubsite.' : 'Staat niet meer in het programma.')),
    store.storageError && h('div', { class: 'strip warn' }, h('span', {}, store.storageError)),
    bad && h('div', { class: 'strip warn' }, h('span', {}, SYNC[store.sync.state][0]), button('Bekijk', accountSheet, 'tiny')),
    store.conflicts().length ? h('div', { class: 'strip warn' }, h('span', {}, `${store.conflicts().length} wijziging(en) botsen met een andere coach.`), button('Bekijken', conflictSheet, 'tiny')) : null,
    live && h('div', { class: 'strip warn' }, h('span', {}, `Er loopt een wedstrijd: ${matchTitle(live)}.`), button('Openen', () => store.setActive(live.id), 'tiny')),
    match_.presenceBanner(match),
    ui.basis && h('div', { class: 'strip' }, h('span', {}, 'Je past de basisopstelling aan.'), button('Klaar', () => { ui.basis = false; clearSelection(); rerender(); }, 'tiny')),
    nextSub(match, state),
  ].filter(Boolean);
}

// ---------- Het scherm ----------
function header(match, state) {
  let [a, b] = match.home ? [state.score.us, state.score.them] : [state.score.them, state.score.us];
  // Zonder eigen registratie geldt de uitslag van de clubsite.
  const official = fixtureOf(match)?.score;
  if (match.status === 'gepland' && official) [a, b] = official;
  const open = () => pickerSheet(matchSheet);
  const us = h('button', { type: 'button', class: 'team', onclick: open, title: 'Wedstrijd kiezen' }, "V en V'68");
  const them = h('button', { type: 'button', class: 'team opp', onclick: open, title: 'Wedstrijd kiezen' }, (match.opponent || 'Tegenstander').replaceAll('/', '/\u200b'));
  if (match.opponent.length > 12) them.classList.add('long');
  return h('header', { class: 'wtop' },
    h('img', { src: 'icons/logo.png', alt: "V en V '68 Garyp" }),
    match.home ? us : them,
    h('button', { type: 'button', class: 'score', onclick: scoreSheet, 'aria-label': `Score ${a} – ${b}, doelpunten aanpassen` }, h('b', {}, a), h('i', {}, '–'), h('b', {}, b)),
    match.home ? them : us);
}

function toolbar(match) {
  let clock;
  if (match.status === 'live') {
    const t = clockNow(match, store.now());
    const label = clockLabel(match, store.now());
    clock = h('button', { type: 'button', class: 'clock live', title: 'Klok corrigeren', disabled: !!match_.manager(match), onclick: () => (t.phase === 'rust' ? endSheet(match) : clockSheet(match)) },
      h('small', {}, { h1: '1e', rust: 'Rust', h2: '2e' }[t.phase]), h('b', { 'data-clock': 'main' }, label.main), h('em', { 'data-clock': 'extra' }, label.extra));
  } else {
    clock = h('button', { type: 'button', class: 'clock date', title: 'Wedstrijd kiezen', onclick: () => pickerSheet(matchSheet) }, h('b', {}, match.status === 'klaar' ? 'Einde' : fmtDate(match.date)), h('i', {}, '▾'));
  }
  const tool = (name, label, onclick, extra) => h('button', { type: 'button', class: 'tool', 'aria-label': label, title: label, onclick }, icon(name), extra);
  return h('div', { class: 'wbar' },
    clock,
    h('button', { type: 'button', class: 'formationpick', disabled: !(match.status === 'gepland' || ui.basis), onclick: () => formationSheet(match) }, FORMATIONS[match.formation].short.replace(/ (aanv|verd|vlak)\.?$/, ''), ' ▾'),
    h('span', { class: 'spacer' }),
    tool('wand', 'Slim opstellen en wisselschema', wandSheet),
    tool('share', 'Delen', () => exportImage(store.get(), match)),
    tool('stats', 'Statistieken', statsSheet),
    tool('gear', 'Instellingen', settingsSheet, cloud.configured && h('i', { class: `dot ${SYNC[store.sync.state][1]}` })));
}

/** Kleine tekens rond het shirt. Alleen wat er is: geen nullen. */
function marks(match, state, basis, id) {
  const count = (n) => (n > 1 ? h('b', {}, n) : null);
  const captain = match.captain === id && h('i', { class: 'armband', title: 'Aanvoerder' }, 'C');
  if (basis) return [captain, match.locked.includes(id) && h('i', { class: 'mk m-lock', title: 'Vastgezet' }, icon('lock'))].filter(Boolean);
  const goals = goalsBy(state, id), assists = assistsBy(state, id);
  const yellow = state.yellow.get(id), red = state.sentOff.has(id);
  return [
    captain,
    goals ? h('i', { class: 'mk m-goal', title: `${goals} doelpunt(en)` }, icon('ball'), count(goals)) : null,
    assists ? h('i', { class: 'mk m-assist', title: `${assists} assist(s)` }, 'A', count(assists)) : null,
    yellow || red ? h('i', { class: 'mk m-cards' }, red ? h('span', { class: 'card-r', title: 'Rode kaart' }) : h('span', { class: 'card-y', title: 'Gele kaart' })) : null,
    state.suspended.has(id) ? h('i', { class: 'mk m-extra timer' }, `${state.suspended.get(id)}'`)
      : state.injured.has(id) ? h('i', { class: 'mk m-extra injury', title: 'Geblesseerd' }, icon('injury')) : null,
  ].filter(Boolean);
}

function benchRow(match, view, advised) {
  const { bench, state, basis } = view;
  const sel = ui.selected;
  const waiting = sel && sel.slot != null && sel.mode !== 'pos';
  return h('section', { class: 'wbench', 'data-bench': '1', 'aria-label': 'Wisselbank' },
    bench.map((id) => {
      const p = player(id);
      const off = !basis && state.sentOff.has(id);
      const cls = ['benchchip', sel?.player === id && 'selected', off && 'off', waiting && !off && 'ready', advised === id && 'advised'].filter(Boolean).join(' ');
      const el = h('button', { type: 'button', class: cls, 'data-player': id, 'data-pid': id, title: advised === id ? 'Aanbevolen invaller' : null },
        h('span', { class: 'kit' }, shirt(p?.pos === 'K', false), h('span', { class: 'num' }, p?.number ?? ''), marks(match, state, basis, id)),
        h('span', { class: 'plate' }, p?.name ?? '?'),
        !basis && p?.pos !== 'K' && h('span', { class: 'sub' }, `${state.minutes.get(id) || 0}'`));
      return draggable(el, {
        onTap: () => tap({ player: id }, id),
        onMenu: () => openMenu({ player: id }, id),
        onDrop: off || (match.status === 'klaar' && !basis) ? null : (hit) => {
          clearSelection();
          if (basis) return drop({ player: id }, hit, 0, 0, match);
          const to = dropTarget(hit);
          if (to?.slot != null) liveMove(match, { player: id }, to);
        },
      });
    }),
    h('button', { type: 'button', class: 'addchip', title: 'Aanwezigheid en spelers', 'aria-label': 'Aanwezigheid en spelers', disabled: !basis && match.status !== 'live', onclick: attendanceSheet }, '+'));
}

function leaderRow(match) {
  const edit = (i) => () => {
    let value = match.leaders[i] ?? '';
    sheet('Leider', (redraw, close) => {
      const save = () => { close(); editMatch('Leider', (m) => { m.leaders[i] = value.trim(); }); };
      const others = match.leaders.filter((_, k) => k !== i).map((x) => x.toLowerCase());
      return [
        suggestField('Naam leider', { value, maxlength: 40, options: remembered((m) => m.leaders).filter((n) => !others.includes(n.toLowerCase())),
          onInput: (v) => { value = v; }, onPick: save }),
        h('div', { class: 'row wrap' },
          button('Bewaren', save, 'primary small'),
          i > 0 && button('Verwijderen', () => { close(); editMatch('Leider', (m) => { m.leaders.splice(i, 1); }); }, 'ghost small')),
      ];
    });
  };
  return h('div', { class: 'wleader' },
    h('span', {}, match.leaders.length > 1 ? 'Leiders' : 'Leider'),
    match.leaders.map((name, i) => h('button', { type: 'button', class: name ? '' : 'empty', onclick: edit(i) }, name || 'naam invullen')),
    match.leaders.length < 2 && h('button', { type: 'button', class: 'more', 'aria-label': 'Tweede leider', onclick: edit(match.leaders.length) }, '+'));
}

function actions(match) {
  const locked = !!match_.manager(match);
  let main;
  // Een wedstrijd van eerder wordt achteraf ingevuld, niet meer gestart.
  if (match.status === 'gepland' && match.date < today(new Date(store.now()))) main = button('Achteraf invoeren', () => notStarted(), 'start');
  else if (match.status === 'gepland') main = button('Start wedstrijd', () => startMatch(match), 'start', { disabled: locked || !match.lineup.some(Boolean) });
  else if (match.status === 'klaar') main = button('Nieuwe wedstrijd', () => newMatchSheet(), 'start');
  else {
    const phase = clockNow(match, store.now()).phase;
    const next = {
      h1: ['Rust', () => match_.setClock('Rust', (c) => { c.h1End = store.now(); c.phase = 'rust'; })],
      rust: ['Start 2e helft', () => match_.setClock('Start tweede helft', (c) => { c.h2Start = store.now(); c.phase = 'h2'; })],
      h2: ['Einde wedstrijd', () => endSheet(match)],
    }[phase];
    main = button(next[0], next[1], 'start', { disabled: locked });
  }
  const resting = match.status === 'live' && clockNow(match, store.now()).phase === 'rust';
  const goal = () => (match.status === 'gepland' ? notStarted() : addByHand(match, 'doelpunt'));
  const sub = () => (match.status === 'gepland' ? notStarted() : match.status === 'live' ? subSheet(match, [], ui.selected?.slot != null ? ui.selected.id : null) : eventSheet(match, null, { type: 'wissel' }));
  return h('div', { class: 'wbtns' }, main,
    button('+ Doelpunt', goal, 'goal', { disabled: locked || resting }),
    button('+ Wissel', sub, 'subbtn', { disabled: locked }));
}

/** Kort en functioneel: spelers schuiven naar hun nieuwe plek, een doelpunt licht even op. */
function animate(before) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const el of document.querySelectorAll('.widget [data-pid]')) {
    const old = before.get(el.dataset.pid);
    if (!old) continue;
    const r = el.getBoundingClientRect();
    const dx = old.x - r.x - r.width / 2, dy = old.y - r.y - r.height / 2;
    if (Math.hypot(dx, dy) > 6) el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], { duration: 220, easing: 'ease-out' });
  }
  const goal = ui.goal;
  if (!goal || Date.now() - goal.at > 700) return;
  const pulse = (el, size) => { if (el) el.animate([{ scale: 1 }, { scale: size }, { scale: 1 }], { duration: 700, easing: 'ease-in-out' }).currentTime = Date.now() - goal.at; };
  pulse(document.querySelector('.widget .score'), 1.15);
  if (goal.player) pulse(document.querySelector(`.widget [data-pid="${goal.player}"] .m-goal`), 2);
}

/** Tekent in `root` en geeft terug wat er na het plaatsen nog moet gebeuren. */
export function renderWidget(root, redraw) {
  rerender = redraw;
  match_.setRerender(redraw);
  const match = store.activeMatch();
  const before = new Map();
  if (ui.drawn === match.id) {
    for (const el of document.querySelectorAll('.widget [data-pid]')) {
      const r = el.getBoundingClientRect();
      before.set(el.dataset.pid, { x: r.x + r.width / 2, y: r.y + r.height / 2 });
    }
  }
  if (ui.matchId !== match.id || ui.status !== match.status) {
    clearSelection();
    if (ui.matchId !== match.id) Object.assign(ui, { basis: false, explain: null, score: null, goal: null });
    Object.assign(ui, { matchId: match.id, status: match.status });
  }
  const view = current(match);
  const { state, field: onPitch, basis } = view;
  const locked = !!match_.manager(match);
  const interactive = match.status !== 'klaar' || basis;
  const sel = selection(view);

  const { us, them } = state.score;
  if (ui.score && (us > ui.score.us || them > ui.score.them)) {
    ui.goal = { at: Date.now(), player: us > ui.score.us ? state.goals.at(-1)?.player : null };
  }
  ui.score = { us, them };

  const slots = slotsOf(match);
  const advised = sel && sel.slot != null && sel.mode !== 'pos' && !locked
    ? recommend(store.get(), match, slots[sel.slot].role, view.bench, state) : null;

  const info = (id) => {
    const p = player(id);
    return {
      name: p?.name ?? '?', number: p?.number,
      sub: basis || p?.pos === 'K' ? null : `${state.minutes.get(id) || 0}'`, // de keeper speelt altijd
      dim: !basis && state.suspended.has(id),
      marks: marks(match, state, basis, id),
    };
  };

  root.append(
    header(match, state),
    toolbar(match),
    h('div', { class: 'strips' }, strips(match, state)),
    h('div', { class: 'wpitch', onclick: (e) => { if (ui.selected && !e.target.closest('button')) { clearSelection(); rerender(); } } },
      pitch({
        slots, field: onPitch, info,
        selected: sel?.slot,
        ready: sel && (sel.player != null || sel.mode === 'pos') ? (i) => i !== sel.slot : null,
        onTap: (id, i) => tap({ slot: i }, id),
        onMenu: (id, i) => openMenu({ slot: i }, id),
        onDrop: !interactive || locked ? null : (src, hit, x, y) => {
          clearSelection();
          if (basis) return drop({ slot: src.slot }, hit, x, y, match);
          const to = dropTarget(hit);
          if (to && (to.slot != null || to.player)) liveMove(match, { slot: src.slot }, to);
        },
      }),
      h('button', { type: 'button', class: 'hist undo', 'aria-label': 'Ongedaan maken', title: 'Ongedaan maken', disabled: !store.canUndo(),
        onclick: () => { clearSelection(); const l = store.undo(); if (l) toast(`Ongedaan: ${l}`); } }, icon('undo'), h('span', {}, 'Ongedaan')),
      store.canRedo() && h('button', { type: 'button', class: 'hist redo', 'aria-label': 'Opnieuw', title: 'Opnieuw',
        onclick: () => { clearSelection(); const l = store.redo(); if (l) toast(`Opnieuw: ${l}`); } }, icon('redo'))),
    benchRow(match, view, advised),
    leaderRow(match),
    actions(match),
    timelineBox(match, state));

  return () => { ui.drawn = match.id; animate(before); };
}
