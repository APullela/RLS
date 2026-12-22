// Pure game rules: no DOM, no network. The host runs resolveShot() as referee.

// Six shirt colours, spread around the hue wheel so a camera can tell them apart.
export const COLORS = [
  { name: 'Red',     hex: '#ff3b30', hue: 0   },
  { name: 'Yellow',  hex: '#ffd60a', hue: 55  },
  { name: 'Green',   hex: '#30d158', hue: 125 },
  { name: 'Cyan',    hex: '#40c8e0', hue: 188 },
  { name: 'Blue',    hex: '#2f6bff', hue: 228 },
  { name: 'Magenta', hex: '#e040fb', hue: 295 },
];
export const MAX_PLAYERS = COLORS.length;
export const HUE_TOLERANCE = 25;   // degrees of hue a shirt may differ from its colour
export const STALE_MS = 12000;     // GPS fixes older than this are ignored
export const COOLDOWN_MS = 600;    // minimum time between shots, enforced by the host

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
export function aimAllowance(dist, accA, accB) {
  const err = Math.atan2((accA || 10) + (accB || 10), Math.max(dist, 1)) / RAD;
  return Math.min(45, 15 + err);
}

const miss = (reason) => ({ hit: false, reason });

/**
 * Decide a shot. Every input comes from sensors, never from the player:
 *  - person: did the shooter's camera see a person under the crosshair?
 *  - hue: dominant shirt hue of that person, or null if no clear colour
 *  - heading: compass direction the shooter's camera faced when they fired
 * players: [{ id, color, alive, connected, pos: { lat, lon, acc, t } }]
 */
export function resolveShot({ shooter, heading, person, hue, players, now, staleMs = STALE_MS }) {
  if (!person) return miss('Nobody in your crosshair');
  if (typeof heading !== 'number' || !Number.isFinite(heading)) return miss('No compass reading');
  if (!shooter.pos || now - shooter.pos.t > staleMs) return miss('Waiting for your GPS');

  const cands = players
    .filter(p => p.id !== shooter.id && p.alive && p.connected && p.pos && now - p.pos.t <= staleMs)
    .map(p => {
      const d = distance(shooter.pos, p.pos);
      return {
        p, dist: d,
        diff: angDiff(heading, bearing(shooter.pos, p.pos)),
        allow: aimAllowance(d, shooter.pos.acc, p.pos.acc),
      };
    })
    .filter(c => c.diff <= c.allow)
    .sort((a, b) => a.diff - b.diff);

  if (!cands.length) return miss('No player in that direction');

  const allowed = [...new Set(players.filter(p => p.id !== shooter.id).map(p => p.color))];
  const ci = typeof hue === 'number' && Number.isFinite(hue) ? nearestColor(hue, allowed) : null;
  if (ci !== null) {
    if (ci === -1) return miss("That shirt colour isn't a player's");
    const match = cands.find(c => c.p.color === ci);
    if (!match) return miss(`No ${COLORS[ci].name} player in that direction`);
    return { hit: true, target: match.p, dist: match.dist, by: 'gps+colour' };
  }

  // No readable (or an in-between) shirt colour: GPS alone, only when one player is clearly the one aimed at.
  if (cands.length === 1 || cands[1].diff - cands[0].diff >= 20) {
    return { hit: true, target: cands[0].p, dist: cands[0].dist, by: 'gps' };
  }
  return miss("Too close to call: couldn't read a shirt colour");
}
