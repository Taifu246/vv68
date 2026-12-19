// De compacte keuzelijst: datum, clublogo's, thuisploeg en uitploeg.
import * as store from '../store.js';
import { recordId, recordFor } from '../fixtures.js';
import { clubKey, initials } from '../clubs.js';
import { h, button, sheet, fmtDate } from './dom.js';
import { newMatchSheet } from './common.js';

const US = "V en V'68 2";

export const fixtureOf = (match) => store.fixtures()?.matches.find((f) => f.id === match.fixtureId);

/** Programmawedstrijden plus zelf toegevoegde wedstrijden van dit seizoen, op datum. */
function rows() {
  const data = store.get();
  const file = store.fixtures();
  const used = new Set();
  const row = (match, home, away, extra) => ({ date: match.date, home, away, ...extra });
  const own = (m) => row(m, m.home ? US : m.opponent || 'Tegenstander', m.home ? m.opponent || 'Tegenstander' : US, { id: m.id });
  const list = (file?.matches ?? []).map((f) => {
    const record = recordFor(data, f);
    if (!record) return { id: recordId(f), date: f.date, home: f.home, away: f.away, status: f.status, score: f.score };
    used.add(record.id);
    // Volg de eigen registratie; zonder eigen aanpassing staat de naam van de bron er.
    const changed = record.opponent !== record.source?.opponent || record.home !== record.source?.home;
    return { ...(changed ? own(record) : { id: record.id, date: record.date, home: f.home, away: f.away }), status: f.status, score: f.score };
  });
  const season = data.seasons.find((s) => s.name === file?.season)?.id ?? data.seasonId;
  for (const m of data.matches) if (!used.has(m.id) && store.isReal(m) && (m.seasonId === season || m.status === 'live')) list.push(own(m));
  return list.sort((a, b) => a.date.localeCompare(b.date));
}

function logo(team) {
  const file = store.fixtures();
  const key = clubKey(team);
  const src = key === 'venv' ? file?.logos?.venv ?? 'icons/logo.png' : file?.logos?.[key];
  return src ? h('img', { class: file?.dark?.includes(key) ? 'dark' : '', src, alt: '', loading: 'lazy' }) : h('i', { class: 'nologo' }, initials(team));
}

export function pickerSheet(details) {
  let scrolled = false;
  sheet('Kies wedstrijd', (redraw, close) => {
    const file = store.fixtures();
    const active = store.activeMatch().id;
    const list = rows();
    const items = list.map((r) => h('li', {}, h('button', {
      type: 'button', class: [r.id === active && 'on', r.status && r.status !== 'gepland' && 'off'].filter(Boolean).join(' '),
      'data-match': r.id, 'aria-current': r.id === active ? 'true' : null,
      onclick: () => { close(); store.setActive(r.id); },
    },
    h('small', {}, fmtDate(r.date), r.status && r.status !== 'gepland' ? h('em', {}, r.status) : null),
    logo(r.home), h('span', { class: 'home' }, r.home.replaceAll('/', '/\u200b')), h('i', { class: 'dash' }, r.score ? `${r.score[0]}–${r.score[1]}` : '–'), h('span', { class: 'away' }, r.away.replaceAll('/', '/\u200b')), logo(r.away))));
    if (!scrolled) {
      scrolled = true;
      requestAnimationFrame(() => document.querySelector('.fixtures .on')?.scrollIntoView({ block: 'center' }));
    }
    return [
      h('ul', { class: 'fixtures' }, items),
      !list.length && h('p', {}, 'Nog geen wedstrijden. Voeg er zelf een toe.'),
      h('div', { class: 'row wrap' },
        button('+ Wedstrijd toevoegen', () => newMatchSheet(), 'small'),
        button('Gegevens van deze wedstrijd', () => { close(); details(); }, 'small')),
      file && h('p', { class: 'muted' }, `Programma ${file.season} van venv68.nl, opgehaald ${fmtDate(file.fetched.slice(0, 10))}.`),
    ];
  });
}
