// Slimme opstelling en wisselschema. Puur en voorspelbaar (geen toeval).
import { slotsOf, POSITIONS } from './model.js';
import { replay, halfLength } from './engine.js';
import { playerStats, finishedMatches } from './stats.js';

// ---------- Geschiktheid ----------
const NEAR = {
  K: [], LB: ['CV', 'RB', 'LM'], CV: ['LB', 'RB', 'VM'], RB: ['CV', 'LB', 'RM'],
  VM: ['CM', 'CV', 'AM'], CM: ['VM', 'AM', 'LM', 'RM'], AM: ['CM', 'SP', 'LA', 'RA'],
  LM: ['LA', 'LB', 'CM', 'RM'], RM: ['RA', 'RB', 'CM', 'LM'],
  LA: ['LM', 'SP', 'RA', 'AM'], SP: ['LA', 'RA', 'AM'], RA: ['RM', 'SP', 'LA', 'AM'],
};

/** 0..1: hoe goed past speler op deze positie. */
export function fit(player, role) {
  const keeper = player.keeper || player.pos === 'K' || player.alt.includes('K');
  if (role === 'K') return keeper ? (player.pos === 'K' ? 1 : 0.85) : 0.02;
  if (player.pos === role) return 1;
  if (player.alt.includes(role)) return 0.8;
  if (player.pos === 'K') return 0.08;
  if (!player.pos && !player.alt.length) return 0.4; // nog geen posities ingevuld
  if (player.pos && NEAR[player.pos].includes(role)) return 0.5;
  if (player.alt.some((a) => NEAR[a].includes(role))) return 0.35;
  return 0.15;
}

// ---------- Optimale toewijzing (Hongaarse methode), rijen <= kolommen ----------
export function assign(cost) {
  const n = cost.length;
  if (!n) return [];
  const m = cost[0].length;
  const u = Array(n + 1).fill(0), v = Array(m + 1).fill(0), p = Array(m + 1).fill(0), way = Array(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = Array(m + 1).fill(Infinity), used = Array(m + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0);
  }
  const result = Array(n).fill(-1);
  for (let j = 1; j <= m; j++) if (p[j]) result[p[j] - 1] = j - 1;
  return result;
}

// ---------- Historie ----------
/** Per speler: percentage, basisplaatsen en bankreeks uit eerdere wedstrijden van dit seizoen. */
export function history(data, match) {
  const before = finishedMatches(data, match.seasonId)
    .filter((m) => m.id !== match.id && (m.date < match.date || (m.date === match.date && m.created < match.created)));
  const rows = playerStats(data, before);
  // De keeper speelt altijd en telt niet mee in de verdeling van speeltijd.
  const keepers = new Set(data.players.filter((p) => p.pos === 'K').map((p) => p.id));
  const known = [...rows.values()].filter((r) => r.available && !keepers.has(r.id));
  // Zonder historie krijgt een speler het teamgemiddelde: geen voor- of nadeel.
  const avg = known.length ? known.reduce((s, r) => s + r.minutes / r.available, 0) / known.length : 0.7;
  const out = new Map();
  for (const r of rows.values()) {
    const ratio = r.available ? r.minutes / r.available : avg;
    const startRatio = r.attendance ? r.starts / r.attendance : avg;
    const need = 0.6 * (1 - ratio) + 0.25 * (1 - startRatio) + (0.15 * Math.min(r.benchStreak, 3)) / 3;
    out.set(r.id, { ratio, startRatio, need, benchStreak: r.benchStreak, known: !!r.available, avg });
  }
  return out;
}

const pct = (x) => Math.round(x * 100) + '%';

// ---------- Opstelling ----------
/**
 * Maak een opstelling uit de aanwezigen.
 * Vastgezette spelers blijven staan waar ze staan (veld of bank).
 */
