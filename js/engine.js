// Klok en herberekening. Puur: geen DOM, geen opslag.
// Een wedstrijdmoment is { half: 1 | 1.5 (rust) | 2, minute, extra }.
// `minute` is de minuut die meetelt voor speeltijd (blessuretijd staat apart in `extra`).

export const halfLength = (m) => m.duration / 2;

/** Seconden gespeeld in een helft, uit opgeslagen tijdstempels. */
export function halfSeconds(clock, half, now) {
  const start = clock[`h${half}Start`];
  if (!start) return 0;
  const end = clock[`h${half}End`] ?? now;
  return Math.max(0, (end - start + (clock[`h${half}Adj`] || 0)) / 1000);
}

/** Huidig moment van een wedstrijd volgens de klok. */
export function clockNow(match, now = Date.now()) {
  const H = halfLength(match);
  const c = match.clock;
  if (!c) return { phase: 'voor', half: 1, minute: 0, extra: 0, seconds: 0 };
  const phase = c.phase;
  if (phase === 'rust') return { phase, half: 1.5, minute: H, extra: 0, seconds: H * 60 };
  const half = phase === 'h1' || (phase === 'einde' && !c.h2Start) ? 1 : 2;
  const sec = halfSeconds(c, half, now);
  const offset = half === 2 ? H : 0;
  const raw = Math.floor(sec / 60);
  return { phase, half, minute: offset + Math.min(raw, H), extra: Math.max(0, raw - H), seconds: offset * 60 + sec };
}

/** "12:05", of "45:00 +2:10" in blessuretijd. */
export function clockLabel(match, now = Date.now()) {
  const t = clockNow(match, now);
  const H = halfLength(match);
  const two = (n) => String(Math.floor(n)).padStart(2, '0');
  const fmt = (s) => `${two(s / 60)}:${two(s % 60)}`;
  if (t.phase === 'einde') return { main: fmt((match.endMinute ?? t.minute) * 60), extra: '' };
  const limit = (t.half === 2 ? 2 * H : H) * 60;
  if (t.seconds > limit) return { main: fmt(limit), extra: '+' + fmt(t.seconds - limit) };
  return { main: fmt(t.seconds), extra: '' };
}

export const minuteText = (e) => (e.extra ? `${e.minute}+${e.extra}'` : `${e.minute}'`);

export const compareEvents = (a, b) =>
  a.half - b.half || (a.minute + (a.extra || 0)) - (b.minute + (b.extra || 0)) || a.seq - b.seq || String(a.id).localeCompare(String(b.id));

export const nextSeq = (match) => match.events.reduce((n, e) => Math.max(n, e.seq), 0) + 1;

/** Geldige half bij een met de hand ingevoerde minuut. */
export function halfForMinute(match, minute) {
  return minute <= halfLength(match) ? 1 : 2;
}

/**
 * Speel alle gebeurtenissen na.
 * `until` = tot en met welke minuut speeltijd telt (standaard: einde, of de klok).
 */
