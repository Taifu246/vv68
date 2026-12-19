// Bediening in Chrome: tikken, lang indrukken, rechtsklikken, slepen en een volledige wedstrijd.
import assert from 'node:assert/strict';
import { serve } from '../tools/serve.mjs';
import { launch, sleep } from './chrome.mjs';

const browser = await launch();
// Lege instellingen: tests raken nooit de echte database.
const NONE = { '/js/config.js': "export const SUPABASE_URL = ''; export const SUPABASE_KEY = '';", '/data/wedstrijden.json': '{"team":"","matches":[],"logos":{}}' };
let server, failed = false;
const step = (name) => console.log('✔ ' + name);
const js = (body) => `(async () => { const store = await import('./js/store.js'); const engine = await import('./js/engine.js'); const stats = await import('./js/stats.js'); const m = store.activeMatch(); ${body} })()`;
const state = (p) => p.evaluate(js(`const r = engine.replay(m, { players: store.get().players, now: store.now() });
  return { status: m.status, formation: m.formation, lineup: m.lineup, leaders: m.leaders, opponent: m.opponent, field: r.field, score: r.score, events: m.events.map((e) => e.type),
    minutes: Object.fromEntries(r.minutes), total: [...r.minutes.values()].reduce((a, b) => a + b, 0), issues: r.issues.map((i) => i.msg) };`));

const spot = (i) => `.widget .spot[data-slot="${i}"]`;
const chip = (id) => `.widget .benchchip[data-player="${id}"]`;
const center = (p, sel) => p.evaluate(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const count = (p, sel) => p.evaluate(`document.querySelectorAll('${sel}').length`);
const menuItems = (p) => p.evaluate("[...document.querySelectorAll('.popover button')].map((b) => b.textContent)");
const mouse = (p, type, at, button = 'left', extra = {}) => p.send('Input.dispatchMouseEvent', { type, ...at, button, clickCount: 1, ...extra });
const touch = (p, type, at) => p.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });
const hold = async (p, sel, ms = 650) => {
  const at = await center(p, sel);
  await mouse(p, 'mousePressed', at);
  await sleep(ms);
  await mouse(p, 'mouseReleased', at);
  await sleep(80);
};
const rightClick = async (p, sel) => {
  const at = await center(p, sel);
  await mouse(p, 'mousePressed', at, 'right');
  await mouse(p, 'mouseReleased', at, 'right');
  await sleep(80);
};
const outside = async (p) => { const at = { x: 3, y: 3 }; await mouse(p, 'mousePressed', at); await mouse(p, 'mouseReleased', at); await sleep(80); };
const menu = async (p, sel, ...labels) => { await rightClick(p, sel); for (const l of labels) await p.click('.popover button', l); };
const sheetGone = (p) => p.waitFor("!document.querySelector('.sheet')", 'venster dicht');
const close = async (p) => { await p.click('.sheet header button'); await sheetGone(p); };
const setClock = async (p, minute) => {
  await p.click('.clock');
  await p.type('.sheet input[type=number]', String(minute));
  await p.click('.sheet button', 'Zet klok');
  await sheetGone(p);
};
const tapPair = async (p, a, b) => { await p.click(a); await p.click(b); };
const menuInScreen = (p) => p.evaluate("(() => { const r = document.querySelector('.popover').getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()");

/** Overlappen tekens, naamborden of minuten van verschillende spelers elkaar? */
const overlaps = (p) => p.evaluate(`(() => {
  const parts = [...document.querySelectorAll('.widget .spot')].flatMap((s) => [...s.querySelectorAll('.shirt, .plate, .sub, .mk, .armband')].map((el) => ({ s: s.dataset.slot, c: el.getAttribute('class'), r: el.getBoundingClientRect() })));
  const out = [];
  for (const a of parts) for (const b of parts) {
    if (a.s >= b.s) continue;
    const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
    if (x > 3 && y > 3) out.push(a.s + ':' + a.c + ' x ' + b.s + ':' + b.c);
  }
  return out;
})()`);

