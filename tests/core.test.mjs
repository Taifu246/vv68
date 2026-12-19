import { slotsOf } from '../js/model.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultData, newMatch, newPlayer } from '../js/model.js';
import { replay, clockNow, checkEvents, possibleDuplicates } from '../js/engine.js';
import { playerStats, finishedMatches } from '../js/stats.js';
import { generateLineup, planSubs, expectedMinutes, fit, recommend } from '../js/planner.js';
import { flatten, unflatten, pending, mergeRemote, resolveConflict, revert, diff, same } from '../js/sync.js';

function setup(n = 15) {
  const data = defaultData();
  while (data.players.length < n) data.players.push(newPlayer('Extra' + data.players.length, { id: 'x' + data.players.length }));
  data.players = data.players.slice(0, n);
  const match = data.matches[0];
  match.present = data.players.map((p) => p.id);
  match.lineup = match.lineup.map((id) => (match.present.includes(id) ? id : null));
  match.status = 'klaar';
  match.endMinute = 90;
  return { data, match };
}
let seq = 0;
const ev = (type, minute, extra = {}) => ({ id: 'e' + ++seq, seq, type, half: minute <= 45 ? 1 : 2, minute, extra: 0, ...extra });
const total = (r) => [...r.minutes.values()].reduce((a, b) => a + b, 0);
const run = (data, match) => replay(match, { players: data.players });

for (const n of [11, 15, 18]) {
  test(`wedstrijd met ${n} spelers: samen exact 990 minuten`, () => {
    const { data, match } = setup(n);
    const bench = match.present.filter((id) => !match.lineup.includes(id));
    bench.forEach((id, i) => match.events.push(ev('wissel', 20 + i * 8, { out: match.lineup[i], in: id })));
    const r = run(data, match);
    assert.equal(total(r), 990);
    assert.deepEqual(r.issues, []);
  });
}

test('speler eruit op 30 en terug op 65 speelt 55 minuten', () => {
  const { data, match } = setup();
  match.events.push(ev('wissel', 30, { out: 'p1', in: 'p12' }), ev('wissel', 65, { out: 'p12', in: 'p1' }));
  const r = run(data, match);
  assert.equal(r.minutes.get('p1'), 55);
  assert.equal(r.minutes.get('p12'), 35);
  assert.equal(total(r), 990);
});

test('onbeperkt doorwisselen, meerdere tegelijk en positiewissels', () => {
  const { data, match } = setup();
  for (let m = 5; m < 90; m += 5) {
    const inn = m % 10 === 5 ? ['p12', 'p13'] : ['p1', 'p2'];
    const out = m % 10 === 5 ? ['p1', 'p2'] : ['p12', 'p13'];
    out.forEach((o, i) => match.events.push(ev('wissel', m, { out: o, in: inn[i] })));
    match.events.push(ev('positie', m, { a: 'p3', b: 'p4' }));
  }
  const r = run(data, match);
  assert.deepEqual(r.issues, []);
  assert.equal(total(r), 990);
  assert.equal(r.minutes.get('p1') + r.minutes.get('p12'), 90);
  assert.equal(r.minutes.get('p3'), 90);
});

test('wissel in de rust', () => {
  const { data, match } = setup();
  match.events.push({ ...ev('wissel', 45, { out: 'p1', in: 'p12' }), half: 1.5 });
  const r = run(data, match);
  assert.equal(r.minutes.get('p1'), 45);
  assert.equal(r.minutes.get('p12'), 45);
  assert.equal(total(r), 990);
});

test('rode kaart, tweede gele kaart en tijdstraf', () => {
  const { data, match } = setup();
  match.events.push(ev('kaart', 60, { player: 'p2', color: 'rood' }));
  let r = run(data, match);
  assert.equal(r.minutes.get('p2'), 60);
  assert.equal(total(r), 960);
  assert.ok(r.sentOff.has('p2'));
  match.events.push(ev('wissel', 70, { out: null, in: 'p12' }));
  assert.match(run(data, match).issues[0].msg, /niet worden opgevuld/);
  match.events = [ev('kaart', 10, { player: 'p3', color: 'geel' }), ev('kaart', 80, { player: 'p3', color: 'geel' })];
  r = run(data, match);
  assert.equal(r.minutes.get('p3'), 80);
  assert.deepEqual(r.cards.map((c) => c.color), ['geel', 'geel', 'rood']);
  match.events = [ev('tijdstraf', 40, { player: 'p4', length: 10 })];
  r = run(data, match);
  assert.equal(r.minutes.get('p4'), 80);
  match.events = [ev('tijdstraf', 85, { player: 'p4', length: 10 })];
  assert.equal(run(data, match).minutes.get('p4'), 85);
});

