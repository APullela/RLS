import { COLORS, PRESETS, colorOf, colorClash, angDiff, WEAPONS, WEAPON_IDS, DEFAULT_WEAPON, SIDEARM, SWAP_MS, MODES, MEDKITS, HEAL_MS, GRENADES, GRENADE, GUN_ORDER, DRONE, droneBearing, distance, bearing, zoneRadius, nearestColor } from './rules.js';
import { Referee, SETTINGS, TIMEOUT_MS, TEAMS } from './referee.js';
import { sensors, compassLabel } from './sensors.js';
import { analyzeFrame, shirtHue } from './vision.js';
import { perm, CHECKS, startPermissions, inAppBrowser, openInBrowserHint, noteReload, lendCamera, restartCamera, ensureCamera } from './permissions.js';
import { Net, LocalNet, cleanCode } from './net.js';
import { sfx, unlockAudio, audio, setSound, voice, setVoice, say } from './sound.js';
import { paintIcons, weaponSvg, icon, topoDataUrl } from './art.js';
import { Viewmodel } from './guns3d.js';
import { drawCard, shareBlob } from './card.js';

const $ = (s) => document.querySelector(s);
const video = $('#cam');

const savedWeapon = localStorage.getItem('camtag-weapon');
const me = {
  id: null, name: '', ready: false, wasAlive: true,
  weapon: WEAPONS[savedWeapon] ? savedWeapon : DEFAULT_WEAPON,
};
let net = null;
let view = null;            // latest public state from the host
let zoom = 1;               // the scope setting: how much bigger things look than without it
let digital = 1;            // the part of it done by enlarging the picture
let ref = null;             // host only: the referee
let lastHostMsg = 0;        // players only: when the host was last heard from
let clockOffset = 0;        // host clock minus ours
const kit = { ammo: WEAPONS[me.weapon].mag, mag: WEAPONS[me.weapon].mag, reloadUntil: 0, reloadMs: 0, medkits: MEDKITS, grenades: GRENADES, armor: 0, healUntil: 0 };

const hostNow = () => Date.now() + clockOffset;
const vm = new Viewmodel(document.querySelector('#viewmodel')); // the gun in your hands
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* A token lets the host recognise this player again after a dropped connection or a reload. */
function loadSession() {
  try {
    const s = JSON.parse(sessionStorage.getItem('camtag-session') || 'null');
    return s && Date.now() - s.t < 3 * 3600e3 ? s : null;
  } catch { return null; }
}
function saveSession(code) {
  sessionStorage.setItem('camtag-session', JSON.stringify({ code, token: me.token, name: me.name, t: Date.now() }));
}
function newToken() {
  return crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now();
}
const toLocal = (t) => (t ? t - clockOffset : 0);
const mine = () => view?.players.find((p) => p.id === me.id);
const myWeaponId = () => mine()?.weapon || me.weapon;
const myWeapon = () => WEAPONS[myWeaponId()];
const vibrate = (p) => navigator.vibrate?.(p);
const respawnMode = () => ['dm', 'gun', 'hill'].includes(view?.settings.mode);
// King of the hill: a soft tick for each second scored, and the announcer near the end.
let lastHill = null;
function hillCallouts() {
  const hs = view.phase === 'playing' ? hillStatus() : null;
  if (!hs) { lastHill = null; return; }
  const was = lastHill;
  lastHill = { score: hs.score, rival: hs.rival };
  if (!was) return;
  const toGo = hs.target - hs.score, rivalToGo = hs.target - hs.rival;
  if (hs.score > was.score) {
    sfx.tick();
    if (toGo === 10) { say('Ten seconds to win'); banner('10 s to win', 'streak', 'Hold on', 1400); }
    else if (hs.score === Math.floor(hs.target / 2)) say('Halfway');
  }
  if (hs.rival > was.rival && rivalToGo === 10) {
    say(view.settings.teams === 2 ? 'Enemy team close to winning' : 'Enemy close to winning');
    banner('Rival 10 s from winning', '', 'Get on the hill and contest it', 1800);
    vibrate([80, 60, 80]);
  }
}

/** King of the hill: this player's score (their team's, in a team game) and whether they hold it now. */
function hillStatus(m = mine()) {
  const hl = view?.hill;
  if (!hl || !m) return null;
  const teams = view.settings.teams === 2;
  const rival = teams ? hl.score[1 - m.team] : Math.max(0, ...view.players.filter((p) => p.id !== m.id).map((p) => p.stats.hill || 0));
  return { score: teams ? hl.score[m.team] : m.stats.hill || 0, rival, holding: teams ? hl.holder === m.team : hl.holder === m.id, target: hl.target };
}
const gunLevel = (p) => Math.min((p?.level || 0) + 1, GUN_ORDER.length);

/* ================= screens ================= */

function show(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
  document.body.dataset.screen = id;
  if (id !== 'game' && zoom > 1) setZoom(1); // never leave the camera zoomed in behind a menu
  if (id === 'game') ensureCamera();
}
// iPhones can leave the camera picture paused (black) or stop it; any tap may start it again, and
// the game checks it every couple of seconds.
document.addEventListener('pointerdown', () => { if (document.body.dataset.screen !== 'home') ensureCamera(); }, { capture: true, passive: true });
setInterval(() => { if (document.body.dataset.screen === 'game' || document.body.classList.contains('aimtest')) ensureCamera(); }, 2000);

function setMsg(el, text, bad = false) {
  el.textContent = text || '';
  el.classList.toggle('bad', !!bad);
}

/** Replace an element's content only when it changed, so a tap never lands on a button mid-rebuild. */
function setHTML(el, html) {
  if (el._html === html) return;
  el._html = html;
  el.innerHTML = html;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ================= home ================= */

paintIcons();
// The contour map takes a moment to draw, so let the page show first.
setTimeout(() => {
  try { $('#bgTopo').style.setProperty('--topo', `url(${topoDataUrl()})`); } catch { /* no canvas */ }
}, 60);

const FIRE = { rifle: 'Auto', smg: 'Auto', shotgun: 'Pump', sniper: 'Bolt', pistol: 'Semi' };
$('#arsenal').innerHTML = WEAPON_IDS.map((id) => {
  const w = WEAPONS[id];
  const spec = [['Damage', w.dmg], ['Range', `${w.range[1]} m`], ['Magazine', w.mag], ['Fire', FIRE[id]]];
  return `<div class="arm">${weaponSvg(id)}<b>${w.name}</b><span>${w.blurb}</span>
    <dl class="spec">${spec.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl></div>`;
}).join('');

$('#name').value = localStorage.getItem('camtag-name') || '';
const urlCode = cleanCode(new URLSearchParams(location.search).get('code'));
if (urlCode) {
  // Arrived from an invite link or QR code: joining is the main action, not hosting.
  $('#codeIn').value = urlCode;
  $('#inviteCode').textContent = urlCode;
  $('#invite').hidden = false;
  document.body.classList.add('invited');
  $('#joinBtn').classList.add('primary');
  $('.divider span').textContent = 'or start your own';
}
const prevSession = loadSession();
if (prevSession) {
  $('#rejoinBtn').hidden = false;
  $('#rejoinBtn').textContent = `Rejoin game ${prevSession.code}`;
  $('#rejoinBtn').addEventListener('click', () => {
    $('#codeIn').value = prevSession.code;
    if (!$('#name').value) $('#name').value = prevSession.name;
    join();
  });
}
// Installing to the home screen runs the game fullscreen, with no browser bars.
const standalone = matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || navigator.standalone;
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvt = e;
  $('#installBtn').hidden = false;
});
$('#installBtn').addEventListener('click', async () => {
  if (installEvt) {
    installEvt.prompt();
    await installEvt.userChoice.catch(() => {});
    installEvt = null;
    $('#installBtn').hidden = true;
  } else {
    $('#installHint').hidden = false;
  }
});
if (!standalone && /iPhone|iPad|iPod/.test(navigator.userAgent) && !inAppBrowser()) {
  $('#installBtn').hidden = false;
  $('#installHint').textContent = 'In Safari, tap Share, then Add to Home Screen. The game then opens fullscreen.';
}

$('#soundToggle').checked = audio.on;
$('#soundToggle').addEventListener('change', (e) => { setSound(e.target.checked); unlockAudio(); sfx.beep(); });

if (!window.isSecureContext) setMsg($('#homeMsg'), 'Open this page over https:// or the camera and GPS will not work.', true);
// On a computer, offer a code that opens the game (or this invite) on a phone, where it can be played.
if (matchMedia('(min-width: 960px) and (hover: hover)').matches) {
  const showSiteQr = () => {
    if (!window.qrcode) return false;
    try {
      const q = window.qrcode(0, 'M');
      q.addData(location.href);
      q.make();
      $('#siteQr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
      $('#phoneOnly').hidden = false;
    } catch { /* leave it out */ }
    return true;
  };
  if (!showSiteQr()) addEventListener('load', showSiteQr, { once: true });
}
if (inAppBrowser()) {
  $('#inAppWarn').hidden = false;
  $('#inAppHow').textContent = openInBrowserHint();
}

function readName() {
  const n = $('#name').value.trim().slice(0, 16);
  if (!n) { setMsg($('#homeMsg'), 'Enter a callsign first.', true); $('#name').focus(); return null; }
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

function setBusy(b) { $('#hostBtn').disabled = b; $('#joinBtn').disabled = b; }

$('#hostBtn').addEventListener('click', async () => {
  const name = readName(); if (!name || libsMissing()) return;
  startPermissions(video); // first, while the tap still counts: iOS needs it for the prompts
  unlockAudio();
  setBusy(true); setMsg($('#homeMsg'), 'Creating game…');
  try {
    net = new Net(handlers);
    const code = await net.host();
    me.id = net.id; me.name = name;
    ref = new Referee({ hostId: net.id, send: (id, m) => net.sendTo(id, m), broadcast: (m) => net.broadcast(m) });
    setInterval(() => ref.tick(), 250);
    setInterval(() => { for (const c of net.conns.values()) if (c.open) c.send({ t: 'tick' }); }, 2000);
    ref.handle(me.id, { t: 'join', name, weapon: me.weapon });
    if (perm.allOk) ref.handle(me.id, { t: 'ready', ok: true });
    enterLobby(code);
  } catch (e) {
    setMsg($('#homeMsg'), e.message, true);
  } finally { setBusy(false); }
});

$('#practiceBtn').addEventListener('click', () => {
  if (!window.cocoSsd) { libsMissing(); return; }
  startPermissions(video);
  unlockAudio();
  me.name = $('#name').value.trim().slice(0, 16) || 'You';
  net = new LocalNet(handlers);
  me.id = net.id;
  ref = new Referee({ hostId: net.id, practice: true, send: (id, m) => net.sendTo(id, m), broadcast: (m) => net.broadcast(m) });
  ref.settings.scatter = 10;
  setInterval(() => ref.tick(), 250);
  document.body.classList.add('practice');
  ref.handle(me.id, { t: 'join', name: me.name, weapon: me.weapon });
  if (perm.allOk) ref.handle(me.id, { t: 'ready', ok: true });
  enterLobby('SOLO');
});

$('#joinBtn').addEventListener('click', join);
$('#codeIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });

async function join() {
  const name = readName(); if (!name || libsMissing()) return;
  const code = cleanCode($('#codeIn').value);
  if (code.length !== 5) { setMsg($('#homeMsg'), 'Join codes are 5 characters.', true); return; }
  startPermissions(video);
  unlockAudio();
  setBusy(true); setMsg($('#homeMsg'), 'Joining…');
  try {
    net = new Net(handlers);
    await net.join(code);
    me.id = net.id; me.name = name;
    const sess = loadSession();
    me.token = sess?.code === code && sess.token ? sess.token : newToken();
    saveSession(code);
    net.toHost({ t: 'join', name, weapon: me.weapon, token: me.token });
    if (perm.allOk) net.toHost({ t: 'ready', ok: true });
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

/* ================= permissions ================= */

// Ask again: show that it asked, and say plainly when nothing changed.
let askNote = '';
$('#permRetry').addEventListener('click', () => {
  unlockAudio();
  const before = CHECKS.filter((k) => perm.status[k].state === 'fail');
  askNote = '';
  startPermissions(video, true);
  const b = $('#permRetry');
  b.disabled = true;
  b.textContent = 'Asking…';
  setTimeout(() => {
    b.disabled = false;
    b.textContent = 'Ask again';
    const still = before.filter((k) => perm.status[k].state === 'fail').map((k) => perm.label(k));
    if (still.length) {
      const names = still.length > 1 ? `${still.slice(0, -1).join(', ')} and ${still.at(-1)} are` : `${still[0]} is`;
      askNote = `Asked again just now: ${names} still refused. A setting is still saying no; follow the steps above.`;
      renderPerms();
    }
  }, 900);
});
// Some browsers hold on to a "no" until the page reloads. Reload, come straight back to the same
// place and ask again there: a player rejoins the same code; a host's game closes and a new one
// opens, so check before closing it on anyone.
$('#permReload').addEventListener('click', () => {
  noteReload();
  if (!net) { location.reload(); return; }
  const practice = document.body.classList.contains('practice');
  const others = net.isHost && !practice ? Math.max(0, (view?.players.length || 1) - 1) : 0;
  if (others && !confirm(`Reloading closes this game for the ${others === 1 ? 'player' : `${others} players`} waiting, and makes a new code. Reload anyway?`)) return;
  try { sessionStorage.setItem(RESUME, JSON.stringify({ how: practice ? 'practice' : net.isHost ? 'host' : 'join', code: net.code, t: Date.now() })); } catch { /* private mode */ }
  leave(!net.isHost);
});
// Back from that reload: carry on where the player was, which asks for access again straight away.
// (Camera and location ask by themselves; the compass prompt waits for a tap on Ask again.)
const RESUME = 'camtag-resume';
const resume = (() => {
  try { const r = JSON.parse(sessionStorage.getItem(RESUME) || 'null'); sessionStorage.removeItem(RESUME); return r && Date.now() - r.t < 60000 ? r : null; }
  catch { return null; }
})();
if (resume) {
  (async () => {
    await sleep(50); // after the rest of this file has run
    const t0 = Date.now(); // the game libraries load alongside this script
    while (!(window.cocoSsd && window.Peer) && Date.now() - t0 < 20000) await sleep(150);
    if (resume.how === 'practice') $('#practiceBtn').click();
    else if (resume.how === 'host') $('#hostBtn').click();
    else if (resume.how === 'join' && resume.code) { $('#codeIn').value = resume.code; join(); }
  })();
}

perm.onChange = () => {
  renderPerms();
  $('#aimTestBtn').disabled = !(perm.status.camera.state === 'ok' && perm.status.model.state === 'ok');
  if (perm.allOk && !me.ready) {
    me.ready = true;
    keepAwake();
    if (net && me.id) net.toHost({ t: 'ready', ok: true });
  }
};

const ICON = { idle: '○', wait: '•', ok: '✓', fail: '✕' };
function renderPerms() {
  $('#permList').innerHTML = CHECKS.map((k) => {
    const s = perm.status[k];
    return `<li class="perm ${s.state}" data-k="${k}"><span class="pi">${ICON[s.state]}</span><span class="pl">${perm.label(k)}</span>${s.note ? `<span class="pn">${esc(s.note)}</span>` : ''}</li>`;
  }).join('');
  $('#permActions').hidden = !perm.anyFailed;
  // Ask again only while asking could still help; when only a reload will, that is the button.
  $('#permRetry').hidden = !perm.canAskAgain;
  $('#permReload').hidden = !perm.needsReload;
  $('#permReload').classList.toggle('primary', perm.needsReload);
  $('#permRetry').classList.toggle('primary', !perm.needsReload);
  if (!perm.anyFailed) askNote = '';
  setMsg($('#permHint'), perm.allOk ? 'All set. Wave your phone in a figure 8 to calibrate the compass.' : askNote, !perm.allOk && !!askNote);
}

let lastPosSent = 0;
sensors.onPos = onPos;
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
  if (document.visibilityState !== 'visible') return;
  if (me.ready && (!wakeLock || wakeLock.released)) keepAwake();
  // Phones often cut the connection while the screen is off: check it on return.
  if (net && !net.isHost && !net.hostConn?.open) onHostGone(net);
});

/* ================= lobby ================= */

function drawQr(url) {
  const box = $('#qr');
  if (!window.qrcode || document.body.classList.contains('practice')) { box.hidden = true; return; }
  try {
    const q = window.qrcode(0, 'M');
    q.addData(url);
    q.make();
    box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  } catch { box.hidden = true; }
}

function enterLobby(code) {
  renderPerms();
  $('#codeOut').textContent = code;
  document.body.classList.toggle('is-host', !!net.isHost);
  drawQr(`${location.origin}${location.pathname}?code=${code}`);
  if (document.body.classList.contains('practice')) {
    $('#codeLbl').textContent = 'Training range';
    $('#lobbyTitle').textContent = 'Practice';
  }
  show('lobby');
}

$('#shareBtn').addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}?code=${net.code}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Camera Tag', text: `Join my Camera Tag game: ${net.code}`, url });
    else { await navigator.clipboard.writeText(url); $('#shareBtn').innerHTML = iconLabel('check', "Link copied"); }
  } catch { /* cancelled */ }
});

