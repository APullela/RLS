// The host's referee: owns the authoritative game state and decides every shot.
// No DOM and no network: it talks through send/broadcast, so Node tests can drive it.

import {
  COLORS, MAX_PLAYERS, WEAPONS, DEFAULT_WEAPON, MODES, MEDKITS, HEAL_MS, HEAL_HP,
  SIDEARM, SWAP_MS, RESPAWN_MS, PROTECT_MS, ZONE_DPS, UAV_MS, STALE_MS, GRENADES, GRENADE, ARMOR_MAX, DROP, GUN_ORDER, DRONE, DRONE_KINDS, PRACTICE_MS, HILL,
  droneBearing, angDiff, resolveShot, damageAt, distance, bearing, zoneRadius, nearestColor, destination, grenadeDamage,
  colorClash, freeColor,
} from './rules.js';

export const TEAMS = [{ name: 'Alpha', hex: '#ff9f0a' }, { name: 'Bravo', hex: '#64d2ff' }];

const TIMEOUT_MS = 15000;   // a silent player is treated as gone
const MAX_SPEED = 15;       // m/s; faster GPS jumps are ignored as spoofing or glitches
const LAG_MS = 250;         // allowance for network delay on reloads and fire rate
const GRACE_MS = 45000;     // a dropped player has this long to reconnect mid-game
const PHOTO_MS = 10000;     // a kill-cam photo must follow its kill within this
const NEAR_MISS_DEG = 25;   // a shot this close to your bearing that misses you is heard going past
const WHIZZ_MS = 700;       // at most one near-miss warning per player in this time
const MARK_MS = 1500;       // team pings: at most one per player in this time
const WANTED_AT = 3;        // a streak this long puts a bounty on you: your foes are shown roughly where you are
const WANTED_MS = 10000;    // how often they are shown
const BOUNTY_HP = 25;       // ending a bounty heals this much and refills the magazine
const LONG_SHOT_M = 50;     // a kill from at least this far is a long shot
const PHOTO_MAX = 60000;    // characters in a kill-cam photo's data URL

const SETTINGS = {
  mode: Object.keys(MODES),
  hp: [100, 150, 200],
  minutes: [5, 10, 15],
  zone: [100, 200, 400],
  scatter: [10, 20, 30],
  teams: [0, 2],
  drops: [1, 0],
};

const STREAKS = { 2: 'Double kill', 3: 'Triple kill: scan unlocked', 4: 'Rampage', 5: 'Unstoppable' };

export class Referee {
  constructor({ hostId, send, broadcast, now = () => Date.now(), practice = false }) {
    this.hostId = hostId;
    this.practice = practice; // solo: any person in the crosshair counts as a target
    this.send = send;
    this.broadcast = broadcast;
    this.now = now;
    this.players = new Map();
    this.settings = { mode: 'elim', hp: 100, minutes: 10, zone: 200, scatter: 20, teams: 0, drops: 1 };
    this.phase = 'lobby';      // lobby -> scatter -> playing -> over
    this.phaseEnds = 0;        // scatter end
    this.endsAt = 0;           // time limit (dm, br)
    this.zone = null;
    this.winner = null;
    this.winnerTeam = null;
    this.lastZoneTick = 0;
    this.lastMates = 0;
    this.nades = [];           // grenades in flight
    this.drops = [];           // supply crates on the ground
    this.dropSeq = 0;
    this.nextDropAt = 0;
    this.drones = [];          // practice targets
    this.droneSeq = 0;
    this.nextDroneAt = 0;
    this.lastAim = null;       // practice: the last heading a shot was fired at
    this.dirty = false;
  }

  /* ---------- helpers ---------- */

  list() { return [...this.players.values()]; }
  weapon(p) { return WEAPONS[p.weapon] || WEAPONS[DEFAULT_WEAPON]; }
  feed(text) { this.broadcast({ t: 'feed', text }); }
  announce(id, text, kind = 'info', sub) { this.send(id, { t: 'announce', text, kind, ...(sub ? { sub } : {}) }); }
  get teams() { return this.settings.teams === 2; }
  get gunGame() { return this.settings.mode === 'gun'; }
  get respawns() { return this.settings.mode === 'dm' || this.settings.mode === 'hill' || this.gunGame; }
  /** Gun game: the player who has scored the final kill, if anyone. */
  gunWinner(ps) { return this.gunGame ? ps.find((p) => p.level >= GUN_ORDER.length) : null; }
  foes(a, b) { return a.id !== b.id && (!this.teams || a.team !== b.team); }

  /** The team with fewer players (ties go to Alpha). */
  smallerTeam(except = null) {
    const n = [0, 0];
    for (const q of this.list()) if (q !== except) n[q.team || 0]++;
    return n[1] < n[0] ? 1 : 0;
  }

  balanceTeams() {
    this.list().forEach((q, i) => { q.team = i % 2; });
  }

  freshLife(p) {
    if (!this.gunGame && p.pick) p.weapon = p.pick; // a new life starts on your own weapon
    p.mags = {};
    p.swapUntil = 0;
    p.hp = this.settings.hp;
    p.alive = true;
    p.ammo = this.weapon(p).mag;
    p.reloadUntil = 0;
    p.medkits = MEDKITS;
    p.grenades = GRENADES;
    p.armor = 0;
    p.healUntil = 0;
    p.respawnAt = 0;
    p.streak = 0;
    p.wantedAt = 0;
  }

  resetStats(p) {
    p.stats = { shots: 0, hits: 0, heads: 0, dmg: 0, kills: 0, deaths: 0, longest: 0, hill: 0, bounties: 0, streak: 0 };
    p.lastKilledBy = null;
    p.uavUntil = 0;
    p.protectedUntil = 0;
    p.tag = null;
  }

