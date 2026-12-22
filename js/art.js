// Inline SVG artwork: icons, weapon silhouettes and the topographic background.

const I = (body, fill = false) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" fill="${fill ? 'currentColor' : 'none'}" stroke="${fill ? 'none' : 'currentColor'}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICONS = {
  camera: I('<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/>'),
  pin: I('<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>'),
  compass: I('<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>'),
  shirt: I('<path d="M8 3 3 6l2 5 2-1v11h10V10l2 1 2-5-5-3c-.6 1.8-2.2 3-4 3s-3.4-1.2-4-3z"/>'),
  target: I('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/>'),
  skull: I('<path d="M12 3a8 8 0 0 0-5 14.2V20a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-2.8A8 8 0 0 0 12 3z"/><circle cx="9" cy="11" r="1.6" fill="currentColor"/><circle cx="15" cy="11" r="1.6" fill="currentColor"/><path d="M10 17v4M14 17v4"/>'),
  respawn: I('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'),
  zone: I('<circle cx="12" cy="12" r="9" stroke-dasharray="3 3"/><circle cx="12" cy="12" r="4.5"/><path d="M12 3v4.5M21 12h-4.5M12 21v-4.5M3 12h4.5"/>'),
  users: I('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>'),
  shield: I('<path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6z"/>'),
  crate: I('<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10"/>'),
  bolt: I('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>'),
  play: I('<path d="M7 4v16l13-8z"/>', true),
  plus: I('<path d="M12 5v14M5 12h14"/>'),
  link: I('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  share: I('<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6"/>'),
  crosshair: I('<circle cx="12" cy="12" r="7"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/>'),
  sound: I('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9a4 4 0 0 1 0 6M19.5 6.5a7.5 7.5 0 0 1 0 11"/>'),
  check: I('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  flag: I('<path d="M5 21V4"/><path d="M5 4h12l-2.5 4.5L17 13H5"/>'),
  medal: I('<circle cx="12" cy="15" r="6"/><path d="M8.5 3h7L14 9.5h-4z"/>'),
  trophy: I('<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 5.5H5.5a3 3 0 0 0 3 4.5M16 5.5h2.5a3 3 0 0 1-3 4.5M12 13v4M8.5 20.5h7M10 17h4"/>'),
  hand: I('<path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V11m0-4.5a1.5 1.5 0 0 1 3 0V11m0-3a1.5 1.5 0 0 1 3 0v6a7 7 0 0 1-7 7h-.5A6.5 6.5 0 0 1 5 16.5V12a1.5 1.5 0 0 1 3 0"/>'),
};

export const icon = (name) => ICONS[name] || '';

/* Side-view silhouettes in a 120x40 box, drawn as filled shapes. */
const W = {
  rifle:
    'M2 15 L20 13 L25 16 L25 25 L17 28 L2 26 Z' +
    'M25 13 L72 13 L72 24 L25 24 Z' +
    'M40 9 L62 9 L62 13 L40 13 Z' +
    'M64 14 L92 14 L92 23 L64 23 Z' +
    'M92 17 L112 17 L112 20 L92 20 Z M110 15.5 L117 15.5 L117 21.5 L110 21.5 Z' +
    'M45 24 L55 24 L54 37 L46 38 L43 31 Z' +
    'M31 24 L38 24 L35 34 L29 33 Z',
  smg:
    'M4 18 L22 18 L22 20 L8 20 L8 26 L4 26 Z' +
    'M22 13 L66 13 L66 24 L22 24 Z' +
    'M34 9 L46 9 L46 13 L34 13 Z' +
    'M66 16 L86 16 L86 21 L66 21 Z M84 15 L90 15 L90 22 L84 22 Z' +
    'M40 24 L46 24 L46 39 L40 39 Z' +
    'M27 24 L33 24 L31 34 L25 33 Z',
  shotgun:
    'M2 16 L24 13 L30 15 L30 24 L20 27 L2 27 Z' +
    'M30 13 L58 13 L58 22 L30 22 Z' +
    'M58 14 L116 14 L116 18 L58 18 Z' +
    'M58 19 L104 19 L104 23 L58 23 Z' +
    'M66 18 L88 18 L88 26 L66 26 Z' +
    'M37 22 L43 22 L41 32 L35 31 Z',
  sniper:
    'M2 15 L16 12 L22 16 L28 16 L28 25 L16 28 L2 27 Z' +
    'M28 15 L66 15 L66 24 L28 24 Z' +
    'M34 6 L62 6 Q64 6 64 8 L64 10 Q64 12 62 12 L34 12 Q32 12 32 10 L32 8 Q32 6 34 6 Z' +
    'M42 12 L45 12 L45 15 L42 15 Z M52 12 L55 12 L55 15 L52 15 Z' +
    'M66 17 L118 17 L118 20 L66 20 Z' +
    'M44 24 L51 24 L51 31 L44 31 Z' +
    'M33 24 L39 24 L37 34 L31 33 Z' +
    'M80 20 L82 20 L88 37 L86 37 Z M82 20 L84 20 L78 37 L76 37 Z',
  pistol:
    'M38 12 L84 12 L84 21 L38 21 Z' +
    'M84 14 L88 14 L88 19 L84 19 Z' +
    'M40 21 L54 21 L52 37 L40 37 Q38 37 38 35 Z' +
    'M54 21 L62 21 Q62 28 56 28 L54 28 L54 25 L56 25 Q59 25 59 21 Z',
};

export function weaponSvg(id) {
  return `<svg class="gun" viewBox="0 0 120 40" aria-hidden="true"><path fill="currentColor" fill-rule="nonzero" d="${W[id] || W.rifle}"/></svg>`;
}

/**
 * Topographic map: contour lines of a smooth made-up terrain, traced with marching
 * squares onto a canvas once and returned as an image URL (cheap to scroll over).
 */
export function topoDataUrl(w = 780, h = 1690, color = '255,255,255') {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const f = (x, y) =>
    Math.sin(x * 0.0062 + 1.3) * Math.cos(y * 0.0049 - 0.4) +
    0.6 * Math.sin(x * 0.0105 - y * 0.0068 + 2.1) +
    0.35 * Math.cos(x * 0.017 + y * 0.012 + 0.7) +
    1.1 * Math.exp(-(((x - w * 0.72) / 170) ** 2 + ((y - h * 0.22) / 150) ** 2)) +
    0.9 * Math.exp(-(((x - w * 0.25) / 190) ** 2 + ((y - h * 0.68) / 170) ** 2));
  const S = 10; // cell size in px
  const cols = Math.ceil(w / S) + 1, rows = Math.ceil(h / S) + 1;
  const v = new Float32Array(cols * rows);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) v[j * cols + i] = f(i * S, j * S);
  const lerp = (a, b, t) => a + (b - a) * t;
  let n = 0;
  for (let level = -2.2; level <= 2.6; level += 0.2, n++) {
    g.strokeStyle = `rgba(${color},${n % 5 === 0 ? 0.11 : 0.05})`;
    g.lineWidth = n % 5 === 0 ? 1.4 : 1;
    g.beginPath();
    for (let j = 0; j < rows - 1; j++) {
      for (let i = 0; i < cols - 1; i++) {
        const a = v[j * cols + i], b = v[j * cols + i + 1], cc = v[(j + 1) * cols + i + 1], d = v[(j + 1) * cols + i];
        const k = (a > level) | ((b > level) << 1) | ((cc > level) << 2) | ((d > level) << 3);
        if (k === 0 || k === 15) continue;
        const x = i * S, y = j * S;
        const top = [lerp(x, x + S, (level - a) / (b - a)), y];
        const right = [x + S, lerp(y, y + S, (level - b) / (cc - b))];
        const bottom = [lerp(x, x + S, (level - d) / (cc - d)), y + S];
        const left = [x, lerp(y, y + S, (level - a) / (d - a))];
        const segs = {
          1: [[left, top]], 2: [[top, right]], 3: [[left, right]], 4: [[right, bottom]],
          5: [[left, top], [right, bottom]], 6: [[top, bottom]], 7: [[left, bottom]], 8: [[left, bottom]],
          9: [[top, bottom]], 10: [[left, bottom], [top, right]], 11: [[right, bottom]], 12: [[left, right]],
          13: [[top, right]], 14: [[left, top]],
        }[k];
        for (const [p, q] of segs) { g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); }
      }
    }
    g.stroke();
  }
  return c.toDataURL('image/png');
}

/** Fill every [data-icon] element with its icon. */
export function paintIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => { el.innerHTML = icon(el.dataset.icon); });
  root.querySelectorAll('[data-gun]').forEach((el) => { el.innerHTML = weaponSvg(el.dataset.gun); });
}