$('#startBtn').addEventListener('click', () => { ensureCamera(); net.toHost({ t: 'start' }); });
$('#playerList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-kick]');
  const p = b && view?.players.find((q) => q.id === b.dataset.kick);
  if (p && confirm(`Remove ${p.name} from the game?`)) net.toHost({ t: 'remove', id: p.id });
});
$('#teamBtn').addEventListener('click', () => net.toHost({ t: 'team' }));
$('#leaveBtn').addEventListener('click', leave);
$('#exitBtn').addEventListener('click', leave);
$('#againBtn').addEventListener('click', () => net.toHost({ t: 'again' }));
$('#rematchBtn').addEventListener('click', () => net.toHost({ t: 'rematch' }));

let leaving = false;
function leave(keepCode = false) {
  leaving = true;
  sayBye();
  sessionStorage.removeItem('camtag-session');
  // Turned away from a round in progress: come back with the code filled in, ready to try again.
  location.href = keepCode && net?.code ? `${location.pathname}?code=${net.code}` : location.pathname;
}

// Tell the host straight away when this page closes, instead of waiting for the timeout.
function sayBye() {
  if (!net) return;
  if (net.isHost) net.broadcast({ t: 'hostbye' });
  else net.toHost({ t: 'bye' });
}
// Mid-game a closed or reloaded page may come back, so only announce leaving outside a round.
window.addEventListener('pagehide', () => { if (!view || view.phase === 'lobby' || view.phase === 'over') sayBye(); });

const STAT_MAX = { dmg: 70, range: 400, rate: 1000 / 105, mag: 32 };
function weaponStats(w) {
  const pct = (v) => `${Math.round(Math.max(0.06, Math.min(1, v)) * 100)}%`;
  return [
    ['Damage', pct(w.dmg / STAT_MAX.dmg)],
    ['Range', pct(Math.sqrt(w.range[1] / STAT_MAX.range))],
    ['Fire rate', pct((1000 / w.fireMs) / STAT_MAX.rate)],
    ['Magazine', pct(w.mag / STAT_MAX.mag)],
  ].map(([k, v]) => `<div class="stat">${k}<i style="--v:${v}"></i></div>`).join('');
}

function renderWeapons() {
  const cur = myWeaponId();
  setHTML($('#weaponPick'), WEAPON_IDS.map((id) => {
    const w = WEAPONS[id];
    return `<button class="wcard ${id === cur ? 'sel' : ''}" data-w="${id}">
      ${weaponSvg(id)}<span class="wn">${w.name}</span><span class="wb">${w.blurb}</span>${weaponStats(w)}
    </button>`;
  }).join(''));
}
$('#weaponPick').addEventListener('click', (e) => {
  const b = e.target.closest('[data-w]');
  if (!b) return;
  me.weapon = b.dataset.w;
  localStorage.setItem('camtag-weapon', me.weapon);
  net.toHost({ t: 'weapon', weapon: me.weapon });
  sfx.reload(600);
});

const MODE_ICON = { elim: 'skull', dm: 'respawn', br: 'zone', gun: 'medal', hill: 'flag' }; // as on the home screen
const SETTING_LABEL = {
  mode: ['Mode', (v) => `<i data-icon="${MODE_ICON[v] || 'target'}">${icon(MODE_ICON[v] || 'target')}</i>${MODES[v].name}`],
  hp: ['Health', (v) => `${v} HP`],
  minutes: ['Time limit', (v) => `${v} min`],
  zone: ['Zone size', (v) => `${v} m`],
  scatter: ['Spread-out time', (v) => `${v} s`],
  teams: ['Teams', (v) => (v ? 'Alpha vs Bravo' : 'Free for all')],
  drops: ['Supply drops', (v) => (v ? 'On' : 'Off')],
};

function renderSettings() {
  const s = view.settings;
  const host = net.isHost;
  const keys = Object.keys(SETTINGS).filter((k) =>
    !(k === 'minutes' && s.mode === 'elim') && !(k === 'zone' && s.mode !== 'br'));
  setHTML($('#settingsBox'), keys.map((k) => {
    const [label, fmt] = SETTING_LABEL[k];
    return `<div class="setting"><span>${label}</span><div class="seg seg-${k}">${SETTINGS[k].map((v) =>
      `<button data-k="${k}" data-v="${v}" class="${s[k] === v ? 'on' : ''}" ${host ? '' : 'disabled'}>${fmt(v)}</button>`).join('')}</div></div>`;
  }).join('') + `<p class="mode-blurb">${MODES[s.mode].blurb}${host ? '' : ' The host picks the settings.'}</p>`);
}
$('#colorPick').addEventListener('click', (e) => {
  const b = e.target.closest('[data-color]');
  if (b && !b.disabled) pickColor(Number(b.dataset.color));
});
function pickColor(i) {
  setMsg($('#colorMsg'), '');
  net.toHost({ t: 'color', color: i });
}
const otherPlayers = () => (view?.players || []).filter((p) => p.id !== me.id);
/** The player whose colour is too close to colour i, if any. */
function clashWith(i) {
  const others = otherPlayers();
  const c = colorClash(i, others.map((p) => p.color));
  return c == null ? null : others.find((p) => p.color === c);
}
const clashText = (who) => `Too close to ${who.name}'s ${COLORS[who.color].name}: the camera couldn't tell you apart.`;
function showMyColor(i) {
  $('#myColorName').textContent = COLORS[i].name;
  $('#myColorName').style.color = COLORS[i].hex;
}

// The exact shade: a hue slider. Stretches too close to someone else's colour are shaded, with
// their initials, and the host turns those down too.
const hueRange = $('#hueRange');
let hueEditing = false;
hueRange.style.setProperty('--track', `linear-gradient(90deg, ${COLORS.filter((_, i) => i % 3 === 0).map((c) => `${c.hex} ${(c.hue / 355 * 100).toFixed(1)}%`).join(', ')}, ${COLORS.at(-1).hex} 100%)`);
hueRange.addEventListener('input', () => {
  hueEditing = true;
  const i = colorOf(Number(hueRange.value));
  hueRange.style.setProperty('--c', COLORS[i].hex);
  showMyColor(i);
  const who = clashWith(i);
  setMsg($('#colorMsg'), who ? clashText(who) : '', !!who);
});
hueRange.addEventListener('change', () => {
  hueEditing = false;
  const i = colorOf(Number(hueRange.value));
  if (clashWith(i)) { if (view) renderLobby(); return; } // back to the colour they have; the note stays
  pickColor(i);
});
function renderHue(m) {
  if (!m) return;
  if (!hueEditing) {
    hueRange.value = COLORS[m.color].hue;
    hueRange.style.setProperty('--c', COLORS[m.color].hex);
  }
  const at = (h) => `${(Math.min(355, Math.max(0, h)) / 355 * 100).toFixed(2)}%`;
  setHTML($('#hueMarks'), otherPlayers().map((p) => {
    const h = COLORS[p.color].hue, lo = h - 37.5, hi = h + 37.5;
    const spans = lo < 0 ? [[0, hi], [360 + lo, 355]] : hi > 355 ? [[lo, 355], [0, hi - 360]] : [[lo, hi]];
    return spans.filter(([a, b]) => b > a).map(([a, b]) => `<i style="left:${at(a)};right:calc(100% - ${at(b)})"></i>`).join('')
      + `<b style="left:${at(h)};--c:${COLORS[p.color].hex}">${esc(initials(p.name))}</b>`;
  }).join(''));
}

// Match my shirt: the front camera looks at the shirt you have on and picks its colour.
let scan = null;
const SCAN_BOX = { x: 0.3, y: 0.58, w: 0.4, h: 0.32 }; // share of the frame, drawn on screen too
$('#scanBtn').addEventListener('click', openScan);
$('#scanCancel').addEventListener('click', () => closeScan());
$('#scanUse').addEventListener('click', () => {
  const i = scan?.pick;
  closeScan();
  if (i != null) pickColor(i);
});
async function openScan() {
  if (scan) return;
  const s = (scan = { reads: [], pick: null, timer: 0, stream: null });
  const v = $('#selfie');
  $('#shirtScan').hidden = false;
  document.body.classList.add('scanning');
  $('#scanUse').disabled = true;
  $('#scanRead').textContent = 'Opening the front camera…';
  $('#scanHint').textContent = 'Hold your phone out like a selfie and get your shirt inside the box.';
  lendCamera(); // most phones run one camera at a time
  try {
    s.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
  } catch {
    if (scan !== s) return;
    $('#scanRead').textContent = "The front camera didn't open.";
    $('#scanHint').textContent = 'Pick your colour from the list instead.';
    return;
  }
  if (scan !== s) { s.stream.getTracks().forEach((t) => t.stop()); return; }
  v.srcObject = s.stream;
  await v.play().catch(() => {});
  s.timer = setInterval(() => readShirt(s, v), 200);
}
function readShirt(s, v) {
  if (scan !== s) return;
  if (v.videoWidth) $('#shirtScan .scan-view').style.setProperty('--ar', String(v.videoWidth / v.videoHeight));
  const h = shirtHue(v, SCAN_BOX);
  if (h === undefined) return; // no frame yet
  s.reads.push(h);
  if (s.reads.length > 8) s.reads.shift();
  const good = s.reads.filter((x) => x != null);
  let pick = null, read = 'Looking for one clear colour…', hint = 'Plain, bright shirts in good light read best.';
  if (good.length >= 5) {
    const mean = (Math.atan2(good.reduce((a, x) => a + Math.sin(x * Math.PI / 180), 0), good.reduce((a, x) => a + Math.cos(x * Math.PI / 180), 0)) * 180 / Math.PI + 360) % 360;
    if (good.every((x) => angDiff(x, mean) < 15)) {
      const i = colorOf(mean);
      const who = clashWith(i);
      read = `<span class="at-swatch" style="background:${COLORS[i].hex}"></span>Your shirt reads ${COLORS[i].name}`;
      hint = who ? `${clashText(who)} One of you needs another shirt.` : 'Hold still, then tap Use this colour.';
      if (!who) pick = i;
    } else read = 'Hold still…';
  }
  s.pick = pick;
  $('#scanRead').innerHTML = read;
  $('#scanHint').textContent = hint;
  $('#scanUse').disabled = pick == null;
}
function closeScan() {
  const s = scan;
  if (!s) return;
  scan = null;
  clearInterval(s.timer);
  s.stream?.getTracks().forEach((t) => t.stop());
  $('#selfie').srcObject = null;
  $('#shirtScan').hidden = true;
  document.body.classList.remove('scanning');
  restartCamera();
}
$('#settingsBox').addEventListener('click', (e) => {
  const b = e.target.closest('[data-k]');
  if (!b || !net.isHost) return;
  const k = b.dataset.k;
  const v = k === 'mode' ? b.dataset.v : Number(b.dataset.v);
  net.toHost({ t: 'settings', [k]: v });
});