  publicState() {
    return {
      t: 'state',
      phase: this.phase,
      settings: this.settings,
      phaseEnds: this.phaseEnds,
      endsAt: this.endsAt,
      zone: this.zone,
      hill: this.hill ? { lat: this.hill.lat, lon: this.hill.lon, r: this.hill.r, holder: this.hillHolder, contested: this.hillContested, score: this.hillScore, target: HILL.target } : null,
      drops: this.drops.map((d) => ({ id: d.id, lat: d.lat, lon: d.lon, until: d.until })),
      winner: this.winner,
      winnerTeam: this.winnerTeam,
      practice: this.practice,
      drones: this.practice ? this.drones.map(({ id, b0, t0, vb, el, hp, max, until, kind, size }) => ({ id, b0, t0, vb, el, hp, max: max ?? DRONE.hp, until, kind, size })) : undefined,
      serverNow: this.now(),
      // No positions: nobody's phone learns where the others are.
      players: this.list().map((p) => ({
        id: p.id, name: p.name, color: p.color, weapon: p.weapon, team: p.team,
        hp: p.hp, alive: p.alive, connected: p.connected, away: !p.connected && p.goneSince > 0, ready: p.ready,
        respawnAt: p.respawnAt, protectedUntil: p.protectedUntil, healing: p.healUntil > 0,
        stats: p.stats, host: p.id === this.hostId, level: p.level || 0, wins: p.wins || 0,
        wanted: this.wanted(p),
      })),
    };
  }

  push() { this.dirty = false; this.broadcast(this.publicState()); }

  /** On a streak long enough to carry a bounty. */
  wanted(p) { return !this.practice && p.alive && (p.streak || 0) >= WANTED_AT; }

  /** Private details only the player needs: ammo, medkits, reload and heal timers. */
  sendKit(p) {
    this.send(p.id, {
      t: 'kit', weapon: p.weapon, ammo: p.ammo, mag: this.weapon(p).mag, reloadUntil: p.reloadUntil,
      medkits: p.medkits, grenades: p.grenades, armor: p.armor, healUntil: p.healUntil, serverNow: this.now(),
    });
  }

  /* ---------- messages ---------- */

  handle(from, msg) {
    if (!msg || typeof msg !== 'object') return;
    const now = this.now();
    const p = this.players.get(from);
    if (p) p.lastSeen = now;
    const isHost = from === this.hostId;

    switch (msg.t) {
      case 'join': return this.join(from, msg, now);
      case 'bye': if (p && !isHost) this.drop(from, 'left', true); return;
      case 'ping': return;
      case 'pos': if (p) this.position(p, msg, now); return;

      case 'color': {
        const c = msg.color;
        if (!p || this.phase !== 'lobby' || !Number.isInteger(c) || c < 0 || c >= COLORS.length) return;
        const others = this.list().filter((q) => q.id !== from);
        const clash = colorClash(c, others.map((q) => q.color));
        if (clash != null) {
          const who = others.find((q) => q.color === clash);
          this.send(from, { t: 'colorNo', text: `Too close to ${who.name}'s ${COLORS[clash].name}: the camera couldn't tell you apart.` });
          this.push(); // puts their picker back on the colour they still have
          return;
        }
        p.color = c; this.push();
        return;
      }
      case 'weapon':
        if (!p || this.phase !== 'lobby' || !WEAPONS[msg.weapon]) return;
        p.weapon = msg.weapon;
        p.pick = msg.weapon;
        p.ammo = this.weapon(p).mag;
        this.push(); this.sendKit(p);
        return;
      case 'ready':
        if (!p) return;
        p.ready = !!msg.ok; this.push();
        return;
      case 'settings': {
        if (!isHost || this.phase !== 'lobby') return;
        const hadTeams = this.teams;
        for (const [k, allowed] of Object.entries(SETTINGS)) {
          if (k in msg && allowed.includes(msg[k])) this.settings[k] = msg[k];
        }
        if (this.teams && !hadTeams) this.balanceTeams();
        this.list().forEach((q) => { q.hp = this.settings.hp; });
        this.push();
        return;
      }
      case 'start': return isHost && this.start(now);
      case 'remove': return isHost ? this.remove(msg.id) : undefined;
      case 'again':
        if (!isHost || this.phase !== 'over') return;
        this.toLobby();
        this.push();
        return;
      case 'end': // the host calls the round off: everyone back to the lobby, nobody wins it
        if (!isHost || this.practice || (this.phase !== 'playing' && this.phase !== 'scatter')) return;
        this.toLobby();
        this.feed('The host ended the round');
        this.push();
        return;
      case 'rematch': // straight into another round with the same players and settings
        if (!isHost || this.phase !== 'over') return;
        this.toLobby();
        if (!this.start(now)) this.push(); // someone isn't ready: wait in the lobby instead
        return;
      case 'team':
        if (!p || this.phase !== 'lobby' || !this.teams) return;
        p.team = p.team ? 0 : 1;
        this.push();
        return;
      case 'reload': if (p) this.reload(p, now); return;
      case 'swap': if (p) this.swap(p, now); return;
      case 'mark': if (p) this.mark(p, msg, now); return;
      case 'heal': if (p) this.heal(p, now); return;
      case 'grenade': if (p) this.throwNade(p, msg, now); return;
      case 'shot': if (p) this.shot(p, msg, now); return;
      case 'photo': if (p) this.photo(p, msg, now); return;
    }
  }

  join(from, msg, now) {
    if (this.players.has(from)) return;
    const token = typeof msg.token === 'string' ? msg.token.slice(0, 40) : '';
    const known = token && this.list().find((q) => q.token === token);
    if (known) return this.rebind(known, from, now);
    if (this.phase !== 'lobby') { this.send(from, { t: 'reject', retry: true, text: 'That round has already started. You can join once it ends and the host is back in the lobby: the code is filled in for you.' }); return 'kick'; }
    if (this.players.size >= MAX_PLAYERS) { this.send(from, { t: 'reject', text: `That game is full (${MAX_PLAYERS} players).` }); return 'kick'; }
    const color = freeColor(this.list().map((q) => q.color));
    const name = String(msg.name || 'Player').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Player';
    const weapon = WEAPONS[msg.weapon] ? msg.weapon : DEFAULT_WEAPON;
    const p = { id: from, token, name, color, weapon, pick: weapon, level: 0, wins: 0, team: this.smallerTeam(), connected: true, goneSince: 0, ready: false, lastSeen: now, lastShot: 0, pos: null };
    this.freshLife(p); this.resetStats(p);
    this.players.set(from, p);
    if (from !== this.hostId) this.feed(`${name} joined`);
    this.push(); this.sendKit(p);
    return 'ok';
  }

