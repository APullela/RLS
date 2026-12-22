// Pure game rules: no DOM, no network. The host runs resolveShot() as referee.

// Shirt colours: any hue in 5° steps, so players can match the shirt they own. A colour is its
// index here (hue = index × 5). Six well-spread ones are offered first. Two players' colours
// must be MIN_HUE_GAP apart so a camera can tell them apart.
export const HUE_STEP = 5;
export const MIN_HUE_GAP = 40;
// The original six keep their exact shade and hue (Cyan and Blue sit 2° off the 5° grid).
const PRESET = { 0: ['#ff3b30', 0], 55: ['#ffd60a', 55], 125: ['#30d158', 125], 190: ['#40c8e0', 188], 230: ['#2f6bff', 228], 295: ['#e040fb', 295] };
// Name bands are narrower than MIN_HUE_GAP, so two players never share a colour name.
const HUE_NAMES = [[10, 'Red'], [35, 'Orange'], [50, 'Amber'], [65, 'Yellow'], [90, 'Lime'], [130, 'Green'], [160, 'Jade'],
  [195, 'Cyan'], [215, 'Sky'], [245, 'Blue'], [270, 'Violet'], [285, 'Purple'], [310, 'Magenta'], [330, 'Pink'], [345, 'Rose'], [360, 'Red']];
function hueHex(h, s = 0.9, l = 0.56) {
  const a = s * Math.min(l, 1 - l);
  const f = (n) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return `#${[f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')}`;
}
export const COLORS = Array.from({ length: 360 / HUE_STEP }, (_, i) => {
  const [hex, hue] = PRESET[i * HUE_STEP] || [hueHex(i * HUE_STEP), i * HUE_STEP];
  return { name: HUE_NAMES.find(([top]) => hue <= top)[1], hex, hue };
});
export const PRESETS = Object.keys(PRESET).map((h) => h / HUE_STEP);
export const MAX_PLAYERS = 6;
/** The colour index closest to a hue in degrees. */
export const colorOf = (hue) => Math.round((((hue % 360) + 360) % 360) / HUE_STEP) % COLORS.length;
/** The first of `others` (colour indexes) too close to colour i for a camera to tell apart, if any. */
export function colorClash(i, others) {
  return others.find((o) => angDiff(COLORS[i].hue, COLORS[o].hue) < MIN_HUE_GAP);
}
/** A colour for a newcomer: the first preset clear of everyone, else the hue farthest from them all. */
export function freeColor(used) {
  const room = (i) => Math.min(360, ...used.map((u) => angDiff(COLORS[i].hue, COLORS[u].hue)));
  const preset = PRESETS.find((i) => room(i) >= MIN_HUE_GAP);
  if (preset != null) return preset;
  let best = 0;
  for (let i = 1; i < COLORS.length; i++) if (room(i) > room(best)) best = i;
  return best;
}
export const HUE_TOLERANCE = 25;   // degrees of hue a shirt may differ from its colour
export const STALE_MS = 12000;     // GPS fixes older than this are ignored

/**
 * Weapons. dmg is per hit at close range; it falls off linearly from range[0] to range[1]
 * metres down to minDmg. spread widens (or narrows) the aim allowance in degrees.
 * scope lists the zoom steps a tap on Scope goes through; sight picks the reticle.
 */
export const WEAPONS = {
  rifle:   { name: 'Rifle',   dmg: 14, minDmg: 7,  range: [35, 90],   mag: 24, reloadMs: 2200, fireMs: 190,  auto: true,  spread: 0,   head: 1.8, scope: [2], sight: 'acog', blurb: 'Full-auto all-rounder, 2× sight' },
  smg:     { name: 'SMG',     dmg: 9,  minDmg: 3,  range: [15, 45],   mag: 32, reloadMs: 1700, fireMs: 105,  auto: true,  spread: 4,   head: 1.6, scope: [], blurb: 'Sprays fast, short range' },
  shotgun: { name: 'Shotgun', dmg: 48, minDmg: 4,  range: [8, 30],    mag: 6,  reloadMs: 2800, fireMs: 850,  auto: false, spread: 10,  head: 1.4, scope: [], blurb: 'Brutal up close, forgiving aim' },
  sniper:  { name: 'Sniper',  dmg: 70, minDmg: 50, range: [150, 400], mag: 4,  reloadMs: 3200, fireMs: 1400, auto: false, spread: -4,  head: 2.0, scope: [4, 8], sight: 'sniper', blurb: '4× and 8× scope, one-shot headshots' },
  pistol:  { name: 'Pistol',  dmg: 22, minDmg: 9,  range: [20, 60],   mag: 12, reloadMs: 1400, fireMs: 300,  auto: false, spread: 2,   head: 2.0, scope: [], blurb: 'Quick reload, steady' },
};
export const WEAPON_IDS = Object.keys(WEAPONS);
export const DEFAULT_WEAPON = 'rifle';
export const SIDEARM = 'pistol';   // everyone also carries one; swap to it mid-round
export const SWAP_MS = 500;        // drawing the other weapon

