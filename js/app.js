import { COLORS, MAX_PLAYERS, COOLDOWN_MS, resolveShot, distance } from './rules.js';
import { sensors, requestOrientationPermission, startCompass, startGPS, compassLabel } from './sensors.js';
import { loadModel, analyzeFrame } from './vision.js';
import { Net, cleanCode } from './net.js';
import { sfx, unlockAudio } from './sound.js';

const $ = (s) => document.querySelector(s);
const video = $('#cam');
const DAMAGE = 10;
const TIMEOUT_MS = 15000;  // a silent player is treated as gone (players ping every 5 s)
const MAX_SPEED = 15;      // m/s; faster GPS jumps are ignored as spoofing or glitches

const me = { id: null, name: '', ready: false, lastFire: 0, wasAlive: true };
let net = null;
let view = null;            // latest state from the host
let game = null;            // host only: the authoritative game
let lastHostMsg = 0;        // players only: when the host was last heard from

/* ---------- screens ---------- */

function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  document.body.dataset.screen = id;
}

function setMsg(el, text, bad = false) {
  el.textContent = text || '';
  el.classList.toggle('bad', !!bad);
}

/* ---------- home ---------- */

$('#name').value = localStorage.getItem('camtag-name') || '';
const urlCode = cleanCode(new URLSearchParams(location.search).get('code'));
if (urlCode) $('#codeIn').value = urlCode;

if (!window.isSecureContext) {
  setMsg($('#homeMsg'), 'Open this page over https:// or the camera and GPS will not work.', true);
}

function readName() {
  const n = $('#name').value.trim().slice(0, 16);
  if (!n) { setMsg($('#homeMsg'), 'Enter your name first.', true); $('#name').focus(); return null; }
  localStorage.setItem('camtag-name', n);
  return n;
}

function libsMissing() {
  if (!window.Peer || !window.cocoSsd) {
    setMsg($('#homeMsg'), 'Game libraries failed to load. Check your internet connection and reload.', true);
    return true;
  }
  return false;
}

$('#hostBtn').addEventListener('click', async () => {
  const name = readName(); if (!name || libsMissing()) return;
  unlockAudio();
  setBusy(true); setMsg($('#homeMsg'), 'Creating game…');
  try {
    net = new Net(handlers);
    const code = await net.host();
    me.id = net.id; me.name = name;
    game = { phase: 'lobby', hpMax: 100, players: new Map(), winner: null };
    setInterval(hostTick, 2000);
    hostHandle(me.id, { t: 'join', name });
    enterLobby(code);
  } catch (e) {
    setMsg($('#homeMsg'), e.message, true);
  } finally { setBusy(false); }
});

$('#joinBtn').addEventListener('click', join);
$('#codeIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });

async function join() {
  const name = readName(); if (!name || libsMissing()) return;
  const code = cleanCode($('#codeIn').value);
  if (code.length !== 5) { setMsg($('#homeMsg'), 'Join codes are 5 characters.', true); return; }
  unlockAudio();
  setBusy(true); setMsg($('#homeMsg'), 'Joining…');
  try {
    net = new Net(handlers);
    await net.join(code);
    me.id = net.id; me.name = name;
    net.toHost({ t: 'join', name });
    enterLobby(code);
    lastHostMsg = Date.now();
    setInterval(() => {
      net.toHost({ t: 'ping' });
      if (Date.now() - lastHostMsg > TIMEOUT_MS) onHostGone();
    }, 5000);
  } catch (e) {
    setMsg($('#homeMsg'), e.message, true);
  } finally { setBusy(false); }
}

function setBusy(b) { $('#hostBtn').disabled = b; $('#joinBtn').disabled = b; }

/* ---------- lobby ---------- */

function enterLobby(code) {
  loadModel().catch(() => {}); // start the download now; Enable will wait for it
  $('#codeOut').textContent = code;
  document.body.classList.toggle('is-host', !!net.isHost);
  show('lobby');
}

$('#shareBtn').addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}?code=${net.code}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Camera Tag', text: `Join my Camera Tag game: ${net.code}`, url });
    else { await navigator.clipboard.writeText(url); $('#shareBtn').textContent = 'Link copied'; }
  } catch { /* cancelled */ }
});

