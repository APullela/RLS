// Asks for camera, location and compass the moment the player taps Host or Join,
// tracks each one separately, and explains how to fix whichever is blocked.

import { sensors, requestOrientationPermission, startCompass, startGPS } from './sensors.js';
import { loadModel } from './vision.js';

export const CHECKS = ['camera', 'location', 'compass', 'model'];
const LABELS = { camera: 'Camera', location: 'Location', compass: 'Compass', model: 'Aiming model' };

export const perm = {
  status: Object.fromEntries(CHECKS.map((k) => [k, { state: 'idle', note: '' }])),
  onChange: null,
  /** Failing checks that only a reload can clear: the browser keeps its "no" until then. */
  reloadOnly: new Set(),
  get needsReload() { return CHECKS.some((k) => this.status[k].state === 'fail' && this.reloadOnly.has(k)); },
  /** Some failing check could still clear by asking again without a reload. */
  get canAskAgain() { return CHECKS.some((k) => this.status[k].state === 'fail' && !this.reloadOnly.has(k)); },
  get allOk() { return CHECKS.every((k) => this.status[k].state === 'ok'); },
  get anyFailed() { return CHECKS.some((k) => this.status[k].state === 'fail'); },
  label: (k) => LABELS[k],
};

function set(k, state, note = '', reloadOnly = false) {
  perm.status[k] = { state, note };
  if (reloadOnly) perm.reloadOnly.add(k); else perm.reloadOnly.delete(k);
  perm.onChange?.();
}

const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(ua);
const iosSafari = isIOS && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua);
const androidChrome = isAndroid && /Chrome\//.test(ua) && !/SamsungBrowser|Firefox|EdgA|OPR|YaBrowser/.test(ua);
const installed = matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || navigator.standalone === true;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The checks that were still blocked when the player last reloaded this tab to clear them. A block
// that survives a reload is a setting still saying no, so the hint stops suggesting reloads.
const RELOADED = 'camtag-reloaded';
const reloadedFor = (() => {
  try {
    const v = JSON.parse(sessionStorage.getItem(RELOADED) || 'null');
    sessionStorage.removeItem(RELOADED);
    return v && Date.now() - v.t < 10 * 60 * 1000 ? v.checks : [];
  } catch { return []; }
})();
/** Call just before reloading to clear a block. */
export function noteReload() {
  try { sessionStorage.setItem(RELOADED, JSON.stringify({ t: Date.now(), checks: CHECKS.filter((k) => perm.status[k].state === 'fail') })); } catch { /* private mode */ }
}

/** The browser's own setting for this site: 'granted', 'denied' or 'prompt'; null if it won't say. */
async function siteSetting(name) {
  try { return (await navigator.permissions.query({ name })).state; } catch { return null; }
}

/** Apps like Instagram, Snapchat or Messenger open links in a browser that can't use the camera. */
export function inAppBrowser() {
  if (/Instagram|FBAN|FBAV|FB_IAB|Messenger|Snapchat|Line\/|TikTok|musical_ly|Twitter|LinkedInApp|Pinterest|GSA\//.test(ua)) return true;
  if (isAndroid && /; wv\)/.test(ua)) return true;
  return false;
}

export function openInBrowserHint() {
  return isIOS ? 'Tap ••• or the share icon, then "Open in Safari".' : 'Tap ⋮, then "Open in Chrome".';
}

/**
 * How to unblock `what` ('Camera' or 'Location'). `again` means Ask again has already failed:
 * the setting is still off somewhere deeper, or the browser wants a reload before it sees the change.
 */
function blockedHint(what, again = false) {
  const lower = what.toLowerCase();
  if (iosSafari) {
    const deeper = what === 'Location'
      ? ' Still blocked after that? In the Settings app → Privacy & Security → Location Services, turn it on and set Safari Websites to While Using the App.'
      : '';
    if (installed) return `Blocked. Tap Reload and ask again, then Allow.${deeper}`;
    // Safari keeps a page's first "no" to the camera until it reloads, so asking again in place can't help there.
    if (what === 'Camera') return 'Blocked. Tap aA (or •••) beside the address → Website Settings → Camera → Allow, then tap Reload and ask again.';
    if (!again) return `Blocked. Tap aA (or •••) beside the address → Website Settings → ${what} → Allow, then tap Ask again.`;
    return `Still blocked. Safari only applies a changed setting after a reload: tap Reload and ask again.${deeper}`;
  }
  if (isIOS) {
    if (!again) return `Blocked. Allow ${lower} for this site in your browser's settings, then tap Ask again.`;
    return `Still blocked. In the iPhone Settings app, find your browser and allow ${what}, then tap Reload and ask again.`;
  }
  if (androidChrome) {
    if (!again) return `Blocked. Tap the icon left of the address → Permissions → turn on ${what}, then tap Ask again.`;
    const phone = what === 'Location' ? 'that Location is switched on for the phone, and ' : '';
    return `Still blocked. Check ${phone}that Chrome may use it: phone Settings → Apps → Chrome → Permissions → ${what} → Allow. Then tap Reload and ask again.`;
  }
  if (!again) return `Blocked. Allow ${lower} for this site in your browser's settings, then tap Ask again.`;
  return `Still blocked. Check your browser's and your device's ${lower} settings, then tap Reload and ask again.`;
}

