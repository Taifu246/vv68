// Haalt het programma van V en V '68 2 op bij venv68.nl en schrijft data/wedstrijden.json
// plus ontbrekende clublogo's.   npm run wedstrijden
//
// Zelfstandig: de app leest alleen het bestand dat dit script schrijft.
//
// robots.txt van venv68.nl sluit o.a. *.aspx, *.ashx, *.png en *.jpg uit; die worden daar niet
// opgevraagd. Bij elke fout blijft het oude bestand staan.
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { clubOf, clubKey } from '../js/clubs.js';

const BASE = 'https://www.venv68.nl';
export const PROGRAMME = '/256/uitslagen--programma/';
export const CANCELLATIONS = '/445/afgelastingen/';
export const TEAM = "V en V'68 2";
const AGENT = 'fixtures-fetcher/1.0';
const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const TYPES = { co: 'competitie', be: 'beker', vr: 'vriendschappelijk' };

export const seasonOf = (date) => (date.getMonth() >= 6 ? date.getFullYear() : date.getFullYear() - 1);
const pad = (n) => String(n).padStart(2, '0');

// ---------- Lezen van de pagina's ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ndash: '–', euml: 'ë', eacute: 'é' };
const decode = (text) => text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e) => (e[0] === '#'
  ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1))
  : ENTITIES[e.toLowerCase()] ?? all));
const textOf = (html) => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** Alle tabellen als rijen van celteksten met de eerste link; kopregels overgeslagen. */
function tables(page) {
  return [...page.matchAll(/<table\b([^>]*)>([\s\S]*?)<\/table>/gi)].map(([, attrs, body]) => ({
    id: /\bid="([^"]*)"/i.exec(attrs)?.[1] ?? '',
    rows: [...body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].filter(([, row]) => !/<th\b/i.test(row)).map(([, row]) => ({
      cells: [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(([, cell]) => textOf(cell)),
      link: /<a\b[^>]*href="([^"]+)"/i.exec(row)?.[1] ?? '',
    })),
  }));
}

function dayMonth(text) {
  const found = /^(\d{1,2}) (\w{3})\w*$/.exec(String(text).trim().toLowerCase());
  const month = found ? MONTHS.indexOf(found[2]) + 1 : 0;
  return month ? { day: +found[1], month } : null;
}

/** Programma van één seizoen. Weigert een pagina van een ander seizoen. */
export function parseProgramme(page, season) {
  const selected = /<option selected="selected" value="\d+">\s*(\d{4})\/\d{4}/.exec(page);
  if (!selected || +selected[1] !== season) throw new Error(`De pagina toont niet het seizoen ${season}/${season + 1}.`);
  const table = tables(page).find((t) => t.id === 'ProgrammaTabel');
  if (!table) throw new Error('Geen programmatabel gevonden; de site lijkt veranderd.');
  const matches = [];
  for (const { cells, link } of table.rows) {
    const id = /\/402\/(\d+)\//.exec(link)?.[1];
    const d = dayMonth(cells[0]);
    if (cells.length < 6 || !id || !d) continue;
    const kind = cells[4].toLowerCase();
    const score = /^\s*(\d+)\s*-\s*(\d+)/.exec(cells[5]);
    matches.push({
      ...(score && { score: [+score[1], +score[2]] }), // thuis, uit
      id, date: `${d.month >= 7 ? season : season + 1}-${pad(d.month)}-${pad(d.day)}`,
      time: cells[1].replace('.', ':') || null, home: cells[2], away: cells[3],
      kind: TYPES[kind] ?? (kind || 'onbekend'), status: 'gepland',
    });
  }
  return matches;
}

/** Afgelaste wedstrijden. De datum heeft geen jaar: kies het dichtstbijzijnde. */
export function parseCancellations(page, today) {
  const list = tables(page);
  if (!list.length) throw new Error('Geen afgelastingentabel gevonden.');
  return list.flatMap((t) => t.rows).flatMap(({ cells }) => {
    const d = cells.length >= 4 && dayMonth(cells[0]);
    if (!d || !/afgel/i.test(cells[2])) return [];
    const [best] = [-1, 0, 1].map((n) => new Date(today.getFullYear() + n, d.month - 1, d.day))
      .sort((a, b) => Math.abs(a - today) - Math.abs(b - today));
    return [{ date: `${best.getFullYear()}-${pad(d.month)}-${pad(d.day)}`, teams: cells[1].split(' - ').map((x) => x.trim()) }];
  });
}