$('#sensorBtn').addEventListener('click', async () => {
  const btn = $('#sensorBtn'), status = $('#sensorStatus');
  btn.disabled = true;
  unlockAudio();
  try {
    await requestOrientationPermission();   // must come first: iOS needs the tap
    setMsg(status, 'Starting camera…');
    await startCamera();
    startCompass();
    setMsg(status, 'Loading the aiming model…');
    await loadModel();
    setMsg(status, 'Waiting for GPS…');
    await startGPS(onPos);
    keepAwake();
    me.ready = true;
    net.toHost({ t: 'ready', ok: true });
    btn.hidden = true;
    setMsg(status, 'Ready. Wave your phone in a figure 8 to calibrate the compass.');
  } catch (e) {
    btn.disabled = false;
    setMsg(status, e.message || 'Could not start the camera.', true);
  }
});

async function startCamera() {
  if (video.srcObject) return;
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot open the camera.');
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
  } catch {
    throw new Error('Camera permission was denied. Allow camera access, then try again.');
  }
  await video.play().catch(() => {});
}

let lastPosSent = 0;
function onPos(p) {
  const now = Date.now();
  if (now - lastPosSent < 1000) return;
  lastPosSent = now;
  net?.toHost({ t: 'pos', lat: p.lat, lon: p.lon, acc: p.acc });
}
// Heartbeat: resend the latest fix while it is recent, so the referee never sees it go stale.
setInterval(() => {
  const p = sensors.pos;
  if (p && Date.now() - p.t < 30000 && Date.now() - lastPosSent > 1800) onPos(p);
}, 2000);

let wakeLock = null;
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
}
document.addEventListener('visibilitychange', () => {
  // The browser drops the wake lock when the page is hidden; take it again on return.
  if (document.visibilityState === 'visible' && me.ready && (!wakeLock || wakeLock.released)) keepAwake();
});

$('#hpSel').addEventListener('change', (e) => net.toHost({ t: 'hp', hp: Number(e.target.value) }));
$('#startBtn').addEventListener('click', () => net.toHost({ t: 'start' }));
$('#leaveBtn').addEventListener('click', leave);
$('#exitBtn').addEventListener('click', leave);
$('#againBtn').addEventListener('click', () => net.toHost({ t: 'again' }));

function leave() { sayBye(); location.href = location.pathname; }

// Tell the host straight away when this page closes, instead of waiting for the timeout.
function sayBye() {
  if (!net) return;
  if (net.isHost) net.broadcast({ t: 'hostbye' });
  else net.toHost({ t: 'bye' });
}
window.addEventListener('pagehide', sayBye);

function renderLobby() {
  const players = view.players;
  const mine = players.find((p) => p.id === me.id);

  const pick = $('#colorPick');
  pick.innerHTML = '';
  COLORS.forEach((c, i) => {
    const owner = players.find((p) => p.color === i);
    const b = document.createElement('button');
    b.className = 'swatch' + (mine?.color === i ? ' mine' : '');
    b.style.setProperty('--c', c.hex);
    b.disabled = !!owner && owner.id !== me.id;
    b.title = owner ? `${c.name}: ${owner.name}` : c.name;
    b.innerHTML = `<span>${c.name}</span>`;
    b.addEventListener('click', () => net.toHost({ t: 'color', color: i }));
    pick.appendChild(b);
  });
  if (mine) {
    $('#myColorName').textContent = COLORS[mine.color].name;
    $('#myColorName').style.color = COLORS[mine.color].hex;
  }

  $('#playerList').innerHTML = players.map((p) => `
    <li>
      <span class="dot" style="--c:${COLORS[p.color].hex}"></span>
      <span class="pname">${esc(p.name)}${p.host ? ' <em>host</em>' : ''}${p.id === me.id ? ' <em>you</em>' : ''}</span>
      <span class="pstate ${p.ready ? 'ok' : ''}">${p.ready ? 'Ready' : 'Setting up'}</span>
    </li>`).join('');

  if (net.isHost) {
    const notReady = players.filter((p) => !p.ready).length;
    const start = $('#startBtn');
    start.disabled = players.length < 2 || notReady > 0;
    setMsg($('#lobbyMsg'),
      players.length < 2 ? 'Waiting for at least one more player…'
        : notReady ? `Waiting for ${notReady} player${notReady > 1 ? 's' : ''} to enable sensors…`
          : 'Everyone is ready.');
    $('#hpSel').value = String(view.hpMax);
  } else {
    setMsg($('#lobbyMsg'), `Starting HP: ${view.hpMax}. Waiting for the host to start…`);
  }
}