/** The site is allowed, yet the phone refuses: the block is in the phone's own settings. */
function deviceHint(what) {
  const browser = iosSafari ? 'Safari' : 'your browser';
  if (what === 'Location') {
    if (isIOS) return `This site is allowed, but your iPhone is keeping ${browser} from your location. In the Settings app → Privacy & Security → Location Services: turn it on, tap ${iosSafari ? 'Safari Websites' : 'your browser'}, choose While Using the App and turn on Precise Location. Come back here and it carries on by itself.`;
    if (isAndroid) return 'This site is allowed, but your phone is keeping Chrome from your location. Swipe down from the top and turn Location on, and check Settings → Apps → Chrome → Permissions → Location → Allow, with Use precise location on. Come back here and it carries on by itself.';
    return 'This site is allowed, but your device is keeping the browser from your location. Turn on location for your browser in the system settings; it carries on by itself.';
  }
  if (isIOS) return `This site is allowed, but your iPhone is keeping ${browser} from the camera. In the Settings app → Apps → ${iosSafari ? 'Safari → Camera, choose Allow' : 'your browser, turn on Camera'}. Screen Time can block it too: Content & Privacy Restrictions → Allowed Apps → Camera. Then tap Reload and ask again.`;
  if (isAndroid) return 'This site is allowed, but your phone is keeping Chrome from the camera: Settings → Apps → Chrome → Permissions → Camera → Allow. Then tap Reload and ask again.';
  return 'This site is allowed, but your device is keeping the browser from the camera. Allow it in the system settings, then tap Reload and ask again.';
}

/** Still blocked on a freshly reloaded page: a setting somewhere is saying no. Name every place. */
function afterReloadHint(what) {
  if (what === 'Location') {
    if (iosSafari) return 'Still blocked after reloading, so a setting is still saying no. Check both: in the Settings app → Privacy & Security → Location Services is on and Safari Websites is set to While Using the App; and in Safari, aA → Website Settings → Location → Allow. It carries on by itself when you come back.';
    if (isIOS) return 'Still blocked after reloading. In the Settings app → Privacy & Security → Location Services: turn it on and set your browser to While Using the App; and allow location for this site in the browser. It carries on by itself when you come back.';
    if (isAndroid) return 'Still blocked after reloading. Check all three: Location is on (swipe down from the top), Settings → Apps → Chrome → Permissions → Location → Allow, and the icon left of the address → Permissions → Location on. It carries on by itself when you come back.';
    return 'Still blocked after reloading. Allow location for this site in the browser, and for the browser in your system settings. It carries on by itself when you come back.';
  }
  if (iosSafari) return 'Still blocked after reloading. Check both: aA → Website Settings → Camera → Allow, and the Settings app → Apps → Safari → Camera → Allow (Screen Time can block it too). Then tap Reload and ask again.';
  return deviceHint('Camera');
}

let video = null;
let compassStarted = false;

/**
 * Start everything. Call it straight from a tap handler, before any await:
 * iOS only shows the motion prompt while the tap is still being handled.
 * `retry` is true for Ask again, when a block that comes straight back needs a different answer.
 */
export function startPermissions(videoEl, retry = false) {
  video = videoEl;
  const jobs = [];
  if (perm.status.compass.state !== 'ok') jobs.push(doCompass());
  if (perm.status.camera.state !== 'ok') jobs.push(doCamera(retry));
  if (perm.status.location.state !== 'ok') jobs.push(doLocation(retry));
  if (perm.status.model.state !== 'ok') jobs.push(doModel());
  return Promise.allSettled(jobs).then(() => perm.allOk);
}

