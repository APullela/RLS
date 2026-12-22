import assert from 'node:assert/strict';
import { resolveShot, bearing, distance, nearestColor } from '../js/rules.js';

const now = 100000;
// ~1e-4 deg lat = 11.1 m
const at = (dLatM, dLonM, acc = 5) => ({ lat: 40 + dLatM / 111111, lon: -74 + dLonM / (111111 * Math.cos(40 * Math.PI / 180)), acc, t: now });
const P = (id, color, pos, extra = {}) => ({ id, color, alive: true, connected: true, pos, ...extra });

const me = P('me', 0, at(0, 0));
const north = P('n', 2, at(40, 0));     // green, 40 m north
const east = P('e', 4, at(0, 40));      // blue, 40 m east
const north2 = P('n2', 1, at(40, 4));   // yellow, near north player

assert.ok(Math.abs(bearing(me.pos, north.pos) - 0) < 0.5);
assert.ok(Math.abs(bearing(me.pos, east.pos) - 90) < 0.5);
assert.ok(Math.abs(distance(me.pos, north.pos) - 40) < 0.5);
assert.equal(nearestColor(350, [0, 2]), 0);
assert.equal(nearestColor(90, [0, 2]), -1);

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
// In-between hue (teal 205, Cyan 188 vs Blue 228) is ambiguous only when both colours are playing
assert.equal(nearestColor(205, [4]), 4);
assert.equal(nearestColor(205, [3, 4]), null);
const cyanEast = P('c', 3, at(0, 40));
const blueNorth = P('b', 4, at(40, 0));
const teal = (o) => resolveShot({ shooter: me, now, players: [me, cyanEast, blueNorth], person: true, heading: 0, hue: 205, ...o });
assert.equal(teal({}).target.id, 'b', 'ambiguous colour falls back to GPS');
const blueNorth2 = P('b2', 3, at(40, 3));
assert.equal(resolveShot({ shooter: me, now, players: [me, blueNorth, blueNorth2], person: true, heading: 0, hue: 205 }).hit, false, 'ambiguous colour and two players close together = miss');

console.log('all rules tests passed');