const SHIRT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3 3 6l2 5 2-1v11h10V10l2 1 2-5-5-3c-.6 1.8-2.2 3-4 3s-3.4-1.2-4-3z"/></svg>';
function initials(n) {
  const words = n.trim().split(/\s+/).filter(Boolean);
  const pick = words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2);
  return pick.toUpperCase();
}

function renderLobby() {
  const players = view.players;
  const m = mine();

  renderWeapons();
  renderSettings();
  $('#loadoutNote').hidden = view.settings.mode !== 'gun';

  setHTML($('#colorPick'), PRESETS.map((i) => {
    const c = COLORS[i];
    const who = clashWith(i);
    const label = who ? `${c.name}: too close to ${who.name}'s colour` : c.name;
    const tag = m?.color === i ? 'You' : who ? who.name.slice(0, 5) : c.name;
    return `<button class="swatch${m?.color === i ? ' mine' : ''}" style="--c:${c.hex}" data-color="${i}"${who ? ' disabled' : ''} aria-label="${esc(label)}">${SHIRT}<span class="tk">${esc(tag)}</span></button>`;
  }).join(''));
  renderHue(m);
  if (m && !hueEditing) showMyColor(m.color);

  $('#squadCount').textContent = `${players.length}/6`;
  const teams = view.settings.teams === 2;
  $('#teamBtn').hidden = !teams;
  if (teams && m) $('#teamBtn').textContent = `Switch to ${TEAMS[m.team ? 0 : 1].name}`;
  const order = teams ? [...players].sort((a, b) => a.team - b.team) : players;
  setHTML($('#playerList'), order.map((p) => `
    <li${teams ? ` class="team" style="--tc:${TEAMS[p.team].hex}"` : ''}>
      <span class="av" style="--c:${COLORS[p.color].hex}">${esc(initials(p.name))}</span>
      <span class="pinfo">
        <span class="pname">${esc(p.name)}${p.host ? '<em>host</em>' : ''}${p.id === me.id ? '<em>you</em>' : ''}${teams ? `<em class="tn">${TEAMS[p.team].name}</em>` : ''}${winsBadge(p)}</span>
        <span class="pmeta">${weaponSvg(p.weapon)}${WEAPONS[p.weapon].name} · ${COLORS[p.color].name}</span>
      </span>
      <span class="pstate ${p.ready ? 'ok' : ''}">${p.ready ? 'Ready' : 'Setting up'}</span>
      ${net.isHost && p.id !== me.id ? `<button class="pkick" data-kick="${esc(p.id)}" aria-label="Remove ${esc(p.name)}">×</button>` : ''}
    </li>`).join(''));

  if (view.practice) {
    $('#startBtn').disabled = !m?.ready;
    const best = Number(localStorage.getItem('camtag-best')) || 0;
    setMsg($('#lobbyMsg'), m?.ready ? `Drone hunt: 90 seconds to shoot down as many drones as you can${best ? ` (your best: ${best})` : ''}. Quick blue scouts add 5 s; big red heavies count 3. Tap Start.` : 'Finishing setup…');
  } else if (net.isHost) {
    const notReady = players.filter((p) => !p.ready).length;
    const othersNotReady = players.filter((p) => !p.ready && p.id !== me.id).length;
    const oneTeam = teams && new Set(players.map((p) => p.team)).size < 2;
    $('#startBtn').disabled = players.length < 2 || notReady > 0 || oneTeam;
    setMsg($('#lobbyMsg'),
      players.length < 2 ? 'Waiting for at least one more player…'
        : othersNotReady ? `Waiting for ${othersNotReady} player${othersNotReady > 1 ? 's' : ''} to finish setting up… Stuck? Tap × to remove them.`
          : !m?.ready ? 'Finish your own setup above, then start.'
            : oneTeam ? 'Both teams need at least one player.'
              : 'Everyone is ready.');
  } else {
    setMsg($('#lobbyMsg'), 'Waiting for the host to start…');
  }
}

/* ================= aim check (lobby) ================= */

let aimTesting = false;
$('#aimTestBtn').addEventListener('click', async () => {
  aimTesting = true;
  $('#aimTest').hidden = false;
  document.body.classList.add('aimtest');
  while (aimTesting) {
    let r = { person: false, part: false, hue: null, head: false };
    try { r = await analyzeFrame(video); } catch { /* keep going */ }
    $('#aimTest').classList.toggle('locked', r.person);
    $('#aimTest').classList.toggle('part', !r.person && r.part);
    $('#atPerson').textContent = r.person ? (r.head ? 'Person: on the head' : 'Person in your sights')
      : r.part ? 'Part of someone (skin, or half hidden): GPS decides who' : 'No person under the crosshair';
    let colour = '';
    if (r.person) {
      if (r.hue == null) colour = 'Shirt colour: not clear, so GPS decides who (plain, bright colours work best)';
      else {
        const near = colorOf(r.hue);
        const ci = nearestColor(r.hue, [...new Set((view?.players || []).map((p) => p.color))]);
        const owner = ci != null && ci >= 0 ? view.players.find((p) => p.color === ci) : null;
        const whose = owner ? ` = ${esc(owner.name)}` : ci === null ? " (between two players' colours: GPS decides)" : ' (nobody has this colour: GPS decides)';
        colour = `<span class="at-swatch" style="background:${COLORS[near].hex}"></span>Shirt reads ${COLORS[near].name}${whose}`;
      }
    }
    $('#atColor').innerHTML = colour;
    const gps = sensors.pos ? `GPS ±${Math.round(sensors.pos.acc)} m` : 'GPS searching';
    $('#atSensors').textContent = `${compassLabel(sensors.heading)} · ${gps}`;
    await sleep(120);
  }
});
$('#atClose').addEventListener('click', () => {
  aimTesting = false;
  $('#aimTest').hidden = true;
  document.body.classList.remove('aimtest');
});

/* ================= firing ================= */

const fireBtn = $('#fireBtn');
let trigger = false;
let lastFire = 0, swapUntil = 0;
let lock = { person: false, part: false, hue: null, head: false, t: 0 };

fireBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  try { fireBtn.setPointerCapture(e.pointerId); } catch { /* no active pointer */ }
  trigger = true;
  fireBtn.classList.add('down');
  pull();
});
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  fireBtn.addEventListener(ev, () => { trigger = false; fireBtn.classList.remove('down'); });
}
fireBtn.addEventListener('contextmenu', (e) => e.preventDefault());

/** One trigger pull; automatic weapons keep firing while the button is held. */
function pull() {
  fire();
  const w = myWeapon();
  if (w.auto && trigger) setTimeout(() => { if (trigger) pull(); }, w.fireMs);
}

function canShoot() {
  const m = mine();
  return view && m?.alive && view.phase === 'playing';
}

async function fire() {
  if (!view) return;
  const m = mine();
  if (!m?.alive) return;
  if (view.phase === 'scatter') { shotMessage('Shooting is locked: spread out!', 'miss'); return; }
  if (view.phase !== 'playing') return;
  const now = Date.now();
  const w = myWeapon();
  if (kit.healUntil > now) { shotMessage('Healing…', 'miss'); return; }
  if (kit.reloadUntil > now) return;
  if (now < swapUntil) return; // still drawing the other weapon
  if (kit.ammo <= 0) { sfx.empty(); reload(); return; }
  if (now - lastFire < w.fireMs - 10) return;
  lastFire = now;
  kit.ammo--;
  const heading = sensors.heading; // aim at the moment of the shot
  if (!view.practice) snapFrame();

  sfx.shoot(myWeaponId());
  vibrate(w.dmg > 40 ? 40 : 15);
  kick();
  vm.fire();
  renderAmmo();

  // Fast weapons use the continuous lock check; slow ones look again to be sure.
  let r = lock;
  if (now - lock.t > 350) {
    try { r = await analyzeFrame(video, digital); } catch { r = { person: false, part: false, hue: null, head: false }; }
  }
  net.toHost({ t: 'shot', heading, pitch: sensors.pitch, person: r.person, part: r.part, hue: r.hue, head: r.head });
  if (kit.ammo <= 0) setTimeout(reload, 250);
}

function kick() {
  const c = $('#crosshair');
  c.classList.remove('kick'); void c.offsetWidth; c.classList.add('kick');
  setTimeout(() => c.classList.remove('kick'), 90);
  const mz = $('#muzzle');
  mz.classList.remove('on'); void mz.offsetWidth; mz.classList.add('on');
  document.body.classList.remove('shake'); void document.body.offsetWidth; document.body.classList.add('shake');
}

function reload() {
  const w = myWeapon();
  const now = Date.now();
  if (!mine()?.alive || kit.reloadUntil > now || kit.ammo >= kit.mag || kit.healUntil > now) return;
  kit.reloadUntil = now + w.reloadMs;
  kit.reloadMs = w.reloadMs;
  sfx.reload(w.reloadMs);
  vm.reload(w.reloadMs);
  net.toHost({ t: 'reload' });
  setTimeout(() => { if (kit.reloadUntil && Date.now() >= kit.reloadUntil - 50) { kit.ammo = kit.mag; kit.reloadUntil = 0; renderAmmo(); } }, w.reloadMs);
}
$('#reloadBtn').addEventListener('click', reload);

/** The weapon a swap would draw: your own one and the pistol everyone carries (not in gun game). */
function swapTarget() {
  const m = mine();
  if (!view || !m?.alive || view.settings.mode === 'gun') return null;
  if (view.phase !== 'playing' && view.phase !== 'scatter') return null;
  const main = me.weapon || DEFAULT_WEAPON;
  if (main === SIDEARM) return null;
  return m.weapon === SIDEARM ? main : SIDEARM;
}

$('#swapBtn').addEventListener('click', () => {
  const next = swapTarget();
  if (!next) return;
  net.toHost({ t: 'swap' });
  swapUntil = Date.now() + SWAP_MS;
  kit.reloadUntil = 0; // a reload in progress is dropped with the weapon
  if (zoom > 1) setZoom(1);
  sfx.swap(); vibrate(12);
  shotMessage(`Drawing ${WEAPONS[next].name}…`, 'hit');
});

$('#healBtn').addEventListener('click', () => {
  const m = mine();
  const now = Date.now();
  if (!m?.alive || kit.medkits <= 0 || kit.healUntil > now || m.hp >= view.settings.hp) {
    if (m && m.hp >= view.settings.hp) shotMessage('Already at full health', 'miss');
    else if (kit.medkits <= 0) shotMessage('No medkits left', 'miss');
    return;
  }
  trigger = false;
  kit.healUntil = now + HEAL_MS;
  kit.medkits--;
  net.toHost({ t: 'heal' });
  shotMessage('Healing… hold still', 'miss');
});

/* grenades: hold to charge the throw distance, release to throw */
const nadeBtn = $('#nadeBtn');
let charge = null; // start time while the button is held
const NADE_CHARGE_MS = 1200;
const nadeDist = () => {
  const p = Math.min(1, (Date.now() - charge) / NADE_CHARGE_MS);
  return Math.round(GRENADE.range[0] + p * (GRENADE.range[1] - GRENADE.range[0]));
};
nadeBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (!canShoot()) { if (view?.phase === 'scatter') shotMessage('Throwing is locked: spread out!', 'miss'); return; }
  if (kit.grenades <= 0) { shotMessage('No grenades left', 'miss'); return; }
  try { nadeBtn.setPointerCapture(e.pointerId); } catch { /* no active pointer */ }
  charge = Date.now();
  nadeBtn.classList.add('charging');
  sfx.pin();
});
function releaseNade(cancel) {
  if (charge == null) return;
  const dist = nadeDist();
  charge = null;
  nadeBtn.classList.remove('charging');
  $('#nadeAim').hidden = true;
  $('#nadeRing').style.setProperty('--p', 0);
  if (cancel || !canShoot()) return;
  kit.grenades--;
  renderAmmo();
  sfx.toss();
  net.toHost({ t: 'grenade', heading: sensors.heading, dist });
}
nadeBtn.addEventListener('pointerup', () => releaseNade(false));
nadeBtn.addEventListener('pointercancel', () => releaseNade(true));
nadeBtn.addEventListener('contextmenu', (e) => e.preventDefault());

let nadeWarnTimer = 0;
let incoming = null;
function showIncoming(msg) {
  incoming = { bearing: msg.bearing, dist: msg.dist, until: Date.now() + msg.fuse };
  $('#nadeWarn').hidden = false;
  $('#nadeDist').textContent = `${msg.dist} m · move!`;
  sfx.alarm(); vibrate([80, 60, 80, 60, 80]);
  clearTimeout(nadeWarnTimer);
  nadeWarnTimer = setTimeout(() => { $('#nadeWarn').hidden = true; incoming = null; }, msg.fuse);
}

/* ---------- scopes ----------
   A scope zooms the camera itself where the phone allows it: iPhones and many Android phones
   report a zoom range, and real zoom keeps a far-off player sharp enough for the aiming model
   to find. Whatever the camera can't do is made up by enlarging the picture. */
const camZoom = { on: 1, seq: 0 };            // what the camera is set to
const shownZoom = () => camZoom.on * digital;  // what is on screen right now

$('#zoomBtn').addEventListener('click', () => {
  // Each tap steps up through the gun's settings, then back out.
  const steps = myWeapon().scope || [];
  const i = steps.indexOf(zoom);
  setZoom(i < 0 ? steps[0] || 1 : steps[i + 1] || 1);
});

function setZoom(z) {
  if (z === zoom) return;
  zoom = z;
  document.body.classList.toggle('scoped', z > 1);
  $('#scope').dataset.sight = z > 1 ? myWeapon().sight || 'sniper' : '';
  $('#scopeMag').textContent = `${z}×`;
  $('#zoomBtn').classList.toggle('on', z > 1);
  $('#zoomBtn').textContent = z > 1 ? `${z}×` : 'Scope';
  sfx.zoom();
  // Answer the tap at once with the picture, then hand over to the camera when its zoom lands.
  setDigital(Math.max(1, z / camZoom.on), true);
  zoomCamera(z);
}

