// Blocky 3D guns. Each weapon is a few dozen boxes with flat-shaded faces; the same models
// draw the pictures in the menus (SVG) and the gun in your hands during a round (canvas).

const PAL = {
  body: '#5c6470', dark: '#474e58', black: '#383c44', steel: '#76808c', metal: '#a3acb7',
  olive: '#74864a', poly: '#434850', wood: '#ad7142', woodD: '#8d5a31', tan: '#c8a571',
  glass: '#62cbff', lens: '#2f6f96', red: '#ff453a', brass: '#e8b74f', orange: '#ff9f0a',
};
const LIT = new Set(['glass', 'red', 'orange']); // lit from inside: never fully in shadow

/*
 * Models. A box is [x0, y0, z0, x1, y1, z1, colour, part]: x runs along the barrel to the
 * muzzle, y is up and z is the gun's right side; one unit is a block of about 4 cm. A part
 * moves on its own: the magazine drops out on reload, a slide, pump or bolt works after a shot.
 * hold is the hand on the grip, where the gun sits in first person; kick is how hard it recoils.
 */
const MODELS = {
  rifle: {
    hold: [-2, -1.5], muzzle: [13.4, 0.5, 0], kick: 0.32, action: null,
    boxes: [
      [-9.1, -1.7, -0.6, -8.8, 1.3, 0.6, 'black'],
      [-8.8, -1.6, -0.55, -7.4, 1.2, 0.55, 'olive'],
      [-7.4, -0.9, -0.45, -4, 0.9, 0.45, 'olive'],
      [-4, -0.6, -0.55, 3, 1.3, 0.55, 'body'],
      [-3.6, 1.3, -0.35, 4.6, 1.7, 0.35, 'dark'],
      [-0.6, 0.25, 0.55, 1.8, 0.95, 0.63, 'black'],
      [-2.6, -2.3, -0.42, -1.3, -0.6, 0.42, 'olive'],
      [-2.95, -3.4, -0.42, -1.65, -2.3, 0.42, 'olive'],
      [-1.3, -1.35, -0.12, 0.35, -1.1, 0.12, 'dark'],
      [0.15, -1.35, -0.12, 0.35, -0.6, 0.12, 'dark'],
      [0.4, -2.2, -0.42, 1.9, -0.6, 0.42, 'dark', 'mag'],
      [0.75, -3.4, -0.42, 2.25, -2.2, 0.42, 'dark', 'mag'],
      [1.1, -4.5, -0.42, 2.6, -3.4, 0.42, 'dark', 'mag'],
      [3, -0.45, -0.6, 8, 1.25, 0.6, 'olive'],
      [3.4, 0.1, -0.64, 7.6, 0.5, 0.64, 'black'],
      [8, 0.25, -0.25, 12.4, 0.75, 0.25, 'black'],
      [12.4, 0.1, -0.33, 13.4, 0.9, 0.33, 'dark'],
      [9.4, 0.75, -0.15, 9.8, 1.9, 0.15, 'dark'],
      [-1.6, 1.7, -0.5, 1.8, 2.9, 0.5, 'dark'],
      [-1.72, 2.18, -0.13, -1.6, 2.44, 0.13, 'red'],
      [1.8, 1.82, -0.42, 1.95, 2.78, 0.42, 'glass'],
    ],
  },
  smg: {
    hold: [-1.7, -1.5], muzzle: [9.2, 0.5, 0], kick: 0.22, action: null,
    boxes: [
      [-6.2, -0.8, -0.45, -5.6, 1.1, 0.45, 'poly'],
      [-5.6, 0.75, -0.18, -2.8, 1.05, 0.18, 'metal'],
      [-5.6, -0.55, -0.18, -2.8, -0.25, 0.18, 'metal'],
      [-2.8, -0.5, -0.5, 3.4, 1.4, 0.5, 'body'],
      [-2.4, 1.4, -0.3, 2.6, 1.65, 0.3, 'dark'],
      [0, 0.85, -0.53, 2.6, 1.12, 0.53, 'orange'],
      [-1.2, 1.65, -0.45, 0.6, 2.7, 0.45, 'dark'],
      [-1.32, 1.85, -0.3, -1.2, 2.55, 0.3, 'red'],
      [-2.2, -2.4, -0.42, -0.9, -0.5, 0.42, 'poly'],
      [-2.5, -3.2, -0.42, -1.2, -2.4, 0.42, 'poly'],
      [-0.9, -1.2, -0.12, 0.6, -0.95, 0.12, 'dark'],
      [1.0, -3.9, -0.38, 2.2, -0.5, 0.38, 'dark', 'mag'],
      [3.4, -0.3, -0.45, 5.2, 1.2, 0.45, 'poly'],
      [5.2, 0.05, -0.4, 9.2, 0.95, 0.4, 'dark'],
    ],
  },
  shotgun: {
    hold: [-2.2, -1.2], muzzle: [12, 0.85, 0], kick: 0.85, action: 'pump',
    boxes: [
      [-9.3, -2.3, -0.6, -9.0, 0.7, 0.6, 'black'],
      [-9.0, -2.2, -0.55, -7.6, 0.6, 0.55, 'wood'],
      [-7.6, -1.6, -0.5, -5.4, 0.7, 0.5, 'wood'],
      [-5.4, -1.1, -0.45, -3.6, 0.7, 0.45, 'wood'],
      [-3.6, -0.6, -0.55, 2.2, 1.2, 0.55, 'steel'],
      [-2.8, -0.35, -0.72, -0.6, 0.55, 0.72, 'black'],
      [-2.6, -0.2, -0.82, -2.1, 0.4, 0.82, 'red'],
      [-1.9, -0.2, -0.82, -1.4, 0.4, 0.82, 'red'],
      [-1.2, -0.2, -0.82, -0.7, 0.4, 0.82, 'red'],
      [-2.4, -1.4, -0.12, -0.4, -1.15, 0.12, 'dark'],
      [-0.6, -1.4, -0.12, -0.4, -0.6, 0.12, 'dark'],
      [2.2, 0.55, -0.32, 12, 1.15, 0.32, 'dark'],
      [2.2, -0.15, -0.3, 9.2, 0.45, 0.3, 'dark'],
      [3.6, -0.55, -0.55, 7.4, 0.65, 0.55, 'woodD', 'pump'],
      [11.5, 1.15, -0.12, 11.85, 1.4, 0.12, 'brass'],
    ],
  },
  sniper: {
    hold: [-4.5, -1.3], muzzle: [16, 0.36, 0], kick: 1, action: 'bolt',
    boxes: [
      [-11.3, -2.0, -0.6, -11.0, 1.1, 0.6, 'black'],
      [-11.0, -1.9, -0.55, -9.8, 1.0, 0.55, 'tan'],
      [-9.8, -1.2, -0.5, -5.2, 0.4, 0.5, 'tan'],
      [-9.6, 0.4, -0.45, -6.2, 1.2, 0.45, 'tan'],
      [-5.2, -2.3, -0.45, -3.8, -0.4, 0.45, 'tan'],
      [-5.2, -0.4, -0.55, 3.6, 0.6, 0.55, 'tan'],
      [-4.2, 0.6, -0.48, 1.8, 1.4, 0.48, 'black'],
      [-2.6, 0.8, 0.48, -2.1, 1.1, 1.3, 'metal', 'bolt'],
      [-2.75, 0.7, 1.3, -1.95, 1.2, 1.6, 'metal', 'bolt'],
      [-1.2, -1.3, -0.4, 0.8, -0.4, 0.4, 'black', 'mag'],
      [-3.8, -1.1, -0.12, -2.2, -0.9, 0.12, 'black'],
      [3.6, 0.1, -0.26, 14.6, 0.62, 0.26, 'black'],
      [14.6, -0.05, -0.36, 16, 0.78, 0.36, 'dark'],
      [4.2, -0.75, -0.42, 8.5, -0.45, -0.22, 'dark'],
      [4.2, -0.75, 0.22, 8.5, -0.45, 0.42, 'dark'],
      [-3.2, 1.4, -0.25, -2.6, 2.0, 0.25, 'dark'],
      [0.6, 1.4, -0.25, 1.2, 2.0, 0.25, 'dark'],
      [-3.8, 2.0, -0.42, 2.4, 2.8, 0.42, 'black'],
      [-5.4, 1.8, -0.55, -3.8, 3.0, 0.55, 'black'],
      [2.4, 1.75, -0.62, 4.6, 3.05, 0.62, 'black'],
      [4.6, 1.88, -0.5, 4.75, 2.92, 0.5, 'glass'],
      [-5.55, 1.95, -0.42, -5.4, 2.85, 0.42, 'lens'],
      [-0.9, 2.8, -0.22, 0.1, 3.3, 0.22, 'dark'],
      [-0.9, 2.15, 0.42, 0.1, 2.65, 0.8, 'dark'],
    ],
  },
  pistol: {
    hold: [-1.6, -1.6], muzzle: [5.6, 1.3, 0], kick: 0.55, action: 'slide',
    boxes: [
      [-2.8, 0.7, -0.45, 5.2, 2.0, 0.45, 'body', 'slide'],
      [-2.45, 0.95, 0.45, -2.25, 1.8, 0.5, 'black', 'slide'],
      [-1.95, 0.95, 0.45, -1.75, 1.8, 0.5, 'black', 'slide'],
      [-1.45, 0.95, 0.45, -1.25, 1.8, 0.5, 'black', 'slide'],
      [-2.7, 2.0, -0.32, -2.2, 2.35, 0.32, 'black', 'slide'],
      [4.6, 2.0, -0.1, 4.95, 2.3, 0.1, 'red', 'slide'],
      [5.2, 1.0, -0.22, 5.6, 1.6, 0.22, 'metal'],
      [-2.2, -0.1, -0.42, 4.6, 0.7, 0.42, 'poly'],
      [-2.4, -1.4, -0.48, -0.4, -0.1, 0.48, 'poly'],
      [-2.8, -2.6, -0.48, -0.8, -1.4, 0.48, 'poly'],
      [-3.1, -3.6, -0.48, -1.1, -2.6, 0.48, 'poly'],
      [-3.2, -3.85, -0.45, -1.0, -3.6, 0.45, 'black', 'mag'],
      [-0.4, -1.1, -0.12, 1.8, -0.85, 0.12, 'poly'],
      [1.6, -1.1, -0.12, 1.8, -0.1, 0.12, 'poly'],
      [0.3, -0.8, -0.08, 0.55, -0.15, 0.08, 'red'],
    ],
  },
};

