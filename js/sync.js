// Omzetten naar losse records en samenvoegen van wijzigingen. Puur: geen netwerk, geen opslag.
// Sleutels zijn "soort:id"; gebeurtenissen zijn eigen records, zodat twee coaches
// tegelijk kunnen registreren zonder elkaar te overschrijven.

/** JSON met vaste sleutelvolgorde (de database bewaart de volgorde niet). */
export function stable(x) {
  if (x === null || typeof x !== 'object') return JSON.stringify(x) ?? 'null';
  if (Array.isArray(x)) return `[${x.map(stable).join(',')}]`;
  return `{${Object.keys(x).filter((k) => x[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(x[k])}`).join(',')}}`;
}
export const same = (a, b) => (a === undefined || b === undefined ? a === b : stable(a) === stable(b));
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

export function flatten(data) {
  const out = { 'settings:team': clone({ ...data.settings, seasonId: data.seasonId }) };
  data.seasons.forEach((s) => { out['season:' + s.id] = clone(s); });
  data.players.forEach((p) => { out['player:' + p.id] = clone(p); });
  for (const m of data.matches) {
    const { events, ...rest } = m;
    out['match:' + m.id] = clone(rest);
    for (const e of events) out['event:' + e.id] = clone({ ...e, matchId: m.id });
  }
  for (const e of data.orphans || []) out['event:' + e.id] = clone(e);
  return out;
}

const byOrder = (a, b) => (a.order ?? a.created ?? 0) - (b.order ?? b.created ?? 0) || String(a.id).localeCompare(String(b.id));

export function unflatten(records) {
  const pick = (kind) => Object.keys(records).filter((k) => k.startsWith(kind + ':') && records[k]).map((k) => clone(records[k]));
  const { seasonId, ...settings } = clone(records['settings:team'] || {});
  const matches = pick('match').sort(byOrder).map((m) => ({ ...m, events: [] }));
  const byId = new Map(matches.map((m) => [m.id, m]));
  // Een gebeurtenis zonder (nog niet ontvangen) wedstrijd blijft bewaard, anders zou ze als verwijderd gelden.
  const orphans = [];
  for (const e of pick('event')) {
    const { matchId, ...event } = e;
    if (byId.has(matchId)) byId.get(matchId).events.push(event); else orphans.push(e);
  }
  matches.forEach((m) => m.events.sort((a, b) => a.seq - b.seq || a.id.localeCompare(b.id)));
  const seasons = pick('season').sort(byOrder);
  return {
    version: 1, settings, players: pick('player').sort(byOrder), seasons, matches, orphans,
    seasonId: seasons.some((s) => s.id === seasonId) ? seasonId : seasons.at(-1)?.id,
  };
}

/** Lokale wijzigingen die nog niet op de server staan. */
export function pending(records, base) {
  const out = [];
  for (const [key, data] of Object.entries(records)) {
    const b = base[key];
    if (!b || b.deleted || !same(b.data, data)) out.push({ key, data, deleted: false, base: b?.version ?? 0 });
  }
  for (const [key, b] of Object.entries(base)) {
    if (!b.deleted && !(key in records)) out.push({ key, data: b.data, deleted: true, base: b.version });
  }
  return out;
}

// Velden die altijd bij elkaar horen.
const GROUPS = {
  match: {
    opstelling: ['formation', 'freeSlots', 'lineup', 'present', 'locked', 'captain'],
    wedstrijdverloop: ['status', 'clock', 'endMinute'],
  },
};
export const GROUP_NAMES = {
  opstelling: 'opstelling', wedstrijdverloop: 'wedstrijdklok', plan: 'wisselschema', opponent: 'tegenstander',
  date: 'datum', home: 'thuis/uit', leaders: 'leiders', name: 'naam', '*': 'verwijderen of wijzigen',
};

function groupsOf(kind, objects) {
  const grouped = GROUPS[kind] || {};
  const used = new Set(Object.values(grouped).flat());
  const keys = new Set(objects.flatMap((o) => Object.keys(o)));
  return [...Object.entries(grouped), ...[...keys].filter((k) => !used.has(k)).map((k) => [k, [k]])];
}
const pickFields = (o, fields) => Object.fromEntries(fields.map((f) => [f, o[f] === undefined ? null : o[f]]));

/**
 * Verwerk een serverversie in de lokale records. Wijzigt `records`, `base` en `conflicts`.
 * Bij een echte botsing geldt voorlopig de serverversie en wordt de eigen versie bewaard,
 * zodat de coach kan kiezen. Er wordt nooit stilzwijgend iets overschreven.
 */
export function mergeRemote(state, row) {
  const { records, base, conflicts } = state;
  const key = `${row.kind}:${row.id}`;
  const b = base[key];
  if (b && row.version <= b.version) return;
  const before = b && !b.deleted ? b.data : undefined;
  const local = records[key];
  const remote = row.deleted ? undefined : row.data;
  base[key] = { version: row.version, data: row.data, deleted: row.deleted };
  const put = (v) => { if (v === undefined) delete records[key]; else records[key] = clone(v); };

  // Onze eigen eerder verstuurde versie (antwoord was onderweg kwijtgeraakt).
  if (state.sent?.[key] !== undefined && state.sent[key] === stable({ d: row.data, x: row.deleted })) return;
  if (same(local, before) || same(local, remote)) return put(remote);

  const clash = (group, mine, theirs) => {
    const i = conflicts.findIndex((c) => c.key === key && c.group === group);
    const item = { key, group, mine: clone(mine), theirs: clone(theirs), by: row.updated_by };
    if (i >= 0) conflicts[i] = item; else conflicts.push(item);
  };
  if (local === undefined || remote === undefined || before === undefined) {
    clash('*', local ?? null, remote ?? null);
    return put(remote);
  }
  const merged = clone(remote);
  for (const [group, fields] of groupsOf(row.kind, [before, local, remote])) {
    const o = pickFields(before, fields), m = pickFields(local, fields), t = pickFields(remote, fields);
    if (same(m, o) || same(m, t)) continue; // alleen de ander wijzigde
    if (same(t, o)) Object.assign(merged, clone(m)); // alleen wij wijzigden
    else clash(group, m, t);
  }
  put(merged);
}

/** Los een botsing op: 'mine' zet de eigen versie terug (en wordt daarna verstuurd). */
export function resolveConflict(state, index, choice) {
  const [c] = state.conflicts.splice(index, 1);
  if (!c || choice !== 'mine') return;
  if (c.group === '*') {
    if (c.mine === null) delete state.records[c.key]; else state.records[c.key] = clone(c.mine);
  } else if (state.records[c.key]) {
    Object.assign(state.records[c.key], clone(c.mine));
  }
}

/** Verschil tussen twee recordsets, voor ongedaan maken. */
export function diff(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((k) => !same(before[k], after[k]))
    .map((key) => ({ key, before: before[key], after: after[key] }));
}

/**
 * Draai wijzigingen terug, maar alleen waar niemand anders daarna iets heeft aangepast.
 * Geeft het aantal overgeslagen records terug.
 */
export function revert(records, changes) {
  let skipped = 0;
  for (const c of changes) {
    if (!same(records[c.key], c.after)) { skipped++; continue; }
    if (c.before === undefined) delete records[c.key]; else records[c.key] = clone(c.before);
  }
  return skipped;
}
