// Gegevens op dit apparaat (IndexedDB), direct opslaan, synchroniseren, ongedaan maken, back-up.
import { defaultData, newMatch, uid, today, FORMATIONS, POSITIONS } from './model.js';
import * as fx from './fixtures.js';
import { flatten, unflatten, pending, mergeRemote, resolveConflict, diff, revert, stable } from './sync.js';
import * as cloud from './cloud.js';

const DB = 'vv68-coach', STORE = 'kv';
let db = null;
let data = null;
/** Synchronisatietoestand die met de gegevens wordt bewaard. */
let meta = { base: {}, cursor: 0, conflicts: [], sent: {}, me: null, coaches: {}, activeMatchId: null, offset: 0, linked: false, device: uid() };
let queue = Promise.resolve();
const undoStack = [], redoStack = [];
const listeners = new Set();
let channel = null;
/** Het programma uit data/wedstrijden.json; geen teamgegevens, wel bewaard voor offline gebruik. */
let programme = null, checked = 0, draft = null;

export const sync = { state: cloud.configured ? 'bezig' : 'lokaal', error: null };
export let storageError = null;

const request = (r) => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
const openDb = () => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  return request(r);
};
const readKey = (key) => request(db.transaction(STORE).objectStore(STORE).get(key));

function writeKeys(entries) {
  queue = queue.then(() => new Promise((ok) => {
    const tx = db.transaction(STORE, 'readwrite');
    for (const [key, value] of entries) tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => { storageError = null; ok(); };
    tx.onerror = tx.onabort = () => { storageError = 'Opslaan is mislukt. Maak een back-up en controleer de vrije ruimte.'; emit(); ok(); };
  }));
  return queue;
}
const persist = () => {
  if (!db) return queue;
  const done = writeKeys([['state', structuredClone({ data, meta })]]);
  done.then(() => channel?.postMessage('saved'));
  return done;
};

export const get = () => data;
export const me = () => meta.me;
export const coachName = (id) => meta.coaches[id] || 'een andere coach';
export const conflicts = () => meta.conflicts;
export const deviceId = () => meta.device;
export const saved = () => queue;
export const pendingCount = () => (cloud.configured && data ? pending(flatten(data), meta.base).length : 0);
/** Tijd volgens de server, zodat de wedstrijdklok op alle telefoons gelijk loopt. */
export const now = () => Date.now() + meta.offset;
export const subscribe = (fn) => listeners.add(fn);
const emit = () => { draft = null; listeners.forEach((fn) => fn()); };

export async function init() {
  try {
    db = await openDb();
    const state = await readKey('state');
    if (state) { data = state.data; meta = { ...meta, ...state.meta }; }
    programme = (await readKey('programma')) ?? null;
  } catch {
    storageError = 'Deze browser staat opslaan niet toe (privémodus?). Wijzigingen gaan verloren bij sluiten.';
  }
  if (!data) {
    data = defaultData();
    data.players.forEach((p, i) => { p.order = i; });
    adoptOldApp(data);
    meta.activeMatchId = data.matches[0].id;
    await persist();
  }
  meta.seenLive = null; // bij het openen gaat een lopende wedstrijd altijd voor
  navigator.storage?.persist?.().catch(() => {});
  if (db && 'BroadcastChannel' in self) {
    channel = new BroadcastChannel(DB);
    channel.onmessage = async () => {
      const state = await readKey('state');
      if (state) { data = state.data; meta = state.meta; emit(); }
    };
  }
  const first = loadProgramme();
  if (!programme) await Promise.race([first, new Promise((ok) => setTimeout(ok, 2500))]);
}

// Eenmalig: namen uit de oude opstellingspagina op hetzelfde adres overnemen.
function adoptOldApp(d) {
  try {
    const old = JSON.parse(localStorage.getItem('vv68-opstelling'));
    if (!old || !Array.isArray(old.names) || old.names.length !== 11) return;
    const names = [...old.names, ...(old.subs || [])];
    d.players.forEach((p, i) => { if (typeof names[i] === 'string' && names[i].trim()) p.name = names[i].trim().slice(0, 40); });
    const m = d.matches[0];
    if (old.opponent && old.opponent !== 'Tegenstander') m.opponent = String(old.opponent).slice(0, 60);
    if (Array.isArray(old.leaders)) m.leaders = old.leaders.slice(0, 2).map((x) => String(x).slice(0, 40));
  } catch { /* geen oude gegevens */ }
}