test('blessuretijd telt niet mee en de klok komt uit tijdstempels', () => {
  const { data, match } = setup();
  match.status = 'live';
  match.endMinute = null;
  const t0 = 1_700_000_000_000, min = 60000;
  match.clock = { phase: 'h1', h1Start: t0 };
  assert.deepEqual(pick(clockNow(match, t0 + 48 * min + 5000)), [45, 3]);
  match.events.push({ ...ev('wissel', 45, { out: 'p1', in: 'p12' }), extra: 2 });
  match.clock = { phase: 'h2', h1Start: t0, h1End: t0 + 48 * min, h2Start: t0 + 60 * min };
  assert.equal(clockNow(match, t0 + 70 * min).minute, 55);
  assert.equal(clockNow({ ...match, clock: { ...match.clock, h2Adj: 2 * min } }, t0 + 70 * min).minute, 57);
  assert.deepEqual(pick(clockNow(match, t0 + 109 * min)), [90, 4]);
  const r = replay(match, { players: data.players, now: t0 + 109 * min });
  assert.equal(r.minutes.get('p1'), 45);
  assert.equal(total(r), 990);
});
const pick = (t) => [t.minute, t.extra];

test('voortijdig beëindigd', () => {
  const { data, match } = setup();
  match.endMinute = 70;
  match.events.push(ev('wissel', 60, { out: 'p1', in: 'p12' }));
  const r = run(data, match);
  assert.equal(total(r), 770);
  assert.equal(r.minutes.get('p12'), 10);
  assert.equal(playerStats(data, finishedMatches(data)).get('p1').available, 70);
});

test('achteraf gecorrigeerde wissel en verwijderd doelpunt herberekenen alles', () => {
  const { data, match } = setup();
  const sub = ev('wissel', 30, { out: 'p1', in: 'p12' });
  const goal = ev('doelpunt', 50, { player: 'p12', assist: 'p3' });
  match.events.push(sub, goal);
  assert.equal(playerStats(data, [match]).get('p12').goals, 1);
  sub.minute = 60; sub.half = 2;
  const r = run(data, match);
  assert.equal(r.minutes.get('p12'), 30);
  assert.ok(r.issues.some((i) => i.eventId === goal.id), 'doelpunt van speler die nog niet in het veld stond wordt gemeld');
  match.events = [sub];
  const rows = playerStats(data, [match]);
  assert.equal(rows.get('p12').goals, 0);
  assert.equal(rows.get('p3').assists, 0);
  assert.equal(run(data, match).score.us, 0);
});

test('onmogelijke wissels worden geweigerd', () => {
  const { data, match } = setup();
  const first = ev('wissel', 30, { out: 'p1', in: 'p12' });
  match.events.push(first);
  const again = ev('wissel', 30, { out: 'p1', in: 'p12' });
  assert.match(checkEvents(match, [first, again], [again.id], data.players).own[0], /niet in het veld/);
  const dup = ev('wissel', 40, { out: 'p2', in: 'p12' });
  assert.match(checkEvents(match, [first, dup], [dup.id], data.players).own[0], /staat al in het veld/);
  const r = replay({ ...match, events: [first, again] }, { players: data.players });
  assert.equal(total(r), 990);
});

test('dubbel doelpunt van twee coaches wordt gesignaleerd', () => {
  const { match } = setup();
  match.events.push(ev('doelpunt', 10, { player: 'p1', by: 'a' }), ev('doelpunt', 11, { player: 'p1', by: 'b' }), ev('doelpunt', 12, { player: 'p1', by: 'b' }));
  assert.equal(possibleDuplicates(match).length, 1);
});

test('nieuw seizoen start met lege cijfers, oude blijven bewaard', () => {
  const { data } = setup();
  const old = data.seasonId;
  data.seasons.push({ id: 's2', name: '2027/2028' });
  data.seasonId = 's2';
  assert.equal(finishedMatches(data, 's2').length, 0);
  assert.equal(finishedMatches(data, old).length, 1);
  assert.equal(playerStats(data, finishedMatches(data, old)).get('p1').minutes, 90);
});

test('afwezigheid geeft geen recht op extra speeltijd', () => {
  const { data, match } = setup(13);
  match.date = '2026-09-01';
  match.present = match.present.filter((id) => id !== 'p13'); // p13 afwezig, p12 op de bank
  const next = newMatch(data, { date: '2026-09-08', present: data.players.map((p) => p.id) });
  data.matches.push(next);
  const rows = playerStats(data, [match]);
  assert.equal(rows.get('p13').pct, null);
  data.settings.strategy = 'speeltijd';
  const { lineup } = generateLineup(data, next);
  assert.ok(lineup.includes('p12'), 'de speler die 0 minuten kreeg start');
  assert.ok(!lineup.includes('p13'), 'de afwezige krijgt geen voorrang');
});