async function doCompass() {
  set('compass', 'wait', 'Asking…');
  try {
    await requestOrientationPermission();
  } catch (e) {
    // Asked without a tap (straight after a reload): iPhones only show this prompt from a tap.
    if (e?.name === 'NotAllowedError' || /gesture/i.test(e?.message || '')) { set('compass', 'fail', 'Tap Ask again to turn on the compass.'); return; }
    set('compass', 'fail', !isIOS ? blockedHint('Motion sensors')
      : reloadedFor.includes('compass')
        ? 'Still refused. Close Safari fully (swipe it away from the app switcher), open this page again and tap Allow when it asks.'
        : 'Motion & Orientation was refused. Tap Reload and ask again, then Allow. If Safari does not ask, close Safari fully (swipe it away), reopen this page and tap Allow.', isIOS);
    return;
  }
  if (!compassStarted) { startCompass(); compassStarted = true; }
  set('compass', 'wait', 'Waiting for a reading…');
  const t0 = Date.now();
  while (sensors.heading == null && Date.now() - t0 < 4000) await sleep(150);
  if (sensors.heading == null) set('compass', 'fail', 'No compass reading. This device may not have a compass; phones only.');
  else set('compass', 'ok');
}

async function doCamera(retry = false) {
  set('camera', 'wait', 'Asking…');
  if (!navigator.mediaDevices?.getUserMedia) {
    set('camera', 'fail', inAppBrowser() ? `This app's browser can't use the camera. ${openInBrowserHint()}` : 'This browser cannot open the camera. Use Safari or Chrome.');
    return;
  }
  try {
    if (!video.srcObject) {
      video.srcObject = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      // iPhones can end the camera while Safari is in the background: open it again.
      video.srcObject.getVideoTracks()[0]?.addEventListener('ended', () => ensureCamera());
    }
    await video.play().catch(() => {});
    set('camera', 'ok');
  } catch (e) {
    const n = e?.name;
    if (n === 'NotAllowedError' || n === 'SecurityError') {
      const site = await siteSetting('camera');
      const reload = retry || iosSafari || site === 'granted' || reloadedFor.includes('camera');
      // Safari can refuse a page until it reloads even once the site is allowed, so only elsewhere
      // does "allowed but refused" mean the phone's own setting.
      if (reloadedFor.includes('camera')) set('camera', 'fail', afterReloadHint('Camera'), reload);
      else if (site === 'granted' && !iosSafari) set('camera', 'fail', deviceHint('Camera'), reload);
      else set('camera', 'fail', blockedHint('Camera', retry), reload);
    }
    else if (n === 'NotReadableError') set('camera', 'fail', 'The camera is busy. Close other apps using it, then tap Ask again.');
    else if (n === 'NotFoundError' || n === 'OverconstrainedError') set('camera', 'fail', 'No usable camera found.');
    else set('camera', 'fail', e?.message || 'Could not open the camera.');
  }
}

let cameraLent = false; // the shirt scan has the camera
let reopening = null;
function releaseCamera() {
  try { video?.srcObject?.getTracks().forEach((t) => t.stop()); } catch { /* already gone */ }
  if (video) video.srcObject = null;
}
function reopenCamera() {
  reopening ??= (async () => { releaseCamera(); await doCamera(); })().finally(() => { reopening = null; });
  return reopening;
}
/** Lends the camera to the shirt scan: most phones run one camera at a time. */
export function lendCamera() { cameraLent = true; releaseCamera(); }
/** Takes the back camera back after the shirt scan. */
export function restartCamera() { cameraLent = false; return reopenCamera(); }

/**
 * Keeps the camera picture live. iPhones leave it paused when it started out of sight, pause it
 * when Safari goes to the background, and can end it there: play it again, or open it again.
 * `deep` also reopens a camera still interrupted (muted) a moment after coming back.
 */
export function ensureCamera(deep = false) {
  if (!video || cameraLent || reopening || perm.status.camera.state !== 'ok' || document.visibilityState !== 'visible') return;
  const track = video.srcObject?.getVideoTracks?.()[0];
  if (!track || track.readyState === 'ended' || (deep && track.muted)) { reopenCamera(); return; }
  if (video.paused) video.play().catch(() => {});
}

let locRun = 0;        // each attempt at location replaces the one before
let geoRefused = false; // this page has been refused location before
let geoBlame = '';      // 'device' once the phone's own setting was found to be the block
let geoSource = null;  // the geolocation that last worked, when it isn't the page's own
let geoFrame = null;

/**
 * Geolocation from a brand-new blank frame. Safari answers every request from a page with that
 * page's first "no", at once and without asking, even after the setting has been changed.
 * A new frame has never been refused, so the browser checks the setting again.
 */