export function replay(match, { until, now = Date.now(), players = [] } = {}) {
  const H = halfLength(match);
  const end = until ?? match.endMinute ?? (match.status === 'live' ? clockNow(match, now).minute : 0);
  const names = new Map(players.map((p) => [p.id, p.name]));
  const nm = (id) => names.get(id) || 'Onbekende speler';

  const field = match.lineup.slice();
  const present = new Set(match.present);
  const sentOff = new Set();
  const injured = new Set();
  const suspended = new Map(); // id -> minuut waarop hij terug mag
  const yellow = new Map();
  const since = new Map(); // id -> minuut waarop de lopende speelperiode begon
  const minutes = new Map();
  const cameOn = new Set();
  const played = new Set();
  const issues = [];
  const score = { us: 0, them: 0 };
  const goals = [];
  const cards = [];

  for (const id of present) minutes.set(id, 0);
  const starters = new Set();
  const seen = new Set();
  field.forEach((id, i) => {
    if (!id) return;
    if (seen.has(id)) { issues.push({ eventId: null, msg: `${nm(id)} staat dubbel in de basisopstelling.` }); field[i] = null; return; }
    seen.add(id);
    present.add(id);
    starters.add(id);
    since.set(id, 0);
    minutes.set(id, 0);
  });

  const stop = (id, t) => {
    if (!since.has(id)) return;
    const d = Math.max(0, Math.min(t, end) - since.get(id));
    minutes.set(id, (minutes.get(id) || 0) + d);
    if (d > 0) played.add(id);
    since.delete(id);
  };
  // Tijdstraffen die voorbij zijn: speler telt weer mee.
  const release = (t) => {
    for (const [id, back] of suspended) {
      if (back <= t) {
        suspended.delete(id);
        if (field.includes(id)) since.set(id, back);
      }
    }
  };

  const sorted = match.events.slice().sort(compareEvents);
  for (const e of sorted) {
    const t = e.half === 1.5 ? H : e.half === 1 ? Math.min(Math.max(e.minute, 0), H) : Math.min(Math.max(e.minute, H), match.duration);
    release(t);
    const bad = (msg) => issues.push({ eventId: e.id, msg: `${minuteText(e)}: ${msg}` });
    if (match.status === 'klaar' && t > end) { bad('valt na het einde van de wedstrijd.'); continue; }

    if (e.type === 'wissel') {
      const { out, in: inn } = e;
      if (!out && !inn) { bad('wissel zonder spelers.'); continue; }
      if (out && out === inn) { bad('een speler kan niet voor zichzelf wisselen.'); continue; }
      const slot = out ? field.indexOf(out) : (e.slot != null && !field[e.slot] ? e.slot : field.indexOf(null));
      if (out && slot < 0) { bad(`${nm(out)} staat niet in het veld.`); continue; }
      if (out && suspended.has(out)) { bad(`${nm(out)} zit een tijdstraf uit en kan niet gewisseld worden.`); continue; }
      if (inn) {
        if (field.includes(inn)) { bad(`${nm(inn)} staat al in het veld.`); continue; }
        if (sentOff.has(inn)) { bad(`${nm(inn)} heeft rood en mag niet terugkomen.`); continue; }
        if (!present.has(inn)) { bad(`${nm(inn)} is niet aanwezig.`); continue; }
        if (!out && slot < 0) { bad('er staan al elf spelers in het veld.'); continue; }
        if (!out && field.filter(Boolean).length + [...sentOff].length >= 11) { bad('na een rode kaart mag die plek niet worden opgevuld.'); continue; }
      }
      if (out) stop(out, t);
      field[slot] = inn || null;
      if (inn) {
        since.set(inn, t);
        if (!starters.has(inn)) cameOn.add(inn);
        injured.delete(inn);
      }
    } else if (e.type === 'positie') {
      const i = field.indexOf(e.a);
      if (i < 0) { bad(`${nm(e.a)} staat niet in het veld.`); continue; }
      if (e.b) {
        const j = field.indexOf(e.b);
        if (j < 0) { bad(`${nm(e.b)} staat niet in het veld.`); continue; }
        [field[i], field[j]] = [field[j], field[i]];
      } else if (e.slot != null && !field[e.slot]) {
        field[e.slot] = e.a;
        field[i] = null;
      } else bad('die positie is niet vrij.');
    } else if (e.type === 'doelpunt') {
      score.us++;
      for (const [id, what] of [[e.player, 'doelpuntenmaker'], [e.assist, 'aangever']]) {
        if (id && !field.includes(id)) bad(`${what} ${nm(id)} stond niet in het veld.`);
      }
      if (e.player && e.player === e.assist) bad('doelpuntenmaker en aangever zijn dezelfde speler.');
      goals.push(e);
    } else if (e.type === 'tegendoelpunt') {
      score.them++;
    } else if (e.type === 'kaart') {
      if (sentOff.has(e.player)) { bad(`${nm(e.player)} had al rood.`); continue; }
      cards.push({ player: e.player, color: e.color });
      let red = e.color === 'rood';
      if (e.color === 'geel') {
        yellow.set(e.player, (yellow.get(e.player) || 0) + 1);
        if (yellow.get(e.player) === 2) { red = true; cards.push({ player: e.player, color: 'rood' }); }
      }
      if (red) {
        sentOff.add(e.player);
        suspended.delete(e.player);
        const i = field.indexOf(e.player);
        if (i >= 0) { stop(e.player, t); field[i] = null; }
      }
    } else if (e.type === 'tijdstraf') {
      if (!field.includes(e.player)) { bad(`${nm(e.player)} staat niet in het veld.`); continue; }
      if (suspended.has(e.player)) { bad(`${nm(e.player)} zit al een tijdstraf uit.`); continue; }
      stop(e.player, t);
      suspended.set(e.player, t + e.length);
    } else if (e.type === 'blessure') {
      injured.add(e.player);
    }
  }
  release(end);
  for (const id of [...since.keys()]) stop(id, end);

  const bench = [...present].filter((id) => !field.includes(id));
  return { field, bench, sentOff, injured, suspended, yellow, minutes, starters, cameOn, played, issues, score, goals, cards, end };
}

/** Controleer een nieuwe of gewijzigde gebeurtenis. Geeft { own, others } met foutmeldingen. */
export function checkEvents(match, events, changedIds, players) {
  const before = new Set(replay(match, { players, until: match.duration }).issues.map((i) => i.msg));
  const after = replay({ ...match, events, status: match.status }, { players, until: match.endMinute ?? match.duration }).issues;
  return {
    own: after.filter((i) => changedIds.includes(i.eventId)).map((i) => i.msg),
    others: after.filter((i) => !changedIds.includes(i.eventId) && !before.has(i.msg)).map((i) => i.msg),
  };
}

/** Doelpunten die waarschijnlijk door twee coaches dubbel zijn ingevoerd. */
export function possibleDuplicates(match) {
  const goals = match.events.filter((e) => e.type === 'doelpunt' || e.type === 'tegendoelpunt');
  return goals.filter((e, i) => goals.slice(0, i).some((o) => o.type === e.type && o.half === e.half && (o.player ?? null) === (e.player ?? null)
    && Math.abs(o.minute + (o.extra || 0) - e.minute - (e.extra || 0)) <= 1 && o.by && e.by && o.by !== e.by)).map((e) => e.id);
}
