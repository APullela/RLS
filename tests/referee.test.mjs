import assert from 'node:assert/strict';
import { Referee } from '../js/referee.js';
import { WEAPONS, COLORS, PRESETS, colorOf, GRENADE, DROP, damageAt, zoneRadius, grenadeDamage, destination, distance, bearing, HEAL_MS, HEAL_HP, RESPAWN_MS, PROTECT_MS, GUN_ORDER, DRONE, DRONE_KINDS, droneBearing, SWAP_MS } from '../js/rules.js';
const COLORS_HUE = (i) => COLORS[i].hue;

// ~1e-4 deg lat = 11.1 m
const at = (dLatM, dLonM = 0) => ({ lat: 40 + dLatM / 111111, lon: -74 + dLonM / (111111 * Math.cos(40 * Math.PI / 180)), acc: 4 });

function setup({ mode = 'elim', weapons = {}, players = ['H', 'A'] } = {}) {
  let t = 1_000_000;
  const inbox = new Map();
  const ref = new Referee({
    hostId: 'H',
    now: () => t,
    send: (id, m) => { if (!inbox.has(id)) inbox.set(id, []); inbox.get(id).push(m); },
    broadcast: (m) => { for (const id of ref.players.keys()) { if (!inbox.has(id)) inbox.set(id, []); inbox.get(id).push(m); } },
  });
  const spots = { H: at(0), A: at(30), B: at(0, 30), C: at(-30) };
  for (const id of players) {
    ref.handle(id, { t: 'join', name: id, weapon: weapons[id] });
    ref.handle(id, { t: 'ready', ok: true });
    ref.handle(id, { t: 'pos', ...spots[id] });
  }
  const api = {
    ref, inbox,
    advance(ms) { t += ms; for (const id of ref.players.keys()) { const p = ref.players.get(id); if (p.pos) ref.handle(id, { t: 'pos', lat: p.pos.lat, lon: p.pos.lon, acc: 4 }); } ref.tick(); },
    last(id, type) { return (inbox.get(id) || []).filter((m) => m.t === type).at(-1); },
    p: (id) => ref.players.get(id),
    get now() { return t; },
  };
  if (mode !== 'elim') ref.handle('H', { t: 'settings', mode });
  return api;
}

const north = { heading: 0, person: true, hue: null };

