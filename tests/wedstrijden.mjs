// Wedstrijdkeuze in Chrome met het echte programma, twee coaches en de nagebootste Supabase.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { serve } from '../tools/serve.mjs';
import { launch, sleep } from './chrome.mjs';
import { createDatabase, supabaseHandler } from './supabase-sim.mjs';
import { nextFixture, recordId } from '../js/fixtures.js';
import { today } from '../js/model.js';

const real = JSON.parse(await readFile(new URL('../data/wedstrijden.json', import.meta.url), 'utf8'));
const next = nextFixture(real, today());
const after = real.matches.filter((f) => f.date > next.date);
const [second, third] = after;
const past = real.matches.filter((f) => f.date < today()).at(-1);
const opponent = (f) => (f.home.startsWith("V en V") ? f.away : f.home);

const browser = await launch();
let server, failed = false;
const step = (name) => console.log('✔ ' + name);
const js = (body) => `(async () => { const store = await import('./js/store.js'); const engine = await import('./js/engine.js'); const stats = await import('./js/stats.js'); const m = store.activeMatch(); ${body} })()`;
const info = (p) => p.evaluate(js(`const r = engine.replay(m, { players: store.get().players, now: store.now() });
  return { id: m.id, date: m.date, opponent: m.opponent, home: m.home, status: m.status, lineup: m.lineup, events: m.events.length, score: r.score, formation: m.formation, leaders: m.leaders,
    records: store.get().matches.map((x) => x.id), minutes: Object.fromEntries(r.minutes) };`));
const season = (p) => p.evaluate(js(`const d = store.get(); return Object.fromEntries([...stats.playerStats(d, stats.finishedMatches(d, d.seasonId)).values()].map((r) => [r.id, { matches: r.matches, starts: r.starts, minutes: r.minutes, goals: r.goals, assists: r.assists }]));`));
const sheetGone = (p) => p.waitFor("!document.querySelector('.sheet')", 'venster dicht');
const open = async (p) => { await p.click('.team.opp'); await p.waitFor("!!document.querySelector('.fixtures')", 'keuzelijst'); };
const pick = async (p, id) => { await open(p); await p.click(`.fixtures button[data-match="${id}"]`); await sheetGone(p); };
const close = async (p) => { await p.click('.sheet header button'); await sheetGone(p); };
const logos = (p) => p.evaluate("Promise.all([...document.querySelectorAll('.fixtures img')].map((i) => (i.loading = 'eager', i.decode().then(() => i.naturalWidth > 0, () => false)))).then((r) => [r.length, r.filter(Boolean).length])");

