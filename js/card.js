// A picture of a round's result to share in a group chat, drawn on a canvas.
import { topoDataUrl } from './art.js';

const W = 1080, H = 1350, PAD = 72;
const FONT = '"Chakra Petch", system-ui, sans-serif';
const RED = '#ff453a', GOLD = '#ffd60a', MUTED = '#8b949e';

const loadImg = (src) => new Promise((resolve, reject) => {
  const i = new Image();
  i.onload = () => resolve(i);
  i.onerror = reject;
  i.src = src;
});

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function spaced(g, px) {
  if ('letterSpacing' in g) g.letterSpacing = `${px}px`;
}

/** Corner brackets, the game's frame style. */
function brackets(g, x, y, w, h, len, color) {
  g.strokeStyle = color; g.lineWidth = 5; g.lineCap = 'square';
  for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) {
    g.beginPath(); g.moveTo(cx, cy + dy * len); g.lineTo(cx, cy); g.lineTo(cx + dx * len, cy); g.stroke();
  }
}

/** Stand-in for a photo: the radar emblem from the home screen. */
function emblem(g, cx, cy, r) {
  g.strokeStyle = 'rgba(255, 69, 58, 0.35)'; g.lineWidth = 3;
  for (const k of [1, 0.66, 0.33]) { g.beginPath(); g.arc(cx, cy, r * k, 0, Math.PI * 2); g.stroke(); }
  g.beginPath(); g.moveTo(cx - r, cy); g.lineTo(cx + r, cy); g.moveTo(cx, cy - r); g.lineTo(cx, cy + r); g.stroke();
  const sweep = g.createConicGradient ? g.createConicGradient(-Math.PI / 2, cx, cy) : null;
  if (sweep) {
    sweep.addColorStop(0, 'rgba(255, 69, 58, 0.45)'); sweep.addColorStop(0.18, 'rgba(255, 69, 58, 0)'); sweep.addColorStop(1, 'rgba(255, 69, 58, 0)');
    g.fillStyle = sweep; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  }
  g.fillStyle = RED; g.beginPath(); g.arc(cx, cy, 9, 0, Math.PI * 2); g.fill();
}

/**
 * card = { kicker, title, sub, photo?, caption?, head?: [labels], rows: [{ rank, name, color, cells, me }], footer }
 * Resolves to a JPEG blob.
 */
export async function drawCard(card) {
  await Promise.all(['700', '600'].map((w) => document.fonts?.load(`${w} 40px "Chakra Petch"`).catch(() => {})));
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');

  const bg = g.createRadialGradient(W / 2, -200, 100, W / 2, -200, H * 1.1);
  bg.addColorStop(0, card.gold ? '#2a2108' : '#2a0f12');
  bg.addColorStop(1, '#05070a');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  try { g.drawImage(await loadImg(topoDataUrl(W, H)), 0, 0); } catch { /* plain background */ }
  brackets(g, 28, 28, W - 56, H - 56, 46, 'rgba(255, 69, 58, 0.8)');

  g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.fillStyle = RED; g.font = `700 30px ${FONT}`; spaced(g, 8);
  g.fillText(card.kicker.toUpperCase(), W / 2, 122, W - PAD * 2);
  g.fillStyle = card.gold ? GOLD : '#fff'; g.font = `700 92px ${FONT}`; spaced(g, 2);
  if (card.gold) { g.shadowColor = 'rgba(255, 214, 10, 0.45)'; g.shadowBlur = 40; }
  g.fillText(card.title.toUpperCase(), W / 2, 226, W - PAD * 2);
  g.shadowBlur = 0;
  g.fillStyle = MUTED; g.font = `600 32px ${FONT}`; spaced(g, 1);
  if (card.sub) g.fillText(card.sub, W / 2, 280, W - PAD * 2);

  // standings sit at the bottom; the photo gets the space above them
  const rows = card.rows.slice(0, 4);
  const rowH = 64;
  const tableTop = H - 130 - rows.length * rowH - (card.head ? 40 : 0);

  // the final shot, or the emblem
  const py = 326;
  const ph = Math.min(550, tableTop - py - 96), pw = Math.round(ph * 0.8), px = (W - pw) / 2;
  let photo = null;
  if (card.photo) { try { photo = await loadImg(card.photo); } catch { photo = null; } }
  if (photo) {
    g.save();
    g.shadowColor = 'rgba(0, 0, 0, 0.7)'; g.shadowBlur = 50; g.shadowOffsetY = 20;
    roundRect(g, px, py, pw, ph, 14); g.fillStyle = '#000'; g.fill();
    g.restore();
    g.save(); roundRect(g, px, py, pw, ph, 14); g.clip(); g.drawImage(photo, px, py, pw, ph); g.restore();
    roundRect(g, px, py, pw, ph, 14); g.lineWidth = 5; g.strokeStyle = 'rgba(255, 214, 10, 0.75)'; g.stroke();
    if (card.caption) { g.fillStyle = 'rgba(255, 255, 255, 0.8)'; g.font = `600 28px ${FONT}`; g.fillText(card.caption, W / 2, py + ph + 52, W - PAD * 2); }
  } else {
    emblem(g, W / 2, (py + tableTop) / 2 - 16, Math.min(230, (tableTop - py) / 2 - 70));
  }

  let y = tableTop;
  const colX = (i, n) => W - PAD - (n - 1 - i) * 130;
  g.textBaseline = 'middle';
  if (card.head) {
    g.font = `700 22px ${FONT}`; spaced(g, 4); g.fillStyle = MUTED;
    g.textAlign = 'left'; g.fillText(card.head[0].toUpperCase(), PAD + 84, y);
    g.textAlign = 'right';
    card.head.slice(1).forEach((h, i, a) => g.fillText(h.toUpperCase(), colX(i, a.length), y));
    y += 40;
  }
  for (const r of rows) {
    if (r.me) { roundRect(g, PAD - 16, y - rowH / 2 + 4, W - PAD * 2 + 32, rowH - 8, 10); g.fillStyle = 'rgba(255, 69, 58, 0.14)'; g.fill(); }
    g.fillStyle = MUTED; g.font = `700 30px ${FONT}`; spaced(g, 0); g.textAlign = 'left';
    if (r.rank) g.fillText(String(r.rank), PAD, y);
    if (r.color) { g.beginPath(); g.arc(PAD + 56, y, 13, 0, Math.PI * 2); g.fillStyle = r.color; g.fill(); }
    g.fillStyle = '#fff'; g.font = `700 36px ${FONT}`;
    g.fillText(r.name, PAD + 84, y, colX(0, r.cells.length) - 110 - PAD - 84);
    g.font = `600 32px ${FONT}`; g.textAlign = 'right';
    r.cells.forEach((v, i) => g.fillText(String(v), colX(i, r.cells.length), y));
    y += rowH;
  }

  g.textAlign = 'center'; g.fillStyle = MUTED; g.font = `600 28px ${FONT}`; spaced(g, 3);
  g.fillText(card.footer, W / 2, H - 70);
  return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.9));
}

/** Opens the share sheet with the picture, or saves it where sharing files isn't possible. */
export async function shareBlob(blob, title) {
  const file = new File([blob], 'camera-tag-result.jpg', { type: 'image/jpeg' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return 'shared'; } catch (e) { if (e?.name === 'AbortError') return 'cancelled'; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file.name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return 'saved';
}