function freshGeolocation() {
  try {
    geoFrame?.remove();
    const f = document.createElement('iframe');
    f.setAttribute('allow', 'geolocation');
    f.setAttribute('aria-hidden', 'true');
    f.tabIndex = -1;
    f.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none';
    document.body.append(f);
    geoFrame = f;
    return f.contentWindow?.navigator.geolocation || null;
  } catch { return null; }
}

/** Starts GPS through g; false if permission was refused. */
async function gps(g, onDenied) {
  try { await startGPS(g, onDenied); return true; }
  catch (e) { if (e.message === 'denied') return false; throw e; }
}

/** Waits for a fix newer than `since`; false if it times out or a newer attempt took over. */
async function waitForFix(run, since, ms) {
  const end = Date.now() + ms;
  while (run === locRun && !(sensors.pos?.t >= since) && Date.now() < end) await sleep(300);
  return run === locRun && sensors.pos?.t >= since;
}

async function doLocation(retry = false) {
  const run = ++locRun;
  const current = () => run === locRun;
  set('location', 'wait', 'Asking…');
  // Location switched off again mid-game.
  const onDenied = () => { if (current()) { locRun++; set('location', 'fail', blockedHint('Location')); } };
  const t0 = Date.now();
  let started;
  try {
    started = await gps(geoSource || navigator.geolocation, onDenied);
    // A refusal that comes back at once was not asked of the player: it is the browser repeating
    // an earlier answer. Ask again from a fresh frame, which reads the setting as it is now.
    if (!started && retry && current() && Date.now() - t0 < 1500) {
      const g = freshGeolocation();
      if (g && (started = await gps(g, onDenied))) geoSource = g;
    }
  } catch (e) {
    if (current()) set('location', 'fail', e?.message || 'Could not start GPS.');
    return;
  }
  if (!current()) return;
  if (!started) {
    const refusedBefore = geoRefused;
    geoRefused = true;
    const site = await siteSetting('geolocation');
    if (!current()) return;
    // Allowed for the site, yet a page that had never been refused is refused: that is the phone's
    // Location Services (or its setting for the browser), which no reload or site setting fixes.
    if (site === 'granted' && (!refusedBefore || geoBlame === 'device')) {
      geoBlame = 'device';
      set('location', 'fail', deviceHint('Location'));
      return;
    }
    set('location', 'fail', reloadedFor.includes('location') ? afterReloadHint('Location') : blockedHint('Location', retry), retry);
    return;
  }
  if (sensors.pos?.t >= t0) { set('location', 'ok'); return; }
  set('location', 'wait', 'Searching for GPS…');
  if (await waitForFix(run, t0, 30000)) { set('location', 'ok'); return; }
  if (!current()) return;
  // The watch keeps running, so the first fix still clears this without a tap.
  set('location', 'fail', 'No GPS signal yet. Step outside, away from tall buildings; this clears by itself once your phone finds you.');
  if (await waitForFix(run, t0, Infinity)) set('location', 'ok');
}

async function doModel() {
  const say = (kind, pct) => set('model', 'wait',
    kind === 'download' ? `Downloading ${pct}% of 18 MB` : kind === 'saved' ? 'Loading the saved copy…' : kind === 'warm' ? 'Getting ready…' : kind);
  say('Starting…');
  let last = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try { await loadModel(say); set('model', 'ok'); return; }
    catch (e) {
      last = e;
      if (attempt < 3) { say(`Interrupted, trying again (${attempt + 1} of 3)…`); await sleep(1500 * attempt); }
    }
  }
  const why = String(last?.message || last || '');
  set('model', 'fail', /fetch|network|load failed|request|offline|timed? ?out|abort/i.test(why)
    ? "Couldn't download the aiming model (18 MB, once only). Check your connection (Wi-Fi helps), then tap Ask again."
    : `The aiming model couldn't start on this phone (${why.slice(0, 90)}). Close other tabs, then tap Ask again.`);
}

/* Coming back from the Settings app, or changing the setting from the browser's menu,
   retries a blocked check by itself, so the player doesn't have to find Ask again. */
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !video) return;
  if (perm.status.location.state === 'fail') doLocation(true);
  ensureCamera();
  setTimeout(() => ensureCamera(true), 1500);
});
addEventListener('pageshow', () => ensureCamera(true));
for (const name of ['geolocation', 'camera']) {
  navigator.permissions?.query({ name }).then((st) => {
    st.addEventListener('change', () => {
      if (!video || st.state === 'denied') return;
      if (name === 'geolocation' && perm.status.location.state === 'fail') doLocation(true);
      if (name === 'camera' && perm.status.camera.state === 'fail') doCamera(true);
    });
  }).catch(() => { /* this browser can't be asked about it */ });
}