async function zoomCamera(z) {
  const seq = ++camZoom.seq;
  const track = video.srcObject?.getVideoTracks?.()[0];
  const range = track?.getCapabilities?.().zoom;
  if (!range || !(range.max > 1)) return;
  const want = Math.min(range.max, Math.max(range.min || 1, z));
  try { await track.applyConstraints({ advanced: [{ zoom: want }] }); } catch { return; }
  const got = track.getSettings?.().zoom;
  await videoFrames(2); // frames taken before the change may still be on their way
  if (seq !== camZoom.seq) return;
  camZoom.on = Number.isFinite(got) && got > 0 ? got : want;
  setDigital(Math.max(1, zoom / camZoom.on), false);
}

function setDigital(d, animate) {
  digital = d;
  const cam = $('#cam');
  cam.classList.toggle('snap', !animate); // swapping camera zoom for picture zoom must not show
  document.body.style.setProperty('--zoom', d);
  if (!animate) requestAnimationFrame(() => requestAnimationFrame(() => cam.classList.remove('snap')));
}

function videoFrames(n) {
  return new Promise((resolve) => {
    setTimeout(resolve, 500); // a stalled stream must not hold the scope up
    if (!video.requestVideoFrameCallback) { setTimeout(resolve, 70 * n); return; }
    const step = () => (--n <= 0 ? resolve() : video.requestVideoFrameCallback(step));
    video.requestVideoFrameCallback(step);
  });
}

/**
 * Who wears the shirt colour under the crosshair (the shooter can see them anyway),
 * so you know whom you're aiming at and don't waste shots on a teammate.
 */
function targetFor(hue) {
  if (!view || view.practice || !Number.isFinite(hue)) return null;
  const others = view.players.filter((p) => p.id !== me.id);
  const ci = nearestColor(hue, [...new Set(others.map((p) => p.color))]);
  const p = ci != null && ci >= 0 ? others.find((q) => q.color === ci) : null;
  if (!p) return null;
  const m = mine();
  return { p, mate: view.settings.teams === 2 && !!m && p.team === m.team };
}

function showTarget(r) {
  const el = $('#targetId');
  const who = r.person && view?.phase !== 'over' ? targetFor(r.hue) : null;
  el.hidden = !who;
  $('#crosshair').classList.toggle('friendly', !!who?.mate);
  if (!who) return;
  const tag = who.mate ? '<em>friendly</em>' : !who.p.alive ? '<em>down</em>' : who.p.wanted ? '<em class="bounty">wanted</em>' : '';
  setHTML(el, `<span class="dot" style="--c:${COLORS[who.p.color].hex}"></span>${esc(who.p.name)}${tag}`);
  el.classList.toggle('friend', who.mate);
  el.classList.toggle('down', !who.mate && !who.p.alive);
}

// Continuous check so the crosshair shows when a person (or a head) is in it.
let lockLoop = false, lastLockBuzz = 0;
async function runLockLoop() {
  if (lockLoop) return;
  lockLoop = true;
  while (document.body.dataset.screen === 'game') {
    try {
      const r = await analyzeFrame(video, digital);
      const was = lock.person;
      lock = { ...r, t: Date.now() };
      // a light tick when someone comes into the crosshair, so you can aim by feel
      if (r.person && !was && lock.t - lastLockBuzz > 700 && view?.phase === 'playing' && mine()?.alive) { lastLockBuzz = lock.t; vibrate(10); }
      showTarget(r);
      const c = $('#crosshair');
      c.classList.toggle('locked', r.person);
      c.classList.toggle('partlock', !r.person && r.part); // part of someone: GPS decides who
      document.body.classList.toggle('locked-on', r.person);
      c.classList.toggle('headlock', r.person && r.head);
    } catch { /* ignore */ }
    await new Promise((res) => setTimeout(res, 40));
  }
  lockLoop = false;
}

/* ================= menu and tips ================= */

$('#menuBtn').addEventListener('click', () => {
  trigger = false;
  $('#menuSound').checked = audio.on;
  $('#menuVoice').checked = voice.on;
  $('#menuEnd').hidden = !net?.isHost || !!view?.practice || !['playing', 'scatter'].includes(view?.phase);
  $('#menu').classList.remove('hidden');
});
$('#menuEnd').addEventListener('click', () => {
  if (!confirm('End this round for everyone and go back to the lobby? Nobody wins it.')) return;
  $('#menu').classList.add('hidden');
  net.toHost({ t: 'end' });
});
$('#menuResume').addEventListener('click', () => $('#menu').classList.add('hidden'));
$('#menuSound').addEventListener('change', (e) => { setSound(e.target.checked); $('#soundToggle').checked = e.target.checked; });
$('#menuVoice').addEventListener('change', (e) => { setVoice(e.target.checked); if (e.target.checked) say('Announcer on'); });
$('#menuHelp').addEventListener('click', () => { $('#menu').classList.add('hidden'); $('#tips').classList.remove('hidden'); });
$('#menuLeave').addEventListener('click', () => {
  if (view?.phase === 'playing' && !view.practice && !confirm('Leave the game? You will be out of this round.')) return;
  leave();
});
$('#tipsOk').addEventListener('click', () => {
  $('#tips').classList.add('hidden');
  localStorage.setItem('camtag-tips', '1');
});

/* ================= kill cam ================= */
// Every shot keeps a small photo of what was under the crosshair. When the host confirms a
// kill, the photo is stamped and sent: to the player it got, or to everyone if it ended the
// round. Photos live only in memory and only travel between the phones in this game.
const CAM_W = 240, CAM_H = 300;
const camShot = document.createElement('canvas');
camShot.width = CAM_W; camShot.height = CAM_H;
let camShotInfo = null;
let myTags = [];

function snapFrame() {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) { camShotInfo = null; return; }
  const s = Math.max(innerWidth / vw, innerHeight / vh) * digital; // screen pixels per video pixel
  let w = Math.min(innerWidth * 0.8, innerHeight * 0.64) / s;
  let h = (w * CAM_H) / CAM_W;
  if (h > vh) { h = vh; w = (h * CAM_W) / CAM_H; }
  if (w > vw) { w = vw; h = (w * CAM_H) / CAM_W; }
  try {
    camShot.getContext('2d').drawImage(video, (vw - w) / 2, (vh - h) / 2, w, h, 0, 0, CAM_W, CAM_H);
    camShotInfo = { weapon: myWeapon().name, t: Date.now() };
  } catch { camShotInfo = null; }
}

function stampFrame(target, dist) {
  if (!camShotInfo || Date.now() - camShotInfo.t > 5000) return null;
  const c = camShot.getContext('2d');
  const W = CAM_W, H = CAM_H, cx = W / 2, cy = H / 2;
  const font = (w, px) => `${w} ${px}px "Chakra Petch", system-ui, sans-serif`;
  const vig = c.createRadialGradient(cx, cy, W * 0.3, cx, cy, W * 0.9);
  vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(0,0,0,0.55)');
  c.fillStyle = vig; c.fillRect(0, 0, W, H);
  c.strokeStyle = '#ff453a'; c.lineWidth = 2;
  c.beginPath(); c.arc(cx, cy, 15, 0, Math.PI * 2); c.stroke();
  c.beginPath();
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { c.moveTo(cx + dx * 7, cy + dy * 7); c.lineTo(cx + dx * 26, cy + dy * 26); }
  c.stroke();
  c.strokeStyle = 'rgba(255,255,255,0.85)';
  const k = 14, m = 9;
  for (const [x, y, dx, dy] of [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]]) {
    c.beginPath(); c.moveTo(x, y + dy * k); c.lineTo(x, y); c.lineTo(x + dx * k, y); c.stroke();
  }
  const band = c.createLinearGradient(0, H - 78, 0, H);
  band.addColorStop(0, 'rgba(0,0,0,0)'); band.addColorStop(1, 'rgba(0,0,0,0.8)');
  c.fillStyle = band; c.fillRect(0, H - 78, W, 78);
  c.fillStyle = '#ff453a'; c.font = font(700, 11);
  c.beginPath(); c.arc(20, 25, 4, 0, Math.PI * 2); c.fill();
  c.fillText('KILL CAM', 29, 29);
  c.fillStyle = '#fff'; c.font = font(700, 19);
  c.fillText(`TAGGED ${String(target).toUpperCase()}`, 16, H - 34, W - 32);
  c.fillStyle = 'rgba(255,255,255,0.75)'; c.font = font(600, 12);
  c.fillText(`${camShotInfo.weapon} · ${dist} m · by ${me.name || 'you'}`, 16, H - 16, W - 32);
  camShotInfo = null; // one photo per shot
  try { return camShot.toDataURL('image/jpeg', 0.72); } catch { return null; }
}

function shareKillCam(target, dist) {
  const img = stampFrame(target, dist);
  if (!img) return;
  net.toHost({ t: 'photo', img });
  myTags.push({ img, caption: `${target} · ${dist} m` });
  if (myTags.length > 12) myTags.shift();
  renderMyTags(); // the results may already be up if this kill ended the round
}

function renderMyTags() {
  $('#myTags').hidden = !myTags.length;
  setHTML($('#myTags .strip'), myTags.map((t, i) => `<button class="tagthumb" data-i="${i}" aria-label="${esc(t.caption)}"><img src="${t.img}" alt=""></button>`).join(''));
}

function showCam(fig, img, caption) {
  fig.querySelector('img').src = img;
  fig.querySelector('figcaption').textContent = caption;
  fig.hidden = false;
}

function clearKillCams() {
  myTags = [];
  renderMyTags();
  card = null;
  for (const id of ['#deadCam', '#finalCam']) { $(id).hidden = true; $(id).querySelector('img').removeAttribute('src'); }
  $('#deadOverlay').classList.remove('has-cam');
}

$('#myTags').addEventListener('click', (e) => {
  const t = myTags[e.target.closest('.tagthumb')?.dataset.i];
  if (!t) return;
  showCam($('#lightbox .killcam'), t.img, t.caption);
  $('#lightbox').classList.remove('hidden');
});
$('#lightbox').addEventListener('click', () => $('#lightbox').classList.add('hidden'));

/* ================= share card ================= */
// Drawn as soon as the results are up, so a tap can open the share sheet at once:
// Safari refuses navigator.share() if the tap was too long ago.
let card = null;

function prepareCard(spec) {
  spec.footer = location.host || 'Camera Tag';
  const key = JSON.stringify({ ...spec, photo: spec.photo ? spec.photo.length + spec.photo.slice(-40) : null });
  if (card?.key === key) return;
  const job = { key, blob: null, ready: null };
  job.ready = drawCard(spec).then((b) => { job.blob = b; return b; }).catch(() => null);
  card = job;
}

$('#shareResBtn').addEventListener('click', async () => {
  const btn = $('#shareResBtn');
  if (!card || btn.disabled) return;
  btn.disabled = true;
  try {
    const blob = card.blob || (await card.ready);
    if (!blob) throw new Error('no picture');
    const r = await shareBlob(blob, 'Camera Tag');
    if (r === 'saved') {
      btn.innerHTML = iconLabel('check', "Picture saved");
      setTimeout(() => { btn.innerHTML = iconLabel('share', "Share result"); }, 2500);
    }
  } catch {
    btn.innerHTML = iconLabel('share', "Couldn't share");
    setTimeout(() => { btn.innerHTML = iconLabel('share', "Share result"); }, 2500);
  } finally {
    btn.disabled = false;
  }
});

/* ================= HUD ================= */

function renderAmmo() {
  const t = $('#ammoText');
  t.innerHTML = `<b>${kit.ammo}</b>/${kit.mag}`;
  t.classList.toggle('low', kit.ammo > 0 && kit.ammo <= Math.ceil(kit.mag / 4));
  t.classList.toggle('empty', kit.ammo === 0);
  $('#reloadBtn').classList.toggle('need', kit.ammo === 0 && !(kit.reloadUntil > Date.now()));
  $('#medCount').textContent = kit.medkits;
  $('#healBtn').disabled = kit.medkits <= 0;
  $('#armorFill').style.width = `${kit.armor}%`;
  $('.armorbar').classList.toggle('on', kit.armor > 0);
  $('#nadeCount').textContent = kit.grenades;
  $('#nadeBtn').disabled = kit.grenades <= 0;
}

let shotTimer = 0;
function shotMessage(text, kind) {
  const el = $('#shotMsg');
  el.textContent = text;
  el.className = `show ${kind}`;
  clearTimeout(shotTimer);
  shotTimer = setTimeout(() => { el.className = ''; }, kind === 'miss' ? 1100 : 1500);
}

let bannerTimer = 0;
function banner(text, kind = '', sub = '', ms = 1600) {
  const el = $('#banner');
  el.innerHTML = `${esc(text)}${sub ? `<small>${esc(sub)}</small>` : ''}`;
  el.className = `show ${kind}`;
  clearTimeout(bannerTimer);
  if (ms) bannerTimer = setTimeout(() => { el.className = ''; }, ms);
}

// Kill medals: a moment under the crosshair, and a word from the announcer for the big ones.
const MEDAL_ICON = { 'Bounty claimed': 'target', 'First blood': 'bolt', Payback: 'respawn', Headshot: 'skull', 'Long shot': 'crosshair' };
const MEDAL_SAY = ['Bounty claimed', 'Payback', 'First blood'];
function showMedals(list = [], msg = {}) {
  const box = $('#medals');
  list.forEach((name, i) => {
    const el = document.createElement('div');
    el.className = 'medal';
    el.style.animationDelay = `${i * 0.12}s, ${2.4 + i * 0.12}s`;
    const extra = name === 'Long shot' && msg.dist ? `${msg.dist} m` : name === 'Bounty claimed' && msg.hp ? `+${msg.hp} HP · full mag` : '';
    const ic = MEDAL_ICON[name] || 'medal';
    el.innerHTML = `<i data-icon="${ic}">${icon(ic)}</i>${esc(name)}${extra ? `<small>${esc(extra)}</small>` : ''}`;
    box.appendChild(el);
    setTimeout(() => el.remove(), 3000 + i * 120);
  });
  while (box.children.length > 4) box.firstElementChild.remove();
  if (!list.length) return;
  sfx.medal();
  const top = list.find((n) => MEDAL_SAY.includes(n));
  if (top) say(top);
}

