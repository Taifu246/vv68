// Compact statistiekenvenster: vijf kolommen; de rest staat bij de speler.
import * as store from '../store.js';
import { POSITIONS } from '../model.js';
import { playerStats, finishedMatches } from '../stats.js';
import { h, svg, button, select, sheet, fmtDate } from './dom.js';
import { playerSheet } from './common.js';

const ui = { season: null, sort: 'minutes', dir: -1 };
const round = (x, d = 0) => x.toLocaleString('nl-NL', { maximumFractionDigits: d });
const COLUMNS = [['name', 'Speler'], ['matches', 'Wed.'], ['minutes', 'Min.'], ['goals', 'Goals'], ['assists', 'Assists']];

const season = () => {
  const data = store.get();
  return data.seasons.find((s) => s.id === ui.season) ?? data.seasons.find((s) => s.id === data.seasonId);
};
const rowsFor = (s) => {
  const data = store.get();
  return [...playerStats(data, finishedMatches(data, s.id)).values()].filter((r) => r.attendance || (r.active && s.id === data.seasonId));
};

export function statsSheet() {
  sheet('Statistieken', (redraw) => {
    const data = store.get();
    const s = season();
    const rows = rowsFor(s);
    const count = finishedMatches(data, s.id).length;
    rows.sort((a, b) => (ui.sort === 'name' ? ui.dir * a.name.localeCompare(b.name) : ui.dir * (a[ui.sort] - b[ui.sort]) || a.name.localeCompare(b.name)));
    const top = (title, key, filter, asc, format = (v) => v) => {
      const list = rows.filter(filter).sort((a, b) => (asc ? a[key] - b[key] : b[key] - a[key]) || a.name.localeCompare(b.name)).slice(0, 5);
      return h('div', {}, h('h3', {}, title), list.length
        ? h('ol', {}, list.map((r) => h('li', {}, h('button', { type: 'button', onclick: () => playerStatsSheet(r.id, true) }, h('span', {}, r.name), h('b', {}, format(r[key]))))))
        : h('p', {}, 'Nog niets.'));
    };
    return [
      data.seasons.length > 1
        ? select(data.seasons.map((x) => [x.id, `Seizoen ${x.name}`]), s.id, (v) => { ui.season = v; redraw(); }, { 'aria-label': 'Seizoen' })
        : h('p', { class: 'muted' }, `Seizoen ${s.name} · ${count} wedstrijd${count === 1 ? '' : 'en'}`),
      h('table', { class: 'stats' },
        h('thead', {}, h('tr', {}, COLUMNS.map(([key, label]) => h('th', { 'aria-sort': ui.sort === key ? (ui.dir > 0 ? 'ascending' : 'descending') : null },
          h('button', { type: 'button', onclick: () => {
            ui.dir = ui.sort === key ? -ui.dir : key === 'name' ? 1 : -1;
            ui.sort = key;
            redraw();
          } }, label, ui.sort === key ? (ui.dir > 0 ? ' ▲' : ' ▼') : ''))))),
        h('tbody', {}, rows.map((r) => h('tr', {},
          h('th', { scope: 'row' }, h('button', { type: 'button', onclick: () => playerStatsSheet(r.id, true) }, r.name)),
          COLUMNS.slice(1).map(([key]) => h('td', {}, r[key])))))),
      h('details', {}, h('summary', {}, 'Klassementen'), h('div', { class: 'rankings' },
        top('Topscorers', 'goals', (r) => r.goals), top('Meeste assists', 'assists', (r) => r.assists),
        top('Meeste speelminuten', 'minutes', (r) => r.minutes), top('Minste relatieve speeltijd', 'pct', (r) => r.pct != null && r.active && store.get().players.find((p) => p.id === r.id)?.pos !== 'K', true, (v) => round(v) + '%'))),
    ];
  });
}

