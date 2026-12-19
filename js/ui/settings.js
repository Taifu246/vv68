// Alles achter het tandwiel: spelers, wedstrijden, seizoenen, account en back-up.
import * as store from '../store.js';
import * as cloud from '../cloud.js';
import { POSITIONS, seasonName, uid, today } from '../model.js';
import { replay } from '../engine.js';
import { h, button, field, select, sheet, confirmSheet, toast, fmtDate, matchTitle } from './dom.js';
import { playerSheet, newMatchSheet, deleteMatch } from './common.js';
import { shareFile } from './image.js';

export const SYNC = {
  lokaal: ['Alleen op dit apparaat', 'muted', 'Nog niet gekoppeld aan de teamdatabase. Alles wordt op dit apparaat bewaard.'],
  bezig: ['Synchroniseren…', 'muted'], ok: ['Gesynchroniseerd', 'good', 'Alle coaches zien dezelfde gegevens.'],
  offline: ['Offline · bewaard', 'warn', 'Alles is op dit apparaat bewaard en wordt later verstuurd.'],
  conflict: ['Keuze nodig', 'bad'], login: ['Opnieuw inloggen', 'bad', 'Je sessie is verlopen. Je wijzigingen blijven bewaard.'],
  geweigerd: ['Geen toegang', 'bad'], fout: ['Synchronisatiefout', 'bad'],
};

let onLogin = () => {};
export const setLoginHandler = (fn) => { onLogin = fn; };

/** Kop met een terugknop naar het menu. */
const view = (title, build) => sheet(title, (redraw, close) => [build(redraw, close), h('div', { class: 'row' }, button('‹ Terug', settingsSheet, 'small'))]);

export function settingsSheet() {
  sheet('Instellingen', () => {
    const item = (label, detail, onclick) => h('button', { type: 'button', class: 'item', onclick }, h('span', {}, label), h('small', {}, detail), h('i', {}, '›'));
    const data = store.get();
    return h('div', { class: 'menu' },
      item('Spelers', `${data.players.filter((p) => p.active).length} actief`, squadSheet),
      item('Wedstrijden', `${data.matches.length}`, matchesSheet),
      item('Seizoen', data.seasons.find((s) => s.id === data.seasonId)?.name ?? '', seasonSheet),
      item('Wedstrijdinstellingen', `${data.settings.duration} min`, preferencesSheet),
      item('Back-up', '', backupSheet),
      item('Account', SYNC[store.sync.state][0], accountSheet),
      h('a', { class: 'item', href: 'docs/handleiding.html' }, h('span', {}, 'Handleiding'), h('i', {}, '›')));
  });
}

function squadSheet() {
  view('Spelers', () => {
    const players = store.get().players.slice().sort((a, b) => b.active - a.active || a.name.localeCompare(b.name));
    return [
      button('+ Nieuwe speler', () => playerSheet(null, squadSheet), 'primary small'),
      h('ul', { class: 'squad' }, players.map((p) => h('li', {}, h('button', { type: 'button', class: p.active ? '' : 'archived', onclick: () => playerSheet(p.id, squadSheet) },
        h('i', {}, p.number ?? '·'), h('span', {}, p.name), h('small', {}, !p.active ? 'gearchiveerd' : p.pos ? POSITIONS[p.pos] : 'positie invullen'))))),
    ];
  });
}

export function matchesSheet(seasonId) {
  let chosen = typeof seasonId === 'string' ? seasonId : store.get().seasonId;
  view('Wedstrijden', (redraw, close) => {
    const data = store.get();
    const list = data.matches.filter((m) => m.seasonId === chosen).sort((a, b) => b.date.localeCompare(a.date) || b.created - a.created);
    const active = store.activeMatch();
    return [
      data.seasons.length > 1 && select(data.seasons.map((s) => [s.id, `Seizoen ${s.name}`]), chosen, (v) => { chosen = v; redraw(); }, { 'aria-label': 'Seizoen' }),
      h('div', { class: 'row wrap' },
        button('+ Nieuwe wedstrijd', () => newMatchSheet(), 'primary small'),
        button('Achteraf invoeren', () => newMatchSheet({ afterwards: true }), 'small')),
      h('ul', { class: 'history' }, list.map((m) => {
        const r = replay(m, { players: data.players, now: store.now() });
        return h('li', {},
          h('button', { type: 'button', class: m.id === active.id ? 'on' : '', onclick: () => { close(); store.setActive(m.id); } },
            h('small', {}, fmtDate(m.date)), h('span', {}, matchTitle(m)),
            h('b', {}, m.status === 'klaar' ? `${r.score.us}–${r.score.them}` : m.status === 'live' ? 'LIVE' : 'gepland')),
          button('✕', () => deleteMatch(m), 'ghost small', { 'aria-label': `Verwijder ${matchTitle(m)}` }));
      })),
      !list.length && h('p', {}, 'Nog geen wedstrijden in dit seizoen.'),
    ];
  });
}