function hitmarker(kind) {
  const h = $('#hitmarker');
  h.className = ''; void h.offsetWidth; h.className = `on ${kind}`;
}

// Damage numbers float up from the crosshair; a kill also flashes a skull.
function popDamage(dmg, kind) {
  const el = document.createElement('span');
  el.className = `dmgpop ${kind}`;
  el.textContent = dmg;
  el.style.setProperty('--dx', `${Math.round((Math.random() - 0.5) * 70)}px`);
  $('#game').appendChild(el);
  setTimeout(() => el.remove(), 900);
  if (kind === 'kill') {
    const k = document.createElement('span');
    k.className = 'killpop';
    k.innerHTML = icon('skull');
    $('#game').appendChild(k);
    setTimeout(() => k.remove(), 1000);
  }
}

const NADE_SVG = '<svg class="gun nade" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M10 2h4v3h-4zM12 6a7 7 0 1 1 0 14a7 7 0 0 1 0-14zm-3 6h6v2H9z"/></svg>';

function addFeed(text, kill) {
  const li = document.createElement('li');
  if (kill) {
    const name = (n, c) => `<b style="color:${COLORS[c]?.hex || '#fff'}">${esc(n)}</b>`;
    const gun = kill.weapon === 'grenade' ? NADE_SVG : kill.weapon ? weaponSvg(kill.weapon) : '→';
    li.className = `kill${kill.byId === me.id ? ' mine' : ''}${kill.toId === me.id ? ' me' : ''}`;
    li.innerHTML = `${name(kill.by, kill.byColor)}${gun}${kill.head ? `<i class="hs" title="Headshot">${icon('skull')}</i>` : ''}${name(kill.to, kill.toColor)}`;
  } else li.textContent = text;
  const feed = $('#feed');
  feed.prepend(li);
  while (feed.children.length > 4) feed.lastChild.remove();
  setTimeout(() => li.classList.add('fade'), 4500);
  setTimeout(() => li.remove(), 5400);
}

function damageArc(fromBearing, near = false) {
  const h = sensors.heading;
  if (fromBearing == null || h == null) return;
  const el = document.createElement('div');
  el.className = near ? 'darc near' : 'darc';
  el.style.transform = `rotate(${fromBearing - h}deg)`;
  $('#dmgDirs').appendChild(el);
  setTimeout(() => el.remove(), 1900);
}

// Compass tape: ticks every 15°, labels every 45°, laid out once over -180..540.
const PPD = 3; // pixels per degree
(function buildTape() {
  const strip = $('#tapeStrip');
  const names = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
  let html = '';
  for (let d = -180; d <= 540; d += 15) {
    const n = ((d % 360) + 360) % 360;
    const x = (d + 180) * PPD;
    html += `<i class="${n % 45 === 0 ? 'big' : ''}" style="left:${x}px"></i>`;
    if (n % 45 === 0) html += `<span class="${n % 90 === 0 ? 'c' : ''}" style="left:${x}px">${names[n]}</span>`;
  }
  strip.innerHTML = html;
})();

/*
 * Radar: heading-up map of what this phone may know: crates, the zone edge, scan contacts
 * and incoming grenades. Other players' positions are never sent, so they only show after a scan.
 */
const radarCv = $('#radarHud');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const RADAR_RANGE = 80;              // metres from the centre to the rim
const FOV = (26 * Math.PI) / 180;    // half the camera's view, roughly
let radarPx = 0;
let lastRadar = 0;
/* Team pings: a teammate's facing direction, drawn as a ray from where they stand. */
const PING_MS = 8000, PING_RAY = 60;
let pings = [];
// Bounties: roughly where a wanted enemy was last shown, while they are still wanted.
let wanted = [];
const liveWanted = (now) => wanted.filter((w) => w.until > now && view?.players.find((p) => p.id === w.id)?.wanted);
const livePings = (now) => (view?.settings.teams === 2 ? pings.filter((p) => p.until > now) : []);
/** A point `along` metres down a ping's ray, in metres east and north of me. */
function pingPoint(pg, along) {
  const r = Math.PI / 180;
  return [pg.dist * Math.sin(pg.bearing * r) + along * Math.sin(pg.heading * r), pg.dist * Math.cos(pg.bearing * r) + along * Math.cos(pg.heading * r)];
}
const toBearing = (east, north) => ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;

$('#pingBtn').addEventListener('click', () => {
  if (sensors.heading == null) { shotMessage('No compass reading', 'miss'); return; }
  net.toHost({ t: 'mark', heading: sensors.heading });
});

/** Teammates from the host's last update (team games only), if it is recent. */
let mates = null;
const liveMates = (now) => (mates && now - mates.t < 3500 && view?.settings.teams === 2 && (view.phase === 'playing' || view.phase === 'scatter') ? mates.list : []);

function drawRadar(now, h, zoneInfo, hillInfo) {
  if (now - lastRadar < 60) return;
  lastRadar = now;
  const css = radarCv.clientWidth;
  if (!css) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  if (radarPx !== Math.round(css * dpr)) { radarPx = Math.round(css * dpr); radarCv.width = radarCv.height = radarPx; }
  const g = radarCv.getContext('2d');
  const R = radarPx / 2;
  const rim = R - 2 * dpr;
  const scale = (rim - 4 * dpr) / RADAR_RANGE;
  const rot = h ?? 0;
  // world bearing and distance -> radar x, y (heading up); far things sit on the rim
  const xy = (b, d, clamp = true) => {
    const a = ((b - rot) * Math.PI) / 180;
    const r = clamp ? Math.min(d * scale, rim - 5 * dpr) : d * scale;
    return [Math.sin(a) * r, -Math.cos(a) * r];
  };
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, radarPx, radarPx);
  g.translate(R, R);

  g.beginPath(); g.arc(0, 0, rim, 0, Math.PI * 2);
  g.fillStyle = 'rgba(6, 8, 12, 0.62)'; g.fill();
  g.save();
  g.clip();
  g.lineWidth = dpr;
  g.strokeStyle = 'rgba(255, 69, 58, 0.22)';
  for (const m of [20, 40, 60]) { g.beginPath(); g.arc(0, 0, m * scale, 0, Math.PI * 2); g.stroke(); }
  g.beginPath(); g.moveTo(-rim, 0); g.lineTo(rim, 0); g.moveTo(0, -rim); g.lineTo(0, rim); g.stroke();

  // sweep, as on the home screen
  const sw = ((now / 2600) % 1) * Math.PI * 2 - Math.PI / 2;
  for (let i = 0; i < (calm.matches ? 0 : 10); i++) {
    g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, rim, sw - (i + 1) * 0.06, sw - i * 0.06); g.closePath();
    g.fillStyle = `rgba(255, 69, 58, ${0.16 * (1 - i / 10)})`; g.fill();
  }
  // what the camera sees
  if (h != null) {
    g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, rim, -Math.PI / 2 - FOV, -Math.PI / 2 + FOV); g.closePath();
    g.fillStyle = 'rgba(255, 255, 255, 0.08)'; g.fill();
  }

  const pos = sensors.pos;
  const fresh = pos && now - pos.t < 12000;
  if (fresh && zoneInfo) {
    const [zx, zy] = xy(zoneInfo.b, zoneInfo.d, false);
    const zr = zoneInfo.r * scale;
    g.beginPath(); g.rect(-R, -R, radarPx, radarPx); g.arc(zx, zy, zr, 0, Math.PI * 2);
    g.fillStyle = 'rgba(90, 200, 250, 0.14)'; g.fill('evenodd');
    g.beginPath(); g.arc(zx, zy, zr, 0, Math.PI * 2);
    g.lineWidth = 2 * dpr; g.strokeStyle = 'rgba(90, 200, 250, 0.9)'; g.stroke();
  }
  if (fresh && hillInfo && view.hill) {
    const hot = view.hill.contested;
    const [hx, hy] = xy(hillInfo.b, hillInfo.d, false);
    g.beginPath(); g.arc(hx, hy, Math.max(4 * dpr, hillInfo.r * scale), 0, Math.PI * 2);
    g.fillStyle = hot ? `rgba(255, 69, 58, ${0.22 + 0.12 * Math.sin(now / 150)})` : 'rgba(255, 214, 10, 0.2)'; g.fill();
    g.lineWidth = 2 * dpr; g.strokeStyle = hot ? '#ff453a' : '#ffd60a'; g.stroke();
    if (hillInfo.d > RADAR_RANGE) { // off the radar: a marker on the rim
      const [ex, ey] = xy(hillInfo.b, hillInfo.d);
      g.beginPath(); g.arc(ex, ey, 4 * dpr, 0, Math.PI * 2); g.fillStyle = '#ffd60a'; g.fill();
    }
  }
  if (fresh && view.phase === 'playing') {
    for (const d of view.drops || []) {
      const [x, y] = xy(bearing(pos, d), distance(pos, d));
      const s = 7 * dpr;
      g.fillStyle = '#30d158'; g.strokeStyle = 'rgba(0, 0, 0, 0.6)'; g.lineWidth = dpr;
      g.fillRect(x - s / 2, y - s / 2, s, s); g.strokeRect(x - s / 2, y - s / 2, s, s);
    }
  }
  for (const t of liveMates(now)) {
    const p = view.players.find((q) => q.id === t.id);
    if (!p) continue;
    const [x, y] = xy(t.bearing, t.dist);
    g.beginPath(); g.arc(x, y, 4 * dpr, 0, Math.PI * 2);
    g.fillStyle = t.alive ? COLORS[p.color]?.hex || '#fff' : 'rgba(120, 120, 120, 0.7)'; g.fill();
    g.lineWidth = 1.5 * dpr; g.strokeStyle = TEAMS[p.team]?.hex || '#fff'; g.stroke();
  }
  for (const pg of livePings(now)) {
    const at = (m) => { const [e, n] = pingPoint(pg, m); return xy(toBearing(e, n), Math.hypot(e, n), false); };
    const [x1, y1] = at(0), [x2, y2] = at(PING_RAY);
    g.setLineDash([4 * dpr, 3 * dpr]); g.lineWidth = 2 * dpr; g.strokeStyle = 'rgba(255, 214, 10, 0.9)';
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.setLineDash([]);
    const s = 4 * dpr;
    g.beginPath(); g.moveTo(x2, y2 - s); g.lineTo(x2 + s, y2); g.lineTo(x2, y2 + s); g.lineTo(x2 - s, y2); g.closePath();
    g.fillStyle = '#ffd60a'; g.fill();
  }
  for (const d of view.phase === 'playing' ? view.drones || [] : []) {
    const [x, y] = xy(droneBearing(d, hostNow()), DRONE.dist);
    const s = (d.kind === 'heavy' ? 6 : d.kind === 'scout' ? 3.5 : 4.5) * dpr;
    g.beginPath(); g.moveTo(x, y - s); g.lineTo(x + s, y); g.lineTo(x, y + s); g.lineTo(x - s, y); g.closePath();
    g.fillStyle = DRONE_HEX[d.kind] || DRONE_HEX.drone; g.fill(); g.lineWidth = dpr; g.strokeStyle = '#000'; g.stroke();
  }
  if (scanData && scanData.until > hostNow()) {
    const pulse = 0.6 + 0.4 * Math.sin(now / 160);
    for (const t of scanData.targets) {
      const [x, y] = xy(t.bearing, t.dist);
      g.beginPath(); g.arc(x, y, 7 * dpr * pulse, 0, Math.PI * 2);
      g.fillStyle = 'rgba(255, 69, 58, 0.3)'; g.fill();
      g.beginPath(); g.arc(x, y, 3.5 * dpr, 0, Math.PI * 2);
      g.fillStyle = COLORS[t.color]?.hex || '#ff453a'; g.fill();
      g.lineWidth = dpr; g.strokeStyle = '#000'; g.stroke();
    }
  }
  for (const wt of liveWanted(now)) {
    // a 30° sector about 16 m deep: a lead, not a lock
    const a = ((wt.bearing - rot) * Math.PI) / 180 - Math.PI / 2;
    const r = Math.min(wt.dist * scale, rim - 9 * dpr);
    const s = Math.PI / 12;
    g.beginPath(); g.arc(0, 0, r + 8 * dpr, a - s, a + s); g.arc(0, 0, Math.max(2 * dpr, r - 8 * dpr), a + s, a - s, true); g.closePath();
    g.fillStyle = `rgba(255, 69, 58, ${0.32 + 0.18 * Math.sin(now / 180)})`; g.fill();
    g.lineWidth = 1.5 * dpr; g.strokeStyle = '#ff453a'; g.stroke();
  }
  if (incoming && incoming.until > now) {
    const [x, y] = xy(incoming.bearing, incoming.dist ?? 10);
    g.beginPath(); g.arc(x, y, Math.max(6 * dpr, GRENADE.radius * scale), 0, Math.PI * 2);
    g.fillStyle = `rgba(255, 214, 10, ${0.25 + 0.2 * Math.sin(now / 90)})`; g.fill();
    g.lineWidth = 1.5 * dpr; g.strokeStyle = '#ffd60a'; g.stroke();
  }
  g.restore();

  g.beginPath(); g.arc(0, 0, rim, 0, Math.PI * 2);
  g.lineWidth = 1.5 * dpr; g.strokeStyle = 'rgba(255, 69, 58, 0.7)'; g.stroke();
  // north on the rim
  const [nx, ny] = xy(0, RADAR_RANGE * 2);
  g.font = `700 ${9 * dpr}px "Chakra Petch", system-ui, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = '#ff453a';
  g.fillText('N', nx * 0.97, ny * 0.97);
  // you
  g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = dpr;
  g.beginPath();
  if (h != null) { g.moveTo(0, -6 * dpr); g.lineTo(4.5 * dpr, 5 * dpr); g.lineTo(0, 2.5 * dpr); g.lineTo(-4.5 * dpr, 5 * dpr); g.closePath(); }
  else g.arc(0, 0, 3.5 * dpr, 0, Math.PI * 2);
  g.fill(); g.stroke();
  if (!fresh) {
    g.fillStyle = '#ffd60a';
    g.font = `700 ${8 * dpr}px ui-monospace, Menlo, monospace`;
    g.fillText('NO GPS', 0, R * 0.5);
  }
}

/*
 * Practice drones drawn over the camera picture. Each one has a compass bearing and a height
 * above the horizon; project them with an estimate of the camera's field of view.
 */
const CAMERA_FOV = 69; // degrees along the picture's long side, typical for a phone's main camera
const DRONE_HEX = { drone: '#ff9f0a', scout: '#64d2ff', heavy: '#ff453a' };
const DRONE_SVG = `<svg viewBox="0 0 64 30" aria-hidden="true">
  <g class="rot"><ellipse cx="8" cy="6" rx="8" ry="1.7"/><ellipse cx="56" cy="6" rx="8" ry="1.7"/></g>
  <path d="M8 7v4h14M56 7v4H42" fill="none" stroke="#14171b" stroke-width="3" stroke-linecap="round"/>
  <rect x="20" y="9" width="24" height="12" rx="5" fill="#2f353d" stroke="#0b0d10" stroke-width="1.5"/>
  <path d="M24 21l-3 6M40 21l3 6" stroke="#14171b" stroke-width="2" stroke-linecap="round"/>
  <circle cx="32" cy="20" r="4" fill="#0b0d10"/><circle class="eye" cx="32" cy="20" r="1.7" fill="#ff453a"/>
  <circle cx="22.5" cy="12.5" r="1.3" fill="#ff453a"/><circle cx="41.5" cy="12.5" r="1.3" fill="#30d158"/>