// ---------- Het programma ----------
export const fixtures = () => programme;

/** Controleer op een nieuwer programma. Zonder bereik blijft de bewaarde lijst gelden. */
export async function loadProgramme({ maxAge = 0 } = {}) {
  if (maxAge && Date.now() - checked < maxAge) return;
  try {
    const res = await fetch('data/wedstrijden.json', { cache: 'no-cache' });
    if (!res.ok) return;
    const file = await res.json();
    if (!fx.valid(file)) return;
    checked = Date.now();
    // Nooit terug naar een ouder programma (bijvoorbeeld uit een oude cache).
    if (programme && String(file.fetched) <= String(programme.fetched)) return;
    programme = file;
    if (db) writeKeys([['programma', file]]);
    if (data) { follow(); emit(); }
  } catch { /* geen bereik */ }
}

/** Koppel en verplaats bestaande registraties volgens het programma. */
function follow() {
  const copy = structuredClone(data);
  if (fx.reconcile(programme, copy)) commit('Programma bijgewerkt', (d) => { fx.reconcile(programme, d); }, { undoable: false });
}

/** De registratie, of zolang er nog niets is vastgelegd een voorlopige wedstrijd uit het programma. */
export function findMatch(id) {
  const found = data.matches.find((m) => m.id === id);
  if (found) return found;
  const fixture = programme?.matches.find((f) => fx.recordId(f) === id);
  if (!fixture) return null;
  const record = fx.recordFor(data, fixture);
  if (record) return record;
  if (draft?.id !== id) draft = fx.draftMatch(programme, data, fixture);
  return draft;
}

/** Een wedstrijd waar iets in staat; de lege beginwedstrijd telt niet. */
export const isReal = (m) => !!(m.opponent || m.fixtureId || m.events.length || m.status !== 'gepland');

/** Eerstvolgende wedstrijd: uit het programma of zelf toegevoegd. */
function upcoming() {
  const day = today(new Date(now()));
  const next = fx.nextFixture(programme, day);
  const own = data.matches.filter((m) => !m.fixtureId && m.opponent && m.status === 'gepland' && m.date >= day)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  if (own && (!next || own.date < next.date)) return own;
  return next && findMatch(fx.recordId(next));
}

export function activeMatch() {
  const live = data.matches.find((m) => m.status === 'live');
  if (live && meta.seenLive !== live.id) Object.assign(meta, { seenLive: live.id, activeMatchId: live.id, picked: true });
  const chosen = meta.activeMatchId && findMatch(meta.activeMatchId);
  if (chosen && (meta.picked || isReal(chosen))) return chosen;
  return live || upcoming() || chosen || data.matches[data.matches.length - 1];
}

/** De keuze van de coach op dit apparaat (niet gedeeld). */
export function setActive(id) {
  Object.assign(meta, { activeMatchId: id, picked: true });
  persist();
  emit();
}

/** Zorg dat er altijd een wedstrijd is. */
function ensureMatch(d) {
  if (!d.matches.length) d.matches.push(newMatch(d, { present: d.players.filter((p) => p.active).map((p) => p.id) }));
}

/** Voer een wijziging door: direct opgeslagen, later gesynchroniseerd, ongedaan te maken. */
export function commit(label, mutate, { undoable = true, match = null } = {}) {
  const before = flatten(data);
  // De eerste wijziging aan een programmawedstrijd maakt er een registratie van.
  let added = null;
  if (match && !data.matches.some((m) => m.id === match)) {
    const source = findMatch(match);
    if (source) data.matches.push(added = structuredClone(source));
  }
  const untouched = added && stable(added);
  const season = added && !data.seasons.some((s) => s.id === added.seasonId);
  mutate(data);
  if (added && stable(added) === untouched) data.matches = data.matches.filter((m) => m !== added);
  else if (season) {
    data.seasons.push({ id: added.seasonId, name: programme.season, created: added.created });
    data.seasonId = added.seasonId;
  }
  const changes = diff(before, flatten(data));
  if (!changes.length) { emit(); return; }
  if (undoable) {
    undoStack.push({ label, changes });
    if (undoStack.length > 60) undoStack.shift();
    redoStack.length = 0;
  }
  persist();
  emit();
  scheduleSync(500);
}