function seasonSheet() {
  const data = store.get();
  let name = data.seasons.some((s) => s.name === seasonName()) ? `${seasonName()} (2)` : seasonName();
  view('Seizoen', (redraw, close) => [
    h('ul', { class: 'log' }, store.get().seasons.map((s) => h('li', {},
      h('b', {}, s.name), s.id === store.get().seasonId ? ' (huidig) ' : ' ', button('Wedstrijden', () => matchesSheet(s.id), 'ghost small')))),
    h('p', { class: 'muted' }, 'Een nieuw seizoen begint met lege statistieken. Oude wedstrijden blijven bewaard.'),
    field('Naam nieuw seizoen', h('input', { value: name, maxlength: 30, oninput: (e) => { name = e.target.value; } })),
    button('Start nieuw seizoen', () => {
      if (!name.trim()) return;
      close();
      store.commit('Nieuw seizoen', (d) => {
        const season = { id: uid(), name: name.trim(), created: Date.now() };
        d.seasons.push(season);
        d.seasonId = season.id;
        // Nog niet gespeelde wedstrijden verhuizen mee.
        for (const m of d.matches) if (m.status === 'gepland') m.seasonId = season.id;
      });
      toast(`Seizoen ${name.trim()} gestart`);
    }, 'primary small'),
  ]);
}

function preferencesSheet() {
  view('Wedstrijdinstellingen', (redraw) => {
    const set = store.get().settings;
    const setting = (label, key, options) => field(label, select(options, set[key], (v) => { store.commit('Instelling', (d) => { d.settings[key] = +v; }); redraw(); }));
    return [
      setting('Standaard speelduur', 'duration', [50, 60, 70, 80, 90].map((n) => [n, `${n} min`])),
      setting('Duur tijdstraf', 'penaltyMinutes', [5, 10].map((n) => [n, `${n} min`])),
      setting('Wisselmomenten', 'subMoments', [1, 2, 3, 4, 5].map((n) => [n, String(n)])),
    ];
  });
}

function backupSheet() {
  const exportBackup = async () => {
    await shareFile(new Blob([store.exportBackup()], { type: 'application/json' }), `vv68-backup-${today()}.json`, 'Back-up VV68 Coach');
  };
  const importBackup = (file) => file?.text().then((text) => {
    const data = store.parseBackup(text);
    const where = cloud.configured ? 'Dit geldt voor álle coaches.' : 'Dit vervangt de gegevens op dit apparaat.';
    confirmSheet('Back-up terugzetten', `${data.players.length} spelers en ${data.matches.length} wedstrijden. ${where} Wat er nu staat wordt vervangen.`, 'Terugzetten', () => {
      store.restore(data);
      toast('Back-up teruggezet', ['Ongedaan maken', () => store.undo()]);
    }, true);
  }).catch((e) => toast(e.message));
  view('Back-up', () => {
    const input = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: (e) => { importBackup(e.target.files[0]); e.target.value = ''; } });
    return [h('div', { class: 'row wrap' }, button('Back-up maken', exportBackup, 'primary small'), button('Back-up terugzetten', () => input.click(), 'small')), input];
  });
}

export function accountSheet() {
  let password = '';
  view('Account', (redraw, close) => {
    const [label, , text] = SYNC[store.sync.state];
    const open = store.pendingCount();
    const logout = () => confirmSheet('Uitloggen', open
      ? `Let op: ${open} wijziging(en) zijn nog niet gesynchroniseerd en gaan verloren. Ga eerst online.`
      : 'De teamgegevens worden van dit apparaat gewist. Ze blijven bewaard voor het team.', 'Uitloggen', () => store.forget(), !!open);
    return [
      h('p', {}, h('b', {}, label), ' ', text ?? store.sync.error ?? '', open ? ` ${open} wijziging(en) wachten.` : ''),
      cloud.configured && [
        h('p', {}, `Ingelogd als ${store.me()?.name ?? cloud.session()?.email ?? '–'}.`),
        store.sync.state === 'login' && button('Inloggen', () => { close(); onLogin(); }, 'primary small'),
        // De teamcode wijzigen gaat via Supabase, anders werkt de link van de anderen niet meer.
        cloud.session()?.email !== cloud.TEAM_EMAIL && h('details', {}, h('summary', {}, 'Wachtwoord wijzigen'),
          field('Nieuw wachtwoord (minstens 8 tekens)', h('input', { type: 'password', autocomplete: 'new-password', oninput: (e) => { password = e.target.value; } })),
          button('Wijzigen', async () => {
            if (password.length < 8) return toast('Minstens 8 tekens.');
            try { await cloud.changePassword(password); toast('Wachtwoord gewijzigd'); } catch (e) { toast(e.message); }
          }, 'small')),
        h('div', { class: 'row wrap' }, button('Nu synchroniseren', () => { close(); store.syncNow(); }, 'small'), button('Uitloggen', logout, 'ghost small')),
      ],
    ];
  });
}