/** Damage of one hit from weapon w at dist metres. */
export function damageAt(w, dist, head = false) {
  const [near, far] = w.range;
  const t = Math.min(1, Math.max(0, (dist - near) / (far - near)));
  const base = w.dmg + (w.minDmg - w.dmg) * t;
  return Math.max(1, Math.round(base * (head ? w.head : 1)));
}

export const MODES = {
  elim: { name: 'Elimination',  blurb: 'One life. Last player standing wins.' },
  dm:   { name: 'Deathmatch',   blurb: 'Respawn after 10 s. Most eliminations when time runs out wins.' },
  br:   { name: 'Battle royale', blurb: 'One life, and a GPS zone that shrinks. Outside it you lose HP.' },
  gun:  { name: 'Gun game',      blurb: 'Respawns. Every kill swaps your weapon for the next one. The first kill with the pistol wins.' },
  hill: { name: 'King of the hill', blurb: 'Respawns. When the fight starts, a hill (a GPS circle) appears in the middle of where everyone spread to. Score a second for every second you hold it alone; nobody scores while it is contested. First to 60 s wins.' },
};

/**
 * Practice drones: virtual targets that hover at a compass bearing and a height above the
 * horizon (degrees), drifting sideways. size is how far off centre (degrees) still hits.
 */
export const PRACTICE_MS = 90000; // one drone hunt round
export const DRONE = { max: 3, firstMs: 1500, everyMs: 3500, hp: 40, lifeMs: 30000, size: 5, drift: [2, 7], elev: [4, 16], dist: 25 };
/** Practice drone kinds: scouts are small and quick and add time; heavies are big, slow and tough, and count 3. */
export const DRONE_KINDS = {
  drone: { name: 'Drone', hp: 40, size: 5, drift: [2, 7], lifeMs: 30000, pts: 1, bonusMs: 0 },
  scout: { name: 'Scout', hp: 20, size: 3.5, drift: [9, 14], lifeMs: 14000, pts: 1, bonusMs: 5000 },
  heavy: { name: 'Heavy', hp: 110, size: 7, drift: [1, 2.5], lifeMs: 40000, pts: 3, bonusMs: 0 },
};
export function droneBearing(d, now) {
  return (((d.b0 + (d.vb * (now - d.t0)) / 1000) % 360) + 360) % 360;
}

/** Gun game: everyone starts on the first weapon and moves along one per kill. */
export const GUN_ORDER = ['rifle', 'smg', 'shotgun', 'sniper', 'pistol'];

export const MEDKITS = 2;          // per life
export const HEAL_MS = 3000;       // time to use a medkit
export const HEAL_HP = 40;
export const RESPAWN_MS = 10000;   // deathmatch
export const PROTECT_MS = 5000;    // spawn protection after a respawn
export const ZONE_DPS = 3;         // HP per second outside the zone
export const UAV_MS = 15000;       // scan length earned by a 3-kill streak
export const GRENADES = 1;         // per life
export const ARMOR_MAX = 100;      // armour soaks half of each hit until it runs out
export const HILL = { r: 12, target: 60 }; // metres; seconds to win
export const DROP = { firstMs: 45000, everyMs: 90000, lastsMs: 120000, reach: 8, max: 2 };
export const GRENADE = { fuseMs: 2500, radius: 9, dmg: 70, minDmg: 15, range: [8, 40], warn: 25 };

const RAD = Math.PI / 180;