/* ---------- game screen ---------- */

const fireBtn = $('#fireBtn');
fireBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); fire(); });

async function fire() {
  if (!view || view.phase !== 'playing') return;
  const mine = view.players.find((p) => p.id === me.id);
  if (!mine?.alive) return;
  const now = Date.now();
  if (now - me.lastFire < COOLDOWN_MS) return;
  me.lastFire = now;
  const heading = sensors.heading;   // aim at the moment of the press
  sfx.shoot();
  navigator.vibrate?.(20);
  fireBtn.classList.remove('cool'); void fireBtn.offsetWidth; fireBtn.classList.add('cool');
  $('#crosshair').classList.add('fired');
  setTimeout(() => $('#crosshair').classList.remove('fired'), 120);
  let r = { person: false, hue: null };
  try { r = await analyzeFrame(video); } catch { /* treat as miss */ }
  net.toHost({ t: 'shot', heading, person: r.person, hue: r.hue });
}

// Continuous check so the crosshair shows when a person is in it.
let lockLoop = false;
async function runLockLoop() {
  if (lockLoop) return;
  lockLoop = true;
  while (document.body.dataset.screen === 'game') {
    try {
      const r = await analyzeFrame(video);
      $('#crosshair').classList.toggle('locked', r.person);
    } catch { /* ignore */ }
    await new Promise((res) => setTimeout(res, 300));
  }
  lockLoop = false;
}

setInterval(() => {
  $('#headingText').textContent = compassLabel(sensors.heading);
  const stale = !sensors.pos || Date.now() - sensors.pos.t > 12000;
  $('#gpsText').textContent = stale ? 'GPS: searching' : `GPS ±${Math.round(sensors.pos.acc)} m`;
  $('#gpsText').classList.toggle('bad', stale || sensors.pos.acc > 20);
  $('#headingText').classList.toggle('bad', sensors.heading == null);
}, 250);

function renderGame() {
  const players = view.players;
  const mine = players.find((p) => p.id === me.id);
  if (!mine) return;
  const c = COLORS[mine.color];
  $('#meChip').textContent = mine.name;
  $('#meChip').style.setProperty('--c', c.hex);
  $('#hpFill').style.width = `${(mine.hp / view.hpMax) * 100}%`;
  $('#hpFill').classList.toggle('low', mine.hp / view.hpMax <= 0.3);
  $('#hpText').textContent = `${mine.hp} HP`;
  const alive = players.filter((p) => p.alive).length;
  $('#aliveText').textContent = `${alive} of ${players.length} left`;

  $('#scoreList').innerHTML = players
    .filter((p) => p.id !== me.id)
    .map((p) => `<li class="${p.alive ? '' : 'dead'}"><span class="dot" style="--c:${COLORS[p.color].hex}"></span>${esc(p.name)} <b>${p.alive ? p.hp : 'OUT'}</b></li>`)
    .join('');

  fireBtn.disabled = !mine.alive || view.phase !== 'playing';
  $('#outOverlay').classList.toggle('hidden', mine.alive || view.phase === 'over');
  if (me.wasAlive && !mine.alive) sfx.out();
  me.wasAlive = mine.alive;

  const over = view.phase === 'over';
  $('#overOverlay').classList.toggle('hidden', !over);
  if (over) {
    const w = players.find((p) => p.id === view.winner);
    $('#winnerText').textContent = w ? (w.id === me.id ? 'You win!' : `${w.name} wins`) : 'Game over';
    $('#finalList').innerHTML = [...players]
      .sort((a, b) => b.kills - a.kills || b.hp - a.hp)
      .map((p) => `<li><span class="dot" style="--c:${COLORS[p.color].hex}"></span>${esc(p.name)} <b>${p.kills} elim${p.kills === 1 ? '' : 's'}</b></li>`)
      .join('');
    $('#againBtn').hidden = !net.isHost;
    $('#waitHost').hidden = net.isHost;
  }
}