function apply(records) {
  data = unflatten(records);
  ensureMatch(data);
  draft = null;
}

function step(from, to) {
  const item = from.pop();
  if (!item) return null;
  const records = flatten(data);
  const skipped = revert(records, item.changes);
  to.push({ label: item.label, changes: item.changes.map((c) => ({ key: c.key, before: c.after, after: c.before })) });
  apply(records);
  persist();
  emit();
  scheduleSync(500);
  return skipped ? `${item.label} (deels: een andere coach heeft het intussen aangepast)` : item.label;
}
export const undo = () => step(undoStack, redoStack);
export const redo = () => step(redoStack, undoStack);
export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;

// ---------- Synchronisatie ----------
let timer = null, running = null, interval = 15000;

export function scheduleSync(delay = interval) {
  if (!cloud.configured) return;
  clearTimeout(timer);
  timer = setTimeout(() => syncNow(), delay);
}
export function setSyncInterval(ms) {
  if (ms !== interval) { interval = ms; scheduleSync(); }
}

export function syncNow() {
  if (!cloud.configured || !cloud.session()) return Promise.resolve();
  running ??= runSync().finally(() => { running = null; scheduleSync(); });
  return running;
}

const splitKey = (key) => { const i = key.indexOf(':'); return { kind: key.slice(0, i), id: key.slice(i + 1) }; };

async function runSync() {
  const before = stable([data, meta.conflicts, sync]);
  try {
    if (!meta.me) {
      const who = await cloud.rpc('me');
      if (!who) throw new cloud.CloudError('Dit account heeft geen toegang tot het team.', { denied: true });
      meta.me = who;
    }
    if (!meta.linked) await link();
    await pushAll();
    await pullAll();
    follow();
    sync.state = meta.conflicts.length ? 'conflict' : 'ok';
    sync.error = null;
  } catch (e) {
    sync.state = e.offline ? 'offline' : e.denied ? 'geweigerd' : e.auth ? 'login' : 'fout';
    sync.error = e.message;
    if (!e.offline && !e.denied && !e.auth) console.error(e);
  }
  await persist();
  if (stable([data, meta.conflicts, sync]) !== before) emit();
}

/** Eerste keer op dit apparaat: sluit aan op de gezamenlijke gegevens, of vul een lege database. */
async function link() {
  const first = await cloud.rpc('pull', { since: 0 });
  if (first.records.length) {
    // Er staan al teamgegevens: die gelden. Bewaar de lokale versie als vangnet.
    await writeKeys([['voor-koppelen', structuredClone(data)]]);
    Object.assign(meta, { base: {}, cursor: 0, conflicts: [], sent: {} });
    const state = { records: {}, base: meta.base, conflicts: meta.conflicts };
    let page = first;
    while (page.records.length) {
      for (const row of page.records) { mergeRemote(state, row); meta.cursor = row.seq; }
      page = await cloud.rpc('pull', { since: meta.cursor });
    }
    apply(state.records);
    Object.assign(meta, { activeMatchId: null, picked: false, seenLive: null });
    undoStack.length = redoStack.length = 0;
  }
  meta.linked = true;
}

async function pushAll() {
  for (let round = 0; round < 5; round++) {
    const list = pending(flatten(data), meta.base).slice(0, 300);
    if (!list.length) return;
    for (const c of list) meta.sent[c.key] = stable({ d: c.data, x: c.deleted });
    await persist();
    const results = await cloud.rpc('push_changes', {
      changes: list.map((c) => ({ ...splitKey(c.key), data: c.data, deleted: c.deleted, base: c.base })),
    });
    const records = flatten(data);
    let merged = false;
    for (const row of results) {
      const key = `${row.kind}:${row.id}`;
      if (row.status === 'ok') meta.base[key] = { version: row.version, data: row.data, deleted: row.deleted };
      else { mergeRemote({ records, base: meta.base, conflicts: meta.conflicts }, row); merged = true; }
      delete meta.sent[key];
    }
    if (merged) apply(records);
  }
}

