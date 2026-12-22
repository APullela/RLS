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
// A colour that doesn't fit (shadow, skin, a jacket over the shirt) no longer cancels a clear GPS hit
assert.equal(shot({ hue: 228 }).target.id, 'n', 'blue read, but the only player that way is north: GPS decides');
assert.equal(shot({ hue: 228 }).by, 'gps');
assert.equal(shot({ hue: 120 }).target.id, 'n');
assert.equal(shot({ hue: 120 }).by, 'gps+colour');
assert.equal(shot({ hue: 30 }).target.id, 'n', 'orange is nobody: GPS decides');
assert.equal(shot({ hue: 30, heading: 200 }).hit, false, 'still nobody that way');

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

// Part of someone (skin, half hidden): GPS alone, a little stricter, and never by colour
// north is 40 m away: allowance 15 + atan(10/40) = 29°
assert.equal(shot({ person: false, part: true }).target.id, 'n', 'only an arm showing: the one player that way');
assert.equal(shot({ person: false, part: true }).by, 'gps');
assert.equal(shot({ person: false, part: true, hue: 228 }).target.id, 'n', 'part shots ignore colour');
assert.equal(shot({ heading: 25 }).target.id, 'n');
assert.equal(shot({ heading: 25, person: false, part: true }).hit, false, 'part needs the aim within 3/4 of the allowance');
assert.equal(shot({ heading: 20, person: false, part: true }).target.id, 'n');
assert.equal(shot({ heading: 200, person: false, part: true }).reason, 'No player in that direction');
assert.match(two({ person: false, part: true }).reason, /only part of them/, 'two players that way: part can\'t tell which');
assert.equal(shot({ person: false, part: false }).reason, 'Nobody in your crosshair');

// The shirt names a player a little further off than GPS allows (their GPS or your compass is out)
assert.equal(shot({ heading: 45 }).hit, false, 'no colour: nobody within the allowance');
assert.equal(shot({ heading: 45, hue: 125 }).target.id, 'n', 'green read: north is 45° off, inside twice the allowance');
assert.equal(shot({ heading: 45, hue: 125 }).by, 'colour+gps');
assert.equal(shot({ heading: 45, hue: 228 }).target.id, 'e', 'blue read: east is 45° off');
assert.equal(shot({ heading: 300, hue: 125 }).hit, false, 'green read, but north is 60° off: too far even so');
assert.equal(shot({ heading: 305, hue: 125 }).target.id, 'n');
assert.equal(shot({ heading: 70, hue: 125 }).target.id, 'e', 'green read, but east is 20° off and north 70°: GPS');
assert.equal(shot({ heading: 45, hue: 125, person: false, part: true }).hit, false, 'part shots never use colour');
// GPS first: a clear GPS hit beats a colour that names someone further off
const green50 = P('g', GREEN, at(40 * Math.cos(50 * Math.PI / 180), 40 * Math.sin(50 * Math.PI / 180)));
const blue90 = P('b9', BLUE, at(0, 40));
assert.equal(resolveShot({ shooter: me, now, players: [me, green50, blue90], person: true, heading: 85, hue: 125 }).target.id, 'b9', 'green read 35° off, blue player 5° off: GPS');
// Miss reasons for crowds
assert.match(two({ hue: 228 }).reason, /isn't one of theirs/);
assert.match(two({ hue: null }).reason, /couldn't read/);
const cyanN = P('cn', CYAN, at(40, 0)), blueN = P('bn', BLUE, at(40, 3));
assert.match(resolveShot({ shooter: me, now, players: [me, cyanN, blueN], person: true, heading: 2, hue: 208 }).reason, /between two players/);

console.log('all rules tests passed');
