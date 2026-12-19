import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { clubKey, clubOf, initials } from '../js/clubs.js';
import { valid, draftMatch, nextFixture, reconcile, recordId, findFixture, isUs } from '../js/fixtures.js';
import { parseProgramme, parseCancellations, mergeProgramme, imageKind } from '../tools/wedstrijden.mjs';
import { defaultData } from '../js/model.js';
import { finishedMatches, playerStats } from '../js/stats.js';
import { flatten, unflatten } from '../js/sync.js';

const real = JSON.parse(await readFile(new URL('../data/wedstrijden.json', import.meta.url), 'utf8'));
const row = (id, date, home, away, score = '') => `<tr class="x"><td>${date}</td><td>14.00</td><td>${home}</td><td>${away}</td><td>co</td><td>${score}</td><td><a href="/402/${id}/wedstrijd/">info</a></td></tr>`;
const page = (rows) => `<select><option selected="selected" value="11">2026/2027</option></select><table id="ProgrammaTabel"><tr><th>datum</th></tr>${rows.join('')}</table>`;
const file = (matches, fetched = '2026-12-01T10:00:00.000Z') => ({ team: real.team, season: '2026/2027', fetched, logos: {}, matches });
const fixture = (id, date, home, away) => ({ id, date, time: '14:00', home, away, kind: 'competitie', status: 'gepland' });
const F = fixture('100', '2027-01-16', "V en V'68 2", 'GAVC 2');

test('echt programma: geldig, uniek, V en V 68 2 in elke wedstrijd, logo voor elke club', async () => {
  assert.ok(valid(real));
  assert.equal(new Set(real.matches.map((m) => m.id)).size, real.matches.length);
  assert.ok(real.matches.length >= 20);
  for (const m of real.matches) {
    assert.equal([m.home, m.away].filter((t) => isUs(real, t)).length, 1, `${m.home} - ${m.away}`);
    assert.ok(m.date >= '2026-07-01' && m.date <= '2027-06-30');
    for (const team of [m.home, m.away]) assert.ok(real.logos[clubKey(team)], `logo ${team}`);
  }
  for (const path of Object.values(real.logos)) assert.ok((await stat(new URL('../' + path, import.meta.url))).size > 500, path);
});

test('clubnamen', () => {
  assert.equal(clubOf('GAVC 2'), 'GAVC');
  assert.equal(clubKey("V en V'68 2"), 'venv');
  assert.equal(clubKey('ST Marrum/Wardy 2'), 'marrum');
  assert.equal(clubKey('SC Joure 4'), clubKey('Joure'));
  assert.equal(initials('LAC Frisia 1883 4'), 'LF1');
});

test('inlezen: datum in het juiste jaar, ander seizoen geweigerd, uitslag thuis-uit', () => {
  const found = parseProgramme(page([row(1, '5 sep', "V en V'68 2", 'Noordbergum 2', '3 - 1'), row(2, '16 jan', 'GAVC 2', "V en V'68 2")]), 2026);
  assert.deepEqual(found.map((m) => [m.id, m.date, m.time]), [['1', '2026-09-05', '14:00'], ['2', '2027-01-16', '14:00']]);
  assert.deepEqual(found[0].score, [3, 1]);
  assert.ok(!('score' in found[1]));
  assert.deepEqual(mergeProgramme(found, [{ ...found[0], score: undefined }], [], '2026-09-06').find((m) => m.id === '1').score, [3, 1], 'uitslag blijft');
  assert.throws(() => parseProgramme(page([]), 2025), /seizoen/);
  assert.throws(() => parseProgramme('<select><option selected="selected" value="1">2026/2027</option></select>', 2026), /programmatabel/);
});

test('programma samenvoegen: verplaatst, nieuw, afgelast en vervallen zonder dubbelen', () => {
  const before = [fixture('1', '2027-01-16', "V en V'68 2", 'GAVC 2'), fixture('2', '2027-01-30', 'SC Joure 4', "V en V'68 2")];
  const found = [fixture('1', '2027-02-20', "V en V'68 2", 'GAVC 2'), fixture('3', '2027-03-01', 'Foarut 2', "V en V'68 2")];
  const merged = mergeProgramme(before, found, [], '2027-01-01');
  assert.deepEqual(merged.map((m) => [m.id, m.date, m.status]), [['2', '2027-01-30', 'vervallen'], ['1', '2027-02-20', 'gepland'], ['3', '2027-03-01', 'gepland']]);

  const cancel = parseCancellations(`<table><tr><th>d</th></tr><tr><td>20 feb</td><td>V en V'68 2 - GAVC 2</td><td>Afgelast</td><td>veld</td></tr></table>`, new Date(2027, 1, 19));
  assert.equal(cancel[0].date, '2027-02-20');
  const off = mergeProgramme(merged, found, cancel, '2027-02-19');
  assert.equal(off.find((m) => m.id === '1').status, 'afgelast');
  // Blijft afgelast als de afgelastingenpagina later leeg is; een nieuwe datum maakt hem weer gepland.
  assert.equal(mergeProgramme(off, found, [], '2027-02-21').find((m) => m.id === '1').status, 'afgelast');
  assert.equal(mergeProgramme(off, [{ ...found[0], date: '2027-04-01' }], [], '2027-02-21').find((m) => m.id === '1').status, 'gepland');
});