async function pullAll() {
  for (;;) {
    const res = await cloud.rpc('pull', { since: meta.cursor });
    meta.offset = Math.abs(res.now - Date.now()) > 1500 ? res.now - Date.now() : 0;
    meta.coaches = res.coaches;
    if (!res.records.length) return;
    const records = flatten(data);
    for (const row of res.records) {
      mergeRemote({ records, base: meta.base, conflicts: meta.conflicts, sent: meta.sent }, row);
      delete meta.sent[`${row.kind}:${row.id}`];
      meta.cursor = row.seq;
    }
    apply(records);
    if (res.records.length < 1000) return;
  }
}

export function resolve(index, choice) {
  const records = flatten(data);
  resolveConflict({ records, conflicts: meta.conflicts }, index, choice);
  apply(records);
  if (!meta.conflicts.length && sync.state === 'conflict') sync.state = 'ok';
  persist();
  emit();
  scheduleSync(100);
}

/** Wis de teamgegevens van dit apparaat en herlaad. */
export async function forgetCache() {
  clearTimeout(timer);
  await queue;
  channel?.close();
  db?.close();
  await request(indexedDB.deleteDatabase(DB)).catch(() => {});
  location.reload();
}

/** Uitloggen: ook de teamgegevens van dit apparaat verwijderen. */
export async function forget() {
  await cloud.signOut();
  await forgetCache();
}

// ---------- Back-up ----------
export const exportBackup = () => JSON.stringify({ app: 'vv68-coach', version: 1, exported: new Date().toISOString(), data }, null, 1);

/** Controleer en lees een back-up. Gooit een begrijpelijke fout bij een ongeldig bestand. */
export function parseBackup(text) {
  let file;
  try { file = JSON.parse(text); } catch { throw new Error('Dit is geen geldig JSON-bestand.'); }
  if (file?.app !== 'vv68-coach' || !file.data) throw new Error('Dit is geen back-up van de VV68 Coach-app.');
  if (file.version > 1) throw new Error('Deze back-up komt uit een nieuwere versie van de app.');
  const d = file.data;
  const need = (ok) => { if (!ok) throw new Error('De back-up is beschadigd of onvolledig.'); };
  const str = (x) => typeof x === 'string';
  const num = (x) => typeof x === 'number' && Number.isFinite(x);
  need(Array.isArray(d.players) && Array.isArray(d.matches) && Array.isArray(d.seasons) && d.seasons.length && d.settings);
  need(d.players.every((p) => p && str(p.id) && str(p.name) && Array.isArray(p.alt) && [p.pos, ...p.alt].every((x) => x === null || Object.hasOwn(POSITIONS, x))));
  need(d.seasons.every((s) => str(s.id) && str(s.name)) && d.seasons.some((s) => s.id === d.seasonId));
  need(d.matches.every((m) => m && str(m.id) && str(m.date) && str(m.opponent) && Object.hasOwn(FORMATIONS, m.formation) && num(m.duration) && m.duration > 0
    && Array.isArray(m.lineup) && m.lineup.length === 11 && Array.isArray(m.present) && Array.isArray(m.locked) && Array.isArray(m.leaders)
    && ['gepland', 'live', 'klaar'].includes(m.status)
    && Array.isArray(m.events) && m.events.every((e) => e && str(e.id) && str(e.type) && num(e.minute) && num(e.half) && num(e.seq))));
  return d;
}

export function restore(backup) {
  commit('Back-up terugzetten', (d) => {
    Object.assign(d, structuredClone(backup));
    ensureMatch(d);
  });
  Object.assign(meta, { activeMatchId: null, picked: false, seenLive: null });
  persist();
  emit();
}