function chart(history) {
  const list = history.slice(-20);
  const W = 320, H = 130, base = 110, top = 10;
  const max = Math.max(...list.map((m) => m.available), 1);
  const step = (W - 30) / list.length;
  const bw = Math.min(24, Math.max(4, step - 2));
  const y = (v) => base - (v / max) * (base - top);
  const out = h('p', { class: 'muted', 'aria-live': 'polite' }, 'Tik op een balk voor details.');
  const bars = list.map((m, i) => {
    const x = 28 + i * step + (step - bw) / 2;
    const hgt = base - y(m.minutes);
    const r = Math.min(4, bw / 2, hgt);
    const label = `${fmtDate(m.date)} · ${m.opponent || 'onbekend'}: ${m.minutes} van ${m.available} min`;
    const g = svg('g', { class: 'bar', tabindex: 0 },
      svg('title', {}, label),
      svg('rect', { x: 28 + i * step, y: top, width: step, height: base - top, fill: 'transparent' }),
      hgt > 0 ? svg('path', { d: `M${x},${base}v${-(hgt - r)}q0,${-r} ${r},${-r}h${bw - 2 * r}q${r},0 ${r},${r}v${hgt - r}z` }) : null);
    const show = () => { out.textContent = label; };
    g.addEventListener('click', show);
    g.addEventListener('focus', show);
    g.addEventListener('pointerenter', show);
    return g;
  });
  return [
    svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Speelminuten per wedstrijd' },
      [0, max / 2, max].map((v) => [
        svg('line', { x1: 26, x2: W, y1: y(v), y2: y(v), class: v ? 'grid' : 'axis' }),
        svg('text', { x: 22, y: y(v) + 3, 'text-anchor': 'end' }, document.createTextNode(String(Math.round(v)))),
      ]).flat(),
      bars,
      svg('text', { x: 28, y: H - 6 }, document.createTextNode(fmtDate(list[0].date))),
      list.length > 1 ? svg('text', { x: W - 2, y: H - 6, 'text-anchor': 'end' }, document.createTextNode(fmtDate(list.at(-1).date))) : null),
    out,
  ];
}

export function playerStatsSheet(id, fromTable = false) {
  const p = store.get().players.find((x) => x.id === id);
  sheet(p.name, (redraw, close) => {
    const s = season();
    const row = playerStats(store.get(), finishedMatches(store.get(), s.id)).get(id);
    const tiles = [
      ['Minuten', row.minutes], ['Speeltijd', row.pct == null ? '–' : round(row.pct) + '%'], ['Gem. min.', round(row.avg)], ['Aanwezig', row.attendance],
      ['Gespeeld', row.matches], ['Basis', row.starts], ['Invalbeurt', row.subIns], ['Doelpunten', row.goals],
      ['Assists', row.assists], ['G + A', row.ga], ['Goals / 90', round(row.per90, 2)], ['Geel / rood', `${row.yellow} / ${row.red}`],
    ];
    return [
      h('p', { class: 'muted' }, [p.number != null && `Nummer ${p.number}`, p.pos ? POSITIONS[p.pos] : 'Positie nog niet ingevuld', !p.active && 'gearchiveerd', `seizoen ${s.name}`].filter(Boolean).join(' · ')),
      h('div', { class: 'tiles' }, tiles.map(([label, value]) => h('div', {}, h('b', {}, value), h('small', {}, label)))),
      row.history.length ? [
        chart(row.history),
        h('ul', { class: 'log' }, row.history.slice().reverse().map((m) => h('li', {},
          h('b', {}, `${fmtDate(m.date)} · ${m.opponent || 'onbekend'}`), ` ${m.minutes} min, ${m.start ? 'basis' : m.minutes ? 'ingevallen' : 'niet gespeeld'}`,
          m.goals ? `, ${m.goals} goal${m.goals > 1 ? 's' : ''}` : '', m.assists ? `, ${m.assists} assist${m.assists > 1 ? 's' : ''}` : ''))),
      ] : h('p', {}, 'Nog geen gespeelde wedstrijden.'),
      h('div', { class: 'row' },
        fromTable && button('‹ Terug', statsSheet, 'small'),
        button('Profiel bewerken', () => { close(); playerSheet(id); }, 'small')),
    ];
  });
}