test('nieuwe registratie neemt de opstelling over, nooit gebeurtenissen; telt pas mee als gespeeld', () => {
  const data = defaultData();
  const old = data.matches[0];
  Object.assign(old, { date: '2026-12-05', status: 'klaar', endMinute: 90, formation: '442', leaders: ['Klaas'], captain: 'p2', events: [{ id: 'e', type: 'doelpunt', minute: 3, half: 1, seq: 1, player: 'p2' }] });
  const next = draftMatch(file([F]), data, F);
  assert.deepEqual([next.id, next.date, next.opponent, next.home, next.status], ['v68-100', '2027-01-16', 'GAVC 2', true, 'gepland']);
  assert.deepEqual([next.formation, next.leaders, next.captain, next.events, next.endMinute, next.clock], ['442', ['Klaas'], 'p2', [], null, null]);
  assert.deepEqual(next.lineup, old.lineup);
  assert.deepEqual(draftMatch(file([F]), data, F), next, 'op elk toestel gelijk');
  data.matches.push(next);
  assert.equal(finishedMatches(data, data.seasonId).length, 1, 'een ongespeelde programmawedstrijd telt niet');
  assert.equal(playerStats(data, finishedMatches(data, data.seasonId)).get('p2').matches, 1);
  // Koppeling en herkomst overleven opslaan en synchroniseren.
  const back = unflatten(flatten(data)).matches.find((m) => m.id === 'v68-100');
  assert.deepEqual([back.fixtureId, back.source.opponent], ['100', 'GAVC 2']);
});

test('verplaatste wedstrijd volgt, eigen aanpassingen en oudere programma\'s niet', () => {
  const data = defaultData();
  data.matches.push(draftMatch(file([F]), data, F));
  const record = data.matches.at(-1);
  const moved = file([{ ...F, date: '2027-02-27' }], '2026-12-08T10:00:00.000Z');
  assert.equal(reconcile(moved, data), 1);
  assert.equal(record.date, '2027-02-27');
  assert.equal(data.matches.length, 2, 'geen tweede registratie');
  assert.equal(reconcile(file([F]), data), 0, 'ouder programma draait niets terug');

  record.date = '2027-03-03';
  record.opponent = 'GAVC (oefen)';
  reconcile(file([{ ...F, date: '2027-05-01', away: 'GAVC 3' }], '2026-12-15T10:00:00.000Z'), data);
  assert.deepEqual([record.date, record.opponent], ['2027-03-03', 'GAVC (oefen)']);

  record.status = 'klaar';
  assert.equal(reconcile(file([{ ...F, date: '2027-06-01' }], '2026-12-20T10:00:00.000Z'), data), 0);
});

test('handmatige wedstrijd wordt gekoppeld in plaats van gedubbeld', () => {
  const data = defaultData();
  Object.assign(data.matches[0], { date: '2027-01-16', opponent: 'gavc', home: true });
  assert.equal(findFixture(file([F]), data.matches[0]).id, '100');
  assert.equal(reconcile(file([F]), data), 1);
  assert.equal(data.matches[0].fixtureId, '100');
  assert.equal(data.matches[0].opponent, 'gavc', 'eigen invoer blijft staan');
  assert.equal(recordId(F), 'v68-100');
  assert.equal(findFixture(file([F]), { date: '2027-01-16', opponent: 'GAVC', home: false }), undefined);
});

test('eerstvolgende wedstrijd slaat afgelaste over', () => {
  const list = file([fixture('1', '2027-01-16', 'a', 'b'), { ...fixture('2', '2027-01-09', 'a', 'b'), status: 'afgelast' }, fixture('3', '2027-01-30', 'a', 'b')]);
  assert.equal(nextFixture(list, '2027-01-01').id, '1');
  assert.equal(nextFixture(list, '2027-01-17').id, '3');
  assert.equal(nextFixture(list, '2027-06-01').id, '3');
});

test('logo\'s: alleen echte afbeeldingen', () => {
  assert.equal(imageKind(Buffer.from('<!doctype html><p>geblokkeerd')), null);
  assert.equal(imageKind(Buffer.from('<svg xmlns="x"><script>alert(1)</script></svg>')), null);
  assert.equal(imageKind(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), 'svg');
});