test('generator respecteert keeper, posities en vastgezette spelers', () => {
  const { data, match } = setup(15);
  match.status = 'gepland';
  match.lineup = Array(11).fill(null);
  match.lineup[0] = 'p12';
  match.locked = ['p12', 'p13'];
  const r = generateLineup(data, match, 'posities');
  assert.equal(r.lineup[0], 'p12');
  assert.ok(!r.lineup.includes('p13'));
  assert.equal(r.lineup[10], 'p11');
  assert.equal(new Set(r.lineup).size, 11);
  assert.ok(r.reasons.p11.includes('keeper'));
  match.present = match.present.filter((id) => id !== 'p11');
  assert.ok(generateLineup(data, match).warnings.some((w) => w.startsWith('Geen keeper')));
  match.present = ['p1', 'p2', 'p3'];
  match.locked = [];
  const few = generateLineup(data, match);
  assert.equal(few.lineup.filter(Boolean).length, 3);
  assert.ok(few.warnings[0].includes('3 spelers'));
  assert.equal(fit(data.players[0], 'LA'), 1);
});

for (const n of [11, 15, 18]) {
  test(`wisselschema met ${n} spelers is uitvoerbaar en eerlijk`, () => {
    const { data, match } = setup(n);
    match.status = 'gepland';
    const plan = planSubs(data, match, { strategy: 'speeltijd' });
    assert.equal(match.events.length, 0, 'plannen registreert niets');
    const applied = { ...match, status: 'klaar', events: plan.subs.map((s, i) => ({ id: 'w' + i, seq: i, type: 'wissel', half: s.minute <= 45 ? 1 : 2, minute: s.minute, extra: 0, out: s.out, in: s.in })) };
    const r = replay(applied, { players: data.players });
    assert.deepEqual(r.issues, []);
    assert.equal(total(r), 990);
    const expected = expectedMinutes(data, match, plan.subs);
    for (const [id, min] of r.minutes) assert.equal(expected.get(id), min);
    assert.equal(r.minutes.get('p11'), 90, 'keeper blijft staan');
    const outfield = match.present.filter((id) => id !== 'p11').map((id) => r.minutes.get(id));
    if (n === 11) assert.equal(plan.subs.length, 0);
    else {
      assert.ok(Math.min(...outfield) >= 30, `iedereen speelt: ${outfield}`);
      assert.ok(Math.max(...outfield) - Math.min(...outfield) <= 45, `spreiding: ${outfield}`);
    }
    // Minimale aaneengesloten speeltijd.
    const last = new Map();
    for (const s of plan.subs) {
      for (const id of [s.out, s.in]) { if (last.has(id)) assert.ok(s.minute - last.get(id) >= 15); last.set(id, s.minute); }
    }
  });
}

test('maximale speeltijd en herberekenen na blessure', () => {
  const { data, match } = setup(15);
  match.status = 'gepland';
  data.players[0].maxMinutes = 45;
  const plan = planSubs(data, match);
  assert.ok(expectedMinutes(data, match, plan.subs).get('p1') <= 45);
  match.events.push(ev('blessure', 20, { player: 'p2' }), ev('wissel', 20, { out: 'p2', in: 'p12' }));
  const rest = planSubs(data, match, { from: 20 });
  assert.ok(rest.subs.every((s) => s.minute > 20 && s.in !== 'p2'));
});

// ---------- Synchronisatie ----------
const row = (key, data, version, extra = {}) => ({ kind: key.split(':')[0], id: key.slice(key.indexOf(':') + 1), data, version, deleted: false, updated_by: 'u2', ...extra });
function synced() {
  const { data, match } = setup();
  const records = flatten(data);
  const base = Object.fromEntries(Object.entries(records).map(([k, v]) => [k, { version: 1, data: structuredClone(v), deleted: false }]));
  return { data, match, records, base, conflicts: [], key: 'match:' + match.id };
}

test('flatten en unflatten zijn elkaars omgekeerde', () => {
  const { data, match } = setup();
  match.events.push(ev('doelpunt', 10, { player: 'p1' }));
  assert.ok(same(flatten(unflatten(flatten(data))), flatten(data)));
  assert.equal(pending(flatten(data), {}).length, Object.keys(flatten(data)).length);
});

test('twee coaches: verschillende velden worden samengevoegd', () => {
  const s = synced();
  s.records[s.key].opponent = 'Buitenpost';
  mergeRemote(s, row(s.key, { ...s.base[s.key].data, date: '2027-01-10' }, 2));
  assert.equal(s.records[s.key].opponent, 'Buitenpost');
  assert.equal(s.records[s.key].date, '2027-01-10');
  assert.equal(s.conflicts.length, 0);
  assert.deepEqual(pending(s.records, s.base).map((p) => [p.key, p.base]), [[s.key, 2]]);
});