/* ---------- 3D maths ---------- */

const rx = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
const ry = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
const rz = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
function mul(A, B) {
  const r = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j];
  return r;
}
const rot = (R, x, y, z) => [R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z];

// Corner i of a box has x1 if bit 0 is set, y1 for bit 1, z1 for bit 2.
const FACES = [
  [[0, 2, 6, 4], [-1, 0, 0]], [[1, 5, 7, 3], [1, 0, 0]],
  [[0, 4, 5, 1], [0, -1, 0]], [[2, 3, 7, 6], [0, 1, 0]],
  [[0, 1, 3, 2], [0, 0, -1]], [[4, 6, 7, 5], [0, 0, 1]],
];
const LIGHT = (() => { const v = [-0.35, 0.82, 0.48], n = Math.hypot(...v); return v.map((x) => x / n); })();

const rgbCache = new Map();
function shade(hex, k) {
  let c = rgbCache.get(hex);
  if (!c) { c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); rgbCache.set(hex, c); }
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(c[0])},${f(c[1])},${f(c[2])})`;
}

/**
 * The visible faces of a model, far ones first, in view space (x right, y up, z towards the
 * viewer). R turns the model, T moves it; persp > 0 projects onto a screen centred on (cx, cy)
 * from a camera at the origin looking down -z, otherwise the view is straight-on (orthographic).
 * moves shifts a part by [dx, dy, dz] (null hides it); bright lifts the light, e.g. in a muzzle flash.
 */
function faces(model, R, T, { persp = 0, cx = 0, cy = 0, moves = {}, bright = 1 } = {}) {
  const boxes = [];
  for (const b of model.boxes) {
    const [x0, y0, z0, x1, y1, z1, col, part] = b;
    const mv = part ? moves[part] : undefined;
    if (mv === null) continue;
    const dx = mv?.[0] || 0, dy = mv?.[1] || 0, dz = mv?.[2] || 0;
    const cs = [];
    for (let i = 0; i < 8; i++) {
      const p = rot(R, (i & 1 ? x1 : x0) + dx, (i & 2 ? y1 : y0) + dy, (i & 4 ? z1 : z0) + dz);
      cs.push([p[0] + T[0], p[1] + T[1], p[2] + T[2]]);
    }
    const c = rot(R, (x0 + x1) / 2 + dx, (y0 + y1) / 2 + dy, (z0 + z1) / 2 + dz);
    const C = [c[0] + T[0], c[1] + T[1], c[2] + T[2]];
    boxes.push({ cs, col, depth: persp ? -Math.hypot(C[0], C[1], C[2]) : C[2] });
  }
  boxes.sort((a, b) => a.depth - b.depth);
  const out = [];
  for (const { cs, col } of boxes) {
    for (const [idx, n] of FACES) {
      const nn = rot(R, n[0], n[1], n[2]);
      if (persp) {
        const fx = (cs[idx[0]][0] + cs[idx[2]][0]) / 2, fy = (cs[idx[0]][1] + cs[idx[2]][1]) / 2, fz = (cs[idx[0]][2] + cs[idx[2]][2]) / 2;
        if (nn[0] * fx + nn[1] * fy + nn[2] * fz >= 0) continue;
      } else if (nn[2] <= 1e-6) continue;
      let k = 0.56 + 0.6 * Math.max(0, nn[0] * LIGHT[0] + nn[1] * LIGHT[1] + nn[2] * LIGHT[2]);
      if (LIT.has(col)) k = Math.max(k, 0.95);
      const pts = idx.map((i) => {
        const [x, y, z] = cs[i];
        return persp ? [cx + (persp * x) / -z, cy - (persp * y) / -z] : [x, -y];
      });
      out.push({ pts, fill: shade(PAL[col], k * bright), col });
    }
  }
  return out;
}

/* ---------- pictures for the menus ---------- */

const ICON_R = mul(rx(0.38), ry(-0.42)); // three-quarter view: right side, top, a little of the muzzle
const svgCache = new Map();
let frame = null;

function iconFaces(id) {
  return faces(MODELS[id] || MODELS.rifle, ICON_R, [0, 0, 0]);
}
function bounds(fs) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of fs) for (const [x, y] of f.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
}

/** An SVG picture of a gun. Every gun shares one frame, so a pistol looks smaller than a sniper. */
export function gunSvg(id) {
  const key = MODELS[id] ? id : 'rifle';
  if (svgCache.has(key)) return svgCache.get(key);
  if (!frame) {
    let w = 0, h = 0;
    for (const m of Object.keys(MODELS)) { const b = bounds(iconFaces(m)); w = Math.max(w, b.x1 - b.x0); h = Math.max(h, b.y1 - b.y0); }
    frame = { w: w + 0.6, h: h + 0.6 };
  }
  const fs = iconFaces(key);
  const b = bounds(fs);
  const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
  const n = (v) => Math.round(v * 100) / 100;
  const paths = fs.map((f) => `<path d="M${f.pts.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}Z" fill="${f.fill}"/>`).join('');
  const svg = `<svg class="gun g3d" viewBox="${n(cx - frame.w / 2)} ${n(cy - frame.h / 2)} ${n(frame.w)} ${n(frame.h)}" aria-hidden="true">` +
    `<g stroke="rgba(0,0,0,0.42)" stroke-width="0.7" stroke-linejoin="round" vector-effect="non-scaling-stroke">${paths}</g></svg>`;
  svgCache.set(key, svg.replace(/<path /g, '<path vector-effect="non-scaling-stroke" '));
  return svgCache.get(key);
}

/* ---------- the gun in your hands ---------- */

const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const bump = (t) => (t <= 0 || t >= 1 ? 0 : Math.sin(Math.PI * t));

/**
 * First-person gun on a full-screen canvas. It recoils when fired, tilts and swaps the magazine
 * on a reload, lowers and raises when the weapon changes, and lags a little behind the phone as
 * it turns, the way a held gun would.
 */
export class Viewmodel {
  constructor(canvas) {
    this.c = canvas;
    this.g = canvas.getContext('2d');
    this.id = null;
    this.next = null;
    this.swapAt = 0;
    this.kick = 0; this.kickV = 0;
    this.flashUntil = 0; this.shotAt = 0;
    this.reloadAt = 0; this.reloadMs = 0;
    this.sway = [0, 0]; this.last = 0; this.lastH = null; this.lastP = null;
    this.shown = false;
    this.resize();
    addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.w = innerWidth; this.h = innerHeight;
    this.c.width = Math.round(this.w * dpr); this.c.height = Math.round(this.h * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Switch guns; a change of gun plays the lower-and-raise. */
  setWeapon(id) {
    const want = MODELS[id] ? id : 'rifle';
    if (!this.id) { this.id = want; return; }
    if (want === (this.next || this.id)) return;
    this.next = want;
    this.swapAt = performance.now();
  }

  fire() {
    const m = MODELS[this.id] || MODELS.rifle;
    this.kickV += 11 * m.kick;
    this.shotAt = performance.now();
    this.flashUntil = this.shotAt + 55;
  }

  reload(ms) { this.reloadAt = performance.now(); this.reloadMs = ms; }

  /** Draws one frame; heading and pitch (degrees) drive the sway. */
  draw(visible, heading, pitch) {
    const now = performance.now();
    const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 0.016);
    this.last = now;
    if (!visible || !this.id) {
      if (this.shown) { this.g.clearRect(0, 0, this.w, this.h); this.shown = false; }
      this.lastH = null;
      return;
    }
    this.shown = true;

    // Recoil: a spring kicked by each shot.
    this.kickV += (-160 * this.kick - 17 * this.kickV) * dt;
    this.kick += this.kickV * dt;

    // Sway: the gun trails behind the turn of the phone.
    let tx = 0, ty = 0;
    if (heading != null && this.lastH != null && dt > 0) {
      const dh = ((heading - this.lastH + 540) % 360) - 180;
      tx = Math.max(-2.2, Math.min(2.2, (-dh / dt) * 0.012));
    }
    if (pitch != null && this.lastP != null && dt > 0) ty = Math.max(-1.6, Math.min(1.6, (-(pitch - this.lastP) / dt) * 0.012));
    this.lastH = heading; this.lastP = pitch;
    this.sway[0] += (tx - this.sway[0]) * Math.min(1, dt * 7);
    this.sway[1] += (ty - this.sway[1]) * Math.min(1, dt * 7);

    // Lower the old gun, then raise the new one.
    let drop = 0;
    if (this.next) {
      const p = (now - this.swapAt) / 420;
      if (p < 0.45) drop = ease(p / 0.45);
      else {
        this.id = this.next;
        if (p >= 1) this.next = null;
        else drop = 1 - ease((p - 0.45) / 0.55);
      }
    }
    const m = MODELS[this.id];

    // Reload: tip the gun in, swap the magazine, bring it back.
    let tilt = 0;
    const moves = {};
    const rp = this.reloadMs ? (now - this.reloadAt) / this.reloadMs : 2;
    if (rp >= 0 && rp < 1) {
      tilt = bump(rp);
      if (rp > 0.18 && rp < 0.45) moves.mag = [0, -7 * ease((rp - 0.18) / 0.27), 0];
      else if (rp >= 0.45 && rp < 0.55) moves.mag = null;
      else if (rp >= 0.55 && rp < 0.8) moves.mag = [0, -5 * (1 - ease((rp - 0.55) / 0.25)), 0];
      if (m.action === 'pump' && rp > 0.2 && rp < 0.85) moves.pump = [-1.6 * bump(((rp - 0.2) / 0.65) * 3 % 1), 0, 0];
    }
    // After a shot: the pistol slide snaps back, the shotgun is pumped, the bolt is worked.
    const since = now - this.shotAt;
    if (m.action === 'slide' && since < 120) moves.slide = [-1.1 * bump(since / 120), 0, 0];
    if (m.action === 'pump' && since > 220 && since < 560) moves.pump = [-2.2 * bump((since - 220) / 340), 0, 0];
    if (m.action === 'bolt' && since > 300 && since < 950) moves.bolt = [-1.8 * bump((since - 300) / 650), 0.3 * bump((since - 300) / 650), 0];

    // Pose: barrel into the screen, a little left and up towards the crosshair.
    const t = now / 1000;
    const small = this.id === 'pistol';
    const kick = this.kick;
    const R = mul(
      mul(rz(0.08 - tilt * 0.5 + kick * 0.05), rx(0.1 + kick * 0.22 - tilt * 0.2 - drop * 0.5)),
      mul(ry(0.28 + this.sway[0] * 0.02), [0, 0, 1, 0, 1, 0, -1, 0, 0]),
    );
    // A narrow lens with the gun further off keeps its near end from ballooning.
    const base = small ? [4.6, -7.7, -25] : [5.35, -9.3, -25];
    const T0 = rot(R, -m.hold[0], -m.hold[1], 0);
    const T = [
      base[0] + T0[0] + this.sway[0] + Math.sin(t * 0.9) * 0.08,
      base[1] + T0[1] + this.sway[1] + Math.sin(t * 1.8) * 0.12 - tilt * 2.2 - drop * 9,
      base[2] + T0[2] + kick * 1.6,
    ];
    const flash = now < this.flashUntil;
    const f = Math.min(this.w * 2.4, this.h * 1.2);
    const cx = this.w / 2, cy = this.h / 2;
    const fs = faces(m, R, T, { persp: f, cx, cy, moves, bright: flash ? 1.25 : 1 });

    const g = this.g;
    g.clearRect(0, 0, this.w, this.h);
    g.lineJoin = 'round';
    g.lineWidth = 1;
    g.strokeStyle = 'rgba(0,0,0,0.4)';
    for (const fc of fs) {
      g.beginPath();
      g.moveTo(fc.pts[0][0], fc.pts[0][1]);
      for (let i = 1; i < 4; i++) g.lineTo(fc.pts[i][0], fc.pts[i][1]);
      g.closePath();
      g.fillStyle = fc.fill;
      g.fill();
      g.stroke();
    }
    if (flash) this.drawFlash(m, R, T, f, cx, cy);
  }

  drawFlash(m, R, T, f, cx, cy) {
    const p = rot(R, m.muzzle[0] + 0.6, m.muzzle[1], m.muzzle[2]);
    const x = p[0] + T[0], y = p[1] + T[1], z = p[2] + T[2];
    if (z > -0.5) return;
    const sx = cx + (f * x) / -z, sy = cy - (f * y) / -z;
    const r = (f * (m.kick > 0.6 ? 2.6 : 1.8)) / -z;
    const g = this.g;
    g.save();
    g.translate(sx, sy);
    g.rotate(Math.random() * Math.PI);
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, r);
    grad.addColorStop(0, 'rgba(255,255,235,1)');
    grad.addColorStop(0.35, 'rgba(255,214,10,0.95)');
    grad.addColorStop(1, 'rgba(255,120,20,0)');
    g.fillStyle = grad;
    g.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2, rr = i % 2 ? r * 0.42 : r;
      g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    g.closePath();
    g.fill();
    g.restore();
  }
}