// Lobby rules
{
  const g = setup();
  assert.equal(g.ref.players.size, 2);
  g.ref.handle('A', { t: 'settings', hp: 200 });
  assert.equal(g.ref.settings.hp, 100, 'only the host changes settings');
  g.ref.handle('H', { t: 'settings', hp: 999 });
  assert.equal(g.ref.settings.hp, 100, 'invalid values ignored');
  g.ref.handle('A', { t: 'weapon', weapon: 'sniper' });
  assert.equal(g.p('A').weapon, 'sniper');
  g.ref.handle('A', { t: 'weapon', weapon: 'bazooka' });
  assert.equal(g.p('A').weapon, 'sniper');
  assert.equal(g.ref.handle('Z', { t: 'join', name: 'Z' }), 'ok');
  // Colours: newcomers get the next free preset; a pick too close to someone else's is refused
  assert.deepEqual([g.p('H').color, g.p('A').color, g.p('Z').color], PRESETS.slice(0, 3));
  g.ref.handle('A', { t: 'color', color: colorOf(20) });
  assert.equal(g.p('A').color, PRESETS[1], 'orange-red is too close to the host\'s red');
  assert.match(g.last('A', 'colorNo').text, /Too close to H's Red/);
  g.ref.handle('A', { t: 'color', color: colorOf(300) });
  assert.equal(g.p('A').color, colorOf(300), 'magenta is clear of everyone');
  g.ref.handle('A', { t: 'color', color: 72 });
  assert.equal(g.p('A').color, colorOf(300), 'out of range ignored');
  g.ref.handle('A', { t: 'color', color: PRESETS[1] });
  {
    const late = setup();
    late.ref.handle('H', { t: 'start' });
    assert.equal(late.ref.handle('L', { t: 'join', name: 'Late' }), 'kick', 'no joining mid-round');
    assert.equal(late.last('L', 'reject').retry, true, 'but told to try again after it');
    late.ref.handle('A', { t: 'end' });
    assert.equal(late.ref.phase, 'scatter', 'only the host ends a round');
    late.ref.handle('H', { t: 'end' });
    assert.equal(late.ref.phase, 'lobby', 'the host calls it off');
    assert.equal(late.p('H').wins || 0, 0, 'nobody wins it');
    assert.equal(late.ref.handle('L', { t: 'join', name: 'Late' }), 'ok', 'now the late friend gets in');
  }
  g.ref.handle('H', { t: 'start' });
  assert.equal(g.ref.phase, 'lobby', 'cannot start while someone is not ready');
}

// Scatter, then fight; ammo, fire rate, reload
{
  const g = setup();
  g.ref.handle('H', { t: 'start' });
  assert.equal(g.ref.phase, 'scatter');
  g.ref.handle('H', { t: 'shot', ...north });
  assert.match(g.last('H', 'shot').reason, /locked/);
  g.advance(20000);
  assert.equal(g.ref.phase, 'playing');

  const rifle = WEAPONS.rifle;
  g.ref.handle('H', { t: 'shot', ...north });
  assert.equal(g.last('H', 'shot').hit, true);
  assert.equal(g.p('A').hp, 100 - damageAt(rifle, 30));
  const hp1 = g.p('A').hp;
  g.ref.handle('H', { t: 'shot', ...north }); // too soon: ignored
  assert.equal(g.p('A').hp, hp1);
  assert.equal(g.p('H').ammo, rifle.mag - 1);
  // Hiding with only an arm or face showing: the camera sees part of someone, GPS says it's A
  g.advance(rifle.fireMs);
  g.ref.handle('H', { t: 'shot', heading: 0, person: false, part: true, hue: null, head: true });
  assert.equal(g.last('H', 'shot').hit, true, 'part of A, GPS decides');
  assert.equal(g.last('H', 'shot').head, false, 'no headshot without the whole person');
  assert.equal(g.p('A').hp, hp1 - damageAt(rifle, 30));
  // A shirt in deep shadow read as some other colour: GPS still says A
  g.advance(rifle.fireMs);
  g.ref.handle('H', { t: 'shot', heading: 0, person: true, hue: 200 });
  assert.equal(g.last('H', 'shot').hit, true, 'a colour nobody wears no longer cancels the hit');
  assert.equal(g.p('A').hp, hp1 - 2 * damageAt(rifle, 30));
  g.advance(rifle.fireMs);
  g.ref.handle('H', { t: 'shot', heading: 90, person: false, part: true, hue: null });
  assert.equal(g.last('H', 'shot').hit, false, 'part of someone, but no player that way');
  g.p('H').ammo = rifle.mag - 1;

  // empty the magazine
  for (let i = 0; i < rifle.mag + 3; i++) { g.advance(rifle.fireMs); g.ref.handle('H', { t: 'shot', heading: 180, person: true, hue: null }); }
  assert.equal(g.p('H').ammo, 0);
  assert.match(g.last('H', 'shot').reason, /Empty/);
  g.ref.handle('H', { t: 'reload' });
  g.advance(500);
  g.ref.handle('H', { t: 'shot', ...north });
  assert.match(g.last('H', 'shot').reason, /Reloading/);
  g.advance(rifle.reloadMs);
  assert.equal(g.p('H').ammo, rifle.mag, 'reload refills');
}

// Headshots and falloff
{
  assert.ok(damageAt(WEAPONS.shotgun, 5) > damageAt(WEAPONS.shotgun, 25));
  assert.equal(damageAt(WEAPONS.sniper, 50, true), 140);
  assert.equal(damageAt(WEAPONS.rifle, 500), WEAPONS.rifle.minDmg);
  const g = setup({ weapons: { H: 'sniper' } });
  g.ref.handle('H', { t: 'start' }); g.advance(20000);
  g.ref.handle('H', { t: 'shot', ...north, head: true });
  const r = g.last('H', 'shot');
  assert.equal(r.killed, true, 'sniper headshot one-shots');
  assert.equal(g.ref.phase, 'over');
  assert.equal(g.ref.winner, 'H');
  const hurt = g.last('A', 'hurt');
  assert.ok(Math.abs(hurt.from - 180) < 1, 'victim learns the shot came from the south');
}

// Medkits: heal, and damage cancels healing
{
  const g = setup();
  g.ref.handle('H', { t: 'start' }); g.advance(20000);
  g.ref.handle('H', { t: 'shot', ...north });
  const after = g.p('A').hp;
  g.ref.handle('A', { t: 'heal' });
  assert.equal(g.p('A').medkits, 1);
  g.ref.handle('A', { t: 'shot', heading: 180, person: true, hue: null });
  assert.match(g.last('A', 'shot').reason, /Healing/);
  g.advance(HEAL_MS);
  assert.equal(g.p('A').hp, Math.min(100, after + HEAL_HP));

  g.advance(1000);
  g.ref.handle('H', { t: 'shot', ...north });
  g.ref.handle('A', { t: 'heal' });
  g.advance(500);
  g.ref.handle('H', { t: 'shot', ...north });
  assert.equal(g.p('A').healUntil, 0, 'hit while healing cancels it');
  assert.equal(g.p('A').medkits, 0);
}

// Deathmatch: respawn with protection, kill streak scan, time limit winner
{
  const g = setup({ mode: 'dm', weapons: { H: 'sniper' }, players: ['H', 'A', 'B'] });
  g.ref.handle('H', { t: 'start' }); g.advance(20000);
  g.ref.handle('H', { t: 'shot', ...north, head: true });
  assert.equal(g.p('A').alive, false);
  assert.equal(g.ref.phase, 'playing', 'deathmatch keeps going');
  g.advance(RESPAWN_MS);
  assert.equal(g.p('A').alive, true);
  assert.equal(g.p('A').hp, 100);
  g.advance(WEAPONS.sniper.fireMs);
  g.ref.handle('H', { t: 'shot', ...north, head: true });
  assert.match(g.last('H', 'shot').reason, /protected/);
  g.advance(6000);
  g.ref.handle('H', { t: 'shot', ...north, head: true });
  assert.equal(g.last('H', 'shot').killed, true);
  assert.equal(g.last('H', 'announce').text, 'Double kill');
  g.advance(WEAPONS.sniper.fireMs);
  g.ref.handle('H', { t: 'shot', heading: 90, person: true, hue: null, head: true });
  assert.equal(g.last('H', 'shot').killed, true);
  assert.match(g.last('H', 'announce').text, /Triple/);
  g.advance(1000);
  assert.equal(g.last('H', 'scan').targets.length, 0, 'everyone else is down');
  g.advance(RESPAWN_MS);
  const scan = g.last('H', 'scan');
  assert.ok(scan.targets.length === 2 && scan.targets[0].dist > 20, 'scan shows respawned enemies');
  g.advance(10 * 60000);
  assert.equal(g.ref.phase, 'over');
  assert.equal(g.ref.winner, 'H');
}

// Battle royale: zone shrinks and hurts players outside it
{
  const z = { r0: 200, r1: 30, t0: 0, t1: 1000 };
  assert.equal(zoneRadius(z, -5), 200);
  assert.equal(zoneRadius(z, 500), 115);
  assert.equal(zoneRadius(z, 2000), 30);
  const g = setup({ mode: 'br' });
  g.ref.handle('H', { t: 'settings', zone: 100 });
  g.ref.handle('H', { t: 'start' });
  assert.ok(g.ref.zone, 'zone placed');
  g.advance(20000);
  // A walks 300 m north (slowly, so it isn't rejected as a GPS jump)
  for (let i = 1; i <= 30; i++) { g.ref.handle('A', { t: 'pos', ...at(30 + i * 10) }); g.advance(1000); }
  assert.ok(g.p('A').hp < 100, 'outside the zone loses HP');
  assert.equal(g.p('H').hp, 100, 'inside the zone is safe');
  assert.equal(g.last('A', 'hurt').zone, true);
}

// Disconnects end an elimination game; GPS teleport is ignored
{
  const g = setup();
  g.ref.handle('H', { t: 'start' }); g.advance(20000);
  const before = g.p('A').pos;
  g.ref.handle('A', { t: 'pos', ...at(5000) });
  assert.equal(g.p('A').pos.lat, before.lat, 'teleport ignored');
  g.ref.handle('A', { t: 'bye' });
  assert.equal(g.ref.phase, 'over');
  assert.equal(g.ref.winner, 'H');
  g.ref.handle('H', { t: 'again' });
  assert.equal(g.ref.phase, 'lobby');
}

// Reconnecting: a dropped player keeps their spot for the grace period
{
  const g = setup({ players: [] });
  g.ref.handle('H', { t: 'join', name: 'H', token: 'th' });
  g.ref.handle('A', { t: 'join', name: 'A', token: 'ta' });
  for (const id of ['H', 'A']) { g.ref.handle(id, { t: 'ready', ok: true }); g.ref.handle(id, { t: 'pos', ...(id === 'H' ? at(0) : at(30)) }); }
  g.ref.handle('H', { t: 'start' }); g.advance(20000);
  g.ref.handle('H', { t: 'shot', ...north });
  const hpBefore = g.p('A').hp;
  g.ref.drop('A', 'lost connection');
  assert.equal(g.ref.phase, 'playing', 'a dropped player does not end the game');
  assert.equal(g.ref.publicState().players.find((p) => p.name === 'A').away, true);
  g.advance(10000);
  assert.equal(g.ref.handle('A2', { t: 'join', name: 'A', token: 'ta' }), 'ok', 'rejoin mid-game with the token');
  assert.equal(g.p('A2').hp, hpBefore, 'keeps HP after rejoining');
  assert.equal(g.p('A2').connected, true);
  assert.equal(g.ref.players.has('A'), false);
  assert.equal(g.ref.handle('X', { t: 'join', name: 'X', token: 'nope' }), 'kick', 'strangers still cannot join mid-game');
  g.ref.drop('A2', 'lost connection');
  g.advance(46000);
  assert.equal(g.ref.phase, 'over', 'not back in time: eliminated');
  assert.equal(g.ref.winner, 'H');
}

// Teams: balanced, friendly fire blocked, team victory
{
  const g = setup({ players: ['H', 'A', 'B', 'C'], weapons: { H: 'sniper' } });
  g.ref.handle('H', { t: 'settings', teams: 2 });
  const teams = ['H', 'A', 'B', 'C'].map((id) => g.p(id).team);
  assert.deepEqual(teams, [0, 1, 0, 1], 'teams balanced in join order');
  g.ref.handle('A', { t: 'team' });
  assert.equal(g.p('A').team, 0);
  g.ref.handle('A', { t: 'team' });
  assert.equal(g.p('A').team, 1);
  g.ref.handle('H', { t: 'start' }); g.advance(20000);
  // B (teammate, 30 m east) in view with B's shirt colour: blocked
  g.ref.handle('H', { t: 'shot', heading: 90, person: true, hue: COLORS_HUE(g.p('B').color) });
  assert.match(g.last('H', 'shot').reason, /Friendly/);
  assert.equal(g.p('B').hp, 100);
  // Same direction, no colour: B is the only one there but a teammate, so a miss
  g.advance(2000);
  g.ref.handle('H', { t: 'shot', heading: 90, person: true, hue: null });
  assert.equal(g.last('H', 'shot').hit, false);
  assert.match(g.last('H', 'shot').reason, /Friendly: that's B/, 'GPS says it is B');
  // Only part of B showing: GPS still says B, still blocked
  g.advance(2000);
  g.ref.handle('H', { t: 'shot', heading: 90, person: false, part: true, hue: null });
  assert.match(g.last('H', 'shot').reason, /Friendly: that's B/);
  // A shirt colour that names an enemy who isn't that way doesn't beat GPS either
  g.advance(2000);
  g.ref.handle('H', { t: 'shot', heading: 90, person: true, hue: COLORS_HUE(g.p('A').color) });
  assert.match(g.last('H', 'shot').reason, /Friendly: that's B/);
  assert.equal(g.p('A').hp, 100);
  assert.equal(g.p('B').hp, 100);
  g.p('H').ammo = WEAPONS.sniper.mag; // a fresh magazine: the sniper holds only 4
  // A (enemy, north) and C (enemy, south)
  g.advance(2000);
  g.ref.handle('H', { t: 'shot', ...north, head: true });
  assert.equal(g.last('H', 'shot').killed, true);
  assert.equal(g.ref.phase, 'playing', 'Bravo still has C');
  g.advance(2000);
  g.ref.handle('H', { t: 'shot', heading: 180, person: true, hue: null, head: true });
  assert.equal(g.ref.phase, 'over');
  assert.equal(g.ref.winnerTeam, 0, 'Alpha wins');
  assert.equal(g.ref.publicState().winnerTeam, 0);
}

// Teams: a teammate GPS puts in front of an enemy blocks the shot; one too close to tell apart is a miss
{
  const g = setup({ players: ['H', 'A', 'B', 'C'] });
  g.ref.handle('H', { t: 'settings', teams: 2 });
  g.ref.handle('H', { t: 'start' }); g.advance(20000);
  assert.equal(g.p('B').team, g.p('H').team);
  const toward = (deg, m) => at(m * Math.cos(deg * Math.PI / 180), m * Math.sin(deg * Math.PI / 180));
  const place = (id, pos) => { g.p(id).pos = { ...pos, t: g.now }; }; // (a teleport the referee would refuse)
  place('B', toward(0, 20));  // teammate dead ahead
  place('A', toward(25, 33)); // enemy just behind and to the right
  g.advance(1000);
  g.ref.handle('H', { t: 'shot', heading: 0, person: true, hue: null });
  assert.match(g.last('H', 'shot').reason, /Friendly: that's B/, 'B is the one ahead');
  g.advance(1000);
  g.ref.handle('H', { t: 'shot', heading: 0, person: true, hue: COLORS_HUE(g.p('A').color) });
  assert.equal(g.last('H', 'shot').hit, true, "A's shirt in the crosshair: A");
  assert.equal(g.last('H', 'shot').target, 'A');
  place('A', toward(8, 33));  // now right behind B
  g.advance(1000);
  const hpA = g.p('A').hp;
  g.ref.handle('H', { t: 'shot', heading: 3, person: true, hue: null });
  assert.match(g.last('H', 'shot').reason, /Too close to call/, 'teammate and enemy together, no colour: no shot');
  assert.equal(g.p('A').hp, hpA);
  assert.equal(g.p('B').hp, 100);
}

// Grenades: land where aimed, warn, hurt by distance, no team damage, half self damage
{
  assert.equal(grenadeDamage(0), GRENADE.dmg);
  assert.equal(grenadeDamage(GRENADE.radius + 1), 0);
  const d = destination(at(0), 0, 30);
  assert.ok(Math.abs(distance(at(0), d) - 30) < 0.5 && Math.abs(bearing(at(0), d)) < 0.5, 'destination 30 m north');

  const g = setup({ players: ['H', 'A', 'B'] });
  g.ref.handle('H', { t: 'start' });
  g.ref.handle('H', { t: 'grenade', heading: 0, dist: 30 });
  assert.match(g.last('H', 'shot').reason, /locked/);
  g.advance(20000);
  g.ref.handle('H', { t: 'grenade', heading: 0, dist: 30 }); // onto A, 30 m north
  assert.equal(g.p('H').grenades, 0);
  assert.ok(g.last('A', 'incoming'), 'A is warned');
  assert.equal(g.last('B', 'incoming'), undefined, 'B (30 m east, ~42 m away) is not');
  g.ref.handle('H', { t: 'grenade', heading: 0, dist: 30 });
  assert.match(g.last('H', 'shot').reason, /No grenades/);
  g.advance(1000);
  assert.equal(g.p('A').hp, 100, 'fuse still burning');
  g.advance(2000);
  assert.ok(g.p('A').hp < 100 && g.p('A').hp >= 100 - GRENADE.dmg, `A took grenade damage (${g.p('A').hp})`);
  assert.equal(g.p('B').hp, 100);
  assert.ok(g.last('B', 'boom'), 'B hears the blast');
  assert.equal(g.last('A', 'hurt').cause, 'Grenade');

  // Self damage is halved
  const s2 = setup({ mode: 'dm' });
  s2.ref.handle('H', { t: 'start' }); s2.advance(20000);
  s2.ref.handle('H', { t: 'grenade', heading: 180, dist: 8 });
  s2.advance(3000);
  const selfHp = s2.p('H').hp;
  assert.ok(selfHp < 100 && selfHp > 100 - GRENADE.dmg, `thrower hurt by own blast, halved (${selfHp})`);
}

// Supply drops and armour
{
  const g = setup({ weapons: { H: 'sniper' } });
  g.ref.handle('H', { t: 'start' }); g.advance(20000);
  // Pin the random spot (bearing 90°, 7.5 m from the players' midpoint), so nobody is close enough to claim it at once
  const random = Math.random;
  Math.random = () => 0.25;
  g.advance(DROP.firstMs);
  Math.random = random;
  assert.equal(g.ref.drops.length, 1, 'a crate appears');
  assert.equal(g.last('A', 'announce').text, 'Supply drop!');
  const crate = g.ref.drops[0];
  assert.ok(g.ref.publicState().drops[0].lat === crate.lat);
  // A walks onto the crate
  g.p('A').pos = { lat: crate.lat, lon: crate.lon, acc: 4, t: g.now };
  g.ref.tick();
  assert.equal(g.ref.drops.length, 0, 'claimed');
  assert.equal(g.p('A').armor, 50);
  assert.equal(g.last('A', 'loot').items[0], 'Armour +50');
  // Armour soaks half of a sniper body shot (70 -> 35 armour, 35 HP)
  g.p('A').pos = { ...at(30), t: g.now };
  g.ref.handle('H', { t: 'shot', ...north });
  assert.equal(g.p('A').armor, 15);
  assert.equal(g.p('A').hp, 100 - 35);
}

// Practice: one player, any detected person is a target, nothing ends the round
{
  let t = 5_000_000;
  const out = [];
  const ref = new Referee({ hostId: 'me', practice: true, now: () => t, send: (id, m) => out.push(m), broadcast: (m) => out.push(m) });
  ref.handle('me', { t: 'join', name: 'Solo', weapon: 'pistol' });
  ref.handle('me', { t: 'ready', ok: true });
  ref.handle('me', { t: 'start' });
  assert.equal(ref.phase, 'scatter', 'practice starts alone');
  t += 30000; ref.tick();
  assert.equal(ref.phase, 'playing');
  ref.handle('me', { t: 'shot', heading: 0, person: true, head: true });
  const r = out.filter((m) => m.t === 'shot').at(-1);
  assert.equal(r.hit, true);
  assert.equal(r.dmg, damageAt(WEAPONS.pistol, 20, true));
  t += 1000;
  ref.drones = []; // no practice drone in the way of the deliberate miss
  ref.handle('me', { t: 'shot', heading: 0, person: false });
  assert.equal(out.filter((m) => m.t === 'shot').at(-1).hit, false);
  // Part of someone (skin, half hidden) is a target too, but never a headshot
  t += 1000;
  ref.handle('me', { t: 'shot', heading: 0, person: false, part: true, head: true });
  const pr = out.filter((m) => m.t === 'shot').at(-1);
  assert.equal(pr.hit, true, 'part of a person is a practice target');
  assert.equal(pr.target, 'Target');
  assert.equal(pr.head, false);
  assert.equal(pr.dmg, damageAt(WEAPONS.pistol, 20, false));
  t += 60000; ref.tick();
  assert.equal(ref.phase, 'playing', 'practice keeps going for its round');
  t += 30000; ref.tick();
  assert.equal(ref.phase, 'over', 'the drone hunt round ends on time');
  assert.equal(ref.winner, 'me');
  ref.handle('me', { t: 'rematch' });
  assert.equal(ref.phase, 'scatter', 'Play again starts another hunt at once');
  assert.equal(ref.players.get('me').stats.kills, 0);
  t += 120000; ref.tick(); ref.tick();
  assert.equal(ref.phase, 'over');
  ref.handle('me', { t: 'again' });
  assert.equal(ref.phase, 'lobby', 'and can go back to the lobby');
}

// Practice drones: appear once the fight starts, go down to shots at their bearing and height, fly off if ignored
{
  let t = 6_000_000;
  const out = [];
  const ref = new Referee({ hostId: 'me', practice: true, now: () => t, send: (id, m) => out.push(m), broadcast: (m) => out.push(m) });
  ref.handle('me', { t: 'join', name: 'Solo', weapon: 'rifle' });
  ref.handle('me', { t: 'ready', ok: true });
  ref.handle('me', { t: 'start' });
  t += 21000; ref.tick();
  assert.equal(ref.phase, 'playing');
  assert.equal(ref.drones.length, 0, 'no drone the instant the fight starts');
  t += DRONE.firstMs; ref.tick();
  assert.equal(ref.drones.length, 1, 'a drone appears');
  assert.equal(ref.publicState().drones.length, 1, 'drones are public in practice');
  const d = ref.drones[0];
  const shoot = (heading, pitch) => { t += 300; ref.handle('me', { t: 'shot', heading, pitch, person: false }); return out.filter((m) => m.t === 'shot').at(-1); };
  assert.equal(shoot((droneBearing(d, t + 300) + 40) % 360, d.el).hit, false, 'a shot 40° off misses');
  assert.equal(shoot(droneBearing(d, t + 300), d.el + 20).hit, false, 'a shot 20° too high misses');
  let r, hits = 0;
  while (ref.drones.includes(d) && hits < 10) {
    r = shoot(droneBearing(d, t + 300), d.el);
    assert.equal(r.hit, true, 'on target');
    assert.equal(r.drone, d.id);
    hits++;
  }
  assert.equal(r.killed, true);
  assert.equal(hits, Math.ceil(DRONE.hp / damageAt(WEAPONS.rifle, DRONE.dist, false)), 'rifle needs the expected hits');
  assert.equal(ref.players.get('me').stats.kills, 1, 'drone kills count');
  t += DRONE.everyMs; ref.tick();
  assert.ok(ref.drones.length >= 1, 'another drone comes');
  t += DRONE.lifeMs + 1; ref.tick();
  assert.ok(ref.drones.every((x) => t < x.until), 'ignored drones fly off');
  assert.equal(ref.phase, 'playing');
  const multi = new Referee({ hostId: 'H', now: () => t, send: () => {}, broadcast: () => {} });
  assert.equal(multi.publicState().drones, undefined, 'no drones outside practice');
}

// Gun game: each kill swaps the weapon, only a pistol kill on the last level wins, own weapons come back after
{
  const g = setup({ mode: 'gun', weapons: { H: 'sniper', A: 'smg' } });
  g.ref.handle('H', { t: 'settings', drops: 0 }); // no armour from crates muddying the kills
  g.ref.handle('H', { t: 'start' });
  assert.equal(g.p('H').weapon, GUN_ORDER[0], 'everyone starts on the first weapon');
  assert.equal(g.p('A').weapon, GUN_ORDER[0]);
  g.advance(20000);
  const killA = () => {
    g.p('A').hp = 1;
    const before = g.p('H').weapon;
    g.ref.handle('H', { t: 'shot', ...north });
    assert.equal(g.last('H', 'shot').killed, true, `kill with the ${before}`);
    g.advance(RESPAWN_MS);
    assert.equal(g.p('A').alive, true, 'victim respawns');
    g.advance(PROTECT_MS + 100);
  };
  killA();
  assert.equal(g.p('H').weapon, 'smg');
  assert.equal(g.p('H').level, 1);
  assert.equal(g.p('H').ammo, WEAPONS.smg.mag, 'fresh magazine for the new weapon');
  assert.equal(g.last('H', 'kit').mag, WEAPONS.smg.mag);
  assert.match(g.last('H', 'announce').text, /SMG/);
  assert.equal(g.ref.publicState().players.find((q) => q.id === 'H').level, 1, 'level is public');
  killA(); killA(); killA();
  assert.equal(g.p('H').weapon, 'pistol');
  assert.match(g.last('H', 'announce').text, /final/);
  // A grenade kill on the last level does not win
  g.p('A').hp = 1;
  g.ref.handle('H', { t: 'grenade', heading: 0, dist: 30 });
  g.advance(GRENADE.fuseMs + 300);
  assert.equal(g.p('A').alive, false, 'grenade killed A');
  assert.equal(g.ref.phase, 'playing', 'only a pistol kill wins');
  assert.equal(g.p('H').weapon, 'pistol');
  g.advance(RESPAWN_MS); g.advance(PROTECT_MS + 100);
  g.p('A').hp = 1;
  g.ref.handle('H', { t: 'shot', ...north });
  g.ref.tick();
  assert.equal(g.ref.phase, 'over');
  assert.equal(g.ref.winner, 'H');
  g.ref.handle('H', { t: 'again' });
  assert.equal(g.p('H').weapon, 'sniper', 'own weapon back in the lobby');
  assert.equal(g.p('A').weapon, 'smg');
  assert.equal(g.p('H').level, 0);
}

// Gun game: on time, the highest level wins; with teams, a final kill wins it for the team
{
  const g = setup({ mode: 'gun' });
  g.ref.handle('H', { t: 'settings', drops: 0 });
  g.ref.handle('H', { t: 'start' }); g.advance(20000);
  g.p('A').hp = 1;
  g.ref.handle('H', { t: 'shot', ...north });
  assert.equal(g.p('H').level, 1);
  g.advance(10 * 60000);
  assert.equal(g.ref.phase, 'over');
  assert.equal(g.ref.winner, 'H', 'highest level wins when time runs out');

  const t = setup({ mode: 'gun', players: ['H', 'A', 'B', 'C'] });
  t.ref.handle('H', { t: 'settings', teams: 2 });
  t.ref.handle('H', { t: 'start' }); t.advance(20000);
  const hTeam = t.p('H').team;
  assert.notEqual(t.p('A').team, hTeam, 'A is an enemy');
  t.p('H').level = GUN_ORDER.length - 1;
  t.p('H').weapon = 'pistol';
  t.p('A').hp = 1;
  t.ref.handle('H', { t: 'shot', ...north });
  t.ref.tick();
  assert.equal(t.ref.phase, 'over');
  assert.equal(t.ref.winnerTeam, hTeam);
}


// Session wins: the round's winner (or the winning team) earns a win that lasts across rounds
{
  const g = setup();
  g.ref.handle('H', { t: 'start' });
  g.advance(20000);
  assert.equal(g.p('H').wins, 0);
  for (let i = 0; i < 12 && g.ref.phase === 'playing'; i++) { g.advance(WEAPONS.rifle.fireMs + 50); g.ref.handle('H', { t: 'shot', ...north }); }
  assert.equal(g.ref.phase, 'over');
  assert.equal(g.ref.winner, 'H');
  assert.equal(g.p('H').wins, 1, 'the winner gets a win');
  assert.equal(g.p('A').wins, 0);
  assert.equal(g.last('A', 'state').players.find((p) => p.id === 'H').wins, 1, 'wins are public');
  g.ref.handle('H', { t: 'again' });
  assert.equal(g.p('H').wins, 1, 'wins carry into the next round');

  const t = setup({ players: ['H', 'A', 'B', 'C'] });
  t.ref.handle('H', { t: 'settings', teams: 2 });
  t.ref.handle('H', { t: 'start' });
  t.advance(20000);
  assert.equal(t.ref.phase, 'playing');
  for (const p of t.ref.players.values()) if (p.team !== t.p('H').team) { p.alive = false; p.hp = 0; }
  t.ref.checkEnd(t.now);
  assert.equal(t.ref.phase, 'over');
  for (const p of t.ref.players.values()) assert.equal(p.wins, p.team === t.p('H').team ? 1 : 0, `team win for ${p.id}`);
}

// Kill cam: the shooter's photo reaches the player they took out, or everyone when it ends the round
{
  const g = setup({ players: ['H', 'A', 'B'] });
  g.ref.handle('H', { t: 'start' });
  g.advance(20000);
  const jpeg = 'data:image/jpeg;base64,' + 'A'.repeat(2000);
  g.ref.handle('A', { t: 'photo', img: jpeg });
  assert.equal(g.last('H', 'photo'), undefined, 'no kill, no photo');
  const killA = () => { for (let i = 0; i < 12 && g.p('A').alive; i++) { g.advance(WEAPONS.rifle.fireMs + 50); g.ref.handle('H', { t: 'shot', ...north }); } };
  killA();
  assert.equal(g.p('A').alive, false);
  assert.equal(g.ref.phase, 'playing', 'B is still in');
  g.ref.handle('H', { t: 'photo', img: 'data:image/png;base64,AAAA' });
  g.ref.handle('H', { t: 'photo', img: 'data:image/jpeg;base64,' + 'A'.repeat(70000) });
  assert.equal(g.last('A', 'photo'), undefined, 'only small JPEGs are passed on');
  g.ref.handle('H', { t: 'photo', img: jpeg });
  const ph = g.last('A', 'photo');
  assert.equal(ph?.img, jpeg, 'the victim gets the photo');
  assert.equal(ph.by, 'H');
  assert.equal(ph.victimId, 'A');
  assert.equal(ph.final, undefined);
  assert.equal(g.last('B', 'photo'), undefined, 'nobody else does mid-round');
  g.ref.handle('H', { t: 'photo', img: jpeg + 'B' });
  assert.equal(g.last('A', 'photo').img, jpeg, 'one photo per kill');

  // the last kill ends the round: its photo goes to everyone
  for (let i = 0; i < 12 && g.p('B').alive; i++) { g.advance(WEAPONS.rifle.fireMs + 50); g.ref.handle('H', { t: 'shot', heading: 90, person: true, hue: null }); }
  assert.equal(g.ref.phase, 'over');
  g.advance(PROTECT_MS + 6000);
  g.ref.handle('H', { t: 'photo', img: jpeg });
  assert.equal(g.last('B', 'photo'), undefined, 'too late');
}
{
  const g = setup();
  g.ref.handle('H', { t: 'start' });
  g.advance(20000);
  for (let i = 0; i < 12 && g.p('A').alive; i++) { g.advance(WEAPONS.rifle.fireMs + 50); g.ref.handle('H', { t: 'shot', ...north }); }
  assert.equal(g.ref.phase, 'over');
  const jpeg = 'data:image/jpeg;base64,' + 'C'.repeat(500);
  g.ref.handle('H', { t: 'photo', img: jpeg });
  for (const id of ['H', 'A']) {
    const ph = g.last(id, 'photo');
    assert.equal(ph?.final, true, `final shot sent to ${id}`);
    assert.equal(ph.victim, 'A');
  }
}

// Team games: each player hears where their teammates are, never where the enemy is
{
  const g = setup({ players: ['H', 'A', 'B', 'C'] });
  g.ref.handle('H', { t: 'settings', teams: 2 });
  g.ref.handle('H', { t: 'start' });
  g.advance(1000);
  for (const id of ['H', 'A', 'B', 'C']) {
    const m = g.last(id, 'mates');
    const want = [...g.ref.players.values()].filter((p) => p.team === g.p(id).team && p.id !== id).map((p) => p.id);
    assert.deepEqual(m?.list.map((x) => x.id).sort(), want.sort(), `${id} hears only teammates`);
    for (const x of m.list) {
      assert.equal(x.dist, Math.round(distance(g.p(id).pos, g.p(x.id).pos)));
      assert.equal(x.bearing, Math.round(bearing(g.p(id).pos, g.p(x.id).pos)));
    }
  }
  const n = g.inbox.get('H').filter((m) => m.t === 'mates').length;
  g.advance(250);
  assert.equal(g.inbox.get('H').filter((m) => m.t === 'mates').length, n, 'about once a second');
}
{
  const g = setup({ players: ['H', 'A', 'B'] });
  g.ref.handle('H', { t: 'start' });
  g.advance(1500);
  assert.equal(g.last('H', 'mates'), undefined, 'free-for-all has no teammates');
}

// The host can remove a player from the lobby; nobody else can, and not once the round is on
{
  const g = setup({ players: ['H', 'A', 'B'] });
  assert.equal(g.ref.handle('A', { t: 'remove', id: 'B' }), undefined);
  assert.ok(g.p('B'), 'only the host removes players');
  assert.deepEqual(g.ref.handle('H', { t: 'remove', id: 'B' }), { kick: 'B' });
  assert.equal(g.p('B'), undefined);
  assert.match(g.last('B', 'reject').text, /removed/);
  assert.equal(g.last('A', 'state').players.length, 2, 'everyone sees them gone');
  assert.equal(g.ref.handle('H', { t: 'remove', id: 'H' }), undefined, "the host can't remove themself");
  g.ref.handle('H', { t: 'start' });
  assert.equal(g.ref.phase, 'scatter');
  assert.equal(g.ref.handle('H', { t: 'remove', id: 'A' }), undefined, 'not once the round is on');
  assert.ok(g.p('A'));
}

// Sidearm: swap to the pistol and back, each weapon keeping its magazine
{
  const g = setup({ weapons: { H: 'sniper' } });
  g.ref.handle('H', { t: 'swap' });
  assert.equal(g.p('H').weapon, 'sniper', 'no swapping in the lobby');
  g.ref.handle('H', { t: 'start' });
  g.advance(20000);
  g.ref.handle('H', { t: 'shot', ...north });
  assert.equal(g.p('H').ammo, WEAPONS.sniper.mag - 1);
  g.advance(WEAPONS.sniper.fireMs);
  g.ref.handle('H', { t: 'swap' });
  assert.equal(g.p('H').weapon, 'pistol');
  assert.equal(g.p('H').ammo, WEAPONS.pistol.mag, 'a full pistol');
  assert.equal(g.last('H', 'kit').weapon, 'pistol');
  assert.equal(g.last('A', 'state').players.find((p) => p.id === 'H').weapon, 'pistol', 'others see the pistol');
  const hp = g.p('A').hp;
  g.ref.handle('H', { t: 'shot', ...north });
  assert.match(g.last('H', 'shot').reason, /Switching/);
  assert.equal(g.p('A').hp, hp, 'no shot while drawing');
  g.advance(SWAP_MS);
  g.ref.handle('H', { t: 'shot', ...north });
  assert.equal(g.last('H', 'shot').hit, true, 'the pistol fires');
  assert.equal(g.p('A').hp, hp - damageAt(WEAPONS.pistol, 30));
  assert.equal(g.p('H').ammo, WEAPONS.pistol.mag - 1);
  // a reload is dropped with the weapon
  g.ref.handle('H', { t: 'reload' });
  assert.ok(g.p('H').reloadUntil);
  g.ref.handle('H', { t: 'swap' });
  assert.equal(g.p('H').weapon, 'sniper');
  assert.equal(g.p('H').ammo, WEAPONS.sniper.mag - 1, 'the sniper kept its magazine');
  assert.equal(g.p('H').reloadUntil, 0);
  g.ref.handle('H', { t: 'swap' });
  assert.equal(g.p('H').ammo, WEAPONS.pistol.mag - 1, 'and so did the pistol');
}
// A new life starts on your own weapon; gun game and pistol players don't swap
{
  const g = setup({ mode: 'dm', weapons: { H: 'sniper', A: 'smg' } });
  g.ref.handle('H', { t: 'start' });
  g.advance(20000);
  g.ref.handle('A', { t: 'swap' });
  assert.equal(g.p('A').weapon, 'pistol');
  for (let i = 0; i < 4 && g.p('A').alive; i++) { g.advance(WEAPONS.sniper.fireMs + 50); g.ref.handle('H', { t: 'shot', ...north }); }
  assert.equal(g.p('A').alive, false);
  g.advance(RESPAWN_MS);
  g.advance(300);
  assert.equal(g.p('A').alive, true);
  assert.equal(g.p('A').weapon, 'smg', 'respawned with the SMG');
  assert.equal(g.p('A').ammo, WEAPONS.smg.mag);

  const p = setup({ weapons: { H: 'pistol' } });
  p.ref.handle('H', { t: 'start' });
  p.ref.handle('H', { t: 'swap' });
  assert.equal(p.p('H').weapon, 'pistol', 'a pistol player has nothing to swap to');

  const gg = setup({ mode: 'gun' });
  gg.ref.handle('H', { t: 'settings', drops: false });
  gg.ref.handle('H', { t: 'start' });
  gg.advance(20000);
  gg.ref.handle('H', { t: 'swap' });
  assert.equal(gg.p('H').weapon, GUN_ORDER[0], 'gun game sets the weapon');
}

// Rematch: straight into another round with the same players and settings
{
  const g = setup();
  const playRound = () => {
    g.ref.handle('H', { t: 'start' });
    g.advance(20000);
    for (let i = 0; i < 12 && g.p('A').alive; i++) { g.advance(WEAPONS.rifle.fireMs + 50); g.ref.handle('H', { t: 'shot', ...north }); }
  };
  playRound();
  assert.equal(g.ref.phase, 'over');
  g.ref.handle('A', { t: 'rematch' });
  assert.equal(g.ref.phase, 'over', 'only the host calls a rematch');
  g.ref.handle('H', { t: 'rematch' });
  assert.equal(g.ref.phase, 'scatter');
  assert.equal(g.p('A').alive, true);
  assert.equal(g.p('A').hp, 100);
  assert.equal(g.p('H').stats.kills, 0, 'fresh stats');
  assert.equal(g.p('H').wins, 1, 'session wins carry on');
  assert.equal(g.last('A', 'state').phase, 'scatter', 'players go straight to the new round');
  g.advance(20000);
  for (let i = 0; i < 12 && g.p('A').alive; i++) { g.advance(WEAPONS.rifle.fireMs + 50); g.ref.handle('H', { t: 'shot', ...north }); }
  assert.equal(g.ref.phase, 'over');
  assert.equal(g.p('H').wins, 2);
  g.ref.handle('A', { t: 'ready', ok: false });
  g.ref.handle('H', { t: 'rematch' });
  assert.equal(g.ref.phase, 'lobby', "someone isn't ready: wait in the lobby");
  assert.equal(g.last('A', 'state').phase, 'lobby');
}

// Kill feed lines carry who, with what, and whether it was a headshot
{
  const g = setup({ weapons: { H: 'sniper' } });
  g.ref.handle('H', { t: 'start' });
  g.advance(20000);
  g.ref.handle('H', { t: 'shot', ...north, head: true });
  const f = g.inbox.get('A').filter((m) => m.t === 'feed' && m.kill).at(-1);
  assert.equal(g.p('A').alive, false, 'a sniper headshot is one shot');
  assert.ok(g.inbox.get('A').some((m) => m.t === 'feed' && m.text === 'First blood: H'), 'first blood is news for everyone');
  assert.deepEqual(f.kill, { by: 'H', byId: 'H', byColor: g.p('H').color, to: 'A', toId: 'A', toColor: g.p('A').color, weapon: 'sniper', head: true });
  assert.match(f.text, /H ⊕ A \(Sniper\)/, 'plain text too, for older clients');
}

// Near misses: a shot toward an enemy that misses them is heard, with where it came from
{
  const g = setup({ players: ['H', 'A', 'B'] });
  g.ref.handle('H', { t: 'start' });
  g.advance(20000);
  const whizzes = (id) => (g.inbox.get(id) || []).filter((m) => m.t === 'whizz').length;
  g.ref.handle('H', { t: 'shot', heading: 5, person: false, hue: null }); // nobody in the crosshair
  const w = g.last('A', 'whizz');
  assert.ok(w, 'A, 30 m north, hears the shot go past');
  assert.equal(w.from, 180, 'from the south, where H is');
  assert.equal(w.dist, 30);
  assert.equal(g.last('B', 'whizz'), undefined, 'B, off to the east, does not');
  g.advance(WEAPONS.rifle.fireMs + 10);
  g.ref.handle('H', { t: 'shot', heading: 5, person: false, hue: null });
  assert.equal(whizzes('A'), 1, 'rapid fire does not flood the warning');
  g.advance(1000);
  g.ref.handle('H', { t: 'shot', ...north });
  assert.equal(g.last('H', 'shot').hit, true);
  assert.equal(whizzes('A'), 1, 'a hit is felt, not heard');
  g.advance(1000);
  g.ref.handle('H', { t: 'shot', heading: 90, person: false, hue: null });
  assert.equal(whizzes('B'), 1, 'B hears one aimed their way');
}

// Team pings go to teammates, placed from where the pinger stands; never to the enemy
{
  const g = setup({ players: ['H', 'A', 'B', 'C'] });
  g.ref.handle('H', { t: 'settings', teams: 2 });
  g.ref.handle('H', { t: 'start' });
  g.advance(1000);
  g.ref.handle('H', { t: 'mark', heading: 45 });
  const mate = [...g.ref.players.values()].find((p) => p.id !== 'H' && p.team === g.p('H').team);
  const foes = [...g.ref.players.values()].filter((p) => p.team !== g.p('H').team);
  const m = g.last(mate.id, 'mark');
  assert.equal(m.heading, 45);
  assert.equal(m.by, 'H');
  assert.equal(m.dist, Math.round(distance(mate.pos, g.p('H').pos)));
  assert.equal(m.bearing, Math.round(bearing(mate.pos, g.p('H').pos)));
  for (const f of foes) assert.equal(g.last(f.id, 'mark'), undefined, 'enemies never see pings');
  assert.equal(g.last('H', 'mark').self, true, 'the pinger sees their own');
  g.ref.handle('H', { t: 'mark', heading: 90 });
  assert.equal(g.last(mate.id, 'mark').heading, 45, 'one ping per 1.5 s');
  g.advance(1600);
  g.ref.handle('H', { t: 'mark', heading: 450 });
  assert.equal(g.last(mate.id, 'mark').heading, 90, 'headings are normalised');
}
{
  const g = setup();
  g.ref.handle('H', { t: 'start' });
  g.advance(1000);
  g.ref.handle('H', { t: 'mark', heading: 45 });
  assert.equal(g.last('A', 'mark'), undefined, 'no pings in free-for-all');
}

// Kill medals: first blood, headshot and long shot; payback on whoever last took you out
{
  const g = setup({ mode: 'dm', players: ['H', 'A', 'B'], weapons: { H: 'sniper', A: 'sniper' } });
  g.ref.handle('H', { t: 'start' });
  g.advance(20000);
  Object.assign(g.p('A').pos, at(60)); // walked there (a sudden jump would be refused)
  g.ref.handle('H', { t: 'shot', ...north, head: true });
  assert.equal(g.p('A').alive, false);
  assert.deepEqual(g.last('H', 'medals').list, ['First blood', 'Headshot', 'Long shot']);
  g.advance(RESPAWN_MS + 500);
  assert.equal(g.p('A').alive, true, 'A is back');
  g.ref.handle('A', { t: 'shot', heading: 180, person: true, hue: null, head: true });
  assert.equal(g.p('H').alive, false);
  assert.deepEqual(g.last('A', 'medals').list, ['Payback', 'Headshot', 'Long shot'], 'first blood only once a round');
  g.advance(RESPAWN_MS + 500);
  g.advance(PROTECT_MS);
  g.ref.handle('A', { t: 'shot', heading: 180, person: true, hue: null, head: true });
  assert.deepEqual(g.last('A', 'medals').list, ['Headshot', 'Long shot'], 'payback once per death');
}

// Bounty: three kills in a row show you to your foes, roughly; ending it pays
{
  const g = setup({ mode: 'dm', players: ['H', 'A', 'B'], weapons: { H: 'sniper', B: 'sniper' } });
  g.ref.handle('H', { t: 'start' });
  g.advance(20000);
  const wanteds = (id) => (g.inbox.get(id) || []).filter((m) => m.t === 'wanted');
  for (let k = 1; k <= 3; k++) {
    g.ref.handle('H', { t: 'shot', ...north, head: true });
    assert.equal(g.p('A').alive, false, `kill ${k}`);
    assert.equal(g.ref.publicState().players.find((p) => p.id === 'H').wanted, k >= 3);
    if (k < 3) { g.advance(RESPAWN_MS + 500); g.advance(PROTECT_MS); }
  }
  assert.match(g.last('B', 'feed').text, /Bounty on H/);
  assert.equal(g.p('H').stats.streak, 3, 'best streak of the round, for the On fire award');
  g.advance(1000);
  const w = g.last('B', 'wanted');
  assert.ok(w, 'B is shown where H is');
  assert.equal(w.id, 'H');
  assert.equal(w.bearing, 270, 'H is west of B');
  assert.equal(w.dist, 30);
  assert.equal(wanteds('H').length, 0, 'never shown to themselves');
  assert.equal(g.last('H', 'revealed').seen, 1, 'but told they were seen, and by how many');
  assert.equal(wanteds('A').length, 0, 'not to the dead');
  g.advance(3000);
  assert.equal(wanteds('B').length, 1, 'every 10 s, not every tick');
  g.advance(7500);
  assert.equal(wanteds('B').length, 2);
  g.p('B').hp = 50;
  g.p('B').ammo = 1;
  g.ref.handle('B', { t: 'shot', heading: 270, person: true, hue: null, head: true });
  assert.equal(g.p('H').alive, false);
  assert.deepEqual(g.last('B', 'medals').list, ['Bounty claimed', 'Headshot']);
  assert.equal(g.p('B').stats.bounties, 1, 'counted for the Bounty hunter award');
  assert.equal(g.p('B').hp, 75, 'heals 25');
  assert.equal(g.p('B').ammo, WEAPONS.sniper.mag, 'full magazine');
  assert.ok((g.inbox.get('A') || []).some((m) => m.t === 'feed' && /B claimed the bounty on H/.test(m.text)));
  g.advance(12000);
  assert.equal(wanteds('B').length, 2, 'no more once the bounty is claimed');
}

// Teams: only the other team is shown a bounty
{
  const g = setup({ mode: 'dm', players: ['H', 'A', 'B', 'C'], weapons: { H: 'sniper' } });
  g.ref.handle('H', { t: 'settings', teams: 2 });
  g.ref.handle('H', { t: 'start' });
  g.advance(20000);
  const h = g.p('H');
  h.streak = 3;
  g.advance(1000);
  for (const q of g.ref.players.values()) {
    if (q === h) continue;
    assert.equal(!!g.last(q.id, 'wanted'), q.team !== h.team, `${q.id} ${q.team === h.team ? 'is a teammate' : 'is a foe'}`);
  }
}

// King of the hill: hold it alone to score; contested stops the clock; first to 60 s wins
{
  const g = setup({ mode: 'hill' });
  g.ref.handle('H', { t: 'start' });
  assert.equal(g.ref.publicState().hill, null, 'no hill to wait on while spreading out');
  g.advance(20000);
  const hill = g.ref.publicState().hill;
  assert.ok(hill, 'the hill appears when the fight starts');
  assert.ok(distance(hill, at(15)) < 0.5, 'halfway between the players');
  g.advance(1000);
  assert.equal(g.p('H').stats.hill + g.p('A').stats.hill, 0, 'nobody on the hill yet');
  Object.assign(g.p('H').pos, at(14));
  g.advance(1000);
  assert.equal(g.p('H').stats.hill, 1);
  assert.equal(g.ref.publicState().hill.holder, 'H');
  assert.equal(g.last('H', 'announce').text, 'Hill captured');
  assert.match(g.last('A', 'feed').text, /H took the hill/);
  Object.assign(g.p('A').pos, at(17));
  g.advance(1000);
  assert.equal(g.p('H').stats.hill, 1, 'contested: no score');
  assert.equal(g.p('A').stats.hill, 0);
  assert.equal(g.ref.publicState().hill.contested, true);
  assert.equal(g.last('A', 'announce').text, 'Contested!');
  Object.assign(g.p('A').pos, at(40));
  for (let i = 0; i < 58; i++) g.advance(1000);
  assert.equal(g.p('H').stats.hill, 59);
  assert.equal(g.ref.phase, 'playing');
  g.advance(1000);
  assert.equal(g.ref.phase, 'over', 'first to 60 wins');
  assert.equal(g.ref.winner, 'H');
}
{
  const g = setup({ mode: 'hill', players: ['H', 'A', 'B', 'C'] });
  g.ref.handle('H', { t: 'settings', teams: 2 });
  g.ref.handle('H', { t: 'start' });
  const ps = [...g.ref.players.values()];
  const t0 = ps.filter((p) => p.team === 0), t1 = ps.filter((p) => p.team === 1);
  g.advance(20000);
  const hill = g.ref.hill;
  for (const p of ps) Object.assign(p.pos, destination(hill, 90, 40)); // all off the hill
  g.ref.hillScore = [0, 0]; for (const p of ps) p.stats.hill = 0;
  for (const p of t0) Object.assign(p.pos, destination(hill, 0, 3));
  g.advance(1000);
  assert.deepEqual(g.ref.hillScore, [1, 0], 'two teammates on it score the team one second');
  assert.ok(t0.every((p) => p.stats.hill === 1), 'and each of them a second');
  Object.assign(t1[0].pos, destination(hill, 180, 3));
  g.advance(1000);
  assert.deepEqual(g.ref.hillScore, [1, 0], 'contested by the other team');
  assert.equal(g.ref.publicState().hill.contested, true);
  g.advance(10 * 60000);
  assert.equal(g.ref.phase, 'over');
  assert.equal(g.ref.winnerTeam, 0, 'most hill time when the clock runs out');
}

// Practice drone kinds: a scout adds 5 s to the clock, a heavy counts 3, and each is hit at its own size
{
  let t = 7_000_000;
  const out = [];
  const ref = new Referee({ hostId: 'me', practice: true, now: () => t, send: (id, m) => out.push(m), broadcast: (m) => out.push(m) });
  ref.handle('me', { t: 'join', name: 'Solo', weapon: 'rifle' });
  ref.handle('me', { t: 'ready', ok: true });
  ref.handle('me', { t: 'start' });
  t += 21000; ref.tick();
  const shoot = (heading, pitch) => { t += 300; ref.handle('me', { t: 'shot', heading, pitch, person: false }); return out.filter((m) => m.t === 'shot').at(-1); };
  const fly = (kind) => { const K = DRONE_KINDS[kind]; const d = { id: 900 + ref.drones.length, kind, size: K.size, b0: 100, t0: t, vb: 0, el: 10, hp: K.hp, max: K.hp, until: t + 60000 }; ref.drones = [d]; return d; };
  const down = (d) => { let r; for (let i = 0; i < 20 && ref.drones.includes(d); i++) r = shoot(100, 10); return r; };
  const ends = ref.endsAt;
  fly('scout');
  assert.equal(shoot(100 + 4.5, 10).hit, false, 'a scout is small: 4.5° off misses it');
  const rs = down(ref.drones[0]);
  assert.equal(rs.killed, true);
  assert.equal(rs.target, 'Scout');
  assert.equal(rs.bonus, 5000);
  assert.equal(ref.endsAt, ends + 5000, 'five more seconds');
  assert.equal(ref.players.get('me').stats.kills, 1);
  const h = fly('heavy');
  assert.equal(shoot(100 + 6.5, 10).hit, true, 'a heavy is big: 6.5° off still hits');
  const rh = down(h);
  assert.equal(rh.killed, true);
  assert.equal(rh.pts, 3);
  assert.equal(ref.players.get('me').stats.kills, 4, 'a heavy counts 3');
  assert.equal(ref.publicState().drones.length, 0);
  fly('heavy');
  assert.equal(ref.publicState().drones[0].max, DRONE_KINDS.heavy.hp, 'clients get each drone its own health bar');
}
console.log('all referee tests passed');