/** Smallest difference between two angles in degrees (0..180). */
export function angDiff(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

export const HUE_MARGIN = 8;       // a hue must be this much closer to one colour than the next

/**
 * Index of the closest allowed colour to a hue, -1 if none is close enough,
 * or null if two colours are about equally close (can't tell which).
 */
export function nearestColor(hue, allowed) {
  const ds = allowed
    .map((i) => ({ i, d: angDiff(hue, COLORS[i].hue) }))
    .sort((a, b) => a.d - b.d);
  if (!ds.length || ds[0].d > HUE_TOLERANCE) return -1;
  if (ds[1] && ds[1].d <= HUE_TOLERANCE && ds[1].d - ds[0].d < HUE_MARGIN) return null;
  return ds[0].i;
}

/** Compass bearing in degrees from point a to point b ({lat, lon}). */
export function bearing(a, b) {
  const p1 = a.lat * RAD, p2 = b.lat * RAD, dl = (b.lon - a.lon) * RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

/** Distance in metres between two {lat, lon} points. */
export function distance(a, b) {
  const p1 = a.lat * RAD, p2 = b.lat * RAD;
  const dp = p2 - p1, dl = (b.lon - a.lon) * RAD;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

/**
 * How far off (degrees) your aim may be from a player's GPS bearing and still count.
 * 15 degrees for compass error, plus the angle the GPS uncertainty covers at that range.
 */
export function aimAllowance(dist, accA, accB, spread = 0) {
  const err = Math.atan2((accA || 10) + (accB || 10), Math.max(dist, 1)) / RAD;
  return Math.max(8, Math.min(50, 15 + err + spread));
}

const miss = (reason) => ({ hit: false, reason });

export const CLEAR_DEG = 20;  // GPS alone picks a player only when they are this much nearer the aim than the next
export const PART_AIM = 0.75; // only part of someone showing: GPS alone, within this share of the usual allowance
export const WIDE_AIM = 2;    // a shirt colour that names a player lets the aim be this many times further off...
export const WIDE_MAX = 70;   // ...but never more than this many degrees

/**
 * Decide a shot. Every input comes from sensors, never from the player:
 *  - person: did the shooter's camera see a person under the crosshair?
 *  - part: if not, did it see part of one (skin, or someone half hidden)? GPS alone decides those.
 *  - hue: dominant shirt hue of that person, or null if no clear colour
 *  - heading: compass direction the shooter's camera faced when they fired
 * players: [{ id, color, alive, connected, pos: { lat, lon, acc, t } }]
 *
 * In order: a shirt colour that names a player GPS puts that way; else the one player GPS clearly
 * puts nearest the aim, whatever colour the camera read (a shirt in shadow, skin, a jacket);
 * else a shirt colour that names a player a little further off than GPS alone allows.
 */
export function resolveShot({ shooter, heading, person, part = false, hue, players, now, staleMs = STALE_MS, spread = 0 }) {
  if (!person && !part) return miss('Nobody in your crosshair');
  if (typeof heading !== 'number' || !Number.isFinite(heading)) return miss('No compass reading');
  if (!shooter.pos || now - shooter.pos.t > staleMs) return miss('Waiting for your GPS');

  const live = players
    .filter(p => p.id !== shooter.id && p.alive && p.connected && p.pos && now - p.pos.t <= staleMs)
    .map(p => {
      const d = distance(shooter.pos, p.pos);
      return {
        p, dist: d,
        diff: angDiff(heading, bearing(shooter.pos, p.pos)),
        allow: aimAllowance(d, shooter.pos.acc, p.pos.acc, spread),
      };
    })
    .sort((a, b) => a.diff - b.diff);
  const cands = live.filter(c => c.diff <= c.allow * (person ? 1 : PART_AIM));
  const hit = (c, by) => ({ hit: true, target: c.p, dist: c.dist, by });

  // The shirt colour of the person in the crosshair, if it is clearly one player's.
  const read = person && typeof hue === 'number' && Number.isFinite(hue);
  const allowed = [...new Set(players.filter(p => p.id !== shooter.id).map(p => p.color))];
  const ci = read ? nearestColor(hue, allowed) : null;
  const named = ci != null && ci >= 0 ? ci : null;

  const match = named != null && cands.find(c => c.p.color === named);
  if (match) return hit(match, 'gps+colour');
  if (cands.length === 1 || (cands.length > 1 && cands[1].diff - cands[0].diff >= CLEAR_DEG)) return hit(cands[0], 'gps');
  // Their GPS (or your compass) is further out than it says, but the camera sees their shirt.
  const wide = named != null && live.find(c => c.p.color === named && c.diff <= Math.min(WIDE_MAX, c.allow * WIDE_AIM));
  if (wide) return hit(wide, 'colour+gps');

  if (!cands.length) return miss('No player in that direction');
  if (!person) return miss('Too close to call: only part of them showed');
  if (!read) return miss("Too close to call: couldn't read a shirt colour");
  return miss(ci === null ? "Too close to call: the shirt colour is between two players'" : "Too close to call: the shirt colour isn't one of theirs");
}

/** Zone radius at time now, shrinking linearly from r0 to r1 between t0 and t1. */
export function zoneRadius(z, now) {
  if (!z) return Infinity;
  if (now <= z.t0) return z.r0;
  if (now >= z.t1) return z.r1;
  return z.r0 + (z.r1 - z.r0) * ((now - z.t0) / (z.t1 - z.t0));
}

/** The point dist metres from a along compass bearing brg. */
export function destination(a, brg, dist) {
  const R = 6371000, d = dist / R, t = brg * RAD;
  const p1 = a.lat * RAD, l1 = a.lon * RAD;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
  const l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: p2 / RAD, lon: ((l2 / RAD + 540) % 360) - 180 };
}

/** Grenade damage at d metres from the blast (GPS error eats into the distance). */
export function grenadeDamage(d) {
  if (d > GRENADE.radius) return 0;
  return Math.round(GRENADE.minDmg + (GRENADE.dmg - GRENADE.minDmg) * (1 - d / GRENADE.radius));
}