let shotTimer = 0;
function shotMessage(text, kind) {
  const el = $('#shotMsg');
  el.textContent = text;
  el.className = `show ${kind}`;
  clearTimeout(shotTimer);
  shotTimer = setTimeout(() => { el.className = ''; }, 1400);
}

function addFeed(text) {
  const li = document.createElement('li');
  li.textContent = text;
  const feed = $('#feed');
  feed.prepend(li);
  while (feed.children.length > 4) feed.lastChild.remove();
  setTimeout(() => li.classList.add('fade'), 4000);
  setTimeout(() => li.remove(), 5000);
}

/* ---------- messages from the host (every device) ---------- */

function onServerMsg(msg) {
  lastHostMsg = Date.now();
  switch (msg.t) {
    case 'tick':
      break;
    case 'hostbye':
      if (!net.isHost) onHostGone();
      break;
    case 'state': {
      const prevPhase = view?.phase;
      view = msg;
      if (msg.phase === 'lobby') { show('lobby'); renderLobby(); me.wasAlive = true; }
      else {
        if (document.body.dataset.screen !== 'game') { show('game'); runLockLoop(); }
        if (prevPhase === 'lobby' && msg.phase === 'playing') { addFeed('Game on!'); navigator.vibrate?.([60, 40, 60]); }
        renderGame();
      }
      break;
    }
    case 'shot':
      if (msg.hit) {
        shotMessage(msg.killed ? `Eliminated ${msg.target}!` : `Hit ${msg.target}${msg.dist ? ` · ${msg.dist} m` : ''}`, 'hit');
        msg.killed ? sfx.kill() : sfx.hit();
      } else {
        shotMessage(msg.reason, 'miss');
        sfx.miss();
      }
      break;
    case 'hurt': {
      sfx.hurt();
      navigator.vibrate?.(200);
      const f = $('#hurtFlash');
      f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
      if (msg.hp <= 0) $('#outBy').textContent = `Eliminated by ${msg.by}.`;
      else addFeed(`${msg.by} hit you (−${msg.dmg})`);
      break;
    }
    case 'feed':
      addFeed(msg.text);
      break;
    case 'reject':
      alert(msg.text);
      leave();
      break;
  }
}

let hostGone = false;
function onHostGone() {
  if (hostGone) return;
  hostGone = true;
  alert('Lost connection to the host. The game has ended.');
  leave();
}

const handlers = {
  onServerMsg,
  onHostGone,
  onHostMsg: (from, msg) => hostHandle(from, msg),
  onLeave: (id) => hostDrop(id, 'left'),
};

/* ---------- referee (host only) ---------- */

function publicState() {
  return {
    t: 'state',
    phase: game.phase,
    hpMax: game.hpMax,
    winner: game.winner,
    // No positions: nobody's phone learns where the others are.
    players: [...game.players.values()].map((p) => ({
      id: p.id, name: p.name, color: p.color, hp: p.hp, alive: p.alive,
      ready: p.ready, kills: p.kills, host: p.id === me.id,
    })),
  };
}

function push() { net.broadcast(publicState()); }

