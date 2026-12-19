// Het wedstrijdprogramma (data/wedstrijden.json) naast de eigen registraties. Puur: geen netwerk.
//
// Een programmawedstrijd wordt pas een registratie zodra een coach er iets aan doet. Het id is dan
// 'v68-<officieel nummer>', op elk toestel hetzelfde, zodat er geen dubbele ontstaan.
import { newMatch } from './model.js';
import { clubKey } from './clubs.js';

export const recordId = (fixture) => 'v68-' + fixture.id;
export const isUs = (file, team) => clubKey(team) === clubKey(file.team) && /\s2$/.test(String(team).trim());

export function valid(file) {
  return !!file && [file.team, file.season, file.fetched].every((x) => typeof x === 'string') && Array.isArray(file.matches)
    && file.matches.every((f) => typeof f.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.date) && typeof f.home === 'string' && typeof f.away === 'string');
}

/** Datum, tegenstander en thuis/uit zoals het programma ze meldt. */
function sourceValues(file, f) {
  const home = isUs(file, f.home);
  return { date: f.date, home, opponent: home ? f.away : f.home, fetched: file.fetched };
}

const sameOpponent = (a, b) => !!a && !!b && clubKey(a) === clubKey(b);
const order = (a, b) => a.date.localeCompare(b.date) || a.created - b.created;

/** Hoort deze (handmatige) wedstrijd bij een programmawedstrijd? */
export function findFixture(file, { date, opponent, home }) {
  return file?.matches.find((f) => {
    const s = sourceValues(file, f);
    return s.date === date && s.home === home && sameOpponent(s.opponent, opponent);
  });
}

/** De registratie van een programmawedstrijd, als die er is. */
export const recordFor = (data, fixture) =>
  data.matches.find((m) => m.id === recordId(fixture)) ?? data.matches.find((m) => m.fixtureId === fixture.id);

/**
 * Nieuwe, nog niet bewaarde wedstrijd voor een programmawedstrijd. Neemt de vorige opstelling,
 * formatie, aanvoerder en leider over, maar nooit gebeurtenissen of minuten.
 */
export function draftMatch(file, data, fixture) {
  const source = sourceValues(file, fixture);
  const withLineup = data.matches.filter((m) => m.lineup.some(Boolean)).sort(order);
  const prev = withLineup.filter((m) => m.date <= fixture.date).at(-1) ?? withLineup.at(-1);
  const active = data.players.filter((p) => p.active).map((p) => p.id);
  const season = data.seasons.find((s) => s.name === file.season);
  const seasonId = season?.id ?? 's-' + String(file.season).replace('/', '-');
  return newMatch(data, {
    id: recordId(fixture), fixtureId: fixture.id, source,
    date: source.date, opponent: source.opponent, home: source.home,
    seasonId,
    created: Date.parse(fixture.date + 'T12:00:00Z'), // op elk toestel gelijk
    present: active,
    ...(prev && {
      formation: prev.formation, freeSlots: prev.freeSlots && structuredClone(prev.freeSlots), leaders: prev.leaders.slice(),
      captain: active.includes(prev.captain) ? prev.captain : null,
      lineup: prev.lineup.map((x) => (active.includes(x) ? x : null)),
    }),
  });
}

/** De eerstvolgende wedstrijd die doorgaat; na het seizoen de laatste. */
export function nextFixture(file, today) {
  const list = (file?.matches ?? []).filter((f) => f.status === 'gepland')
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.time).localeCompare(String(b.time)));
  return list.find((f) => f.date >= today) ?? list.at(-1);
}

/**
 * Werk bestaande registraties bij met het programma: koppel handmatige dubbelen en volg
 * verplaatsingen. Wat een coach zelf heeft aangepast blijft staan; er wordt niets verwijderd.
 * Wijzigt `data` en geeft het aantal aangepaste wedstrijden terug.
 */
export function reconcile(file, data) {
  if (!file) return 0;
  let changed = 0;
  const linked = new Set(data.matches.map((m) => m.fixtureId).filter(Boolean));
  for (const m of data.matches) {
    if (!m.fixtureId) {
      const f = findFixture(file, m);
      if (!f || linked.has(f.id)) continue;
      Object.assign(m, { fixtureId: f.id, source: sourceValues(file, f) });
      linked.add(f.id);
      changed++;
      continue;
    }
    const f = file.matches.find((x) => x.id === m.fixtureId);
    // Een toestel met een ouder programma mag een nieuwere verplaatsing niet terugdraaien.
    if (!f || !m.source || String(file.fetched) <= String(m.source.fetched) || m.status === 'klaar') continue;
    const next = sourceValues(file, f);
    const moved = ['date', 'opponent', 'home'].filter((k) => next[k] !== m.source[k]);
    if (!moved.length) continue;
    for (const k of moved) if (m[k] === m.source[k]) m[k] = next[k];
    m.source = next;
    changed++;
  }
  return changed;
}