</svg>`;
function focalPx() {
  const W = innerWidth, H = innerHeight;
  const vw = video.videoWidth || 3, vh = video.videoHeight || 4;
  const f = Math.max(vw, vh) / 2 / Math.tan((CAMERA_FOV / 2) * (Math.PI / 180));
  return f * Math.max(W / vw, H / vh) * shownZoom(); // the picture covers the screen, so it is scaled up
}
function drawDrones(h) {
  const box = $('#drones');
  const list = view.phase === 'playing' && h != null ? view.drones || [] : [];
  const live = new Set(list.map((d) => String(d.id)));
  for (const el of [...box.children]) if (!live.has(el.dataset.id) && !el.classList.contains('boom')) el.remove();
  let onTarget = false;
  if (!list.length) { $('#crosshair').classList.remove('dronelock'); return; }
  const W = innerWidth, H = innerHeight;
  const F = focalPx();
  const pitch = sensors.pitch ?? 0;
  for (const d of list) {
    const dsz = d.size ?? DRONE.size;
    const size = 2 * F * Math.tan((dsz - 1) * (Math.PI / 180));
    let el = box.querySelector(`[data-id="${d.id}"]`);
    if (!el) {
      el = document.createElement('div');
      el.className = `drone ${d.kind || 'drone'}`;
      el.dataset.id = d.id;
      el.innerHTML = `${DRONE_SVG}<i class="dhp"><b></b></i>`;
      box.appendChild(el);
    }
    if (el.classList.contains('boom')) continue;
    const rel = ((droneBearing(d, hostNow()) - h + 540) % 360) - 180; // signed: right of the aim is positive
    const up = d.el - pitch;
    if (Math.abs(rel) <= dsz && Math.abs(up) <= dsz + 3) onTarget = true; // same test the referee uses
    const visible = Math.abs(rel) < 80 && Math.abs(up) < 80;
    const x = W / 2 + F * Math.tan(rel * (Math.PI / 180));
    const y = H / 2 - F * Math.tan(up * (Math.PI / 180));
    el.hidden = !visible || x < -size || x > W + size || y < -size || y > H + size;
    if (el.hidden) continue;
    el.style.width = `${size}px`;
    el.style.transform = `translate(${x - size / 2}px, ${y - size * 0.25}px)`;
    el.querySelector('.dhp b').style.width = `${(d.hp / d.max) * 100}%`;
  }
  $('#crosshair').classList.toggle('dronelock', onTarget);
}
function droneBoom(id) {
  const el = $(`#drones [data-id="${id}"]`);
  if (!el) return;
  el.classList.add('boom');
  setTimeout(() => el.remove(), 650);
}

let scanData = null;
let lastMarks = '';
let lastBeat = 0, lastCompassNag = 0;
let lastCountdown = null;