export function generateLineup(data, match, strategy = data.settings.strategy) {
  const slots = slotsOf(match);
  const hist = history(data, match);
  const byId = new Map(data.players.map((p) => [p.id, p]));
  const present = match.present.map((id) => byId.get(id)).filter(Boolean);
  const locked = new Set(match.locked);
  const lineup = slots.map((_, i) => (locked.has(match.lineup[i]) && match.present.includes(match.lineup[i]) ? match.lineup[i] : null));
  const free = present.filter((p) => !lineup.includes(p.id) && !locked.has(p.id));
  const open = slots.map((_, i) => i).filter((i) => !lineup[i]);
  const [wPos, wTime] = strategy === 'speeltijd' ? [35, 100] : [100, 25];

  const value = (p, i) => {
    const role = slots[i].role;
    const h = hist.get(p.id);
    let v = wPos * fit(p, role) + (role === 'K' ? 0 : wTime * h.need);
    if (role === 'K') v += fit(p, role) > 0.5 ? 1000 : 0; // een echte keeper hoort in het doel
    if (p.maxMinutes != null && p.maxMinutes < halfLength(match)) v -= wTime * 0.5;
    return v;
  };

  if (free.length >= open.length) {
    const result = assign(open.map((i) => free.map((p) => -value(p, i))));
    result.forEach((j, r) => { lineup[open[r]] = free[j].id; });
  } else {
    // Te weinig spelers: verdeel ze over de beste plekken; keeper eerst.
    const result = assign(free.map((p) => open.map((i) => -(value(p, i) + (slots[i].role === 'K' ? 500 : 0)))));
    result.forEach((j, r) => { lineup[open[j]] = free[r].id; });
  }

  const warnings = [];
  const filled = lineup.filter(Boolean).length;
  if (filled < 11) {
    warnings.push(present.length < 11
      ? `Maar ${present.length} spelers aanwezig: ${11 - filled} positie(s) blijven leeg.`
      : `Door vastgezette bankspelers blijven ${11 - filled} positie(s) leeg.`);
  }
  const keeperSlot = slots.findIndex((s) => s.role === 'K');
  const goalie = byId.get(lineup[keeperSlot]);
  if (goalie && fit(goalie, 'K') < 0.5) warnings.push(`Geen keeper beschikbaar: ${goalie.name} staat in het doel.`);

  const reasons = {};
  const outfield = present.filter((p) => p.pos !== 'K');
  const fairest = outfield.length ? Math.min(...outfield.map((p) => hist.get(p.id).ratio)) : 0;
  const anyHistory = present.some((p) => hist.get(p.id).known);
  for (const p of present) {
    const h = hist.get(p.id);
    const i = lineup.indexOf(p.id);
    const bits = [];
    if (locked.has(p.id)) bits.push('door jou vastgezet');
    if (i >= 0) {
      const f = fit(p, slots[i].role);
      const where = POSITIONS[slots[i].role].toLowerCase();
      if (f === 1) bits.push(`vaste positie (${where})`);
      else if (f >= 0.8) bits.push(`alternatieve positie (${where})`);
      else if (!p.pos && !p.alt.length) bits.push('nog geen positie ingevuld');
      else {
        bits.push(`niet de voorkeurspositie (${where})`);
        warnings.push(`${p.name} speelt niet op de voorkeurspositie (${where}).`);
      }
    }
    if (p.pos !== 'K' && h.benchStreak >= 1) bits.push(`begon ${h.benchStreak}× op rij op de bank`);
    if (p.pos !== 'K' && anyHistory && h.known) bits.push(h.ratio === fairest ? `minste speeltijd (${pct(h.ratio)})` : `speeltijd ${pct(h.ratio)}`);
    if (i < 0 && !locked.has(p.id) && !bits.length) bits.push('start op de bank');
    reasons[p.id] = bits.join(' · ');
  }
  return { lineup, warnings, reasons };
}

// ---------- Advies bij een wissel ----------
/**
 * Welke reservespeler past nu het best op `role`? Weegt positie, minuten van vandaag,
 * relatieve speeltijd uit eerdere wedstrijden en of iemand net gewisseld is.
 * Alleen een advies: geeft een speler-id of null.
 */