try {
  const sim = await createDatabase();
  for (const [email, name] of [['anne@test.nl', 'Anne'], ['bram@test.nl', 'Bram']]) {
    await sim.db.query('select public.invite_coach($1, $2)', [email, name]);
    await sim.addUser(email);
  }
  const api = supabaseHandler(sim);
  let online = true, programme = JSON.stringify(real), origin = '';
  const override = {
    get '/js/config.js'() { return `export const SUPABASE_URL = '${origin}'; export const SUPABASE_KEY = 'sb_publishable_test';`; },
    get '/data/wedstrijden.json'() { return programme; },
  };
  server = await serve({ port: 0, override, api: (req, res, body) => (online ? api(req, res, body) : req.socket.destroy()) });
  origin = server.url.replace(/\/$/, '');
  const login = async (email) => {
    const p = await browser.newPage(390, 844);
    await p.goto(server.url);
    await p.type('input[type=email]', email);
    await p.type('input[type=password]', 'geheim123');
    await p.click('button[type=submit]');
    await p.waitFor("!!document.querySelector('.wbtns')", 'ingelogd');
    return p;
  };
  const synced = (p) => p.evaluate(js('await store.syncNow(); await store.syncNow(); return [store.sync.state, store.pendingCount()];'));

  // ---------- Standaardkeuze en lijst ----------
  const anne = await login('anne@test.nl');
  await synced(anne);
  await anne.evaluate('navigator.serviceWorker.ready.then(() => 1)');
  let now = await info(anne);
  assert.deepEqual([now.id, now.date, now.opponent], [recordId(next), next.date, opponent(next)], 'eerstvolgende wedstrijd');
  assert.equal(now.records.length, 1, 'alleen kiezen legt nog niets vast');
  await anne.shot('30-standaard', false);
  await open(anne);
  assert.equal(await anne.evaluate("document.querySelectorAll('.fixtures li').length"), real.matches.length);
  const [total, shown] = await logos(anne);
  assert.equal(total, real.matches.length * 2);
  assert.equal(shown, total, 'alle logo\'s laden');
  const rows = await anne.evaluate("[...document.querySelectorAll('.fixtures button')].map((b) => [b.dataset.match, b.querySelector('.home').textContent.replace('\u200b', ''), b.querySelector('.away').textContent.replace('\u200b', '')])");
  assert.deepEqual(rows, real.matches.map((f) => [recordId(f), f.home, f.away]), 'thuis/uit-volgorde en datumvolgorde');
  await anne.shot('31-keuzelijst', false);
  const played = real.matches.filter((f) => f.score);
  assert.equal(await anne.evaluate("[...document.querySelectorAll('.fixtures .dash')].filter((d) => d.textContent !== '–').length"), played.length, 'alle uitslagen in de lijst');
  await close(anne);
  await pick(anne, recordId(played[0]));
  assert.equal(await anne.evaluate("[...document.querySelectorAll('.score b')].map((b) => +b.textContent).join()"), played[0].score.join(), 'uitslag bovenin');
  await anne.shot('34-uitslag', false);
  await pick(anne, recordId(next));
  assert.equal((await info(anne)).records.length, 1, 'een uitslag bekijken legt niets vast');
  step(`keuzelijst: ${real.matches.length} echte wedstrijden met logo's; eerstvolgende is voorgeselecteerd`);

  // ---------- Twee wedstrijden vastleggen en wisselen ----------
  await anne.click('.formationpick');
  await anne.click('.formation', '4-4-2');
  await sheetGone(anne);
  await anne.click('.wleader button', 'naam invullen');
  await anne.type('.sheet input', 'Klaas');
  await anne.click('.sheet button', 'Bewaren');
  await anne.click('.widget .spot[data-slot="0"]');
  await anne.click('.widget .benchchip[data-player="p12"]');
  const first = await info(anne);
  assert.equal(first.records.filter((id) => id === recordId(next)).length, 1);
  assert.equal(first.lineup[0], 'p12');

  await pick(anne, recordId(second));
  now = await info(anne);
  assert.deepEqual([now.opponent, now.home, now.events], [opponent(second), second.home.startsWith('V en V'), 0]);
  assert.deepEqual([now.formation, now.lineup, now.leaders], ['442', first.lineup, ['Klaas']], 'vorige opstelling als uitgangspunt');
  await anne.click('.widget .spot[data-slot="1"]');
  await anne.click('.widget .benchchip[data-player="p13"]');
  const other = await info(anne);
  await pick(anne, recordId(next));
  assert.deepEqual((await info(anne)).lineup, first.lineup);
  await anne.reload();
  await anne.waitFor("!!document.querySelector('.wbtns')");
  assert.equal((await info(anne)).id, recordId(next), 'laatste keuze onthouden');
  await pick(anne, recordId(second));
  assert.deepEqual((await info(anne)).lineup, other.lineup);
  step('wisselen tussen wedstrijden en herladen: elke registratie komt exact terug');

  // ---------- Achteraf invoeren: afzonderlijke en cumulatieve minuten ----------
  const play = async (p, fixture, minute) => {
    await pick(p, recordId(fixture));
    await p.click('.team.opp');
    await p.click('.sheet button', 'Gegevens van deze wedstrijd');
    await p.click('.sheet button', 'Uitslag achteraf invoeren');
    await p.click('.sheet button', 'Doorgaan');
    await p.waitFor("document.querySelector('.clock').textContent.includes('Einde')");
    if (await p.evaluate("!!document.querySelector('.sheet')")) await close(p);
    await p.evaluate(js(`const match = await import('./js/ui/match.js');
      const out = m.lineup[9];
      const inn = m.present.find((id) => !m.lineup.includes(id));
      match.addEvents(m, [{ type: 'wissel', half: 2, minute: ${minute}, out, in: inn }], 'Wissel', { quiet: true });
      match.addEvents(store.activeMatch(), [{ type: 'doelpunt', half: 2, minute: 80, player: m.lineup[1], assist: m.lineup[2] }], 'Doelpunt', { quiet: true });`));
    return info(p);
  };
  assert.deepEqual(await season(anne).then((s) => Object.values(s).reduce((n, r) => n + r.minutes, 0)), 0);
  const early = real.matches.filter((f) => f.date < today());
  const a = await play(anne, early.at(-1), 60);
  const b = await play(anne, early.at(-2), 75);
  const total_ = (m) => Object.values(m.minutes).reduce((n, x) => n + x, 0);
  assert.equal(total_(a), 990);
  assert.equal(total_(b), 990);
  const cumulative = await season(anne);
  for (const id of Object.keys(cumulative)) assert.equal(cumulative[id].minutes, (a.minutes[id] || 0) + (b.minutes[id] || 0), id);
  assert.equal(Object.values(cumulative).reduce((n, r) => n + r.goals, 0), 2);
  assert.equal(Object.values(cumulative).reduce((n, r) => n + r.assists, 0), 2);
  assert.equal(Math.max(...Object.values(cumulative).map((r) => r.matches)), 2, 'gepland telt niet mee');
  await pick(anne, recordId(early.at(-1)));
  assert.deepEqual((await info(anne)).minutes, a.minutes);
  step('eerdere wedstrijden achteraf: minuten per wedstrijd en cumulatief kloppen');

  // ---------- Tweede coach ----------
  assert.deepEqual(await synced(anne), ['ok', 0]);
  const bram = await login('bram@test.nl');
  await synced(bram);
  assert.equal((await info(bram)).id, recordId(next), 'eigen standaardkeuze, niet die van Anne');
  assert.deepEqual((await info(bram)).lineup, first.lineup);
  assert.deepEqual(await season(bram), cumulative);
  await pick(bram, recordId(second));
  assert.deepEqual((await info(bram)).lineup, other.lineup);
  step('tweede coach ziet dezelfde wedstrijden, opstellingen en statistieken');

  // Allebei offline voor het eerst dezelfde wedstrijd: geen dubbele, wel een zichtbare keuze.
  online = false;
  await pick(anne, recordId(third));
  await pick(bram, recordId(third));
  for (const [p, slot] of [[anne, 0], [bram, 2]]) {
    await p.click(`.widget .spot[data-slot="${slot}"]`);
    await p.click('.widget .benchchip[data-player="p14"]');
  }
  const bramOwn = (await info(bram)).lineup;
  online = true;
  await synced(anne);
  const [state] = await synced(bram);
  assert.equal(state, 'conflict');
  assert.equal((await info(bram)).records.filter((id) => id === recordId(third)).length, 1);
  await bram.click('.strip button', 'Bekijken');
  await bram.click('.sheet button', 'Gebruik de mijne');
  await synced(bram);
  await synced(anne);
  await pick(anne, recordId(third));
  assert.deepEqual((await info(anne)).lineup, bramOwn);
  step('dezelfde wedstrijd door twee coaches: één registratie, botsing zichtbaar');

  // ---------- Verplaatst, afgelast en nieuw ----------
  const moved = structuredClone(real);
  moved.fetched = new Date(Date.parse(real.fetched) + 86400e3).toISOString();
  const newDate = '2027-05-29';
  moved.matches.find((f) => f.id === third.id).date = newDate;
  moved.matches.find((f) => f.id === second.id).status = 'afgelast';
  moved.matches.push({ ...second, id: '999999', date: '2027-06-05', status: 'gepland' });
  programme = JSON.stringify(moved);
  const before = (await info(anne)).records.length;
  await anne.evaluate(js('await store.loadProgramme();'));
  now = await info(anne);
  assert.deepEqual([now.id, now.date, now.lineup, now.records.length], [recordId(third), newDate, bramOwn, before]);
  await open(anne);
  assert.equal(await anne.evaluate("document.querySelectorAll('.fixtures li').length"), real.matches.length + 1);
  assert.equal(await anne.evaluate(`document.querySelector('.fixtures [data-match="${recordId(second)}"] em').textContent`), 'afgelast');
  await anne.click(`.fixtures button[data-match="${recordId(second)}"]`);
  await sheetGone(anne);
  assert.ok(await anne.evaluate("document.querySelector('.strip.warn').textContent.includes('Afgelast')"));
  assert.deepEqual((await info(anne)).lineup, other.lineup, 'afgelast wist niets');
  step('verplaatst, afgelast en nieuw: zelfde registratie, niets gewist of gedubbeld');

  // ---------- Handmatig toevoegen ----------
  await open(anne);
  await anne.click('.sheet button', '+ Wedstrijd toevoegen');
  await anne.type('.sheet input:not([type=date])', opponent(next));
  await anne.type('.sheet input[type=date]', next.date);
  await anne.click('.sheet button', next.home.startsWith('V en V') ? 'Thuis' : 'Uit');
  await anne.click('.sheet button', 'Aanmaken');
  await sheetGone(anne);
  assert.equal((await info(anne)).id, recordId(next));
  assert.equal((await info(anne)).records.length, before, 'geen tweede registratie');
  await open(anne);
  await anne.click('.sheet button', '+ Wedstrijd toevoegen');
  await anne.type('.sheet input:not([type=date])', 'Oefenpot');
  await anne.click('.sheet button', 'Aanmaken');
  await sheetGone(anne);
  assert.equal((await info(anne)).opponent, 'Oefenpot');
  await open(anne);
  assert.equal(await anne.evaluate("document.querySelectorAll('.fixtures li').length"), real.matches.length + 2);
  await close(anne);
  step('handmatig toevoegen blijft mogelijk; een programmawedstrijd wordt niet gedubbeld');

  // ---------- Lopende wedstrijd gaat voor ----------
  await pick(bram, recordId(next));
  await synced(anne);
  await synced(bram);
  await bram.click('.wbtns button', 'Start wedstrijd');
  await synced(bram);
  await synced(anne);
  await anne.waitFor("!!document.querySelector('.clock.live')", 'lopende wedstrijd op de voorgrond');
  assert.equal((await info(anne)).id, recordId(next));
  await pick(anne, recordId(second));
  assert.equal((await info(anne)).id, recordId(second), 'daarna mag je zelf rondkijken');
  await anne.reload();
  await anne.waitFor("!!document.querySelector('.clock.live')", 'na openen weer de lopende wedstrijd');
  step('lopende wedstrijd heeft voorrang');

  // ---------- Offline ----------
  await synced(anne);
  await server.close();
  server = null;
  await anne.reload();
  await anne.waitFor("!!document.querySelector('.wbtns')", 'offline gestart', 20000);
  await open(anne);
  assert.equal(await anne.evaluate("document.querySelectorAll('.fixtures li').length"), real.matches.length + 2);
  const [n, ok] = await logos(anne);
  assert.ok(ok >= n - 2, `logo's offline: ${ok}/${n}`); // de oefenpot heeft geen logo
  await close(anne);
  step('offline: keuzelijst en logo\'s blijven beschikbaar');

  // ---------- Formaten ----------
  for (const [w, h] of [[360, 640], [375, 667], [1366, 650]]) {
    await anne.size(w, h);
    await sleep(200);
    for (const f of [real.matches.find((x) => /Scharnegoutum/.test(x.home)), real.matches.find((x) => /Marrum/.test(x.home))]) {
      await pick(anne, recordId(f));
      assert.ok(await anne.evaluate('document.documentElement.scrollHeight <= innerHeight + 1 && document.documentElement.scrollWidth <= innerWidth'), `past op ${w}x${h}`);
      assert.ok(await anne.evaluate("[...document.querySelectorAll('.wbar > *, .wtop > *')].every((el) => el.getBoundingClientRect().right <= document.querySelector('.widget').getBoundingClientRect().right - 2)"), `bovenkant binnen beeld op ${w}x${h}`);
      await anne.shot(`32-${w}x${h}-${f.id}`, false);
    }
    await open(anne);
    assert.ok(await anne.evaluate("(() => { const b = document.querySelector('.sheet'); return b.scrollWidth <= b.clientWidth + 1; })()"), 'lijst past in de breedte');
    await anne.shot(`33-lijst-${w}x${h}`, false);
    await close(anne);
  }
  step('lange clubnamen passen op kleine en lage schermen');
  console.log('\nAlle wedstrijdtests geslaagd.');
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await server?.close();
  await browser.close();
  process.exit(failed ? 1 : 0);
}
