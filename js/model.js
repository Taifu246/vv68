// Vaste gegevens: posities, formaties, standaardspelers en fabrieksfuncties.

export const POSITIONS = {
  K: 'Keeper', LB: 'Linksback', CV: 'Centrale verdediger', RB: 'Rechtsback',
  VM: 'Verdedigende middenvelder', CM: 'Centrale middenvelder', AM: 'Aanvallende middenvelder',
  LM: 'Linkermiddenvelder', RM: 'Rechtermiddenvelder',
  LA: 'Linksbuiten', SP: 'Spits', RA: 'Rechtsbuiten',
};

const s = (role, x, y) => ({ role, x, y });
const K = s('K', 50, 89);
const BACK4 = [s('LB', 13, 68), s('CV', 37, 72), s('CV', 63, 72), s('RB', 87, 68)];
const FRONT3 = [s('LA', 18, 17), s('SP', 50, 12), s('RA', 82, 17)];
const TWO_UP = [s('SP', 33, 14), s('SP', 67, 14)];

export const FORMATIONS = {
  '433a': { label: '4-3-3 aanvallend', short: '4-3-3 aanv.', slots: [...FRONT3, s('AM', 50, 32), s('CM', 30, 48), s('CM', 70, 48), ...BACK4, K] },
  '433v': { label: '4-3-3 verdedigend', short: '4-3-3 verd.', slots: [...FRONT3, s('CM', 30, 37), s('CM', 70, 37), s('VM', 50, 53), ...BACK4, K] },
  '433': { label: '4-3-3 vlak', short: '4-3-3 vlak', slots: [...FRONT3, s('CM', 22, 42), s('CM', 50, 45), s('CM', 78, 42), ...BACK4, K] },
  '4231': { label: '4-2-3-1', short: '4-2-3-1', slots: [s('SP', 50, 12), s('LA', 18, 31), s('AM', 50, 31), s('RA', 82, 31), s('VM', 34, 51), s('VM', 66, 51), ...BACK4, K] },
  '442': { label: '4-4-2', short: '4-4-2', slots: [...TWO_UP, s('LM', 13, 42), s('CM', 37, 46), s('CM', 63, 46), s('RM', 87, 42), ...BACK4, K] },
  '4141': { label: '4-1-4-1', short: '4-1-4-1', slots: [s('SP', 50, 12), s('LM', 13, 33), s('CM', 37, 35), s('CM', 63, 35), s('RM', 87, 33), s('VM', 50, 53), ...BACK4, K] },
  '352': { label: '3-5-2', short: '3-5-2', slots: [...TWO_UP, s('LM', 11, 42), s('CM', 31, 40), s('VM', 50, 54), s('CM', 69, 40), s('RM', 89, 42), s('CV', 23, 70), s('CV', 50, 73), s('CV', 77, 70), K] },
  '532': { label: '5-3-2', short: '5-3-2', slots: [...TWO_UP, s('CM', 22, 40), s('CM', 50, 43), s('CM', 78, 40), s('LB', 11, 63), s('CV', 30, 72), s('CV', 50, 71), s('CV', 70, 72), s('RB', 89, 63), K] },
  vrij: { label: 'Vrije formatie', short: 'Vrij', slots: null },
};

/** Positie die bij een punt op het veld hoort (vrije formatie). Slot 10 is altijd de keeper. */
export function roleAt(x, y) {
  const side = x < 30 ? 'L' : x > 70 ? 'R' : 'C';
  if (y < 26) return side === 'C' ? 'SP' : side + 'A';
  if (y < 60) {
    if (side !== 'C') return side + 'M';
    return y < 38 ? 'AM' : y < 50 ? 'CM' : 'VM';
  }
  return side === 'C' ? 'CV' : side + 'B';
}

/** De elf plekken van een wedstrijd: [{role, x, y}]. */
export function slotsOf(match) {
  if (match.formation === 'vrij' && match.freeSlots) {
    return match.freeSlots.map((p, i) => ({ x: p.x, y: p.y, role: i === 10 ? 'K' : roleAt(p.x, p.y) }));
  }
  return (FORMATIONS[match.formation] || FORMATIONS['433a']).slots;
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function today(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function newPlayer(name, extra = {}) {
  return { id: uid(), name, number: null, pos: null, alt: [], keeper: false, active: true, maxMinutes: null, ...extra };
}

export function seasonName(date = new Date()) {
  const y = date.getMonth() >= 6 ? date.getFullYear() : date.getFullYear() - 1;
  return `${y}/${y + 1}`;
}

export function newMatch(data, extra = {}) {
  return {
    id: uid(), seasonId: data.seasonId, date: today(), opponent: '', home: true, leaders: [''],
    formation: '433a', freeSlots: null, duration: data.settings.duration,
    lineup: Array(11).fill(null), present: [], captain: null, locked: [],
    status: 'gepland', manual: false, clock: null, endMinute: null, events: [], plan: null,
    created: Date.now(), ...extra,
  };
}

// Beginopstelling van de bestaande app (4-3-3B, van aanval naar keeper) en de bank.
const START = [['Rimmer', 'LA'], ['Lippe', 'SP'], ['Wieberen', 'RA'], ['Harmen', 'AM'], ['Auke Jan', 'CM'], ['Melle', 'CM'],
  ['Sieger', 'LB'], ['Jaap', 'CV'], ['Herman', 'CV'], ['Kees', 'RB'], ['Pieter', 'K']];
const BENCH = ['Sjoerd', 'Oege', 'Stefan', 'Dyann'];

export function defaultData() {
  const starters = START.map(([name, pos], i) => newPlayer(name, { id: 'p' + (i + 1), pos, keeper: pos === 'K' }));
  const bench = BENCH.map((name, i) => newPlayer(name, { id: 'p' + (12 + i) }));
  const season = { id: uid(), name: seasonName() };
  const data = {
    version: 1,
    settings: { duration: 90, subMoments: 4, minStint: 15, penaltyMinutes: 10, strategy: 'posities' },
    players: [...starters, ...bench],
    seasons: [season],
    seasonId: season.id,
    matches: [],
    activeMatchId: null,
  };
  const match = newMatch(data, {
    lineup: starters.map((p) => p.id),
    present: data.players.map((p) => p.id),
  });
  data.matches.push(match);
  data.activeMatchId = match.id;
  return data;
}