function hudFrame() {
  requestAnimationFrame(hudFrame);
  const inGame = document.body.dataset.screen === 'game' && !!view;
  const held = inGame ? mine() : null;
  if (held) vm.setWeapon(held.weapon);
  vm.draw(!!held?.alive && (view.phase === 'playing' || view.phase === 'scatter') && zoom <= 1, sensors.heading, sensors.pitch);
  if (!inGame) return;
  const now = Date.now();
  const h = sensors.heading;
  const tapeW = $('#tape').clientWidth;

  if (h != null) $('#tapeStrip').style.transform = `translateX(${tapeW / 2 - (h + 180) * PPD}px)`;

  // markers on the tape, most important first: a later label that would cover an earlier one
  // is nudged aside, or left off (its marker stays)
  let marks = '';
  const taken = [];
  const free = (l, r) => taken.every(([a, z]) => r < a - 3 || l > z + 3);
  const place = (b, cls, label, color, edge = true) => {
    if (h == null) return;
    let rel = ((b - h + 540) % 360) - 180;
    const half = tapeW / 2 / PPD - 4;
    if (!edge && Math.abs(rel) > half) return; // only when in view
    // Off to the side: pin it inside the tape's faded ends, with an arrow the way to turn.
    const lim = half - 18;
    if (Math.abs(rel) > lim) { label = rel < 0 ? `‹ ${label}` : `${label} ›`; rel = Math.sign(rel) * lim; }
    const x = tapeW / 2 + rel * PPD;
    let tag = '';
    if (label) {
      const w = label.replace(/&[a-z#0-9]+;/g, '_').length * 5.6 + 8; // 9px monospace
      const dx = [0, w * 0.55, -w * 0.55, w, -w].find((d) => x + d - w / 2 >= 0 && x + d + w / 2 <= tapeW && free(x + d - w / 2, x + d + w / 2));
      if (dx !== undefined) { taken.push([x + dx - w / 2, x + dx + w / 2]); tag = `<small${dx ? ` style="--dx:${Math.round(dx)}px"` : ''}>${label}</small>`; }
    }
    marks += `<b class="${cls}" style="left:${x}px;${color ? `--c:${color};border-bottom-color:${color}` : ''}">${tag}</b>`;
  };
  for (const wt of liveWanted(now)) {
    const p = view.players.find((q) => q.id === wt.id);
    place(wt.bearing, 'wanted', `WANTED ${esc((p?.name || wt.name || '').slice(0, 8))} ~${wt.dist}m`);
  }
  let hillInfo = null;
  if (view.hill && sensors.pos) {
    const hl = view.hill;
    hillInfo = { d: distance(sensors.pos, hl), b: bearing(sensors.pos, hl), r: hl.r };
    hillInfo.on = hillInfo.d - Math.min(sensors.pos.acc, 10) / 2 <= hl.r; // the referee's own test
    if (view.phase === 'playing' || view.phase === 'scatter') place(hillInfo.b, 'hill', hillInfo.on ? 'hill' : `hill ${Math.round(hillInfo.d)}m`);
  }
  if (scanData && scanData.until > hostNow()) {
    for (const t of scanData.targets) place(t.bearing, '', `${t.dist}m`, COLORS[t.color]?.hex);
  }
  if (view.drones?.length && view.phase === 'playing') {
    for (const d of view.drones) place(droneBearing(d, hostNow()), 'dmark', d.kind && d.kind !== 'drone' ? d.kind : 'drone', DRONE_HEX[d.kind]);
  }
  for (const t of liveMates(now)) {
    const p = view.players.find((q) => q.id === t.id);
    if (p) place(t.bearing, `mate${t.alive ? '' : ' down'}`, `${esc(p.name.slice(0, 8))} ${t.dist}m`, TEAMS[p.team]?.hex, false);
  }
  for (const pg of livePings(now)) {
    const [e, n] = pingPoint(pg, 40);
    place(toBearing(e, n), 'ping', pg.self ? 'ping' : `${esc(pg.by.slice(0, 8))} ping`);
  }
  if (sensors.pos && view.drops?.length && view.phase === 'playing') {
    for (const d of view.drops) place(bearing(sensors.pos, d), 'drop', `crate ${Math.round(distance(sensors.pos, d))}m`);
  }
  const z = view.zone;
  let zoneInfo = null;
  if (z && sensors.pos) {
    const r = zoneRadius(z, hostNow());
    const d = distance(sensors.pos, z);
    const b = bearing(sensors.pos, z);
    zoneInfo = { r, d, b };
    if (view.phase === 'playing' || view.phase === 'scatter') place(b, 'zone', 'zone');
  }
  if (marks !== lastMarks) { $('#tapeMarks').innerHTML = marks; lastMarks = marks; } // most frames nothing moved
  drawRadar(now, h, zoneInfo, hillInfo);
  drawDrones(h);

  const ca = sensors.headingAcc; // only iPhones report this
  const shaky = ca != null && (ca < 0 || ca > 25);
  $('#headingText').textContent = compassLabel(h) + (shaky && h != null ? (ca < 0 ? ' · uncalibrated' : ` ±${Math.round(ca)}°`) : '');
  if (shaky && view.phase === 'playing' && now - lastCompassNag > 45000 && !$('#banner').classList.contains('show')) {
    lastCompassNag = now;
    banner('Compass unsure', '', 'Wave your phone in a figure 8 to steady your aim', 2400);
  }
  const stale = !sensors.pos || now - sensors.pos.t > 12000;
  $('#gpsText').textContent = stale ? 'GPS: searching' : `GPS ±${Math.round(sensors.pos.acc)} m`;
  $('#gpsText').classList.toggle('bad', stale || sensors.pos.acc > 20);
  $('#headingText').classList.toggle('bad', h == null || shaky);

  // grenade charge and incoming warning
  if (charge != null) {
    const d = nadeDist();
    $('#nadeAim').hidden = false;
    $('#nadeAim').textContent = `Throw ${d} m ${compassLabel(h)}`;
    $('#nadeRing').style.setProperty('--p', (d - GRENADE.range[0]) / (GRENADE.range[1] - GRENADE.range[0]));
  }
  if (incoming && h != null) $('#nadeArrow').style.transform = `rotate(${incoming.bearing - h}deg)`;

  // reload and heal rings
  const rl = kit.reloadUntil > now ? 1 - (kit.reloadUntil - now) / (kit.reloadMs || 1) : 0;
  $('#reloadRing').style.setProperty('--p', rl);
  const hl = kit.healUntil > now ? 1 - (kit.healUntil - now) / HEAL_MS : 0;
  $('#healRing').style.setProperty('--p', hl);
  if (kit.reloadUntil && now >= kit.reloadUntil) { kit.reloadUntil = 0; kit.ammo = kit.mag; renderAmmo(); }

  // mode pill and countdowns
  const pill = $('#modePill');
  const alive = view.players.filter((p) => p.alive).length;
  if (view.phase === 'scatter') {
    const left = Math.max(0, Math.ceil((view.phaseEnds - hostNow()) / 1000));
    pill.textContent = `SPREAD ${left}s`;
    pill.classList.add('hot');
    if (left !== lastCountdown) {
      lastCountdown = left;
      if (left <= 3 && left > 0) { sfx.beep(); banner(String(left), 'big', '', 900); }
      else if (left > 3) banner('Spread out!', '', `Shooting unlocks in ${left} s`, 0);
    }
    fireBtn.classList.add('locked');
  } else {
    fireBtn.classList.toggle('locked', !canShoot());
    if (view.practice) {
      const st = mine()?.stats;
      const s = Math.max(0, Math.round((view.endsAt - hostNow()) / 1000));
      pill.textContent = `DRONES ${st?.kills || 0} · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      pill.classList.toggle('hot', s <= 10);
    } else if (view.endsAt && view.phase === 'playing') {
      const s = Math.max(0, Math.round((view.endsAt - hostNow()) / 1000));
      const hs = hillStatus();
      const extra = view.settings.mode === 'br' ? ` · ${alive} left` : view.settings.mode === 'gun' ? ` · LV ${gunLevel(mine())}/${GUN_ORDER.length}`
        : hs ? ` · ${hs.score}–${hs.rival}` : ''; // you against the best of the rest
      pill.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}${extra}`;
      pill.classList.toggle('hot', s <= 30);
    } else {
      pill.textContent = `${alive} left`;
      pill.classList.remove('hot');
    }
  }

  // zone guidance
  const zm = $('#zoneMsg');
  const hs = hillStatus();
  if (hillInfo && hs && view.phase === 'playing' && mine()?.alive) {
    const on = hillInfo.on, hot = on && view.hill.contested;
    zm.hidden = false;
    zm.classList.add('hill');
    zm.classList.toggle('out', hot);
    zm.classList.toggle('held', hs.holding);
    $('#zoneEdge').classList.remove('on');
    $('#zoneArrow').hidden = on;
    $('#zoneArrow').style.transform = h == null ? '' : `rotate(${hillInfo.b - h}deg)`;
    $('#zoneText').textContent = hs.holding ? `Holding the hill · ${hs.score}/${hs.target}`
      : hot ? 'Contested: clear them off' : on ? 'On the hill' : `Hill ${Math.max(1, Math.round(hillInfo.d - hillInfo.r))} m · ${hs.score}/${hs.target}`;
  } else if (zoneInfo && view.phase !== 'over' && mine()?.alive) {
    const out = zoneInfo.d > zoneInfo.r;
    zm.hidden = false;
    zm.classList.remove('hill', 'held');
    $('#zoneArrow').hidden = false;
    zm.classList.toggle('out', out);
    $('#zoneEdge').classList.toggle('on', out);
    $('#zoneArrow').style.transform = h == null ? '' : `rotate(${zoneInfo.b - h}deg)`;
    $('#zoneText').textContent = out
      ? `Outside the zone: ${Math.round(zoneInfo.d - zoneInfo.r)} m to safety`
      : `Zone ${Math.round(zoneInfo.r)} m · edge in ${Math.round(zoneInfo.r - zoneInfo.d)} m`;
  } else {
    zm.hidden = true;
    $('#zoneEdge').classList.remove('on');
  }

  // respawn countdown
  const m = mine();
  if (m && !m.alive && m.respawnAt && view.phase === 'playing') {
    const s = Math.max(0, Math.ceil((m.respawnAt - hostNow()) / 1000));
    $('#deadNote').textContent = `Respawning in ${s} s`;
  }

  // low health heartbeat
  if (m?.alive && m.hp / view.settings.hp <= 0.3 && now - lastBeat > 1100) { lastBeat = now; sfx.heartbeat(); }
}
requestAnimationFrame(hudFrame);

function renderGame() {
  const players = view.players;
  const m = mine();
  if (!m) return;
  const c = COLORS[m.color];
  const max = view.settings.hp;
  $('#meChip').textContent = m.name;
  $('#meChip').style.setProperty('--c', c.hex);
  const pct = `${(m.hp / max) * 100}%`;
  $('#hpFill').style.width = pct;
  $('#hpGhost').style.width = pct;
  $('#hpFill').classList.toggle('low', m.hp / max <= 0.3);
  $('#hpText').textContent = m.hp;
  $('#vignette').classList.toggle('on', m.alive && m.hp / max <= 0.3);
  $('#wantedText').hidden = !(m.alive && m.wanted && view.phase === 'playing');

  const w = WEAPONS[m.weapon];
  const wg = $('#weaponGun');
  if (wg.dataset.w !== m.weapon) {
    wg.dataset.w = m.weapon;
    wg.innerHTML = weaponSvg(m.weapon);
    $('#weaponName').textContent = w.name;
    if (zoom > 1) setZoom(1); // a new gun has its own scope settings
  }
  $('#crosshair').dataset.w = m.weapon;
  const other = swapTarget();
  $('#swapHint').hidden = !other;
  if (other) $('#swapHint').textContent = `⇄ ${WEAPONS[other].name}`;
  $('#zoomBtn').hidden = !w.scope.length;

  const teams = view.settings.teams === 2;
  $('#pingBtn').hidden = !(teams && m.alive && (view.phase === 'playing' || view.phase === 'scatter'));
  $('#meChip').style.boxShadow = teams ? `0 0 0 3px ${TEAMS[m.team].hex}` : '';
  $('#scoreList').innerHTML = players
    .filter((p) => p.id !== me.id)
    .sort((a, b) => (teams ? (a.team === m.team) - (b.team === m.team) : 0))
    .map((p) => {
      const mate = teams && p.team === m.team;
      const status = p.away ? 'AWAY' : p.alive ? p.hp : p.connected ? 'DOWN' : 'LEFT';
      const king = view.hill && view.hill.holder != null && (teams ? view.hill.holder === p.team : view.hill.holder === p.id);
      const lv = view.settings.mode === 'gun' ? `<i class="lv">L${gunLevel(p)}</i>` : view.settings.mode === 'hill' ? `<i class="lv${king ? ' king' : ''}">${king ? icon('flag') : ''}${p.stats.hill || 0}s</i>` : '';
      return `<li class="${p.alive ? '' : 'dead'} ${mate ? 'mate' : ''}"${teams ? ` style="--tc:${TEAMS[p.team].hex}"` : ''}><span class="dot" style="--c:${COLORS[p.color].hex}"></span>${mate ? '◆ ' : ''}${esc(p.name)} ${lv}<b>${status}</b></li>`;
    })
    .join('');

  const over = view.phase === 'over';
  $('#deadOverlay').classList.toggle('hidden', m.alive || over);
  if (!m.alive && !over) {
    const dm = respawnMode();
    $('#deadTitle').textContent = dm ? 'Down' : 'Eliminated';
    if (!dm) $('#deadNote').textContent = "You're spectating until the round ends.";
  }
  if (me.wasAlive && !m.alive && !over) { sfx.out(); vibrate([200, 80, 200]); if (zoom > 1) setZoom(1); }
  if (!me.wasAlive && m.alive && view.phase === 'playing') { renderAmmo(); }
  if (m.alive && !$('#deadCam').hidden) { $('#deadCam').hidden = true; $('#deadOverlay').classList.remove('has-cam'); }
  me.wasAlive = m.alive;

  $('#overOverlay').classList.toggle('hidden', !over);
  if (over && lastPhase !== 'over') roundEndSound();
  lastPhase = view.phase;
  if (over) renderResults();
}

let lastPhase = null;
/* ================= service record (this phone, all rounds) ================= */
const CAREER_KEY = 'camtag-career';
let careerRound = null;
function loadCareer() {
  try { return { rounds: 0, wins: 0, kills: 0, deaths: 0, shots: 0, hits: 0, heads: 0, longest: 0, ...JSON.parse(localStorage.getItem(CAREER_KEY) || '{}') }; }
  catch { return { rounds: 0, wins: 0, kills: 0, deaths: 0, shots: 0, hits: 0, heads: 0, longest: 0 }; }
}
/** Adds a finished multiplayer round to the record, once. */
function recordRound(won) {
  const m = mine();
  if (!m || view.practice || careerRound === view.phaseEnds) return;
  careerRound = view.phaseEnds;
  const c = loadCareer(), s = m.stats;
  c.rounds++; if (won) c.wins++;
  c.kills += s.kills; c.deaths += s.deaths; c.shots += s.shots; c.hits += s.hits; c.heads += s.heads;
  c.longest = Math.max(c.longest, s.longest);
  localStorage.setItem(CAREER_KEY, JSON.stringify(c));
}
function renderRecord() {
  const c = loadCareer();
  const best = Number(localStorage.getItem('camtag-best')) || 0;
  $('#record').hidden = !c.rounds && !best;
  const kd = c.deaths ? (c.kills / c.deaths).toFixed(1) : String(c.kills);
  const acc = c.shots ? `${Math.round((c.hits / c.shots) * 100)}%` : '–';
  const tile = (v, l) => `<div><b>${v}</b><small>${l}</small></div>`;
  $('#recordStats').innerHTML = [
    tile(c.wins, `win${c.wins === 1 ? '' : 's'} of ${c.rounds}`), tile(c.kills, 'kills'), tile(kd, 'K/D'),
    tile(acc, 'accuracy'), tile(c.longest ? `${c.longest} m` : '–', 'longest hit'), tile(best, 'drone best'),
  ].join('');
}
renderRecord();

function roundEndSound() {
  const m = mine();
  let won;
  if (view.practice) won = (m?.stats.kills || 0) > (Number(localStorage.getItem('camtag-best')) || 0);
  else if (view.settings.teams === 2) won = view.winnerTeam != null && view.winnerTeam === m?.team;
  else won = view.winner === me.id;
  const draw = !view.practice && view.winner == null && view.winnerTeam == null;
  recordRound(won);
  if (won) { sfx.win(); vibrate([60, 40, 60, 40, 160]); } else if (draw) sfx.beep(true); else sfx.lose();
  setTimeout(() => say(view.practice ? (won ? 'New record' : 'Time') : won ? 'Victory' : draw ? 'Draw' : 'Defeat'), 700); // after the fanfare starts
}

// Practice: the round's score against this phone's best.
let practiceRound = null;
let prevBest = 0;
function renderPracticeResults() {
  const m = mine();
  if (!m) return;
  const st = m.stats;
  const best = Number(localStorage.getItem('camtag-best')) || 0;
  if (practiceRound !== view.phaseEnds) {
    practiceRound = view.phaseEnds;
    prevBest = best;
    if (st.kills > best) localStorage.setItem('camtag-best', String(st.kills));
  }
  const isNew = st.kills > prevBest && st.kills > 0;
  const acc = st.shots ? Math.round((st.hits / st.shots) * 100) : 0;
  $('#overKicker').textContent = 'Drone hunt · 90 s';
  $('#winnerText').textContent = `${st.kills} drone${st.kills === 1 ? '' : 's'} down`;
  $('#overOverlay').classList.toggle('won', isNew);
  const champ = $('#champ');
  champ.hidden = false;
  champ.innerHTML = `<i class="medal">${icon('medal')}</i><b>${isNew ? 'New best!' : `Best: ${Math.max(prevBest, st.kills)}`}</b><small>${isNew && prevBest ? `Beat your old best of ${prevBest}` : isNew ? 'Your first score on this phone' : 'Down more drones to beat it'}</small>`;
  const tile = (title, ic, value) => `<div class="award"><i>${icon(ic)}</i><div><b>${title}</b><span>${value}</span></div></div>`;
  $('#awards').innerHTML = tile('Accuracy', 'crosshair', `${acc}%`) + tile('Hits', 'target', `${st.hits} of ${st.shots}`);
  $('#results').innerHTML = '';
  prepareCard({
    kicker: 'Camera Tag · Drone hunt', title: $('#winnerText').textContent, gold: isNew,
    sub: isNew ? 'New personal best' : `Personal best: ${Math.max(prevBest, st.kills)}`,
    rows: [{ name: 'Accuracy', cells: [`${acc}%`] }, { name: 'Hits', cells: [`${st.hits} of ${st.shots}`] }],
  });
  $('#againBtn').hidden = false;
  $('#rematchBtn').hidden = false;
  $('#rematchBtn').innerHTML = iconLabel('respawn', 'Play again');
  $('#waitHost').hidden = true;
}

/** Button content: an icon (sized by its [data-icon] wrapper) and a label. */
const iconLabel = (name, text) => `<i data-icon="${name}">${icon(name)}</i>${esc(text)}`;

/** Rounds won this session, shown once a player has won at least one. */
const winsBadge = (p) => (p.wins ? `<em class="wins" title="Rounds won">${icon('trophy')}${p.wins}</em>` : '');

function renderResults() {
  if (view.practice) { renderPracticeResults(); return; }
  const players = view.players;
  const w = players.find((p) => p.id === view.winner);
  const teams = view.settings.teams === 2;
  $('#overKicker').textContent = `${MODES[view.settings.mode].name}${teams ? ' · teams' : ''} · round over`;
  if (teams) {
    const wt = view.winnerTeam;
    $('#winnerText').textContent = wt == null ? 'Draw' : wt === mine()?.team ? 'Victory!' : `Team ${TEAMS[wt].name} wins`;
  } else {
    $('#winnerText').textContent = w ? (w.id === me.id ? 'Victory!' : `${w.name} wins`) : 'Draw';
  }
  const acc = (p) => (p.stats.shots ? Math.round((p.stats.hits / p.stats.shots) * 100) : 0);
  const champ = $('#champ');
  const avatar = (p) => `<span class="av" style="--c:${COLORS[p.color].hex}">${esc(initials(p.name))}</span>`;
  const hillMode = view.settings.mode === 'hill';
  const stat = (p) => (hillMode ? `${p.stats.hill || 0} s on the hill · ` : '') + `${p.stats.kills} kill${p.stats.kills === 1 ? '' : 's'}` + (hillMode ? '' : ` · ${p.stats.dmg} damage`);
  // Team games: the final score, in whatever the mode counts
  const teamScore = (() => {
    if (!teams || view.winnerTeam == null) return '';
    const wt = view.winnerTeam, lt = 1 - wt;
    const sum = (t, f) => players.filter((p) => p.team === t).reduce((a, p) => a + f(p), 0);
    if (hillMode && view.hill) return `${view.hill.score[wt]} s to ${view.hill.score[lt]} s on the hill`;
    if (view.settings.mode === 'dm') return `${sum(wt, (p) => p.stats.kills)} kills to ${sum(lt, (p) => p.stats.kills)}`;
    return '';
  })();
  if (teams && view.winnerTeam != null) {
    const t = TEAMS[view.winnerTeam];
    const squad = players.filter((p) => p.team === view.winnerTeam);
    champ.innerHTML = `<i class="medal">${icon('medal')}</i><div class="squad">${squad.map(avatar).join('')}</div>
      <b style="color:${t.hex}">Team ${t.name}</b><small>${teamScore ? `${esc(teamScore)} · ` : ''}${squad.map((p) => esc(p.name)).join(' · ')}</small>`;
  } else if (!teams && w) {
    champ.innerHTML = `<i class="medal">${icon('medal')}</i>${avatar(w)}<b>${esc(w.name)}</b><small>${stat(w)}</small>`;
  } else champ.innerHTML = '';
  champ.hidden = !champ.innerHTML;
  const iWon = teams ? view.winnerTeam != null && view.winnerTeam === mine()?.team : w?.id === me.id;
  $('#overOverlay').classList.toggle('won', iWon);
  const ranked = [...players].sort((a, b) =>
    (b.id === view.winner) - (a.id === view.winner) || (view.settings.mode === 'gun' ? (b.level || 0) - (a.level || 0) : 0)
    || (hillMode ? (b.stats.hill || 0) - (a.stats.hill || 0) : 0) || b.stats.kills - a.stats.kills || a.stats.deaths - b.stats.deaths || b.stats.dmg - a.stats.dmg);
  $('#results').innerHTML = `<tr><th>#</th><th>Player</th>${hillMode ? '<th>Hill</th>' : ''}<th>K</th><th>D</th><th>Dmg</th><th>Acc</th>${hillMode ? '' : '<th>HS</th>'}</tr>` +
    ranked.map((p, i) => `<tr class="${p.id === me.id ? 'me' : ''}"><td>${i + 1}</td><td><span class="dot" style="--c:${COLORS[p.color].hex}"></span>${esc(p.name)}${winsBadge(p)}</td>
      ${hillMode ? `<td>${p.stats.hill || 0}s</td>` : ''}<td>${p.stats.kills}</td><td>${p.stats.deaths}</td><td>${p.stats.dmg}</td><td>${acc(p)}%</td>${hillMode ? '' : `<td>${p.stats.heads}</td>`}</tr>`).join('');

  const gun = view.settings.mode === 'gun';
  const wt = view.winnerTeam;
  const squad = teams && wt != null ? players.filter((p) => p.team === wt) : [];
  prepareCard({
    kicker: `Camera Tag · ${MODES[view.settings.mode].name}${teams ? ' · teams' : ''}`,
    title: teams ? (wt == null ? 'Draw' : `Team ${TEAMS[wt].name} wins`) : w ? `${w.name} wins` : 'Draw',
    sub: teams ? [teamScore, ...squad.map((p) => p.name)].filter(Boolean).join(' · ') : w ? stat(w) : '',
    gold: teams ? wt != null : !!w,
    photo: $('#finalCam').hidden ? null : $('#finalCam img').getAttribute('src'),
    caption: $('#finalCam figcaption').textContent,
    head: gun ? ['Player', 'Lv', 'K', 'D'] : hillMode ? ['Player', 'Hill', 'K', 'D'] : ['Player', 'K', 'D', 'Dmg'],
    rows: ranked.map((p, i) => ({
      rank: i + 1, name: p.name, color: COLORS[p.color].hex, me: p.id === me.id,
      cells: gun ? [gunLevel(p), p.stats.kills, p.stats.deaths] : hillMode ? [`${p.stats.hill || 0}s`, p.stats.kills, p.stats.deaths] : [p.stats.kills, p.stats.deaths, p.stats.dmg],
    })),
  });

  const best = (score, min = 1) => {
    const top = [...players].sort((a, b) => score(b) - score(a))[0];
    return top && score(top) >= min ? top : null;
  };
  const AWARD_ICON = { Sharpshooter: 'crosshair', Headhunter: 'skull', 'Long shot': 'target', 'Most damage': 'bolt', 'Bounty hunter': 'trophy', 'On fire': 'medal' };
  const awards = [
    ['Sharpshooter', best((p) => (p.stats.shots >= 5 ? acc(p) : 0)), (p) => `${acc(p)}% accuracy`],
    ['Headhunter', best((p) => p.stats.heads), (p) => `${p.stats.heads} headshots`],
    ['Long shot', best((p) => p.stats.longest), (p) => `${p.stats.longest} m hit`],
    ['Most damage', best((p) => p.stats.dmg), (p) => `${p.stats.dmg} damage`],
    ['Bounty hunter', best((p) => p.stats.bounties || 0), (p) => `${p.stats.bounties} bount${p.stats.bounties === 1 ? 'y' : 'ies'} claimed`],
    ['On fire', best((p) => p.stats.streak || 0, 2), (p) => `${p.stats.streak} kills in a row`],
  ].filter(([, p]) => p);
  $('#awards').innerHTML = awards.map(([title, p, fmt]) => `<div class="award"><i>${icon(AWARD_ICON[title])}</i><div><b>${title}</b><span>${esc(p.name)}</span> <span class="hint">${fmt(p)}</span></div></div>`).join('');
  renderMyTags();
  $('#againBtn').hidden = !net.isHost;
  $('#rematchBtn').hidden = !net.isHost;
  $('#rematchBtn').innerHTML = iconLabel('respawn', 'Rematch');
  $('#waitHost').hidden = net.isHost;
}

/* ================= messages from the host (every device) ================= */

function onServerMsg(msg) {
  lastHostMsg = Date.now();
  if (msg.serverNow) clockOffset = msg.serverNow - Date.now();
  switch (msg.t) {
    case 'tick':
      break;
    case 'hostbye':
      if (!net.isHost) onHostGone(null, true);
      break;
    case 'state': {
      const prev = view?.phase;
      view = msg;
      if (msg.phase === 'lobby') {
        show('lobby'); renderLobby();
        me.wasAlive = true; lastCountdown = null; scanData = null;
        if (zoom > 1) setZoom(1);
      } else {
        if (aimTesting) $('#atClose').click();
        if (document.body.dataset.screen !== 'game') {
          show('game'); runLockLoop(); renderAmmo();
          screen.orientation?.lock?.('portrait').catch(() => {}); // only allowed when installed or fullscreen
          if (!localStorage.getItem('camtag-tips')) $('#tips').classList.remove('hidden');
        }
        if (msg.phase === 'scatter' && (prev === 'lobby' || prev === 'over')) { // a new round (straight from the last one on a rematch)
          me.wasAlive = true; lastCountdown = null; scanData = null; pings = []; wanted = [];
          vibrate([60, 40, 60]); sfx.beep(); clearKillCams();
          if (!msg.practice) say('Spread out');
        }
        if (prev !== 'over' && msg.phase === 'over') { // the round-end sounds come from roundEndSound()
          trigger = false;
          if (zoom > 1) setZoom(1);
        }
        hillCallouts();
        renderGame();
      }
      break;
    }
    case 'kit': {
      const prevMag = kit.mag;
      kit.ammo = msg.ammo;
      kit.mag = msg.mag;
      kit.medkits = msg.medkits;
      if (Number.isFinite(msg.grenades)) kit.grenades = msg.grenades;
      if (Number.isFinite(msg.armor)) kit.armor = msg.armor;
      // Trust the host's timers, but keep a local reload that is already running.
      const rl = toLocal(msg.reloadUntil);
      if (msg.reloadUntil) { kit.reloadUntil = rl; kit.reloadMs = kit.reloadMs || myWeapon().reloadMs; }
      else if (!(kit.reloadUntil > Date.now()) || prevMag !== msg.mag) kit.reloadUntil = 0;
      if (kit.healUntil && !msg.healUntil && view?.phase !== 'lobby') {
        if (Date.now() >= kit.healUntil - 400) { sfx.heal(); shotMessage('Healed', 'hit'); }
        else shotMessage('Healing interrupted!', 'miss');
      }
      kit.healUntil = msg.healUntil ? toLocal(msg.healUntil) : 0;
      renderAmmo();
      break;
    }
    case 'shot':
      if (Number.isFinite(msg.ammo)) { kit.ammo = Math.min(kit.ammo, msg.ammo); renderAmmo(); }
      if (msg.hit) {
        const kind = msg.killed ? 'kill' : msg.head ? 'head' : 'hit';
        hitmarker(kind);
        if (msg.dmg) popDamage(msg.dmg, kind);
        if (msg.drone) {
          const name = msg.target || 'Drone';
          shotMessage(msg.killed ? `${name} down!${msg.bonus ? ` +${msg.bonus / 1000} s` : msg.pts > 1 ? ` +${msg.pts}` : ''}` : `${name} −${msg.dmg}`, kind);
          if (msg.killed) droneBoom(msg.drone);
          if (msg.killed && msg.bonus) { sfx.loot(); banner(`+${msg.bonus / 1000} s`, 'streak', 'Scouts buy you time', 1100); }
        } else shotMessage(msg.killed ? `Eliminated ${msg.target}!` : `${msg.head ? 'HEADSHOT · ' : ''}${msg.target} −${msg.dmg} · ${msg.dist} m`, kind);
        if (msg.killed && !msg.drone && !view?.practice) shareKillCam(msg.target, msg.dist);
        if (msg.killed) { sfx.kill(); vibrate([30, 30, 60]); } else if (msg.head) sfx.head(); else sfx.hit();
      } else if (!msg.quiet) {
        shotMessage(msg.reason, 'miss');
      }
      break;
    case 'hurt': {
      msg.zone ? sfx.zone() : sfx.hurt();
      vibrate(msg.zone ? 60 : 180);
      const f = $('#hurtFlash');
      f.classList.toggle('zone', !!msg.zone);
      f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
      if (!msg.zone) damageArc(msg.from);
      const how = msg.cause === 'Grenade' ? (msg.by === 'your own grenade' ? 'your own grenade' : `${msg.by}'s grenade`) : msg.by;
      const detail = [msg.cause && msg.cause !== 'Grenade' && msg.cause !== 'Zone' ? msg.cause : '', msg.dist ? `${msg.dist} m` : '', msg.head ? 'headshot' : ''].filter(Boolean).join(' · ');
      const killer = msg.byId && msg.byId !== me.id ? view?.players.find((p) => p.id === msg.byId) : null;
      const left = killer?.alive ? `. ${killer.name} has ${killer.hp} HP left` : '';
      if (msg.hp <= 0) $('#deadBy').textContent = msg.zone ? 'Caught outside the zone.' : `Taken out by ${how}${detail ? ` · ${detail}` : ''}${left}`;
      else if (!msg.zone) addFeed(`${how} hit you${msg.head ? ' in the head' : ''} −${msg.dmg}`);
      break;
    }
    case 'announce':
      if (msg.kind === 'streak') { sfx.streak(); banner(msg.text, 'streak'); say(msg.text.replace(':', '.')); }
      else if (msg.kind === 'drop') { sfx.drop(); banner(msg.text, 'drop', 'Follow the green marker on your compass', 2400); say('Supply drop'); }
      else if (msg.kind === 'level') { sfx.streak(); vibrate([40, 30, 40]); banner(msg.text, 'streak', msg.sub || '', 2200); say(msg.text.replace(':', '.')); }
      else if (msg.text === 'Fight!') { const hill = view?.settings.mode === 'hill'; sfx.beep(true); banner('Fight!', 'big', view?.practice ? 'Drones incoming: find them on the radar' : hill ? 'Race to the hill: gold on your compass' : '', view?.practice || hill ? 2200 : 1200); vibrate(120); say(view?.practice ? 'Drones incoming' : 'Fight'); }
      else if (msg.kind === 'hill') { sfx.streak(); vibrate([40, 30, 40]); banner(msg.text, msg.text === 'Contested!' ? '' : 'streak', msg.sub || '', 1600); say(msg.text.replace('!', '')); }
      else if (msg.text === 'Back in!') { banner('Back in!', 'big', msg.sub || '', 2000); vibrate([40, 30, 40]); say('Back in'); }
      else banner(msg.text, msg.kind === 'big' ? 'big' : '', msg.sub || '');
      break;
    case 'loot':
      sfx.loot(); vibrate([40, 40, 40]);
      banner('Supply drop', 'drop', msg.items.join(' · '), 2200);
      break;
    case 'thrown':
      shotMessage(`Grenade out · ${msg.dist} m`, 'hit');
      break;
    case 'incoming':
      showIncoming(msg);
      break;
    case 'boom':
      sfx.boom(msg.dist);
      if (msg.dist < 25) { vibrate(150); document.body.classList.remove('shake'); void document.body.offsetWidth; document.body.classList.add('shake'); }
      break;
    case 'photo': {
      if (msg.final) {
        showCam($('#finalCam'), msg.img, `Final shot · ${msg.by} → ${msg.victim} · ${msg.weapon} · ${msg.dist} m`);
        if (view?.phase === 'over') renderResults(); // puts the photo on the share card
      }
      else if (msg.victimId === me.id && !mine()?.alive) {
        showCam($('#deadCam'), msg.img, `Caught on ${msg.by}'s camera · ${msg.dist} m`);
        $('#deadOverlay').classList.add('has-cam');
      }
      break;
    }
    case 'mark': {
      const now = Date.now();
      pings = pings.filter((p) => p.byId !== msg.byId && p.until > now);
      pings.push({ ...msg, until: now + PING_MS });
      sfx.ping();
      if (msg.self) shotMessage('Pinged for your team', 'hit');
      else { addFeed(`${msg.by} pinged ${compassLabel(msg.heading).split(' ')[0]}`); vibrate([20, 40, 20]); }
      break;
    }
    case 'whizz': // shot at and missed: where it came from
      sfx.whizz(msg.dist);
      vibrate(20);
      damageArc(msg.from, true);
      break;
    case 'mates':
      mates = { list: msg.list, t: Date.now() };
      break;
    case 'wanted': {
      const now = Date.now();
      wanted = wanted.filter((w) => w.id !== msg.id && w.until > now);
      wanted.push({ ...msg, until: now + (msg.ms || 10000) + 1500 });
      sfx.wanted();
      break;
    }
    case 'medals':
      showMedals(msg.list, msg);
      break;
    case 'revealed': { // I'm wanted, and my foes were just shown roughly where I am
      const el = $('#wantedText');
      el.textContent = `WANTED · seen by ${msg.seen}`;
      el.classList.remove('seen'); void el.offsetWidth; el.classList.add('seen');
      sfx.wanted(); vibrate([30, 50, 30]);
      clearTimeout(el._t); el._t = setTimeout(() => { el.textContent = 'WANTED'; el.classList.remove('seen'); }, 2500);
      break;
    }
    case 'scan':
      if (!scanData || scanData.until !== msg.until) sfx.scan();
      scanData = { targets: msg.targets, until: msg.until };
      break;
    case 'feed':
      addFeed(msg.text, msg.kill);
      break;
    case 'colorNo':
      setMsg($('#colorMsg'), msg.text, true);
      break;
    case 'reject':
      alert(msg.text);
      leave(!!msg.retry);
      break;
  }
}

let hostGone = false;
let reconnecting = false;

/** Lost the host: try to get back in for up to a minute before giving up. */
async function onHostGone(fromNet = null, final = false) {
  if (leaving || hostGone || reconnecting) return;
  if (fromNet && fromNet !== net) return; // an old connection closing after a reconnect
  if (!final && net && !net.isHost && net.code) {
    reconnecting = true;
    $('#reconnect').hidden = false;
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline && !leaving) {
      try {
        net.destroy();
        const n = new Net(handlers);
        await n.join(net.code);
        net = n;
        me.id = net.id;
        lastHostMsg = Date.now();
        net.toHost({ t: 'join', name: me.name, weapon: me.weapon, token: me.token });
        if (perm.allOk) net.toHost({ t: 'ready', ok: true });
        reconnecting = false;
        $('#reconnect').hidden = true;
        return;
      } catch {
        await sleep(3000);
      }
    }
    reconnecting = false;
  }
  hostGone = true;
  alert(final ? 'The host ended the game.' : 'Lost connection to the host. The game has ended.');
  leave();
}

const handlers = {
  onServerMsg,
  onHostGone,
  onHostMsg: (from, msg) => {
    const r = ref?.handle(from, msg);
    if (r === 'kick') net.kick(from);
    else if (r?.kick) net.kick(r.kick);
  },
  onLeave: (id) => ref?.drop(id, 'left'),
};