export function recommend(data, match, role, ids, state) {
  const hist = history(data, match);
  const byId = new Map(data.players.map((p) => [p.id, p]));
  const elapsed = match.status === 'live' ? state.end : 0;
  const offAt = new Map();
  for (const e of match.status === 'live' ? match.events : []) if (e.type === 'wissel' && e.out) offAt.set(e.out, Math.max(e.minute, offAt.get(e.out) ?? 0));
  let best = null;
  for (const id of ids) {
    const p = byId.get(id);
    if (!p || state.sentOff.has(id) || state.injured.has(id)) continue;
    const suits = fit(p, role);
    if (role === 'K' && suits < 0.5) continue; // liever geen advies dan een veldspeler in het doel
    const played = state.minutes.get(id) || 0;
    let score = 1.5 * suits + 0.8 * (1 - (elapsed ? played / elapsed : 0)) + 0.6 * (1 - (hist.get(id)?.ratio ?? 0.7));
    if (offAt.has(id)) score -= elapsed - offAt.get(id) < data.settings.minStint ? 0.7 : 0.2;
    if (p.maxMinutes != null && played >= p.maxMinutes) score -= 3;
    if (!best || score > best.score) best = { id, score };
  }
  return best?.id ?? null;
}

// ---------- Wisselschema ----------
export function subMoments(duration, count) {
  const table = { 1: [1 / 2], 2: [1 / 2, 3 / 4], 3: [1 / 3, 1 / 2, 3 / 4], 4: [1 / 3, 1 / 2, 2 / 3, 5 / 6], 5: [1 / 6, 1 / 3, 1 / 2, 2 / 3, 5 / 6] };
  return (table[count] || table[4]).map((f) => Math.round((f * duration) / 5) * 5);
}

/** Verdeel `total` minuten over spelers rond een gewenste waarde, binnen [0, cap]. */
function targets(list, total) {
  let lo = -1000, hi = 1000;
  const sum = (shift) => list.reduce((s, x) => s + Math.min(x.cap, Math.max(0, x.want + shift)), 0);
  for (let k = 0; k < 50; k++) {
    const mid = (lo + hi) / 2;
    if (sum(mid) < total) lo = mid; else hi = mid;
  }
  return new Map(list.map((x) => [x.id, Math.min(x.cap, Math.max(0, x.want + hi))]));
}

/**
 * Plan de resterende wissels vanaf minuut `from` (0 = vooraf).
 * Raakt de gebeurtenissen niet aan: het resultaat is alleen een voorstel.
 */
