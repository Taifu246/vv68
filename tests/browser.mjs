// End-to-end in Chrome, op telefoon- en desktopformaat:  npm run test:browser
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { serve } from '../tools/serve.mjs';
import { launch, sleep } from './chrome.mjs';
import { createDatabase, supabaseHandler } from './supabase-sim.mjs';

const browser = await launch();
// Lege instellingen: tests raken nooit de echte database.
const NONE = { '/js/config.js': "export const SUPABASE_URL = ''; export const SUPABASE_KEY = '';", '/data/wedstrijden.json': '{"team":"","matches":[],"logos":{}}' };
let server, failed = false;
const step = (name) => console.log('✔ ' + name);
const S = "(await import('./js/store.js'))";
const R = "(await import('./js/engine.js'))";
const js = (body) => `(async () => { const store = ${S}; const engine = ${R}; const m = store.activeMatch(); ${body} })()`;
const state = (page) => page.evaluate(js(`const r = engine.replay(m, { players: store.get().players, now: store.now() });
  return { status: m.status, field: r.field, bench: r.bench, score: r.score, events: m.events.length, minutes: Object.fromEntries(r.minutes), total: [...r.minutes.values()].reduce((a, b) => a + b, 0), issues: r.issues.map((i) => i.msg), phase: m.clock?.phase };`));
