// Minimale Chrome-besturing via het DevTools-protocol (geen pakketten nodig).
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CANDIDATES = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'];
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

export async function launch() {
  const profile = await mkdtemp(join(tmpdir(), 'vv68-chrome-'));
  const child = spawn(CANDIDATES.find((c) => c && existsSync(c)), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
  let lines;
  for (let i = 0; i < 300 && !lines?.[1]; i++) {
    await sleep(100);
    lines = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then((t) => t.split('\n')).catch(() => null);
  }
  const ws = new WebSocket(`ws://127.0.0.1:${lines[0]}${lines[1]}`);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  let id = 0;
  const waiting = new Map();
  const pages = new Map();
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id) {
      const w = waiting.get(msg.id);
      waiting.delete(msg.id);
      msg.error ? w.fail(new Error(msg.error.message)) : w.ok(msg.result);
    } else pages.get(msg.sessionId)?.event(msg);
  };
  const send = (method, params = {}, sessionId) => new Promise((ok, fail) => {
    waiting.set(++id, { ok, fail });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

  /** Elke pagina krijgt een eigen profiel (aparte opslag), zoals een aparte telefoon. */
  async function newPage(width = 390, height = 844) {
    const { browserContextId } = await send('Target.createBrowserContext');
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const errors = [];
    const s = (method, params) => send(method, params, sessionId);
    pages.set(sessionId, { event: (m) => {
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.description || a.value).join(' '));
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && m.params.entry.source !== 'network') errors.push(m.params.entry.text);
    } });
    await s('Runtime.enable');
    await s('Page.enable');
    await s('Log.enable');
    const size = (w, h) => s('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: w < 700 ? 2 : 1, mobile: w < 700 });
    await size(width, height);
    await s('Page.bringToFront');

    const evaluate = async (expression) => {
      const r = await s('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const waitFor = async (expression, what = expression, ms = 8000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await evaluate(expression).catch(() => false)) return;
        await sleep(80);
      }
      throw new Error('Niet gevonden: ' + what + (errors.length ? '\n' + errors.join('\n') : ''));
    };
    /** Zoek een zichtbaar element op selector en (deel van) tekst, en klik met de muis. */
    const find = (selector, text) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.offsetParent !== null || e.getClientRects().length
      ? ${text ? `e.textContent.includes(${JSON.stringify(text)})` : 'true'} : false)`;
    const settled = () => waitFor("!document.getAnimations().some((a) => a.playState === 'running')", 'animaties klaar');
    const click = async (selector, text) => {
      await settled();
      await waitFor(`!!(${find(selector, text)}) && !(${find(selector, text)}).disabled`, `${selector} "${text ?? ''}"`);
      const p = await evaluate(`(() => { const e = ${find(selector, text)}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect();
        const x = r.x + r.width / 2, y = r.y + r.height / 2; const hit = document.elementFromPoint(x, y);
        return { x, y, covered: !(e === hit || e.contains(hit)) && (hit?.textContent || hit?.className) }; })()`);
      if (p.covered !== false) throw new Error(`${selector} "${text}" is bedekt door: ${p.covered}`);
      await s('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      await s('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 });
      await sleep(60);
    };
    const drag = async (from, to) => {
      await settled();
      const at = (sel) => evaluate(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await evaluate(`(() => { const m = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.y + r.height / 2 + scrollY; }; scrollTo(0, (m(${JSON.stringify(from)}) + m(${JSON.stringify(to)}) - innerHeight) / 2); })()`);
      const a = await at(from), b = await at(to);
      await s('Input.dispatchMouseEvent', { type: 'mousePressed', ...a, button: 'left', clickCount: 1 });
      await s('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, button: 'left', buttons: 1 });
      await s('Input.dispatchMouseEvent', { type: 'mouseMoved', ...b, button: 'left', buttons: 1 });
      await s('Input.dispatchMouseEvent', { type: 'mouseReleased', ...b, button: 'left', clickCount: 1 });
      await sleep(80);
    };
    const type = async (selector, value) => {
      await waitFor(`!!document.querySelector(${JSON.stringify(selector)})`);
      await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.focus(); e.value = ${JSON.stringify(value)};
        e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); e.blur(); })()`);
    };
    const goto = async (url) => { await s('Page.navigate', { url }); await waitFor(`location.href.startsWith(${JSON.stringify(url)}) && document.readyState === 'complete' && !document.querySelector('.loading')`); };
    const reload = async () => { await evaluate('window.__oud = 1'); await s('Page.reload'); await waitFor(`!window.__oud && document.readyState === 'complete' && !document.querySelector('.loading')`, 'herladen'); };
    const shot = async (name, full = true) => {
      await mkdir(new URL('./output/', import.meta.url), { recursive: true });
      await evaluate("document.querySelector('.toast')?.remove(); document.fonts.ready.then(() => 1)");
      const { data } = await s('Page.captureScreenshot', { format: 'png', captureBeyondViewport: full && !(await evaluate("!!document.querySelector('.sheet')")) });
      await writeFile(new URL(`./output/${name}.png`, import.meta.url), Buffer.from(data, 'base64'));
    };
    return { evaluate, waitFor, click, drag, type, goto, reload, shot, size, errors, send: s };
  }

  return {
    newPage,
    async close() {
      await send('Browser.close').catch(() => {});
      await sleep(500);
      child.kill();
      await rm(profile, { recursive: true, force: true }).catch(() => {});
    },
  };
}
