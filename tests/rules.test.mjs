import assert from 'node:assert/strict';
import { resolveShot, bearing, distance, nearestColor, COLORS, PRESETS, MIN_HUE_GAP, colorOf, colorClash, freeColor, angDiff } from '../js/rules.js';
const [RED, YELLOW, GREEN, CYAN, BLUE] = PRESETS;

const now = 100000;
// ~1e-4 deg lat = 11.1 m
const at = (dLatM, dLonM, acc = 5) => ({ lat: 40 + dLatM / 111111, lon: -74 + dLonM / (111111 * Math.cos(40 * Math.PI / 180)), acc, t: now });
const P = (id, color, pos, extra = {}) => ({ id, color, alive: true, connected: true, pos, ...extra });

const me = P('me', RED, at(0, 0));
const north = P('n', GREEN, at(40, 0));     // green, 40 m north
const east = P('e', BLUE, at(0, 40));       // blue, 40 m east
const north2 = P('n2', YELLOW, at(40, 4));  // yellow, near north player

assert.ok(Math.abs(bearing(me.pos, north.pos) - 0) < 0.5);
assert.ok(Math.abs(bearing(me.pos, east.pos) - 90) < 0.5);
assert.ok(Math.abs(distance(me.pos, north.pos) - 40) < 0.5);
assert.equal(nearestColor(350, [RED, GREEN]), RED);
assert.equal(nearestColor(90, [RED, GREEN]), -1);

const shot = (o) => resolveShot({ shooter: me, now, players: [me, north, east], hue: null, person: true, heading: 0, ...o });
assert.equal(shot({}).target.id, 'n');
assert.equal(shot({ heading: 88 }).target.id, 'e');
assert.equal(shot({ person: false }).hit, false);
assert.equal(shot({ heading: 200 }).hit, false);
assert.equal(shot({ heading: null }).hit, false);
assert.equal(shot({ hue: 228 }).hit, false, 'blue shirt seen but blue player is east');
assert.equal(shot({ hue: 120 }).target.id, 'n');
assert.equal(shot({ hue: 30 }).hit, false, 'orange is nobody');

// Two players in the same direction: colour decides, no colour = miss
const two = (o) => resolveShot({ shooter: me, now, players: [me, north, north2], person: true, heading: 2, hue: null, ...o });
assert.equal(two({}).hit, false);
assert.equal(two({ hue: 58 }).target.id, 'n2');
assert.equal(two({ hue: 125 }).target.id, 'n');

// Dead, disconnected and stale players can't be hit
assert.equal(resolveShot({ shooter: me, now, players: [me, { ...north, alive: false }], person: true, heading: 0, hue: null }).hit, false);
assert.equal(resolveShot({ shooter: me, now, players: [me, { ...north, pos: { ...north.pos, t: now - 60000 } }], person: true, heading: 0, hue: null }).hit, false);
// In-between hue (210, Cyan 188 vs Blue 228) is ambiguous only when both colours are playing
assert.equal(nearestColor(210, [BLUE]), BLUE);
assert.equal(nearestColor(210, [CYAN, BLUE]), null);
const cyanEast = P('c', CYAN, at(0, 40));
const blueNorth = P('b', BLUE, at(40, 0));
const teal = (o) => resolveShot({ shooter: me, now, players: [me, cyanEast, blueNorth], person: true, heading: 0, hue: 210, ...o });
assert.equal(teal({}).target.id, 'b', 'ambiguous colour falls back to GPS');
const blueNorth2 = P('b2', CYAN, at(40, 3));
assert.equal(resolveShot({ shooter: me, now, players: [me, blueNorth, blueNorth2], person: true, heading: 0, hue: 210 }).hit, false, 'ambiguous colour and two players close together = miss');

// Custom colours: any hue in 5° steps, kept far enough apart to read
assert.equal(COLORS.length, 72);
assert.deepEqual(PRESETS.map((i) => COLORS[i].name), ['Red', 'Yellow', 'Green', 'Cyan', 'Blue', 'Magenta']);
assert.equal(colorOf(31), colorOf(30));
assert.equal(colorOf(-5), colorOf(355));
assert.equal(colorOf(358), RED);
for (let i = 0; i < COLORS.length; i++) for (let j = 0; j < COLORS.length; j++) {
  if (angDiff(COLORS[i].hue, COLORS[j].hue) >= MIN_HUE_GAP) assert.notEqual(COLORS[i].name, COLORS[j].name, 'colours far enough apart to play together have different names');
}
assert.equal(colorClash(colorOf(20), [RED, GREEN]), RED, 'orange-red is too close to red');
assert.equal(colorClash(colorOf(45), [RED, GREEN]), undefined, 'amber is clear of both');
assert.equal(freeColor([]), RED);
assert.equal(freeColor([RED]), YELLOW);
assert.equal(freeColor([RED, colorOf(30)]), GREEN, 'skips presets too close to an orange player');
const crowd = [0, 70, 145, 215, 290].map(colorOf);
assert.equal(Math.min(...crowd.map((c) => angDiff(COLORS[freeColor(crowd)].hue, COLORS[c].hue))), 35, 'no room left: the widest gap');
const orange = P('o', colorOf(30), at(40, 0));
assert.equal(resolveShot({ shooter: me, now, players: [me, orange, east], person: true, heading: 0, hue: 26 }).target.id, 'o', 'a custom orange shirt is read as that player');

console.log('all rules tests passed');