  position(p, msg, now) {
    const { lat, lon, acc } = msg;
    if (![lat, lon, acc].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    const next = { lat, lon, acc: Math.max(acc, 3), t: now };
    if (p.pos) {
      const dt = Math.max((now - p.pos.t) / 1000, 0.5);
      const jump = distance(p.pos, next) - (p.pos.acc + next.acc);
      if (jump / dt > MAX_SPEED) return; // impossible movement: ignore
    }
    p.pos = next;
  }

  /** Back to the lobby after a round: departed players go, everyone else gets their own weapon back. */
  toLobby() {
    this.phase = 'lobby';
    this.winner = null; this.winnerTeam = null; this.zone = null; this.endsAt = 0; this.drops = []; this.hill = null;
    for (const q of this.list()) if (!q.connected) this.players.delete(q.id);
    this.list().forEach((q) => {
      if (q.pick) q.weapon = q.pick; // gun game swapped weapons: give back each player's own choice
      q.level = 0;
      this.freshLife(q); this.resetStats(q); this.sendKit(q);
    });
  }

  /** Starts a round if everyone is ready; says whether it did. */
  start(now) {
    if (this.phase !== 'lobby') return false;
    const ps = this.list();
    if (ps.length < (this.practice ? 1 : 2) || ps.some((q) => !q.ready)) return false;
    if (this.teams && new Set(ps.map((q) => q.team)).size < 2) return false;
    ps.forEach((q) => {
      q.level = 0;
      if (this.gunGame) q.weapon = GUN_ORDER[0];
      this.freshLife(q); this.resetStats(q); this.sendKit(q);
    });
    this.winner = null;
    this.winnerTeam = null;
    this.phase = 'scatter';
    this.phaseEnds = now + this.settings.scatter * 1000;
    this.endsAt = this.practice ? this.phaseEnds + PRACTICE_MS
      : this.settings.mode === 'elim' ? 0 : this.phaseEnds + this.settings.minutes * 60000;
    this.zone = null;
    this.drops = [];
    this.firstBlood = false;
    this.hill = null; this.hillScore = [0, 0]; this.hillHolder = null; this.hillContested = false; this.lastHillTick = 0;
    this.nextDropAt = this.phaseEnds + DROP.firstMs;
    this.drones = [];
    this.nextDroneAt = this.phaseEnds + DRONE.firstMs;
    if (this.settings.mode === 'br') {
      // Centre on where the players are, not on any one of them.
      const located = ps.filter((q) => q.pos);
      if (located.length) {
        const lat = located.reduce((a, q) => a + q.pos.lat, 0) / located.length;
        const lon = located.reduce((a, q) => a + q.pos.lon, 0) / located.length;
        const r0 = this.settings.zone;
        this.zone = { lat, lon, r0, r1: Math.max(15, r0 * 0.15), t0: this.phaseEnds + 60000, t1: this.endsAt };
      }
    }
    this.push();
    return true;
  }

  reload(p, now) {
    this.settle(p, now);
    const w = this.weapon(p);
    if (!p.alive || p.reloadUntil || p.ammo >= w.mag) return;
    p.reloadUntil = now + w.reloadMs - LAG_MS;
    this.sendKit(p);
  }

  /** Switch between your own weapon and the pistol everyone carries; each keeps its magazine. */
  swap(p, now) {
    if (this.gunGame || !p.alive || (this.phase !== 'playing' && this.phase !== 'scatter')) return;
    this.settle(p, now);
    const main = p.pick || p.weapon;
    if (main === SIDEARM) return;
    const next = p.weapon === SIDEARM ? main : SIDEARM;
    p.mags[p.weapon] = p.ammo;
    p.weapon = next;
    p.ammo = p.mags[next] ?? WEAPONS[next].mag;
    p.reloadUntil = 0; // a reload in progress is dropped with the weapon
    p.swapUntil = now + SWAP_MS - LAG_MS;
    this.sendKit(p);
    this.push();
  }

  heal(p, now) {
    this.settle(p, now);
    if (!p.alive || p.healUntil || p.medkits <= 0 || p.hp >= this.settings.hp) return;
    if (this.phase !== 'playing' && this.phase !== 'scatter') return;
    p.medkits--;
    p.healUntil = now + HEAL_MS;
    this.sendKit(p); this.push();
  }

  /** Finish reloads and heals whose time has come. */
  settle(p, now) {
    if (p.reloadUntil && now >= p.reloadUntil) { p.reloadUntil = 0; p.ammo = this.weapon(p).mag; this.sendKit(p); }
    if (p.healUntil && now >= p.healUntil) {
      p.healUntil = 0;
      p.hp = Math.min(this.settings.hp, p.hp + HEAL_HP);
      this.sendKit(p); this.dirty = true;
    }
  }

  shot(shooter, msg, now) {
    if (!shooter.alive) return;
    const reply = (o) => this.send(shooter.id, { t: 'shot', ...o });
    if (this.phase === 'scatter') return reply({ hit: false, reason: 'Shooting is locked: spread out!' });
    if (this.phase !== 'playing') return;
    this.settle(shooter, now);
    const w = this.weapon(shooter);
    if (shooter.healUntil) return reply({ hit: false, reason: 'Healing…' });
    if (shooter.reloadUntil) return reply({ hit: false, reason: 'Reloading…', quiet: true });
    if (now < shooter.swapUntil) return reply({ hit: false, reason: 'Switching…', quiet: true, ammo: shooter.ammo });
    if (shooter.ammo <= 0) { this.sendKit(shooter); return reply({ hit: false, reason: 'Empty: reload!', quiet: true }); }
    if (now - shooter.lastShot < w.fireMs * 0.6) return; // faster than the weapon fires (40% allowance for lag)
    shooter.lastShot = now;
    shooter.ammo--;
    shooter.stats.shots++;
    shooter.protectedUntil = 0; // shooting ends spawn protection

    if (this.practice) {
      if (Number.isFinite(msg.heading)) this.lastAim = msg.heading;
      // Solo: anyone the camera sees is a target (damage as if 20 m away); otherwise drones.
      if (msg.person !== true) {
        const drone = this.droneAt(msg, w, now);
        if (!drone) return reply({ hit: false, reason: this.drones.length ? 'Missed: find a drone on the radar' : 'Nobody in your crosshair', ammo: shooter.ammo });
        const dmg = Math.min(drone.hp, damageAt(w, DRONE.dist, false));
        drone.hp -= dmg;
        shooter.stats.hits++;
        shooter.stats.dmg += dmg;
        const killed = drone.hp <= 0;
        const K = DRONE_KINDS[drone.kind] || DRONE_KINDS.drone;
        if (killed) {
          this.drones = this.drones.filter((d) => d !== drone);
          shooter.stats.kills += K.pts;
          if (K.bonusMs) this.endsAt += K.bonusMs;
          shooter.streak = (shooter.streak || 0) + 1;
          const s = STREAKS[Math.min(shooter.streak, 5)];
          if (shooter.streak >= 2 && s && shooter.streak !== 3) this.announce(shooter.id, s, 'streak');
        }
        this.dirty = true;
        return reply({ hit: true, target: K.name, drone: drone.id, kind: drone.kind || 'drone', pts: K.pts, bonus: killed ? K.bonusMs : 0, dmg, head: false, killed, dist: DRONE.dist, ammo: shooter.ammo });
      }
      const head = msg.head === true;
      shooter.stats.hits++;
      if (head) shooter.stats.heads++;
      const dmg = damageAt(w, 20, head);
      shooter.stats.dmg += dmg;
      return reply({ hit: true, target: 'Target', dmg, head, killed: false, dist: 20, ammo: shooter.ammo });
    }
    const hue = Number.isFinite(msg.hue) ? msg.hue : null;
    let players = this.list();
    if (this.teams) {
      // A teammate's shirt in the crosshair blocks the shot; otherwise only enemies count.
      if (hue != null && msg.person === true) {
        const ci = nearestColor(hue, [...new Set(players.filter((q) => q.id !== shooter.id).map((q) => q.color))]);
        const mate = ci != null && ci >= 0 && players.find((q) => q.color === ci && q.id !== shooter.id && !this.foes(shooter, q));
        if (mate) { reply({ hit: false, reason: `Friendly: that's ${mate.name}`, ammo: shooter.ammo }); return; }
      }
      players = players.filter((q) => q.id === shooter.id || this.foes(shooter, q));
    }
    const r = resolveShot({
      shooter,
      heading: msg.heading,
      person: msg.person === true,
      hue,
      players,
      now,
      spread: w.spread,
    });
    this.warnNear(shooter, msg.heading, r.hit ? r.target : null, w, now);
    if (!r.hit) { reply({ hit: false, reason: r.reason, ammo: shooter.ammo }); return; }

    const target = r.target;
    if (now < target.protectedUntil) { reply({ hit: false, reason: `${target.name} just respawned (protected)`, ammo: shooter.ammo }); return; }
    const head = msg.head === true;
    shooter.stats.hits++;
    if (head) shooter.stats.heads++;
    shooter.stats.longest = Math.max(shooter.stats.longest, Math.round(r.dist));
    const { dmg, killed } = this.damage(target, shooter, damageAt(w, r.dist, head), w.name, now, { head, dist: Math.round(r.dist) });
    this.checkEnd(now);
    if (killed) shooter.tag = { victim: target, t: now, dist: Math.round(r.dist), weapon: w.name, sent: false, final: this.phase === 'over' };
    // Everyone sees the new state before the shooter hears back: the host's own reply arrives at once,
    // and its kill-cam photo must not reach the victim before the news that they are down.
    this.push();
    reply({ hit: true, target: target.name, dmg, head, killed, dist: Math.round(r.dist), ammo: shooter.ammo });
  }

  /** Gunfire is heard: an enemy the shot went roughly toward, but didn't hit, learns where it came from. */
  warnNear(shooter, heading, hit, w, now) {
    if (!Number.isFinite(heading) || !shooter.pos || now - shooter.pos.t > STALE_MS) return;
    for (const q of this.list()) {
      if (q === shooter || q === hit || !q.alive || !q.connected || !this.foes(shooter, q)) continue;
      if (!q.pos || now - q.pos.t > STALE_MS || now - (q.lastWhizz || 0) < WHIZZ_MS) continue;
      const d = distance(shooter.pos, q.pos);
      if (d > Math.max(60, w.range[1]) || angDiff(heading, bearing(shooter.pos, q.pos)) > NEAR_MISS_DEG) continue;
      q.lastWhizz = now;
      this.send(q.id, { t: 'whizz', from: Math.round(bearing(q.pos, shooter.pos)), dist: Math.round(d) });
    }
  }

  /** Kill cam: the shooter's photo of their last kill goes to the player they hit, or to everyone if it ended the round. */
  photo(p, msg, now) {
    const tag = p.tag, img = msg.img;
    if (!tag || tag.sent || now - tag.t > PHOTO_MS) return;
    if (typeof img !== 'string' || img.length > PHOTO_MAX || !img.startsWith('data:image/jpeg;base64,')) return;
    tag.sent = true;
    const info = { t: 'photo', img, by: p.name, byId: p.id, victim: tag.victim.name, victimId: tag.victim.id, weapon: tag.weapon, dist: tag.dist };
    if (tag.final) this.broadcast({ ...info, final: true });
    else this.send(tag.victim.id, info);
  }

  /** Practice: the drone nearest the aim, if one is close enough to it in bearing and height. */
  droneAt(msg, w, now) {
    if (!Number.isFinite(msg.heading)) return null;
    const hasPitch = Number.isFinite(msg.pitch);
    return this.drones
      .map((d) => ({ d, tol: (d.size ?? DRONE.size) + Math.max(0, w.spread) * 0.5, off: Math.abs(angDiff(msg.heading, droneBearing(d, now))), up: hasPitch ? Math.abs(msg.pitch - d.el) : 0 }))
      .filter((x) => x.off <= x.tol && x.up <= x.tol + 3)
      .sort((a, b) => a.off + a.up - (b.off + b.up))[0]?.d || null;
  }

  /** Practice: keep a few drones in the air around the player; unshot ones fly off. */
  tickDrones(now) {
    const before = this.drones.length;
    this.drones = this.drones.filter((d) => now < d.until);
    if (this.drones.length !== before) this.dirty = true;
    if (this.drones.length >= DRONE.max || now < this.nextDroneAt) return;
    this.nextDroneAt = now + DRONE.everyMs;
    // Near where the player last aimed, so the first few are easy to find.
    const around = Number.isFinite(this.lastAim) ? this.lastAim : Math.random() * 360;
    const b0 = (around + (Math.random() - 0.5) * 220 + 360) % 360;
    // The first two are plain drones; after that, some scouts and heavies.
    const roll = Math.random();
    const kind = this.droneSeq < 2 ? 'drone' : roll < 0.22 ? 'scout' : roll < 0.36 ? 'heavy' : 'drone';
    const K = DRONE_KINDS[kind];
    const speed = K.drift[0] + Math.random() * (K.drift[1] - K.drift[0]);
    const el = Math.round(DRONE.elev[0] + Math.random() * (DRONE.elev[1] - DRONE.elev[0]));
    this.drones.push({ id: ++this.droneSeq, kind, size: K.size, b0, t0: now, vb: Math.random() < 0.5 ? -speed : speed, el, hp: K.hp, max: K.hp, until: now + K.lifeMs });
    this.dirty = true;
  }

  /** Apply damage from an attacker (a player, or null for the zone). Returns what was dealt. */
  damage(target, attacker, amount, cause, now, { head = false, zone = false, from, dist } = {}) {
    if (target.armor > 0 && !zone) {
      const soaked = Math.min(target.armor, Math.round(amount / 2));
      target.armor -= soaked;
      amount -= soaked;
      this.sendKit(target);
    }
    const dmg = Math.min(target.hp, amount);
    target.hp -= dmg;
    if (target.healUntil) { target.healUntil = 0; this.sendKit(target); } // damage cancels healing
    if (attacker && attacker !== target) attacker.stats.dmg += dmg;
    const dir = from !== undefined ? from : target.pos && attacker?.pos && attacker !== target ? bearing(target.pos, attacker.pos) : null;
    this.send(target.id, { t: 'hurt', by: zone ? 'the zone' : attacker === target ? 'your own grenade' : attacker?.name, byId: attacker?.id, dmg, hp: target.hp, head, from: dir, zone, cause, dist });
    const killed = target.hp <= 0;
    if (killed) this.kill(target, attacker === target ? null : attacker, { name: cause }, head, now, dist);
    this.dirty = true;
    return { dmg, killed };
  }

  throwNade(p, msg, now) {
    const reply = (text) => this.send(p.id, { t: 'shot', hit: false, reason: text });
    if (!p.alive) return;
    if (this.phase === 'scatter') return reply('Throwing is locked: spread out!');
    if (this.phase !== 'playing') return;
    if (p.grenades <= 0) return reply('No grenades left');
    if (!p.pos || now - p.pos.t > STALE_MS) return reply('Need GPS to throw');
    if (!Number.isFinite(msg.heading)) return reply('No compass reading');
    const dist = Math.min(GRENADE.range[1], Math.max(GRENADE.range[0], Number(msg.dist) || 20));
    p.grenades--;
    p.protectedUntil = 0;
    const at = destination(p.pos, msg.heading, dist);
    this.nades.push({ thrower: p, at, explodeAt: now + GRENADE.fuseMs });
    this.sendKit(p);
    this.send(p.id, { t: 'thrown', dist: Math.round(dist) });
    for (const q of this.list()) {
      if (q.id === p.id || !q.alive || !q.pos || now - q.pos.t > STALE_MS) continue;
      const d = distance(q.pos, at);
      if (d <= GRENADE.warn) this.send(q.id, { t: 'incoming', bearing: Math.round(bearing(q.pos, at)), dist: Math.round(d), fuse: GRENADE.fuseMs });
    }
  }

  explode(n, now) {
    const thrower = n.thrower;
    for (const q of this.list()) {
      if (!q.pos || now - q.pos.t > STALE_MS) continue;
      const d = distance(q.pos, n.at);
      if (d <= 60) this.send(q.id, { t: 'boom', bearing: Math.round(bearing(q.pos, n.at)), dist: Math.round(d) });
      if (!q.alive || !q.connected || now < q.protectedUntil) continue;
      if (thrower && q !== thrower && !this.foes(thrower, q)) continue; // no team damage
      let amount = grenadeDamage(Math.max(0, d - q.pos.acc * 0.5));
      if (q === thrower) amount = Math.round(amount / 2);
      if (amount > 0) {
        this.damage(q, thrower || null, amount, 'Grenade', now, { from: Math.round(bearing(q.pos, n.at)) });
      }
    }
    this.checkEnd(now);
  }

  kill(target, killer, w, head, now, dist) {
    const bounty = this.wanted(target);
    target.alive = false;
    target.stats.deaths++;
    target.streak = 0;
    target.healUntil = 0;
    if (killer) {
      killer.stats.kills++;
      killer.streak = (killer.streak || 0) + 1;
      killer.stats.streak = Math.max(killer.stats.streak || 0, killer.streak); // best of the round
      const s = STREAKS[Math.min(killer.streak, 5)];
      if (killer.streak >= 2 && s) this.announce(killer.id, s, 'streak');
      if (killer.streak === 3) killer.uavUntil = now + UAV_MS;
      // the text is for older clients; kill lets the feed draw names in shirt colours and the weapon
      const weapon = Object.keys(WEAPONS).find((id) => WEAPONS[id].name === w?.name) || (w?.name === 'Grenade' ? 'grenade' : null);
      this.broadcast({
        t: 'feed', text: `${killer.name} ${head ? '⊕' : '→'} ${target.name} (${w.name})`,
        kill: { by: killer.name, byId: killer.id, byColor: killer.color, to: target.name, toId: target.id, toColor: target.color, weapon, head: !!head },
      });
      this.medals(killer, target, { bounty, head, dist });
      if (killer.streak === WANTED_AT && this.wanted(killer)) {
        killer.wantedAt = 0; // shown to their foes on the next tick
        this.feed(`Bounty on ${killer.name}: ${WANTED_AT} kills in a row`);
      }
      if (this.gunGame) this.levelUp(killer, w);
    } else if (w?.name === 'Grenade') {
      this.feed(`${target.name} was caught by their own grenade`);
    }
    if (this.respawns) target.respawnAt = now + RESPAWN_MS;
    if (killer) target.lastKilledBy = killer.id;
  }

  /** Medals for the killer's screen. Ending a bounty also pays: health and a full magazine. */
  medals(killer, target, { bounty, head, dist }) {
    const list = [];
    if (bounty) {
      list.push('Bounty claimed');
      killer.stats.bounties = (killer.stats.bounties || 0) + 1;
      if (killer.alive) {
        killer.hp = Math.min(this.settings.hp, killer.hp + BOUNTY_HP);
        killer.ammo = this.weapon(killer).mag;
        killer.reloadUntil = 0;
        this.sendKit(killer);
      }
      this.feed(`${killer.name} claimed the bounty on ${target.name}`);
    }
    if (!this.firstBlood) { this.firstBlood = true; list.push('First blood'); this.feed(`First blood: ${killer.name}`); }
    if (killer.lastKilledBy === target.id) { killer.lastKilledBy = null; list.push('Payback'); this.feed(`${killer.name} got payback on ${target.name}`); }
    if (head) list.push('Headshot');
    if (dist >= LONG_SHOT_M) list.push('Long shot');
    if (list.length) this.send(killer.id, { t: 'medals', list, dist: dist ?? null, hp: bounty ? BOUNTY_HP : 0 });
  }

  /** Gun game: a kill moves the killer to the next weapon. On the last one, only a kill with it wins. */
  levelUp(p, w) {
    const last = GUN_ORDER.length - 1;
    if (p.level >= last) {
      if (w?.name === WEAPONS[GUN_ORDER[last]].name) p.level = GUN_ORDER.length; // checkEnd ends the round
      return;
    }
    p.level++;
    p.weapon = GUN_ORDER[p.level];
    p.ammo = this.weapon(p).mag;
    p.reloadUntil = 0;
    this.sendKit(p);
    const name = this.weapon(p).name;
    if (p.level === last) {
      this.send(p.id, { t: 'announce', text: `${name}: final level`, kind: 'level', sub: `One ${name.toLowerCase()} kill wins it` });
      this.feed(`${p.name} is on the ${name}: one kill from winning`);
    } else {
      this.send(p.id, { t: 'announce', text: `Level up: ${name}`, kind: 'level', sub: `Level ${p.level + 1} of ${GUN_ORDER.length}` });
    }
    this.dirty = true;
  }

  /** A player's connection is gone. Mid-game they get GRACE_MS to come back, unless they left on purpose. */
  drop(id, why, final = false) {
    const p = this.players.get(id);
    if (!p || (!p.connected && !final)) return;
    if (this.phase === 'lobby') this.players.delete(id);
    else {
      p.connected = false;
      if (final || this.phase === 'over') { p.alive = false; p.respawnAt = 0; p.goneSince = 0; }
      else p.goneSince = this.now();
    }
    this.feed(`${p.name} ${why}`);
    this.checkEnd(this.now());
    this.push();
  }

  /** The host takes a player out of the lobby (say, a phone stuck in setup). Returns who to disconnect. */
  remove(id) {
    const p = this.players.get(id);
    if (!p || id === this.hostId || this.phase !== 'lobby') return undefined;
    this.send(id, { t: 'reject', text: 'The host removed you from this game.' });
    this.players.delete(id);
    this.feed(`${p.name} was removed`);
    this.push();
    return { kick: id };
  }

  /** Same player, new connection (reloaded page, dropped signal, locked phone). */
  rebind(p, newId, now) {
    this.players.delete(p.id);
    p.id = newId;
    p.connected = true;
    p.goneSince = 0;
    p.lastSeen = now;
    this.players.set(newId, p);
    this.feed(`${p.name} is back`);
    this.push(); this.sendKit(p);
    return 'ok';
  }

  checkEnd(now) {
    if (this.practice) { // a timed drone hunt: nothing else ends it
      if (this.phase === 'playing' && this.endsAt && now >= this.endsAt) {
        this.phase = 'over';
        this.winner = this.list()[0]?.id ?? null;
        this.drones = [];
        this.dirty = true;
      }
      return;
    }
    if (this.phase !== 'playing' && this.phase !== 'scatter') return;
    const connected = this.list().filter((p) => p.connected || p.goneSince);
    let over = false;
    if (this.teams) return this.checkTeamEnd(now, connected);
    if (this.gunGame) {
      const champ = this.gunWinner(connected);
      over = !!champ || now >= this.endsAt || connected.length <= 1;
      if (over) {
        const ranked = [...connected].sort((a, b) => b.level - a.level || b.stats.kills - a.stats.kills || a.stats.deaths - b.stats.deaths);
        const tie = !champ && ranked[1] && ranked[1].level === ranked[0].level && ranked[1].stats.kills === ranked[0].stats.kills && ranked[1].stats.deaths === ranked[0].stats.deaths;
        this.winner = champ ? champ.id : tie ? null : ranked[0]?.id ?? null;
      }
    } else if (this.settings.mode === 'hill') {
      const top = [...connected].sort((a, b) => b.stats.hill - a.stats.hill || b.stats.kills - a.stats.kills);
      over = (top[0]?.stats.hill ?? 0) >= HILL.target || now >= this.endsAt || connected.length <= 1;
      if (over) {
        const tie = top[1] && top[1].stats.hill === top[0].stats.hill && top[1].stats.kills === top[0].stats.kills;
        this.winner = tie ? null : top[0]?.id ?? null;
      }
    } else if (this.settings.mode === 'dm') {
      over = now >= this.endsAt || connected.length <= 1;
      if (over) {
        const ranked = [...connected].sort((a, b) => b.stats.kills - a.stats.kills || a.stats.deaths - b.stats.deaths || b.stats.dmg - a.stats.dmg);
        const tie = ranked[1] && ranked[1].stats.kills === ranked[0].stats.kills && ranked[1].stats.deaths === ranked[0].stats.deaths && ranked[1].stats.dmg === ranked[0].stats.dmg;
        this.winner = tie ? null : ranked[0]?.id ?? null;
      }
    } else {
      const alive = connected.filter((p) => p.alive);
      if (alive.length <= 1) { over = true; this.winner = alive[0]?.id ?? null; }
      else if (this.endsAt && now >= this.endsAt) {
        over = true; // time's up in battle royale: most HP wins
        const ranked = [...alive].sort((a, b) => b.hp - a.hp);
        this.winner = ranked[0].hp > ranked[1].hp ? ranked[0].id : null;
      }
    }
    if (over) { this.phase = 'over'; this.awardWin(); this.dirty = true; }
  }

  /** A finished round counts towards the session: the winner, or everyone on the winning team, gets a win. */
  awardWin() {
    for (const p of this.list()) {
      if (this.teams ? this.winnerTeam != null && p.team === this.winnerTeam : this.winner != null && p.id === this.winner) p.wins = (p.wins || 0) + 1;
    }
  }

  checkTeamEnd(now, connected) {
    const sum = (team, f) => connected.filter((p) => p.team === team).reduce((a, p) => a + f(p), 0);
    const present = new Set(connected.map((p) => p.team));
    let over = false, winner = null;
    const champ = this.gunWinner(connected);
    if (champ) {
      over = true;
      winner = champ.team;
    } else if (this.settings.mode === 'hill') {
      const s = this.hillScore;
      if (s[0] >= HILL.target || s[1] >= HILL.target || now >= this.endsAt || present.size < 2) {
        over = true;
        winner = present.size < 2 ? [...present][0] ?? null : s[0] === s[1] ? null : s[0] > s[1] ? 0 : 1;
      }
    } else if (this.respawns) {
      if (now >= this.endsAt || present.size < 2) {
        over = true;
        const score = this.gunGame ? (p) => p.level : (p) => p.stats.kills;
        const k = [sum(0, score), sum(1, score)];
        winner = present.size < 2 ? [...present][0] ?? null : k[0] === k[1] ? null : k[0] > k[1] ? 0 : 1;
      }
    } else {
      const aliveTeams = new Set(connected.filter((p) => p.alive).map((p) => p.team));
      if (aliveTeams.size <= 1) { over = true; winner = [...aliveTeams][0] ?? null; }
      else if (this.endsAt && now >= this.endsAt) {
        over = true;
        const hp = [sum(0, (p) => (p.alive ? p.hp : 0)), sum(1, (p) => (p.alive ? p.hp : 0))];
        winner = hp[0] === hp[1] ? null : hp[0] > hp[1] ? 0 : 1;
      }
    }
    if (over) {
      this.phase = 'over';
      this.winnerTeam = winner;
      this.winner = null;
      this.awardWin();
      this.dirty = true;
    }
  }

  /* ---------- clock ---------- */

  tick() {
    const now = this.now();
    for (const p of this.list()) {
      if (p.id !== this.hostId && p.connected && now - p.lastSeen > TIMEOUT_MS) this.drop(p.id, 'lost connection');
      if (!p.connected && p.goneSince && now - p.goneSince > GRACE_MS) {
        p.goneSince = 0; p.alive = false; p.respawnAt = 0;
        this.feed(`${p.name} didn't come back`);
        this.checkEnd(now);
        this.dirty = true;
      }
      this.settle(p, now);
    }

    if (this.phase === 'scatter' && now >= this.phaseEnds) {
      this.phase = 'playing';
      if (this.settings.mode === 'hill' && !this.practice) this.placeHill(now);
      this.broadcast({ t: 'announce', text: 'Fight!', kind: 'big' });
      this.dirty = true;
    }

    if (this.phase === 'playing' && this.nades.length) {
      const due = this.nades.filter((n) => now >= n.explodeAt);
      this.nades = this.nades.filter((n) => now < n.explodeAt);
      for (const n of due) this.explode(n, now);
    }
    if (this.phase !== 'playing') this.nades = [];

    if (this.phase === 'playing') {
      for (const p of this.list()) {
        if (this.respawns && !p.alive && p.connected && p.respawnAt && now >= p.respawnAt) {
          this.freshLife(p);
          p.protectedUntil = now + PROTECT_MS;
          this.sendKit(p);
          this.announce(p.id, 'Back in!', 'big', `Protected for ${PROTECT_MS / 1000} s, or until you shoot`);
          this.dirty = true;
        }
      }
      if (this.zone && now - this.lastZoneTick >= 1000) {
        this.lastZoneTick = now;
        const r = zoneRadius(this.zone, now);
        for (const p of this.list()) {
          if (!p.alive || !p.pos || now - p.pos.t > STALE_MS) continue;
          const d = distance(p.pos, this.zone);
          if (d > r) {
            const { killed } = this.damage(p, null, ZONE_DPS, 'Zone', now, { zone: true, from: null });
            if (killed) this.feed(`${p.name} was caught by the zone`);
          }
        }
      }
      for (const p of this.list()) {
        if (p.alive && p.uavUntil > now && p.pos) this.scan(p, now);
        if (this.wanted(p) && now - p.wantedAt >= WANTED_MS) this.reveal(p, now);
      }
      this.tickDrops(now);
      if (this.practice) this.tickDrones(now);
      if (this.settings.mode === 'hill' && !this.practice) this.tickHill(now);
      this.checkEnd(now);
    }
    if (this.teams && (this.phase === 'playing' || this.phase === 'scatter') && now - this.lastMates >= 1000) {
      this.lastMates = now;
      for (const p of this.list()) if (p.connected) this.mates(p, now);
    }

    if (this.dirty) this.push();
  }

  /** King of the hill: when the fight starts, the hill appears in the middle of where everyone has spread to,
   *  so nobody can wait on it and everyone has about as far to go. */
  placeHill(now = this.now()) {
    const located = this.list().filter((q) => q.pos && q.connected && now - q.pos.t <= STALE_MS);
    if (!located.length) return;
    const lat = located.reduce((a, q) => a + q.pos.lat, 0) / located.length;
    const lon = located.reduce((a, q) => a + q.pos.lon, 0) / located.length;
    this.hill = { lat, lon, r: HILL.r };
    this.dirty = true;
  }

  /** Once a second: whoever is alone on the hill (or one team) scores a second; two sides on it is contested. */
  tickHill(now) {
    if (!this.hill) { this.placeHill(now); return; }
    if (now - this.lastHillTick < 1000) return;
    this.lastHillTick = now;
    const on = this.list().filter((q) => q.alive && q.connected && q.pos && now - q.pos.t <= STALE_MS
      && distance(q.pos, this.hill) - Math.min(q.pos.acc, 10) / 2 <= this.hill.r);
    const sides = new Set(on.map((q) => (this.teams ? q.team : q.id)));
    const holder = sides.size === 1 ? [...sides][0] : null;
    const contested = sides.size > 1;
    if (holder != null) {
      for (const q of on) q.stats.hill++;
      if (this.teams) this.hillScore[holder]++;
    }
    if (holder != null && holder !== this.hillHolder) {
      this.feed(`${this.teams ? `Team ${TEAMS[holder].name}` : this.players.get(holder).name} took the hill`);
      for (const q of on) this.announce(q.id, 'Hill captured', 'hill', 'Stay on it to score');
    }
    if (contested && !this.hillContested) for (const q of on) this.announce(q.id, 'Contested!', 'hill', 'Nobody scores until one side holds it');
    this.hillHolder = holder;
    this.hillContested = contested;
    this.dirty = true;
  }

  /** Supply crates: spawn near the players (inside the zone in battle royale), first to reach one claims it. */
  tickDrops(now) {
    const before = this.drops.length;
    this.drops = this.drops.filter((d) => now < d.until);
    if (this.drops.length !== before) this.dirty = true;

    if (this.settings.drops && now >= this.nextDropAt && this.drops.length < DROP.max) {
      this.nextDropAt = now + DROP.everyMs;
      const located = this.list().filter((q) => q.alive && q.pos && now - q.pos.t <= STALE_MS);
      if (located.length) {
        let center = {
          lat: located.reduce((a, q) => a + q.pos.lat, 0) / located.length,
          lon: located.reduce((a, q) => a + q.pos.lon, 0) / located.length,
        };
        let r = Math.min(150, Math.max(15, Math.max(...located.map((q) => distance(center, q.pos))) * 0.8));
        if (this.zone) { center = this.zone; r = Math.max(10, zoneRadius(this.zone, now) * 0.6); }
        const spot = destination(center, Math.random() * 360, Math.sqrt(Math.random()) * r);
        this.drops.push({ id: ++this.dropSeq, lat: spot.lat, lon: spot.lon, until: now + DROP.lastsMs });
        this.broadcast({ t: 'announce', text: 'Supply drop!', kind: 'drop' });
        this.dirty = true;
      }
    }

    for (const d of [...this.drops]) {
      const taker = this.list()
        .filter((q) => q.alive && q.connected && q.pos && now - q.pos.t <= STALE_MS)
        .map((q) => ({ q, d: distance(q.pos, d) - Math.min(q.pos.acc, 10) / 2 }))
        .filter((x) => x.d <= DROP.reach)
        .sort((a, b) => a.d - b.d)[0];
      if (taker) this.claim(taker.q, d, now);
    }
  }

  claim(p, d, now) {
    this.drops = this.drops.filter((x) => x !== d);
    p.armor = Math.min(ARMOR_MAX, p.armor + 50);
    const extras = [
      ['Medkit', () => { p.medkits++; }],
      ['Grenade', () => { p.grenades++; }],
      ['Full ammo', () => { p.ammo = this.weapon(p).mag; p.reloadUntil = 0; }],
      ['Enemy scan', () => { p.uavUntil = now + UAV_MS; }],
    ];
    const [name, give] = extras[Math.floor(Math.random() * extras.length)];
    give();
    this.sendKit(p);
    this.send(p.id, { t: 'loot', items: ['Armour +50', name] });
    this.feed(`${p.name} grabbed the supply drop`);
    this.dirty = true;
  }

  /** Team ping: the direction a player is facing, shown to their teammates from where they stand. */
  mark(p, msg, now) {
    if (!this.teams || !p.alive || (this.phase !== 'playing' && this.phase !== 'scatter')) return;
    if (!Number.isFinite(msg.heading) || !p.pos || now - p.pos.t > STALE_MS || now - (p.lastMark || 0) < MARK_MS) return;
    p.lastMark = now;
    const heading = ((Math.round(msg.heading) % 360) + 360) % 360;
    this.send(p.id, { t: 'mark', self: true, by: p.name, byId: p.id, heading, bearing: 0, dist: 0 });
    for (const q of this.list()) {
      if (q === p || q.team !== p.team || !q.connected || !q.pos || now - q.pos.t > STALE_MS) continue;
      this.send(q.id, { t: 'mark', by: p.name, byId: p.id, heading, bearing: Math.round(bearing(q.pos, p.pos)), dist: Math.round(distance(q.pos, p.pos)) });
    }
  }

  /** Team games: where your teammates are, relative to you. Enemies are never included. */
  mates(p, now) {
    if (!p.pos || now - p.pos.t > STALE_MS) return;
    const list = this.list()
      .filter((q) => q !== p && q.team === p.team && q.connected && q.pos && now - q.pos.t <= STALE_MS)
      .map((q) => ({ id: q.id, alive: q.alive, bearing: Math.round(bearing(p.pos, q.pos)), dist: Math.round(distance(p.pos, q.pos)) }));
    this.send(p.id, { t: 'mates', list });
  }

  /** A bounty: every foe is shown roughly where the wanted player is (a 30° sector, distance to 10 m). */
  reveal(p, now) {
    if (!p.pos || now - p.pos.t > STALE_MS) return;
    p.wantedAt = now;
    let seen = 0;
    for (const q of this.list()) {
      if (!this.foes(q, p) || !q.alive || !q.connected || !q.pos || now - q.pos.t > STALE_MS) continue;
      const b = (Math.round(bearing(q.pos, p.pos) / 15) * 15) % 360;
      const dist = Math.max(10, Math.round(distance(q.pos, p.pos) / 10) * 10);
      this.send(q.id, { t: 'wanted', id: p.id, name: p.name, color: p.color, bearing: b, dist, ms: WANTED_MS });
      seen++;
    }
    if (seen) this.send(p.id, { t: 'revealed', seen }); // so the wanted player knows to move
  }

  /** Earned scan: directions and distances to the nearest enemies. */
  scan(p, now) {
    const targets = this.list()
      .filter((q) => this.foes(p, q) && q.alive && q.connected && q.pos && now - q.pos.t <= STALE_MS)
      .map((q) => ({ color: q.color, bearing: Math.round(bearing(p.pos, q.pos)), dist: Math.round(distance(p.pos, q.pos)) }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 3);
    this.send(p.id, { t: 'scan', targets, until: p.uavUntil });
  }
}

export { TIMEOUT_MS, SETTINGS, GRACE_MS };