/**
 * Voeg het nieuwe programma samen met het vorige. Het wedstrijdnummer is de sleutel, dus een
 * andere datum is een verplaatsing. Wat verdwijnt blijft staan als 'vervallen'.
 */
export function mergeProgramme(previous, found, cancelled, todayIso) {
  const before = new Map((previous ?? []).map((m) => [m.id, m]));
  const merged = found.map((m) => {
    const old = before.get(m.id);
    before.delete(m.id);
    const listed = cancelled.some((c) => c.date === m.date && c.teams.includes(TEAM) && (c.teams.includes(m.home) && c.teams.includes(m.away)));
    // Een afgelasting blijft gelden tot de wedstrijd een nieuwe datum krijgt.
    const off = listed || (old?.status === 'afgelast' && old.date === m.date);
    // Een eenmaal bekende uitslag blijft staan als de site hem even niet toont.
    const score = m.score ?? (old?.date === m.date ? old.score : undefined);
    return { ...m, ...(score && { score }), status: off && !score ? 'afgelast' : 'gepland' };
  });
  for (const old of before.values()) merged.push({ ...old, status: old.date >= todayIso && old.status === 'gepland' ? 'vervallen' : old.status });
  return merged.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

// ---------- Logo's ----------
const GIDS = (name) => `https://vierdehelft.nl/images/logos/400/${name}.png`;
const VA = (name) => `https://cache.voetbalassist.nl/ImageResizer/Data/${name}/Layout/Images/Favicon/full/favicon.png?w=180&h=180`;
const WP = (site, path) => `https://${site}/wp-content/uploads/${path}`;
const ARCHIEF = (path) => WP('www.voetbalarchieven.nl', path);

const LIBRARY = {
  venv: 'https://website.storage/Data/VenV68/Layout/Images/Logo/full/default5_logo.png',
  anjum: 'https://primary.jwwb.nl/public/g/w/x/temp-rumwtcmaaiaamxjlrgmy/touch-icon-ipad-retina.png',
  bequick: ARCHIEF('2023/03/be-quick-dokkum.png'),
  blauwwit: 'https://www.blauwwit34.nl/wp-content/themes/cinnamon/build/images/icons/logo.svg',
  blueboys: VA('Blueboys'),
  broeksterboys: WP('www.broeksterboys.nl', '2025/08/Logo-BB-zonder-achtergrond.png'),
  buitenpost: WP('vvbuitenpost.nl', '2016/06/cropped-VVBuitenpost-270x270.png'),
  burgum: 'https://www.fcburgum.nl/beheer/assets/archief/clublogo/fcburgum-logo.png',
  drachtsterboys: 'https://drachtsterboys.nl/assets/images/logo.svg',
  drogeham: WP('vvdrogeham.nl', '2026/05/Logo-voetbalvereniging-Drogeham.png'),
  eastermar: GIDS('eastermar'), surhusterfean: VA('Surhusterfean'), fvc: VA('FVC'), grootegast: VA('Grootegast'),
  foarut: GIDS('foarut'), gavc: GIDS('gavc'), hardegarijp: GIDS('hardegarijp'), harkemaseboys: GIDS('harkemase-boys'),
  irnsum: VA('Irnsum'), kollum: WP('vvkollum.nl', '2022/08/logo-vv-kollum.svg'), frisia: VA('Frisia'),
  leeuwarderzwaluwen: WP('leeuwarderzwaluwen.nl', '2025/01/cropped-Logo-Zwaluwen.png'),
  leovardia: VA('Leovardia'), lions: GIDS('lions-66'), noordbergum: ARCHIEF('2023/09/noordbergum.jpg'),
  onb: VA('ONB'), ont: VA('ONT'), oostergo: GIDS('oostergo'), rijperkerk: VA('Rijperkerk'),
  rottevalle: WP('www.vvrottevalle.nl', '2024/06/cropped-image-24.png'), joure: GIDS('sc-joure'),
  veenwouden: VA('ScVeenwouden'), marrum: 'https://vvmarrum.nl/images/Logo-Marrum.png',
  scharnegoutum: VA('Scharnegoutum'), vcr: VA('VCR'),
};
export const DARK_TILE = ['ont']; // lichtgeel logo: op een donker vlak leesbaar

/** Bekende bron, anders de openbare clubgids op naam (voor clubs uit latere seizoenen). */
export const logoSource = (team) => LIBRARY[clubKey(team)]
  ?? GIDS(clubOf(team).normalize('NFKD').replace(/[^\x00-\x7f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));

/** Alleen echte afbeeldingen; SVG zonder script of verwijzingen naar buiten. */
export function imageKind(bytes) {
  const b = Buffer.from(bytes);
  if (b.length > 3_000_000) return null;
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  const text = b.toString('utf8').toLowerCase();
  if (text.slice(0, 2000).includes('<svg') && !/<script|<foreignobject|<!entity|javascript:|\son[a-z]+\s*=|(href|src)\s*=\s*["']\s*(https?:|\/\/)/.test(text)) return 'svg';
  return null;
}

// ---------- Uitvoeren ----------
const pause = () => new Promise((ok) => setTimeout(ok, 700)); // rustig aan: kleine verenigingssite

/** Pagina van de clubsite. Via curl: de beveiliging van de site weigert Node's eigen client. */
async function page(path) {
  await pause();
  try {
    const { stdout } = await promisify(execFile)('curl', ['-sS', '--fail', '--max-time', '25', '-A', AGENT, BASE + path], { maxBuffer: 5e6 });
    return stdout;
  } catch (e) {
    throw new Error(`venv68.nl is niet bereikbaar (${String(e.stderr || e.message).trim()})`);
  }
}

/** Logo's van de overige openbare bronnen. */
async function get(url) {
  await pause();
  const res = await fetch(url, { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(25000) });
  if (!res.ok) throw new Error(`${new URL(url).host} antwoordt met ${res.status}`);
  return res;
}

export async function update(root, today = new Date()) {
  const file = new URL('data/wedstrijden.json', root);
  const previous = await readFile(file, 'utf8').then(JSON.parse).catch(() => null);
  const season = seasonOf(today);
  const name = `${season}/${season + 1}`;
  const found = parseProgramme(await page(PROGRAMME), season);
  if (!found.length) throw new Error('Het programma is leeg; het bestaande bestand blijft staan.');
  let cancelled = [];
  try {
    cancelled = parseCancellations(await page(CANCELLATIONS), today);
  } catch (e) {
    console.warn(`Afgelastingen niet gelezen: ${e.message}`);
  }
  const iso = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  const matches = mergeProgramme(previous?.season === name ? previous.matches : [], found, cancelled, iso);

  const folder = new URL('icons/clubs/', root);
  await mkdir(folder, { recursive: true });
  const have = new Map((await readdir(folder)).map((f) => [f.replace(/\.\w+$/, ''), f]));
  const logos = {}, missing = [];
  for (const team of matches.flatMap((m) => [m.home, m.away])) {
    const key = clubKey(team);
    if (logos[key] || missing.includes(clubOf(team))) continue;
    if (!have.has(key)) {
      try {
        const bytes = Buffer.from(await (await get(logoSource(team))).arrayBuffer());
        const kind = imageKind(bytes);
        if (!kind) throw new Error('geen bruikbare afbeelding');
        await writeFile(new URL(`${key}.${kind}`, folder), bytes);
        have.set(key, `${key}.${kind}`);
      } catch (e) {
        missing.push(clubOf(team));
        console.warn(`Geen logo voor ${clubOf(team)}: ${e.message}`);
        continue;
      }
    }
    logos[key] = `icons/clubs/${have.get(key)}`;
  }

  const result = { source: BASE + PROGRAMME, team: TEAM, season: name, fetched: today.toISOString(), logos, dark: DARK_TILE, matches };
  // Niets veranderd? Dan hooguit eens per week de ophaaldatum verversen.
  const content = (x) => JSON.stringify({ ...x, fetched: null });
  if (!previous || content(previous) !== content(result) || today - new Date(previous.fetched) > 7 * 86400e3) {
    await mkdir(new URL('data/', root), { recursive: true });
    await writeFile(file, JSON.stringify(result, null, 1) + '\n');
  }
  return { result, missing, previous };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { result, missing } = await update(new URL('..', import.meta.url));
    const cancelled = result.matches.filter((m) => m.status !== 'gepland').length;
    console.log(`${result.matches.length} wedstrijden in seizoen ${result.season} (${cancelled} afgelast of vervallen), ${Object.keys(result.logos).length} clublogo's${missing.length ? `, zonder logo: ${missing.join(', ')}` : ''}.`);
    console.log(`Opgeslagen in ${fileURLToPath(new URL('../data/wedstrijden.json', import.meta.url))}`);
  } catch (e) {
    console.error(`Niet bijgewerkt: ${e.message}`);
    process.exit(1);
  }
}
