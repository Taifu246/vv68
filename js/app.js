// App-schil: één widget, inloggen, synchronisatie en de lopende klok.
import * as store from './store.js';
import * as cloud from './cloud.js';
import { clockNow, clockLabel } from './engine.js';
import { h, field, toast } from './ui/dom.js';
import { renderWidget } from './ui/widget.js';
import { heartbeat } from './ui/match.js';
import { setLoginHandler } from './ui/settings.js';

const app = document.getElementById('app');
let main = null, waiting = false, lastMinute = null, wakeLock = null;

function shell() {
  main = h('main', { class: 'widget' });
  app.replaceChildren(main);
  main.addEventListener('focusout', () => setTimeout(() => waiting && render(), 50));
}

/** Niet hertekenen terwijl iemand typt. */
function render(force = false) {
  if (!main) return;
  const active = document.activeElement;
  if (!force && main.contains(active) && active.tagName === 'INPUT') { waiting = true; return; }
  waiting = false;
  const y = scrollY;
  const view = document.createDocumentFragment();
  const after = renderWidget(view, () => render());
  main.replaceChildren(view);
  scrollTo(0, y);
  after();
}

async function keepAwake(on) {
  try {
    if (on && !wakeLock && document.visibilityState === 'visible') {
      wakeLock = await navigator.wakeLock?.request('screen');
      wakeLock?.addEventListener('release', () => { wakeLock = null; });
    } else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* niet ondersteund of geweigerd */ }
}

/** Werkt alleen de weergave bij; de tijd zelf komt uit opgeslagen tijdstempels. */
function tick() {
  if (!store.get() || !main) return;
  const match = store.activeMatch();
  const running = match.status === 'live';
  keepAwake(running);
  store.setSyncInterval(running ? 4000 : 12000);
  // Wie beheert: de database kent het beheer alleen toe aan wie zelf registreert.
  if (document.visibilityState === 'visible' && match.status !== 'klaar') heartbeat(match);
  if (!running) return;
  const label = clockLabel(match, store.now());
  for (const el of document.querySelectorAll('[data-clock]')) el.textContent = label[el.dataset.clock];
  const t = clockNow(match, store.now());
  const key = `${match.id}:${t.minute}:${t.extra}`;
  if (lastMinute !== key) {
    lastMinute = key;
    if (!document.querySelector('.dragging, .popover')) render();
  }
}

async function connect(email, password) {
  await cloud.signIn(email, password);
  // Ander account dan voorheen: begin met een schone cache.
  if (store.me() && store.me().userId !== cloud.session().userId) return store.forgetCache();
  shell();
  render(true);
  await store.syncNow();
}

function loginScreen(message = '') {
  main = null;
  const team = !!cloud.TEAM_EMAIL;
  let email = cloud.session()?.email ?? '', password = '';
  const error = h('p', { class: 'error', role: 'alert' }, message);
  app.replaceChildren(h('form', { class: 'widget login', onsubmit: async (e) => {
    e.preventDefault();
    error.textContent = '';
    const submit = e.target.querySelector('[type=submit]');
    submit.disabled = true;
    try {
      await (team ? connect(cloud.TEAM_EMAIL, cloud.teamCode(password)) : connect(email, password));
    } catch (err) {
      error.textContent = err.offline ? 'Voor de eerste keer inloggen is internet nodig.' : team ? 'Deze teamlink werkt niet (meer).' : err.message;
      submit.disabled = false;
    }
  } },
    h('img', { src: 'icons/logo.png', alt: "V en V '68 Garyp" }),
    h('h1', {}, "V en V '68 2"),
    !team && field('E-mailadres', h('input', { type: 'email', required: true, autocomplete: 'username', value: email, oninput: (e) => { email = e.target.value; } })),
    field(team ? 'Teamlink of teamcode' : 'Wachtwoord', h('input', { type: 'password', required: true, autocomplete: 'current-password', oninput: (e) => { password = e.target.value; } })),
    h('button', { type: 'submit', class: 'btn primary' }, team ? 'Koppelen' : 'Inloggen'),
    error,
    h('p', {}, team ? 'Alleen voor coaches. Open de teamlink die je hebt gekregen, of plak hem hierboven.' : 'Alleen voor uitgenodigde coaches.')));
}

async function start() {
  await store.init();
  store.subscribe(() => render());
  setLoginHandler(() => loginScreen());
  // Een teamlink koppelt zonder iets te typen; de code verdwijnt daarna uit de adresbalk.
  const code = cloud.configured && cloud.TEAM_EMAIL && location.hash.startsWith('#team=') ? cloud.teamCode(location.hash) : '';
  addEventListener('hashchange', () => { if (location.hash.startsWith('#team=')) location.reload(); });
  if (code) {
    history.replaceState(null, '', location.pathname + location.search);
    try { await connect(cloud.TEAM_EMAIL, code); } catch (e) {
      loginScreen(e.offline ? 'Voor de eerste keer koppelen is internet nodig. Open de link daarna opnieuw.' : 'Deze teamlink werkt niet (meer).');
    }
  } else if (cloud.configured && !cloud.session()) loginScreen();
  else {
    shell();
    render(true);
    store.syncNow();
  }
  setInterval(tick, 500);
  addEventListener('online', () => { store.syncNow(); store.loadProgramme(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { store.syncNow(); store.loadProgramme({ maxAge: 3600e3 }); tick(); }
  });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => toast('Offline gebruik is niet beschikbaar in deze browser.'));
}

start().catch((e) => {
  console.error(e);
  app.textContent = 'De app kon niet starten: ' + e.message;
});
