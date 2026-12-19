// Seizoenscijfers, steeds opnieuw berekend uit de gebeurtenissen.
import { replay } from './engine.js';

export const finishedMatches = (data, seasonId) =>
  data.matches
    .filter((m) => m.status === 'klaar' && (!seasonId || m.seasonId === seasonId))
    .sort((a, b) => a.date.localeCompare(b.date) || a.created - b.created);

/** Cijfers per speler. Geeft een Map id -> rij. */
export function playerStats(data, matches) {
  const rows = new Map(data.players.map((p) => [p.id, {
    id: p.id, name: p.name, active: p.active,
    attendance: 0, matches: 0, starts: 0, subIns: 0, minutes: 0, available: 0,
    goals: 0, assists: 0, yellow: 0, red: 0, benchStreak: 0, history: [],
  }]));
  for (const m of matches) {
    const r = replay(m, { players: data.players });
    for (const id of new Set([...m.present, ...r.starters])) {
      const row = rows.get(id);
      if (!row) continue;
      const min = r.minutes.get(id) || 0;
      const start = r.starters.has(id);
      row.attendance++;
      row.available += r.end;
      row.minutes += min;
      if (r.played.has(id)) row.matches++;
      if (start) row.starts++;
      if (r.cameOn.has(id)) row.subIns++;
      row.benchStreak = start ? 0 : row.benchStreak + 1;
      const goals = r.goals.filter((g) => g.player === id && !g.ownGoal).length;
      const assists = r.goals.filter((g) => g.assist === id).length;
      row.goals += goals;
      row.assists += assists;
      for (const c of r.cards) if (c.player === id) row[c.color === 'geel' ? 'yellow' : 'red']++;
      row.history.push({ matchId: m.id, date: m.date, opponent: m.opponent, minutes: min, available: r.end, start, goals, assists, score: r.score });
    }
  }
  for (const row of rows.values()) {
    row.avg = row.matches ? row.minutes / row.matches : 0;
    row.pct = row.available ? (100 * row.minutes) / row.available : null;
    row.ga = row.goals + row.assists;
    row.per90 = row.minutes ? (90 * row.goals) / row.minutes : 0;
  }
  return rows;
}