const sheetGone = (page) => page.waitFor("!document.querySelector('.sheet')", 'venster dicht');
const close = async (page) => { await page.click('.sheet header button'); await sheetGone(page); };
const gear = async (page, item) => { await page.click('[aria-label="Instellingen"]'); if (item) await page.click('.item', item); };
const menu = (page, label) => page.click('.popover button', label);
const openMenu = async (page, selector) => {
  await page.evaluate(`document.querySelector('${selector}').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
  await page.waitFor("!!document.querySelector('.popover')", 'contextmenu');
};
const setClock = async (page, minute) => {
  await page.click('.clock');
  await page.type('.sheet input[type=number]', String(minute));
  await page.click('.sheet button', 'Zet klok');
  await sheetGone(page);
};
/** Eruit en erin kiezen in het wisselpaneel. */
const pair = async (page, out = 0, inn = 0) => {
  await page.waitFor("!!document.querySelector('.sheet .twocol')", 'wisselvenster');
  await page.evaluate(`document.querySelectorAll('.twocol > div')[0].querySelectorAll('.pick')[${out}].id = 'eruit'`);
  await page.click('#eruit');
  await page.evaluate(`document.querySelectorAll('.twocol > div')[1].querySelectorAll('.pick')[${inn}].id = 'erin'`);
  await page.click('#erin');
};
/** Past alles in het scherm, zonder scrollen? */
const fits = async (page, where) => {
  const r = await page.evaluate(`(() => { const w = document.querySelector('.widget'); const bottom = document.querySelector('.wtl').getBoundingClientRect().bottom;
    return { x: document.documentElement.scrollWidth <= innerWidth, y: document.documentElement.scrollHeight <= innerHeight + 1, inner: w.scrollHeight <= w.clientHeight + 1, bottom: bottom <= innerHeight + 1 }; })()`);
  assert.deepEqual(r, { x: true, y: true, inner: true, bottom: true }, 'past niet: ' + where);
};

try {
  // ================= Zonder Supabase (alleen dit apparaat) =================
  server = await serve({ port: 0, override: NONE });
  const page = await browser.newPage(390, 844);
  await page.goto(server.url);
  await page.waitFor("document.querySelectorAll('.spot:not(.empty)').length === 11", '11 spelers');
  await page.evaluate("navigator.serviceWorker.ready.then(() => 1)");
  assert.equal(await page.evaluate("document.querySelectorAll('nav, .tabs').length"), 0, 'geen navigatiebalk');
  for (const [w, h] of [[390, 844], [375, 667], [430, 932], [360, 740]]) {
    await page.size(w, h);
    await sleep(150);
    await fits(page, `${w}x${h}`);
  }
  await page.size(390, 844);
  await page.shot('01-voor-de-wedstrijd', false);
  step('één scherm: veld, bank, knoppen en tijdlijn zonder scrollen (vier telefoonformaten)');

  // Ruilen door aantikken (met contextmenu), slepen, ongedaan maken, formaties.
  let before = (await state(page)).field;
  await page.click('.spot[data-slot="0"]');
  await page.shot('02-geselecteerd', false);
  await page.click('.spot[data-slot="1"]');
  assert.deepEqual((await state(page)).field.slice(0, 2), [before[1], before[0]]);
  await page.click('[aria-label="Ongedaan maken"]');
  assert.deepEqual((await state(page)).field, before);
  await page.click('[aria-label="Opnieuw"]');
  await page.drag('.spot[data-slot="0"]', '.spot[data-slot="1"]');
  assert.deepEqual((await state(page)).field, before);
  await page.drag('.benchchip[data-player="p12"]', '.spot[data-slot="0"]');
  assert.equal((await state(page)).field[0], 'p12');
  await page.click('[aria-label="Ongedaan maken"]');
  for (const name of ['4-3-3 verdedigend', '4-2-3-1', '4-4-2', '4-1-4-1', '3-5-2', '5-3-2', 'Vrije formatie', '4-3-3 aanvallend']) {
    await page.click('.formationpick');
    await page.click('.formation', name);
    const f = (await state(page)).field;
    assert.equal(new Set(f.filter(Boolean)).size, 11, name);
    assert.equal(f[10], 'p11', 'keeper blijft in het doel bij ' + name);
  }
  step('contextmenu, ruilen, slepen, ongedaan maken en alle formaties');

  // Aanwezigheid, aanvoerder, tegenstander, toverstaf.
  await openMenu(page, '.spot[data-slot="1"]');
  await menu(page, 'Meer');
  await menu(page, 'Aanvoerder');
  await page.click('.addchip');
  await page.click('.toggle', 'Dyann');
  await page.click('.toggle', 'Dyann');
  await close(page);
  await page.click('.team.opp');
  await page.click('.sheet button', 'Gegevens van deze wedstrijd');
  await page.type('.sheet input[placeholder="Naam tegenstander"]', 'Buitenpost');
  await close(page);
  await page.click('[aria-label="Slim opstellen en wisselschema"]');
  assert.equal(await page.evaluate("document.querySelector('.sheet details.options').open"), false, 'extra instellingen standaard dicht');
  await page.click('.sheet button', 'Maak opstelling');
  await page.click('.sheet button', 'Maak wisselschema');
  await page.waitFor("document.querySelectorAll('.plan li').length > 0", 'wisselschema');
  assert.equal((await state(page)).events, 0, 'gepland is niet geregistreerd');
  await page.shot('03-toverstaf', false);
  await close(page);
  const image = await page.evaluate(js(`const { lineupImage } = await import('./js/ui/image.js'); const b = await lineupImage(store.get(), m);
    return await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); });`));
  await writeFile(new URL('./output/04-whatsapp.png', import.meta.url), Buffer.from(image.split(',')[1], 'base64'));
  assert.ok(image.length > 50000);
  step('aanwezigheid, aanvoerder, tegenstander, toverstaf en afbeelding');

  // Live wedstrijd.
  await page.click('.wbtns button', 'Start wedstrijd');
  await page.waitFor("!!document.querySelector('.clock.live')", 'klok loopt');
  await setClock(page, 12);
  let t0 = Date.now();
  await page.click('.wbtns button', 'Doelpunt');
  await page.click('.pick', 'Lippe');
  await page.click('.pick', 'Harmen');
  await sheetGone(page);
  assert.deepEqual((await state(page)).score, { us: 1, them: 0 });
  assert.equal(await page.evaluate("document.querySelectorAll('.spot .m-goal').length"), 1, 'doelpunticoon');
  console.log(`  (doelpunt + assist: 3 tikken, ${Date.now() - t0} ms)`);
  await page.click('.wbtns button', 'Doelpunt');
  await page.click('.sheet button', 'Tegendoelpunt');
  await page.click('.sheet button', 'Tegendoelpunt opslaan');
  await setClock(page, 30);
  await page.click('.wbtns button', 'Wissel');
  await pair(page);
  await pair(page);
  await page.shot('05-wissel', false);
  await page.click('.sheet button', 'Bevestig 2 wissels');
  let s = await state(page);
  assert.equal(s.events, 4);
  assert.deepEqual(s.issues, []);
  await fits(page, 'live');
  await page.size(375, 667);
  await sleep(200);
  await fits(page, 'live met geplande wissel, lage telefoon');
  assert.ok(await page.evaluate("[...document.querySelectorAll('.strip .btn')].every((b) => b.offsetHeight <= 40)"), 'kleine knoppen in meldingen');
  await page.shot('06b-live-laag', false);
  await page.size(390, 844);
  await sleep(200);
  await page.shot('06-live', false);
  step('doelpunt, tegendoelpunt, meerdere wissels tegelijk');

  // Herladen tijdens de wedstrijd: klok en gebeurtenissen blijven.
  await sleep(1200);
  await page.reload();
  await page.waitFor("!!document.querySelector('.clock.live')", 'live na herladen');
  assert.match(await page.evaluate("document.querySelector('[data-clock=main]').textContent"), /^30:0/);
  assert.equal((await state(page)).events, 4);
  step('herladen tijdens de wedstrijd');

  // Offline: server uit, app herladen en doorwerken.
  const url = server.url, port = +new URL(url).port;
  await server.close();
  await page.reload();
  await page.waitFor("!!document.querySelector('.clock.live')", 'offline herladen');
  await setClock(page, 47);
  await page.click('.wbtns button', 'Rust');
  await page.click('.wbtns button', 'Wissel');
  await pair(page, 2, 0);
  await page.click('.sheet button', 'Bevestig wissel');
  await page.click('.wbtns button', 'Start 2e helft');
  s = await state(page);
  assert.equal(s.phase, 'h2');
  server = await serve({ port, override: NONE });
  step('offline herladen, rust, rustwissel en tweede helft');

  // Kaart, blessure, einde in blessuretijd.
  await setClock(page, 60);
  await openMenu(page, '.spot[data-slot="3"]');
  await menu(page, 'Meer');
  await menu(page, 'Gele kaart');
  await openMenu(page, '.spot[data-slot="4"]');
  await menu(page, 'Meer');
  await menu(page, 'Geblesseerd');
  await page.click('.pick', await page.evaluate("document.querySelectorAll('.twocol > div')[1].querySelector('.pick b').textContent"));
  await page.click('.sheet button', 'Bevestig wissel');
  await setClock(page, 93);
  assert.equal(await page.evaluate("document.querySelector('[data-clock=extra]').textContent.startsWith('+03')"), true);
  await page.click('.wbtns button', 'Einde wedstrijd');
  await page.click('.sheet button', 'Einde');
  s = await state(page);
  assert.equal(s.status, 'klaar');
  assert.equal(s.total, 990, 'precies 990 minuten');
  assert.deepEqual(s.issues, []);
  await fits(page, 'einde');
  await page.shot('07-uitslag', false);
  step('kaart, blessure, blessuretijd; totaal exact 990 minuten');

  // Achteraf wijzigen en verwijderen (tijdlijn en score).
  const sum = JSON.stringify(s.minutes);
  await page.click('.wtl');
  await page.evaluate("[...document.querySelectorAll('.timeline li')].find((l) => l.textContent.includes(\"30'\") && l.textContent.includes('erin')).id = 'sub'");
  await page.click('#sub button', 'Wijzig');
  await page.type('.sheet input[type=number]', '35');
  await page.click('.sheet button', 'Bewaren');
  s = await state(page);
  assert.notEqual(JSON.stringify(s.minutes), sum);
  assert.equal(s.total, 990);
  await page.click('.score');
  await page.evaluate("[...document.querySelectorAll('.timeline li')].find((l) => l.textContent.includes('assist')).id = 'goal'");
  await page.click('#goal [aria-label="Verwijderen"]');
  assert.deepEqual((await state(page)).score, { us: 0, them: 1 });
  await page.click('.toast button', 'Herstellen');
  assert.deepEqual((await state(page)).score, { us: 1, them: 1 });
  await close(page);
  step('achteraf wissel corrigeren en doelpunt verwijderen/herstellen');

  // Statistieken, speler, seizoen, back-up, wedstrijdhistorie.
  await page.click('[aria-label="Statistieken"]');
  assert.deepEqual(await page.evaluate("[...document.querySelectorAll('table.stats thead th')].map((t) => t.textContent.replace(/ [▲▼]/, ''))"), ['Speler', 'Wed.', 'Min.', 'Goals', 'Assists']);
  await page.shot('08-statistieken', false);
  await page.click('.stats tbody th button', 'Lippe');
  await page.waitFor("!!document.querySelector('.sheet .chart')", 'grafiek');
  await page.shot('09-speler', false);
  await close(page);
  const backup = await page.evaluate(js('return store.exportBackup();'));
  await gear(page);
  await page.shot('10-tandwiel', false);
  await page.click('.item', 'Wedstrijden');
  assert.equal(await page.evaluate("document.querySelectorAll('.history li').length"), 1);
  await close(page);
  await gear(page, 'Seizoen');
  await page.click('.sheet button', 'Start nieuw seizoen');
  await page.click('[aria-label="Statistieken"]');
  await page.waitFor("document.querySelector('.sheet-body').textContent.includes('0 wedstrijden') || !!document.querySelector('.sheet select')", 'nieuw seizoen');
  await close(page);
  assert.equal(await page.evaluate(js('return store.get().matches.length;')), 1, 'oude wedstrijd bewaard');
  await page.evaluate(js(`store.commit('leeg', (d) => { d.players[0].name = 'Kapot'; });`));
  await page.evaluate(js(`store.restore(store.parseBackup(${JSON.stringify(backup)})); await store.saved();`));
  await page.reload();
  assert.deepEqual(await page.evaluate(js('return [store.get().players[0].name, store.get().seasons.length, m.events.length > 5];')), ['Rimmer', 1, true]);
  await assert.rejects(page.evaluate(js(`store.parseBackup('{"app":"x"}');`)), /geen back-up/);
  step('statistieken, spelergrafiek, historie, nieuw seizoen, back-up maken en terugzetten');

  // Desktop: gecentreerde widget.
  for (const [w, h] of [[1366, 900], [1366, 768], [1366, 650], [1920, 1080], [1280, 720]]) {
    await page.size(w, h);
    await sleep(150);
    await fits(page, `desktop ${w}x${h}`);
    const box = await page.evaluate("JSON.parse(JSON.stringify(document.querySelector('.widget').getBoundingClientRect()))");
    assert.ok(box.width <= 520 && Math.abs(box.left + box.width / 2 - w / 2) < 2, 'gecentreerd');
  }
  await page.size(1366, 900);
  await page.shot('11-desktop', false);
  assert.deepEqual(page.errors, []);
  step('desktop: gecentreerde widget, zonder fouten in de console');
  await server.close();

  // ================= Met Supabase (nagebootst, echte database) =================
  const sim = await createDatabase();
  await sim.db.query("select public.invite_coach('anne@test.nl', 'Anne')");
  await sim.db.query("select public.invite_coach('bram@test.nl', 'Bram')");
  await sim.addUser('anne@test.nl');
  await sim.addUser('bram@test.nl');
  await sim.addUser('vreemd@test.nl');
  const api = supabaseHandler(sim);
  let online = true;
  const origin = { url: '' };
  let teamEmail = '';
  const config = () => `export const SUPABASE_URL = '${origin.url}'; export const SUPABASE_KEY = 'sb_publishable_test'; export const TEAM_EMAIL = '${teamEmail}';`;
  const override = { ...NONE, get '/js/config.js'() { return config(); } };
  const gate = (req, res, body) => (online ? api(req, res, body) : req.socket.destroy());
  server = await serve({ port: 0, override, api: gate });
  origin.url = server.url.replace(/\/$/, '');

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

  const stranger = await login('vreemd@test.nl');
  await stranger.waitFor("!!document.querySelector('.strip.warn')?.textContent.includes('Geen toegang')", 'geweigerd');
  step('niet-uitgenodigd account krijgt geen gegevens');

  const anne = await login('anne@test.nl');
  await synced(anne);
  await anne.evaluate(js(`store.commit('x', (d) => { d.matches[0].opponent = 'Surhuisterveen'; }); await store.syncNow();`));
  const bram = await login('bram@test.nl');
  await synced(bram);
  assert.equal(await bram.evaluate(js('return m.opponent;')), 'Surhuisterveen');
  assert.equal(await bram.evaluate(js('return store.get().players.length;')), 15);
  assert.equal(await bram.evaluate(js('return store.get().matches.length;')), 1, 'geen dubbele startwedstrijd');
  step('tweede coach ziet dezelfde gegevens');

  await anne.click('.wbtns button', 'Start wedstrijd');
  await synced(anne);
  await synced(bram);
  await bram.waitFor("!!document.querySelector('.strip.banner')?.textContent.includes('Anne beheert')", 'beheermelding', 30000);
  assert.equal(await bram.evaluate("document.querySelector('.wbtns .goal').disabled"), true);
  await bram.shot('12-meekijken', false);
  step('tweede coach ziet wie beheert en kan niet per ongeluk dubbel registreren');

  // Anne registreert offline; Bram neemt niets over. Daarna synchroniseren.
  online = false;
  await anne.click('.wbtns button', 'Doelpunt');
  await anne.click('.pick', 'Lippe');
  await anne.click('.sheet button', 'Geen assist');
  assert.deepEqual(await synced(anne), ['offline', 1]);
  await anne.reload();
  assert.equal((await state(anne)).score.us, 1);
  online = true;
  assert.deepEqual(await synced(anne), ['ok', 0]);
  await synced(anne);
  await synced(bram);
  assert.equal((await state(bram)).score.us, 1);
  assert.equal((await state(bram)).events, 1, 'geen dubbele registratie');
  step('offline registreren, herladen en later synchroniseren zonder dubbelen');

  // Gelijktijdige wijziging van hetzelfde veld: zichtbare keuze.
  online = false;
  await anne.evaluate(js(`store.commit('x', (d) => { d.matches[0].opponent = 'Van Anne'; });`));
  await bram.evaluate(js(`store.commit('x', (d) => { d.matches[0].opponent = 'Van Bram'; });`));
  online = true;
  await synced(anne);
  assert.equal((await synced(bram))[0], 'conflict');
  await bram.waitFor("!!document.querySelector('.strip button')", 'conflictbanner');
  await bram.click('.strip button', 'Bekijken');
  await bram.shot('13-botsing', false);
  await bram.click('.sheet button', 'Gebruik de mijne');
  await synced(bram);
  await synced(anne);
  assert.equal(await anne.evaluate(js('return m.opponent;')), 'Van Bram');
  step('botsende wijzigingen worden getoond en niet stil overschreven');

  await bram.click('.strip button', 'Overnemen');
  await bram.click('.sheet button', 'Overnemen');
  await bram.waitFor("document.querySelector('.wbtns .goal') && !document.querySelector('.wbtns .goal').disabled", 'overgenomen');
  await bram.click('.team.opp');
  await bram.click('.sheet button', 'Gegevens van deze wedstrijd');
  await bram.click('summary', 'Wie heeft wat aangepast');
  await bram.waitFor("document.querySelectorAll('.log li').length > 0", 'logboek');
  assert.ok(await bram.evaluate("document.querySelector('.log').textContent.includes('Anne')"));
  step('overnemen en logboek met namen');

  await bram.click('.sheet header button');
  await sheetGone(bram);
  await bram.click('.widget .spot[data-slot="0"]');
  await bram.click('.widget .benchchip[data-player="p12"]');
  await synced(bram);
  await synced(anne);
  const [a, b] = [await state(anne), await state(bram)];
  assert.equal(a.field[0], 'p12');
  assert.deepEqual([a.field, a.score, a.minutes, a.events], [b.field, b.score, b.minutes, b.events]);
  step('directe wissel met dezelfde minuten bij beide coaches');

  // Teamlink: openen is koppelen, zonder iets te typen.
  teamEmail = 'team@vv68.example.com';
  await sim.db.query("select public.invite_coach('team@vv68.example.com', 'Coach')");
  await sim.addUser(teamEmail, 'GeheimeTeamcode1234567');
  const linked = await browser.newPage(390, 844);
  await linked.goto(server.url);
  await linked.waitFor("document.body.textContent.includes('Teamlink of teamcode')", 'koppelscherm');
  await linked.type('input[type=password]', 'fout');
  await linked.click('button[type=submit]');
  await linked.waitFor("document.body.textContent.includes('werkt niet')", 'foute code geweigerd');
  await linked.type('input[type=password]', server.url + '#team=GeheimeTeamcode1234567');
  await linked.click('button[type=submit]');
  await linked.waitFor("!!document.querySelector('.wbtns')", 'geplakte link');
  const viaLink = await browser.newPage(390, 844);
  await viaLink.send('Page.navigate', { url: server.url + '#team=GeheimeTeamcode1234567' });
  await viaLink.waitFor("!!document.querySelector('.wbtns')", 'teamlink');
  assert.equal(await viaLink.evaluate('location.hash'), '', 'code weg uit de adresbalk');
  await synced(viaLink);
  assert.equal(await viaLink.evaluate(js('return store.me().name;')), 'Coach');
  step('teamlink koppelt zonder inloggen; een foute code niet');

  const real = [...anne.errors, ...bram.errors].filter((e) => !/Failed to load resource/.test(e));
  assert.deepEqual(real, []);
  console.log('\nAlle browsertests geslaagd.');
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await browser.close();
  await server?.close().catch(() => {});
  process.exit(failed ? 1 : 0);
}