export function planSubs(data, match, { from = 0, moments, minStint, strategy } = {}) {
  const D = match.duration;
  const set = data.settings;
  minStint = minStint ?? set.minStint;
  strategy = strategy ?? set.strategy;
  const hist = history(data, match);
  const byId = new Map(data.players.map((p) => [p.id, p]));
  const slots = slotsOf(match);
  const state = replay(match, { players: data.players, until: from });
  const locked = new Set(match.locked);
  const list = (moments ?? subMoments(D, set.subMoments)).filter((t) => t > from && t < D);
  const points = [from, ...list, D];
  const field = state.field.slice();
  const unavailable = (id) => state.sentOff.has(id) || state.injured.has(id);
  const keeperSlot = slots.findIndex((s) => s.role === 'K');

  const all = [...new Set([...state.bench, ...field.filter(Boolean)])].filter((id) => byId.has(id) && !unavailable(id));
  const fixed = new Set(all.filter((id) => locked.has(id) || field.indexOf(id) === keeperSlot));
  // Reservekeepers worden niet in het veld ingepland zolang er genoeg veldspelers zijn.
  const outfieldSlots = field.filter((id, i) => i !== keeperSlot && id && !fixed.has(id)).length;
  let pool = all.filter((id) => !fixed.has(id));
  const fieldPlayers = pool.filter((id) => byId.get(id).pos !== 'K');
  if (fieldPlayers.length > outfieldSlots) pool = pool.filter((id) => byId.get(id).pos !== 'K' || field.includes(id));

  const played = new Map(all.map((id) => [id, state.minutes.get(id) || 0]));
  const remaining = D - from;
  const cap = (id) => {
    const max = byId.get(id).maxMinutes;
    return max == null ? remaining : Math.max(0, Math.min(remaining, max - played.get(id)));
  };
  const weight = strategy === 'speeltijd' ? 0.6 : 0.2;
  const avg = pool.length ? pool.reduce((s, id) => s + hist.get(id).ratio, 0) / pool.length : 0;
  const total = outfieldSlots * remaining;
  const share = pool.length ? total / pool.length : 0;
  // Wens: gelijk deel van de hele wedstrijd, gecorrigeerd voor eerdere wedstrijden.
  const meanPlayed = pool.length ? pool.reduce((s, id) => s + played.get(id), 0) / pool.length : 0;
  const goal = targets(pool.map((id) => ({
    id, cap: cap(id),
    want: share + meanPlayed - played.get(id) + weight * (avg - hist.get(id).ratio) * remaining,
  })), total);

  const left = new Map(pool.map((id) => [id, goal.get(id)]));
  const changedAt = new Map(); // id -> minuut van laatste wissel
  if (from > 0) {
    for (const e of match.events) if (e.type === 'wissel') { if (e.in) changedAt.set(e.in, e.minute); if (e.out) changedAt.set(e.out, e.minute); }
  }
  const subs = [];
  const playSegment = (a, b) => {
    for (const id of field) {
      if (!id) continue;
      played.set(id, (played.get(id) || 0) + (b - a));
      if (left.has(id)) left.set(id, left.get(id) - (b - a));
    }
  };

  playSegment(points[0], points[1] ?? D);
  for (let k = 1; k < points.length - 1; k++) {
    const t = points[k], next = points[k + 1], seg = next - t, rest = D - t;
    const maxOf = (id) => byId.get(id).maxMinutes;
    const overMax = (id) => maxOf(id) != null && played.get(id) + seg > maxOf(id);
    const urgency = (id) => left.get(id) / rest;
    const rested = (id) => !changedAt.has(id) || t - changedAt.get(id) >= minStint;
    const outs = field
      .filter((id, i) => id && i !== keeperSlot && left.has(id) && (overMax(id) || (rested(id) && t >= minStint)))
      .sort((a, b) => (overMax(b) - overMax(a)) || urgency(a) - urgency(b) || played.get(b) - played.get(a));
    const ins = pool
      .filter((id) => !field.includes(id) && (maxOf(id) == null || maxOf(id) - played.get(id) >= Math.min(seg, 1)) && (rested(id) || played.get(id) === 0))
      .sort((a, b) => urgency(b) - urgency(a) || played.get(a) - played.get(b));
    // Kies steeds het beste paar: hoeveel eerlijker wordt het, en past de invaller op die plek?
    const fitWeight = strategy === 'speeltijd' ? 0.4 : 1.2;
    for (;;) {
      let best = null;
      for (const o of outs) {
        for (const n of ins) {
          const gain = (left.get(n) - left.get(o)) / seg;
          // Alleen wisselen als het de verdeling echt verbetert.
          if (!overMax(o) && gain <= 0.6) continue;
          const score = gain + fitWeight * fit(byId.get(n), slots[field.indexOf(o)].role) + (overMax(o) ? 100 : 0);
          if (!best || score > best.score) best = { o, n, score };
        }
      }
      if (!best) break;
      outs.splice(outs.indexOf(best.o), 1);
      ins.splice(ins.indexOf(best.n), 1);
      subs.push({ minute: t, out: best.o, in: best.n });
      field[field.indexOf(best.o)] = best.n;
      changedAt.set(best.o, t);
      changedAt.set(best.n, t);
    }
    playSegment(t, next);
  }

  const warnings = [];
  for (const id of all) {
    const p = byId.get(id);
    if (p.maxMinutes != null && played.get(id) > p.maxMinutes) warnings.push(`${p.name} komt op ${played.get(id)} min, boven de grens van ${p.maxMinutes} min.`);
    if (!played.get(id) && !fixed.has(id) && pool.includes(id)) warnings.push(`${p.name} komt niet aan spelen; kies meer wisselmomenten.`);
  }
  return { subs, minutes: played, warnings };
}

/** Verwachte speelminuten: werkelijk tot `from`, daarna volgens het plan. Telt niets als echt gebeurd. */
export function expectedMinutes(data, match, subs, from = 0) {
  const state = replay(match, { players: data.players, until: from });
  const field = state.field.slice();
  const minutes = new Map(state.minutes);
  let t = from;
  const run = (to) => {
    for (const id of field) if (id) minutes.set(id, (minutes.get(id) || 0) + (to - t));
    t = to;
  };
  for (const s of subs.filter((x) => x.minute >= from).sort((a, b) => a.minute - b.minute)) {
    const i = field.indexOf(s.out);
    if (i < 0 || field.includes(s.in)) continue;
    run(s.minute);
    field[i] = s.in;
  }
  run(match.duration);
  return minutes;
}
