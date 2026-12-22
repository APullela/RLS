// Compass heading of the back camera, and GPS position.

export const sensors = { heading: null, headingAt: 0, headingAcc: null, pitch: null, pos: null, onPos: null };

const RAD = Math.PI / 180;
let sx = 0, sy = 0, hasHeading = false;

function setHeading(h) {
  // Smooth on the unit circle so 359 -> 1 doesn't swing through 180.
  const r = h * RAD;
  if (!hasHeading) { sx = Math.sin(r); sy = Math.cos(r); hasHeading = true; }
  else { sx = sx * 0.7 + Math.sin(r) * 0.3; sy = sy * 0.7 + Math.cos(r) * 0.3; }
  sensors.heading = (Math.atan2(sx, sy) / RAD + 360) % 360;
  sensors.headingAt = Date.now();
}

/**
 * Direction the back camera points, from W3C absolute orientation angles.
 * The camera looks along the device's -Z axis; rotate it into the earth frame
 * (x east, y north) and take its horizontal bearing.
 */
export function cameraHeading(alpha, beta, gamma) {
  const a = alpha * RAD, b = beta * RAD, g = gamma * RAD;
  const east = -Math.cos(a) * Math.sin(g) - Math.sin(a) * Math.sin(b) * Math.cos(g);
  const north = -Math.sin(a) * Math.sin(g) + Math.cos(a) * Math.sin(b) * Math.cos(g);
  return (Math.atan2(east, north) / RAD + 360) % 360;
}

/** How far above the horizon the back camera points, in degrees (0 when the phone is upright). */
export function cameraPitch(beta, gamma) {
  const up = -Math.cos(beta * RAD) * Math.cos(gamma * RAD);
  return Math.asin(Math.max(-1, Math.min(1, up))) / RAD;
}

function setPitch(p) {
  sensors.pitch = sensors.pitch == null ? p : sensors.pitch * 0.7 + p * 0.3;
}

/** iOS asks for motion permission; it must be the first thing a tap handler awaits. */
export async function requestOrientationPermission() {
  const DOE = window.DeviceOrientationEvent;
  if (DOE && typeof DOE.requestPermission === 'function') {
    const r = await DOE.requestPermission();
    if (r !== 'granted') throw new Error('Compass permission was denied. Allow Motion & Orientation access, then reload.');
  }
}

export function startCompass() {
  const absolute = 'ondeviceorientationabsolute' in window;
  window.addEventListener(absolute ? 'deviceorientationabsolute' : 'deviceorientation', (e) => {
    if (e.beta != null) setPitch(cameraPitch(e.beta, e.gamma || 0));
    // iOS gives a true-north heading that already accounts for the camera direction.
    if (typeof e.webkitCompassHeading === 'number' && !Number.isNaN(e.webkitCompassHeading)) {
      // iOS also says how sure it is, in degrees; -1 means the compass needs calibrating.
      if (typeof e.webkitCompassAccuracy === 'number') sensors.headingAcc = e.webkitCompassAccuracy;
      setHeading(e.webkitCompassHeading);
      return;
    }
    if (e.alpha == null || e.beta == null) return;
    if (!absolute && !e.absolute) return; // relative angles are useless for aiming
    setHeading(cameraHeading(e.alpha, e.beta, e.gamma || 0));
  });
}

let watchId = null, refresh = null, geo = null, gpsRun = 0;

/** Stops watching GPS. */
export function stopGPS() {
  gpsRun++;
  try { if (watchId != null) geo?.clearWatch(watchId); } catch { /* its frame is gone */ }
  watchId = null;
  clearInterval(refresh);
  refresh = null;
}

/**
 * Starts (or restarts) GPS through `g`: the page's own geolocation unless another is passed in.
 * Resolves on the first fix or a slow start. If permission is refused it stops asking, so the
 * browser is not asked again every few seconds, and rejects with 'denied'; a refusal after it has
 * resolved calls onDenied instead. Every fix goes to sensors.onPos.
 */
export function startGPS(g = navigator.geolocation, onDenied = null) {
  return new Promise((resolve, reject) => {
    if (!g) { reject(new Error('This browser has no GPS access.')); return; }
    stopGPS();
    const run = gpsRun;
    geo = g;
    let settled = false;
    const settle = (fn, v) => { if (!settled) { settled = true; fn(v); } };
    const ok = (p) => {
      if (run !== gpsRun) return;
      sensors.pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() };
      sensors.onPos?.(sensors.pos);
      settle(resolve);
    };
    const fail = (err) => {
      if (run !== gpsRun) return;
      if (err.code !== 1) { settle(resolve); return; } // timeout or no signal yet: keep watching
      stopGPS();
      if (settled) onDenied?.();
      else settle(reject, new Error('denied'));
    };
    const opts = { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 };
    watchId = g.watchPosition(ok, fail, opts);
    // watchPosition only reports movement; a player standing still must still count as located.
    refresh = setInterval(() => g.getCurrentPosition(ok, (e) => { if (e.code === 1) fail(e); }, { ...opts, maximumAge: 2000, timeout: 8000 }), 4000);
  });
}

export function compassLabel(h) {
  if (h == null) return 'No compass';
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return `${dirs[Math.round(h / 45) % 8]} ${Math.round(h)}°`;
}