try {
  server = await serve({ port: 0, override: NONE });
  const page = await browser.newPage(390, 844);
  await page.goto(server.url);
  await page.waitFor("document.querySelectorAll('.spot:not(.empty)').length === 11", '11 spelers');
  await page.evaluate("navigator.serviceWorker.ready.then(() => 1)");
  const start = (await state(page)).field;

  // ---------- Direct wisselen door te tikken ----------
  await page.click(spot(0));
  assert.equal(await count(page, '.popover'), 0, 'tikken opent geen menu');
  assert.equal(await count(page, '.benchchip.ready'), 4, 'bank licht op');
  assert.equal(await count(page, '.benchchip.advised'), 1, 'precies één advies');
  await page.shot('20-geselecteerd', false);
  await page.click(chip('p12'));
  assert.equal((await state(page)).field[0], 'p12');
  assert.equal(await count(page, '.ready, .selected, .advised'), 0, 'selectie weg na de wissel');
  await page.click('[aria-label="Ongedaan maken"]');
  assert.deepEqual((await state(page)).field, start);
  await page.click(chip('p13'));
  assert.equal(await count(page, '.spot.ready'), 11, 'veld licht op bij een reservespeler');
  await page.click(spot(1));
  assert.equal((await state(page)).field[1], 'p13');
  await page.click('[aria-label="Ongedaan maken"]');
  await tapPair(page, spot(0), spot(2));
  assert.deepEqual([(await state(page)).field[0], (await state(page)).field[2]], [start[2], start[0]]);
  assert.ok((await page.evaluate('document.getAnimations().length')) >= 2, 'beide spelers schuiven naar hun nieuwe plek');
  await page.click('[aria-label="Ongedaan maken"]');
  await tapPair(page, spot(0), spot(0));
  assert.equal(await count(page, '.selected'), 0, 'nog eens tikken deselecteert');
  await page.click(spot(0));
  await outside(page);
  await page.evaluate("document.querySelector('.widget .pitch').click()");
  assert.equal(await count(page, '.selected'), 0, 'tik op het gras deselecteert');
  step('tikken: beide volgorden, veld met veld, deselecteren en ongedaan maken');

  // ---------- Menu: lang indrukken, rechtsklikken, nooit per ongeluk ----------
  await hold(page, spot(0));
  let items = await menuItems(page);
  assert.deepEqual(items, ['Wisselen', 'Positie wijzigen', 'Speler verwijderen', 'Spelersstatistieken', 'Meer'], 'voor de wedstrijd geen doelpunt of assist');
  assert.equal(await count(page, '.popover button .icon'), items.length, 'elk item een SVG-icoon');
  assert.equal(await count(page, '.selected'), 0, 'loslaten na lang indrukken is geen tik');
  await page.shot('21-menu', false);
  await outside(page);
  assert.equal(await count(page, '.popover'), 0, 'tik ernaast sluit het menu');
  for (const sel of [spot(2), spot(9), spot(10), chip('p12'), chip('p15')]) {
    await rightClick(page, sel);
    assert.equal(await count(page, '.popover'), 1, sel);
    assert.ok(await menuInScreen(page), 'menu binnen beeld: ' + sel);
    await page.click('.popover button', 'Meer');
    assert.ok(await menuInScreen(page), 'submenu binnen beeld: ' + sel);
    await outside(page);
  }
  await page.size(375, 667);
  await rightClick(page, spot(10));
  assert.ok(await menuInScreen(page), 'menu binnen beeld op een kleine telefoon');
  await outside(page);
  await page.size(390, 844);
  await sleep(150);

  // Bewegen is slepen (geen menu), stilhouden is het menu (geen slepen).
  const a = await center(page, spot(0)), b = await center(page, spot(1));
  await mouse(page, 'mousePressed', a);
  await mouse(page, 'mouseMoved', { x: a.x + 30, y: a.y }, 'left', { buttons: 1 });
  await sleep(700);
  assert.equal(await count(page, '.popover'), 0, 'traag slepen opent geen menu');
  await mouse(page, 'mouseMoved', b, 'left', { buttons: 1 });
  await mouse(page, 'mouseReleased', b);
  await sleep(120);
  assert.equal((await state(page)).field[1], start[0], 'traag slepen verplaatst wel');
  await page.click('[aria-label="Ongedaan maken"]');
  await sleep(300);
  await mouse(page, 'mousePressed', a);
  await sleep(650);
  await mouse(page, 'mouseMoved', b, 'left', { buttons: 1 });
  await mouse(page, 'mouseReleased', b);
  await sleep(120);
  assert.deepEqual((await state(page)).field, start, 'na het menu wordt niet meer gesleept');
  await outside(page);
  step('menu bij lang indrukken en rechtsklikken, binnen beeld, gescheiden van tikken en slepen');

  // ---------- Hetzelfde met een vinger ----------
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  let at = await center(page, spot(3));
  await touch(page, 'touchStart', at);
  await sleep(900);
  await touch(page, 'touchEnd');
  await sleep(150);
  assert.equal(await count(page, '.popover'), 1, 'lang indrukken met de vinger');
  assert.equal(await count(page, '.selected'), 0);
  await touch(page, 'touchStart', { x: 3, y: 3 });
  await touch(page, 'touchEnd');
  await sleep(150);
  assert.equal(await count(page, '.popover'), 0);
  await touch(page, 'touchStart', at);
  await touch(page, 'touchEnd');
  await sleep(150);
  assert.equal(await count(page, '.spot.selected'), 1, 'tikken met de vinger selecteert');
  at = await center(page, chip('p12'));
  await touch(page, 'touchStart', at);
  await touch(page, 'touchEnd');
  await sleep(350);
  assert.equal((await state(page)).field[3], 'p12', 'tweede tik wisselt');
  const from = await center(page, spot(3)), to = await center(page, chip(start[3]));
  await touch(page, 'touchStart', from);
  await touch(page, 'touchMove', { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
  await touch(page, 'touchMove', to);
  await touch(page, 'touchEnd');
  await sleep(350);
  assert.equal((await state(page)).field[3], start[3], 'slepen van veld naar bank met de vinger');
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  step('aanraken: tikken, lang indrukken en slepen tussen veld en bank');

  // ---------- Volledige wedstrijd ----------
  await page.click('.team.opp');
  await page.click('.sheet button', 'Gegevens van deze wedstrijd');
  await page.type('.sheet input[placeholder="Naam tegenstander"]', 'Buitenpost');
  await close(page);
  await page.click('.wleader button', 'naam invullen');
  await page.type('.sheet input', 'Klaas');
  await page.click('.sheet button', 'Bewaren');
  await page.click('.formationpick');
  await page.click('.formation', '4-4-2');
  const kickoff = (await state(page)).field;
  const slotOf = async (id) => (await state(page)).field.indexOf(id);
  const at_ = async (id) => spot(await slotOf(id));

  await page.click('.wbtns button', 'Start wedstrijd');
  await page.waitFor("!!document.querySelector('.clock.live')", 'klok loopt');
  await setClock(page, 10);
  await menu(page, await at_('p2'), 'Doelpunt');
  await page.click('.pick', 'Harmen');
  await sheetGone(page);
  assert.equal(await count(page, '.widget .spot .m-goal'), 1);
  assert.equal(await count(page, '.widget .spot .m-assist'), 1);
  assert.equal(await count(page, '.widget .spot .m-cards'), 0, 'geen lege tekens');

  await setClock(page, 20);
  await tapPair(page, await at_('p1'), chip('p12'));
  await setClock(page, 35);
  await tapPair(page, chip('p1'), await at_('p12'));
  await setClock(page, 40);
  const before = await state(page);
  await page.click(await at_('p2'));
  await page.click(await at_('p3'));
  const swapped = await state(page);
  assert.equal(swapped.field.indexOf('p2'), before.field.indexOf('p3'), 'positiewissel door twee tikken');
  await setClock(page, 42);
  await page.drag(await at_('p4'), chip('p13'));
  await setClock(page, 44);
  await page.drag(chip('p14'), await at_('p6'));
  await setClock(page, 46);
  await page.click('.wbtns button', 'Rust');
  await tapPair(page, await at_('p8'), chip('p15'));
  await page.click('.wbtns button', 'Start 2e helft');

  // Offline verder: server weg, herladen, registreren, weer herladen.
  const url = server.url, port = +new URL(url).port;
  await server.close();
  await page.reload();
  await page.waitFor("!!document.querySelector('.clock.live')", 'offline herladen');
  await setClock(page, 60);
  await menu(page, await at_('p5'), 'Meer', 'Gele kaart');
  assert.equal(await count(page, '.widget .spot .card-y'), 1);
  await setClock(page, 70);
  await menu(page, await at_('p5'), 'Assist');
  await page.click('.pick', 'Lippe');
  await sheetGone(page);
  await page.evaluate(js('await store.saved();'));
  await page.reload();
  await page.waitFor("!!document.querySelector('.clock.live')", 'offline bewaard');
  assert.deepEqual((await state(page)).score, { us: 2, them: 0 });
  server = await serve({ port, override: NONE });
  step('offline: wisselen, kaart en assist blijven bewaard na herladen');

  await setClock(page, 75);
  await tapPair(page, await at_('p13'), chip('p4'));
  assert.ok((await state(page)).field.includes('p4'));
  await page.click('[aria-label="Ongedaan maken"]');
  assert.ok((await state(page)).field.includes('p13'), 'wissel ongedaan gemaakt');
  await page.click('[aria-label="Opnieuw"]');
  assert.ok((await state(page)).field.includes('p4'), 'wissel opnieuw uitgevoerd');
  await page.click('.wbtns button', 'Doelpunt');
  await page.click('.sheet button', 'Tegendoelpunt');
  await page.click('.sheet button', 'Tegendoelpunt opslaan');

  // Met een selectie: bank licht op met een advies, het veld toont alle tekens zonder overlap.
  await page.click(await at_('p11'));
  assert.equal(await count(page, '.benchchip.advised'), 0, 'geen veldspeler aanraden voor het doel');
  await page.click(await at_('p11'));
  await page.click(await at_('p7'));
  assert.equal(await count(page, '.benchchip.advised'), 1);
  await page.shot('22-live-advies', false);
  await page.click(await at_('p7'));
  for (const [w, h] of [[390, 844], [375, 667]]) {
    await page.size(w, h);
    await sleep(200);
    assert.deepEqual(await overlaps(page), [], `overlap op ${w}x${h}`);
  }
  await page.shot('23-live-klein', false);
  await page.size(390, 844);

  await setClock(page, 90);
  await page.click('.wbtns button', 'Einde wedstrijd');
  await page.click('.sheet button', 'Einde');

  // Correctie achteraf: de eerste wissel was in de 25e minuut.
  await page.click('.wtl');
  await page.evaluate("[...document.querySelectorAll('.timeline li')].find((l) => l.textContent.includes(\"20'\")).id = 'fout'");
  await page.click('#fout button', 'Wijzig');
  await page.type('.sheet input[type=number]', '25');
  await page.click('.sheet button', 'Bewaren');
  await sheetGone(page);

  const expected = { p1: 80, p2: 90, p3: 90, p4: 57, p5: 90, p6: 44, p7: 90, p8: 45, p9: 90, p10: 90, p11: 90, p12: 10, p13: 33, p14: 46, p15: 45 };
  const end = await state(page);
  assert.deepEqual(end.issues, []);
  assert.equal(end.status, 'klaar');
  assert.deepEqual(end.score, { us: 2, them: 1 });
  assert.deepEqual(end.minutes, expected);
  assert.equal(end.total, 990);
  const table = await page.evaluate(js(`const d = store.get(); return Object.fromEntries([...stats.playerStats(d, stats.finishedMatches(d, d.seasonId)).values()].map((r) => [r.id, [r.matches, r.minutes, r.goals, r.assists, r.yellow]]));`));
  for (const [id, min] of Object.entries(expected)) {
    assert.deepEqual(table[id], [1, min, id === 'p2' ? 2 : 0, id === 'p4' || id === 'p5' ? 1 : 0, id === 'p5' ? 1 : 0], 'statistieken van ' + id);
  }
  await page.shot('24-einde', false);
  await page.click(spot(0));
  assert.ok((await menuItems(page)).includes('Doelpunt'), 'na afloop opent tikken het menu');
  assert.ok(!(await menuItems(page)).includes('Wisselen'));
  await outside(page);
  step('volledige wedstrijd: doorwisselen, posities, rust, correctie; minuten en statistieken kloppen exact');

  // ---------- Onthouden ----------
  await page.click('.wbtns button', 'Nieuwe wedstrijd');
  assert.equal(await page.evaluate("document.querySelector('.suggest').textContent"), 'Buitenpost');
  await page.type('.sheet input', 'bui');
  await page.click('.suggest button', 'Buitenpost');
  await page.click('.sheet button', 'Aanmaken');
  const next = await state(page);
  assert.equal(next.status, 'gepland');
  assert.equal(next.opponent, 'Buitenpost');
  assert.equal(next.formation, '442');
  assert.deepEqual(next.lineup, kickoff, 'vorige basisopstelling als uitgangspunt');
  assert.deepEqual(next.leaders, ['Klaas']);
  await page.click('.wleader button', 'Klaas');
  await page.type('.sheet input', '');
  await page.click('.suggest button', 'Klaas');
  await sheetGone(page);
  step('tegenstander, leider, formatie en basisopstelling worden onthouden, met suggesties');

  // ---------- Schermformaten en formaties ----------
  for (const [w, h] of [[375, 667], [390, 844], [430, 932], [1366, 768], [1366, 650], [1920, 1080]]) {
    await page.size(w, h);
    await sleep(200);
    const r = await page.evaluate("(() => { const w = document.querySelector('.widget'); return { inner: w.scrollHeight <= w.clientHeight + 1, page: document.documentElement.scrollHeight <= innerHeight + 1, x: document.documentElement.scrollWidth <= innerWidth, bottom: document.querySelector('.wtl').getBoundingClientRect().bottom <= innerHeight + 1 }; })()");
    assert.deepEqual(r, { inner: true, page: true, x: true, bottom: true }, `past niet op ${w}x${h}`);
    for (const f of ['433a', '433v', '433', '4231', '442', '4141', '352', '532']) {
      await page.evaluate(js(`const l = await import('./js/ui/lineup.js'); l.changeFormation('${f}');`));
      await sleep(300);
      assert.deepEqual(await overlaps(page), [], `overlap bij ${f} op ${w}x${h}`);
    }
    await page.shot(`25-${w}x${h}`, false);
  }
  step('alle formaties zonder overlap en alles zonder scrollen op zes schermformaten');

  assert.deepEqual(page.errors.filter((e) => !/Failed to load resource/.test(e)), []);
  console.log('\nAlle bedieningstests geslaagd.');
} catch (e) {
  failed = true;
  console.error(e);
} finally {
  await browser.close();
  await server?.close().catch(() => {});
  process.exit(failed ? 1 : 0);
}
