// Asks for camera, location and compass the moment the player taps Host or Join,
// tracks each one separately, and explains how to fix whichever is blocked.

import { sensors, requestOrientationPermission, startCompass, startGPS } from './sensors.js';
import { loadModel } from './vision.js';

export const CHECKS = ['camera', 'location', 'compass', 'model'];
const LABELS = { camera: 'Camera', location: 'Location', compass: 'Compass', model: 'Aiming model' };

export const perm = {
  status: Object.fromEntries(CHECKS.map((k) => [k, { state: 'idle', note: '' }])),
  onChange: null,
  get allOk() { return CHECKS.every((k) => this.status[k].state === 'ok'); },
  get anyFailed() { return CHECKS.some((k) => this.status[k].state === 'fail'); },
  label: (k) => LABELS[k],
};

function set(k, state, note = '') {
  perm.status[k] = { state, note };
  perm.onChange?.();
}

const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(ua);

/** Apps like Instagram, Snapchat or Messenger open links in a browser that can't use the camera. */
export function inAppBrowser() {
  if (/Instagram|FBAN|FBAV|FB_IAB|Messenger|Snapchat|Line\/|TikTok|musical_ly|Twitter|LinkedInApp|Pinterest|GSA\//.test(ua)) return true;
  if (isAndroid && /; wv\)/.test(ua)) return true;
  return false;
}

export function openInBrowserHint() {
  return isIOS ? 'Tap ••• or the share icon, then "Open in Safari".' : 'Tap ⋮, then "Open in Chrome".';
}

function blockedHint(what) {
  if (isIOS) return `Blocked. Tap "aA" in the address bar → Website Settings → allow ${what}, then tap Try again.`;
  if (isAndroid) return `Blocked. Tap the icon left of the address → Permissions → allow ${what}, then tap Try again.`;
  return `Blocked. Allow ${what} for this site in your browser settings, then tap Try again.`;
}

let video = null;
let compassStarted = false;

/**
 * Start everything. Call it straight from a tap handler, before any await:
 * iOS only shows the motion prompt while the tap is still being handled.
 */
export function startPermissions(videoEl) {
  video = videoEl;
  const jobs = [];
  if (perm.status.compass.state !== 'ok') jobs.push(doCompass());
  if (perm.status.camera.state !== 'ok') jobs.push(doCamera());
  if (perm.status.location.state !== 'ok') jobs.push(doLocation());
  if (perm.status.model.state !== 'ok') jobs.push(doModel());
  return Promise.allSettled(jobs).then(() => perm.allOk);
}

async function doCompass() {
  set('compass', 'wait', 'Asking…');
  try {
    await requestOrientationPermission();
  } catch {
    set('compass', 'fail', isIOS
      ? 'Motion & Orientation was denied. Reload the page and tap Allow when asked.'
      : blockedHint('Motion sensors'));
    return;
  }
  if (!compassStarted) { startCompass(); compassStarted = true; }
  set('compass', 'wait', 'Waiting for a reading…');
  const t0 = Date.now();
  while (sensors.heading == null && Date.now() - t0 < 4000) await new Promise((r) => setTimeout(r, 150));
  if (sensors.heading == null) set('compass', 'fail', 'No compass reading. This device may not have a compass; phones only.');
  else set('compass', 'ok');
}

async function doCamera() {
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
    }
    await video.play().catch(() => {});
    set('camera', 'ok');
  } catch (e) {
    const n = e?.name;
    if (n === 'NotAllowedError' || n === 'SecurityError') set('camera', 'fail', blockedHint('Camera'));
    else if (n === 'NotReadableError') set('camera', 'fail', 'The camera is busy. Close other apps using it, then tap Try again.');
    else if (n === 'NotFoundError' || n === 'OverconstrainedError') set('camera', 'fail', 'No usable camera found.');
    else set('camera', 'fail', e?.message || 'Could not open the camera.');
  }
}

async function doLocation() {
  set('location', 'wait', 'Asking…');
  try {
    await startGPS();
    set('location', sensors.pos ? 'ok' : 'wait', sensors.pos ? '' : 'Searching for GPS…');
    if (!sensors.pos) {
      const t0 = Date.now();
      while (!sensors.pos && Date.now() - t0 < 30000) await new Promise((r) => setTimeout(r, 300));
      set('location', sensors.pos ? 'ok' : 'fail', sensors.pos ? '' : 'No GPS signal yet. Go outside, then tap Try again.');
    }
  } catch {
    set('location', 'fail', blockedHint('Location'));
  }
}

async function doModel() {
  set('model', 'wait', 'Downloading (about 18 MB)…');
  try { await loadModel(); set('model', 'ok'); }
  catch { set('model', 'fail', 'Download failed. Check your connection, then tap Try again.'); }
}
