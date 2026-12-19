// Opstelling als afbeelding (1080 x 1350) om te delen via WhatsApp.
import { slotsOf, FORMATIONS } from '../model.js';
import { fmtDate } from './dom.js';

const loadImage = (src) => new Promise((ok) => {
  const img = new Image();
  img.onload = () => ok(img);
  img.onerror = () => ok(null);
  img.src = src;
});

export async function lineupImage(data, match) {
  const W = 1080, H = 1440;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext('2d');
  const font = (weight, size) => `${weight} ${size}px Montserrat, system-ui, sans-serif`;
  await document.fonts.load(font(800, 40)).catch(() => {});
  const logo = await loadImage('icons/logo.png');
  const name = (id) => data.players.find((p) => p.id === id)?.name || '';
  const text = (str, x, y, { size = 36, weight = 700, color = '#fff', align = 'center', max } = {}) => {
    c.font = font(weight, size);
    c.fillStyle = color;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillText(str, x, y, max);
  };
  const round = (x, y, w, h, r) => { c.beginPath(); c.roundRect(x, y, w, h, r); };

  const bg = c.createLinearGradient(0, 0, W * 0.4, H);
  bg.addColorStop(0, '#0d3080');
  bg.addColorStop(1, '#061737');
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);

  if (logo) {
    round(36, 32, 158, 148, 24);
    c.fillStyle = '#fff';
    c.fill();
    c.drawImage(logo, 46, 36, 140, 140 * (logo.height / logo.width));
  }
  const left = logo ? 224 : 48;
  const us = "V en V'68 2", them = match.opponent || 'Tegenstander';
  const teams = match.home ? `${us} – ${them}` : `${them} – ${us}`;
  text(teams, left, 74, { size: 48, weight: 800, align: 'left', max: W - left - 40 });
  text(`${fmtDate(match.date, true)} · ${match.home ? 'thuis' : 'uit'}`, left, 126, { size: 28, color: '#c6d3f2', align: 'left', max: W - left - 40 });
  text(FORMATIONS[match.formation].label, left, 166, { size: 28, color: '#c6d3f2', align: 'left' });

  const px = 36, py = 210, pw = W - 72, ph = 990;
  c.save();
  round(px, py, pw, ph, 24);
  c.clip();
  for (let i = 0; i < 10; i++) {
    c.fillStyle = i % 2 ? '#35893a' : '#2f7d33';
    c.fillRect(px, py + (i * ph) / 10, pw, ph / 10 + 1);
  }
  c.strokeStyle = 'rgba(255,255,255,.85)';
  c.lineWidth = 4;
  c.strokeRect(px + 18, py + 18, pw - 36, ph - 36);
  c.beginPath(); c.moveTo(px + 18, py + ph / 2); c.lineTo(px + pw - 18, py + ph / 2); c.stroke();
  c.beginPath(); c.arc(W / 2, py + ph / 2, 96, 0, Math.PI * 2); c.stroke();
  c.strokeRect(W / 2 - 220, py + 18, 440, 130);
  c.strokeRect(W / 2 - 220, py + ph - 148, 440, 130);
  c.restore();

  const shirt = (x, y, keeper) => {
    c.save();
    c.translate(x - 60, y - 62);
    c.lineWidth = 2;
    c.strokeStyle = '#0a2260';
    const path = (d, fill) => { const p = new Path2D(d); c.fillStyle = fill; c.fill(p); c.stroke(p); };
    const sleeve = keeper ? '#e11515' : '#fff';
    path('M32,20 L14,36 L23,60 L38,53 L36,32 Z', sleeve);
    path('M88,20 L106,36 L97,60 L82,53 L84,32 Z', sleeve);
    path('M32,20 C39,15 43,13 47,11 C52,21 68,21 73,11 C77,13 81,15 88,20 L85,52 L87,106 C69,111 51,111 33,106 L35,52 Z', keeper ? '#e11515' : '#1d54c4');
    path('M47,11 C52,21 68,21 73,11 L69,9 C65,17 55,17 51,9 Z', '#fff');
    c.restore();
  };

  slotsOf(match).forEach((slot, i) => {
    const id = match.lineup[i];
    if (!id) return;
    const x = px + (slot.x / 100) * pw, y = py + (slot.y / 100) * ph - 14;
    shirt(x, y, slot.role === 'K');
    const p = data.players.find((q) => q.id === id);
    if (p?.number != null) text(String(p.number), x, y + 6, { size: 34, weight: 800 });
    if (match.captain === id) {
      c.beginPath(); c.arc(x + 46, y - 36, 22, 0, Math.PI * 2); c.fillStyle = '#ffd21f'; c.fill();
      text('C', x + 46, y - 35, { size: 28, weight: 800, color: '#0a2260' });
    }
    c.font = font(800, 30);
    const w = Math.min(c.measureText(name(id)).width + 36, 200);
    round(x - w / 2, y + 52, w, 48, 24);
    c.fillStyle = '#0a2260'; c.fill();
    c.strokeStyle = '#fff'; c.lineWidth = 3; c.stroke();
    text(name(id), x, y + 77, { size: 30, weight: 800, max: w - 20 });
  });

  const bench = match.present.filter((id) => !match.lineup.includes(id)).map(name);
  text('Bank', 48, 1244, { size: 34, weight: 800, align: 'left' });
  // Namen over meerdere regels verdelen.
  c.font = font(700, 30);
  let line = '', y = 1290;
  for (const n of bench) {
    const next = line ? `${line} · ${n}` : n;
    if (c.measureText(next).width > W - 96 && line) { text(line, 48, y, { size: 30, align: 'left' }); line = n; y += 42; } else line = next;
  }
  text(line || 'Geen wissels', 48, y, { size: 30, align: 'left', max: W - 96 });
  const leaders = match.leaders.filter(Boolean);
  if (leaders.length) text(`Leider${leaders.length > 1 ? 's' : ''}: ${leaders.join(' & ')}`, 48, 1400, { size: 28, color: '#c6d3f2', align: 'left', max: W - 96 });

  return new Promise((ok) => canvas.toBlob(ok, 'image/png'));
}

/** Deel via het deelmenu van de telefoon (WhatsApp), anders downloaden. */
export async function shareFile(blob, filename, title) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return 'gedeeld'; } catch (e) { if (e.name === 'AbortError') return 'geannuleerd'; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return 'gedownload';
}