function hostHandle(from, msg) {
  if (!msg || typeof msg !== 'object') return;
  const now = Date.now();
  const p = game.players.get(from);
  if (p) p.lastSeen = now;
  const isHost = from === me.id;

  switch (msg.t) {
    case 'join': {
      if (p) return;
      if (game.phase !== 'lobby') { net.sendTo(from, { t: 'reject', text: 'That game has already started.' }); net.kick(from); return; }
      if (game.players.size >= MAX_PLAYERS) { net.sendTo(from, { t: 'reject', text: `That game is full (${MAX_PLAYERS} players).` }); net.kick(from); return; }
      const used = new Set([...game.players.values()].map((q) => q.color));
      const color = COLORS.findIndex((_, i) => !used.has(i));
      const name = String(msg.name || 'Player').replace(/\s+/g, ' ').trim().slice(0, 16) || 'Player';
      game.players.set(from, {
        id: from, name, color, hp: game.hpMax, alive: true, connected: true, ready: false,
        kills: 0, lastSeen: now, lastShot: 0, pos: null,
      });
      if (!isHost) net.broadcast({ t: 'feed', text: `${name} joined` });
      push();
      break;
    }
    case 'color': {
      const c = msg.color;
      if (!p || game.phase !== 'lobby' || !Number.isInteger(c) || c < 0 || c >= COLORS.length) return;
      if ([...game.players.values()].some((q) => q.color === c && q.id !== from)) return;
      p.color = c; push();
      break;
    }
    case 'bye':
      if (p && !isHost) hostDrop(from, 'left');
      break;
    case 'ready':
      if (!p) return;
      p.ready = !!msg.ok; push();
      break;
    case 'pos': {
      if (!p) return;
      const { lat, lon, acc } = msg;
      if (![lat, lon, acc].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
      const next = { lat, lon, acc: Math.max(acc, 3), t: now };
      if (p.pos) {
        const dt = Math.max((now - p.pos.t) / 1000, 0.5);
        const jump = distance(p.pos, next) - (p.pos.acc + next.acc);
        if (jump / dt > MAX_SPEED) return; // impossible movement: ignore
      }
      p.pos = next;
      break;
    }
    case 'hp':
      if (isHost && game.phase === 'lobby' && [50, 100, 200].includes(msg.hp)) {
        game.hpMax = msg.hp;
        game.players.forEach((q) => { q.hp = msg.hp; });
        push();
      }
      break;
    case 'start': {
      if (!isHost || game.phase !== 'lobby') return;
      const ps = [...game.players.values()];
      if (ps.length < 2 || ps.some((q) => !q.ready)) return;
      ps.forEach((q) => { q.hp = game.hpMax; q.alive = true; q.kills = 0; q.lastShot = 0; });
      game.winner = null;
      game.phase = 'playing';
      push();
      break;
    }
    case 'again':
      if (!isHost || game.phase !== 'over') return;
      game.phase = 'lobby';
      game.winner = null;
      game.players.forEach((q) => { q.hp = game.hpMax; q.alive = true; q.kills = 0; });
      push();
      break;
    case 'shot':
      if (p) hostShot(p, msg, now);
      break;
  }
}

function hostShot(shooter, msg, now) {
  if (game.phase !== 'playing' || !shooter.alive) return;
  if (now - shooter.lastShot < COOLDOWN_MS - 100) return; // rate limit, small allowance for lag
  shooter.lastShot = now;

  const r = resolveShot({
    shooter,
    heading: msg.heading,
    person: msg.person === true,
    hue: Number.isFinite(msg.hue) ? msg.hue : null,
    players: [...game.players.values()],
    now,
  });
  if (!r.hit) { net.sendTo(shooter.id, { t: 'shot', hit: false, reason: r.reason }); return; }

  const target = r.target;
  target.hp = Math.max(0, target.hp - DAMAGE);
  const killed = target.hp === 0;
  if (killed) {
    target.alive = false;
    shooter.kills++;
    net.broadcast({ t: 'feed', text: `${shooter.name} eliminated ${target.name}` });
  }
  net.sendTo(shooter.id, { t: 'shot', hit: true, target: target.name, killed, dist: Math.round(r.dist) });
  net.sendTo(target.id, { t: 'hurt', by: shooter.name, dmg: DAMAGE, hp: target.hp });
  checkWin();
  push();
}

function checkWin() {
  if (game.phase !== 'playing') return;
  const alive = [...game.players.values()].filter((p) => p.alive);
  if (alive.length <= 1) {
    game.phase = 'over';
    game.winner = alive[0]?.id ?? null;
  }
}

function hostDrop(id, why) {
  const p = game?.players.get(id);
  if (!p) return;
  if (game.phase === 'lobby') game.players.delete(id);
  else { p.connected = false; p.alive = false; }
  net.broadcast({ t: 'feed', text: `${p.name} ${why}` });
  checkWin();
  push();
}

function hostTick() {
  const now = Date.now();
  for (const c of net.conns.values()) if (c.open) c.send({ t: 'tick' });
  for (const p of game.players.values()) {
    if (p.id === me.id) continue;
    if (p.connected && now - p.lastSeen > TIMEOUT_MS) hostDrop(p.id, 'lost connection');
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