test('twee coaches: hetzelfde veld wordt een zichtbare keuze, niets gaat stil verloren', () => {
  const s = synced();
  s.records[s.key].opponent = 'Mijn';
  mergeRemote(s, row(s.key, { ...s.base[s.key].data, opponent: 'Ander' }, 2));
  assert.equal(s.records[s.key].opponent, 'Ander');
  assert.equal(s.conflicts.length, 1);
  resolveConflict(s, 0, 'mine');
  assert.equal(s.records[s.key].opponent, 'Mijn');
  assert.equal(pending(s.records, s.base).length, 1);
});

test('gebeurtenissen van twee coaches blijven allebei bestaan; verwijderen synchroniseert', () => {
  const s = synced();
  s.records['event:mine'] = { id: 'mine', matchId: s.match.id, type: 'doelpunt' };
  mergeRemote(s, row('event:theirs', { id: 'theirs', matchId: s.match.id, type: 'doelpunt' }, 1));
  assert.ok(s.records['event:mine'] && s.records['event:theirs']);
  assert.deepEqual(pending(s.records, s.base).map((p) => p.key), ['event:mine']);
  mergeRemote(s, row('event:theirs', s.base['event:theirs'].data, 2, { deleted: true }));
  assert.equal(s.records['event:theirs'], undefined);
});

test('gebeurtenis die vóór haar wedstrijd binnenkomt, wordt niet als verwijderd verstuurd', () => {
  const s = synced();
  mergeRemote(s, row('event:vroeg', { id: 'vroeg', matchId: 'nog-niet-hier', type: 'doelpunt' }, 1));
  assert.deepEqual(pending(flatten(unflatten(s.records)), s.base), []);
});

test('ongedaan maken overschrijft niets wat een ander daarna wijzigde', () => {
  const before = { 'match:a': { opponent: 'x' }, 'match:b': { opponent: 'y' } };
  const after = { 'match:a': { opponent: 'x2' }, 'match:b': { opponent: 'y2' } };
  const current = { 'match:a': { opponent: 'x2' }, 'match:b': { opponent: 'van ander' } };
  assert.equal(revert(current, diff(before, after)), 1);
  assert.deepEqual(current, { 'match:a': { opponent: 'x' }, 'match:b': { opponent: 'van ander' } });
});

test('advies voor de invaller: positie, speeltijd vandaag en recente wissel', () => {
  const data = defaultData();
  const match = data.matches[0];
  const p = (id) => data.players.find((x) => x.id === id);
  p('p12').pos = 'LA';
  p('p13').pos = 'LA';
  p('p14').pos = 'CV';
  const state = () => replay(match, { players: data.players, until: 60 });
  const bench = ['p12', 'p13', 'p14', 'p15'];
  assert.equal(recommend(data, match, 'CV', bench, state()), 'p14');
  assert.equal(recommend(data, match, 'K', bench, state()), null, 'geen veldspeler aanraden voor het doel');

  Object.assign(match, { status: 'live', clock: { phase: 'h1', h1Start: 0 } });
  const event = (id, minute, out, inn) => ({ id, seq: minute, type: 'wissel', half: minute > 45 ? 2 : 1, minute, out, in: inn });
  match.events = [event('a', 10, 'p1', 'p12'), event('b', 55, 'p12', 'p1')];
  // p12 heeft al 45 minuten gespeeld en is net gewisseld; p13 nog niet.
  assert.equal(recommend(data, match, 'LA', ['p12', 'p13'], state()), 'p13');
  const sent = state();
  sent.sentOff.add('p13');
  assert.equal(recommend(data, match, 'LA', ['p13'], sent), null, 'niet na rood');
});

test('de keeper speelt altijd: nooit door speeltijd op de bank en niet in het wisselschema', () => {
  const data = defaultData();
  const reserve = data.players[11];
  Object.assign(reserve, { pos: 'K', keeper: true });
  // De vaste keeper (p11) speelde alles, de reservekeeper niets.
  data.matches[0].status = 'klaar';
  data.matches[0].endMinute = 90;
  const next = { ...structuredClone(data.matches[0]), id: 'volgende', status: 'gepland', endMinute: null, date: '2099-01-01', strategy: 'speeltijd' };
  data.matches.push(next);
  const keeperSlot = slotsOf(next).findIndex((s) => s.role === 'K');
  next.lineup = generateLineup(data, next, 'speeltijd').lineup;
  assert.equal(next.lineup[keeperSlot], 'p11');
  assert.ok(planSubs(data, next).subs.every((s) => s.out !== 'p11' && s.in !== reserve.id));
});
