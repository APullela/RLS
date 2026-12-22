// Person detection under the crosshair (COCO-SSD, runs on the phone) and shirt-colour reading.

let model = null;
let loading = null;
const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });
let queue = Promise.resolve();

const MODEL_URL = 'https://storage.googleapis.com/tfjs-models/savedmodel/ssdlite_mobilenet_v2/model.json';
const MODEL_BYTES = 18561843; // model.json and its five weight files
const SAVED_MODEL = 'indexeddb://camtag-aim-ssdlite-v1';
const listeners = new Set();
const tell = (kind, pct) => listeners.forEach((f) => f(kind, pct));

/**
 * Starts (or joins) the one model load; safe to call early and often. The first visit downloads
 * about 18 MB, reporting progress to `step(kind, percent)`, and keeps a copy on the phone so later
 * visits skip the download. kind: 'saved' (loading that copy), 'download', 'warm' (getting ready).
 */
export function loadModel(step) {
  if (step) listeners.add(step);
  loading ??= (async () => {
    const tf = window.tf;
    let graph = null, saved = false;
    try { saved = SAVED_MODEL in await tf.io.listModels(); } catch { /* storage unavailable */ }
    if (saved) {
      tell('saved');
      try { graph = await tf.loadGraphModel(SAVED_MODEL); } catch { saved = false; /* unreadable: download */ }
    }
    if (!graph) {
      let got = 0, shown = -1;
      // Count the bytes as they arrive, so a slow download shows it is moving.
      const counting = async (url, init) => {
        const res = await fetch(url, init);
        if (!res.ok || !res.body?.getReader) return res;
        const reader = res.body.getReader();
        return new Response(new ReadableStream({
          async pull(ctl) {
            const { done, value } = await reader.read();
            if (done) { ctl.close(); return; }
            got += value.byteLength;
            const pct = Math.min(99, Math.floor(got / MODEL_BYTES * 100));
            if (pct !== shown) { shown = pct; tell('download', pct); }
            ctl.enqueue(value);
          },
          cancel: (why) => reader.cancel(why),
        }), { status: res.status, statusText: res.statusText, headers: res.headers });
      };
      tell('download', 0);
      graph = await tf.loadGraphModel(MODEL_URL, { fetchFunc: counting });
      graph.save(SAVED_MODEL).catch(() => { /* no room, or private browsing: download next time */ });
    }
    // Run it once on a blank picture, as the library does: the first run sets the graphics up.
    tell('warm');
    try {
      const zeros = tf.zeros([1, 300, 300, 3], 'int32');
      const out = await graph.executeAsync(zeros);
      await Promise.all(out.map((t) => t.data()));
      out.forEach((t) => t.dispose());
      zeros.dispose();
    } catch (e) {
      if (saved) await tf.io.removeModel(SAVED_MODEL).catch(() => {}); // a bad copy: download afresh
      throw e;
    }
    const det = new window.cocoSsd.ObjectDetection('lite_mobilenet_v2');
    det.model = graph;
    return (model = det);
  })().catch((e) => { loading = null; throw e; }).finally(() => listeners.clear());
  return loading;
}

/**
 * Copies the part of the video that is visible on screen (object-fit: cover, then a
 * centred zoom for scopes) into the canvas.
 */
function grabVisible(video, zoom = 1) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return false;
  const sw = window.innerWidth, sh = window.innerHeight;
  const scale = Math.max(sw / vw, sh / vh) * zoom;
  const cw = sw / scale, ch = sh / scale;
  const W = 320, H = Math.round(W * ch / cw);
  canvas.width = W; canvas.height = H;
  ctx.drawImage(video, (vw - cw) / 2, (vh - ch) / 2, cw, ch, 0, 0, W, H);
  return true;
}

/**
 * Looks at the current frame. Returns { person, hue, head } where person says whether
 * someone is under the screen centre, hue is their dominant shirt hue (or null) and
 * head says whether the crosshair is on their head. Calls are queued so the model
 * never runs twice at once.
 */
export function analyzeFrame(video, zoom = 1) {
  const run = queue.then(async () => {
    if (!model || !grabVisible(video, zoom)) return { person: false, hue: null, head: false };
    const W = canvas.width, H = canvas.height;
    const preds = await model.detect(canvas, 10, 0.45);
    const tol = W * 0.06, mx = W / 2, my = H / 2;
    let best = null;
    for (const p of preds) {
      if (p.class !== 'person') continue;
      const [x, y, w, h] = p.bbox;
      if (mx >= x - tol && mx <= x + w + tol && my >= y - tol && my <= y + h + tol) {
        if (!best || w * h > best.bbox[2] * best.bbox[3]) best = p; // nearest = biggest
      }
    }
    if (!best) return { person: false, hue: null, head: false };
    const [, y, w, h] = best.bbox;
    // Full body (tall box): the head is the top ~15%. Upper body only: the top ~35%.
    const tall = Math.min(1, Math.max(0, (h / w - 1.2) / 1.3));
    const head = my >= y - tol && (my - y) / h < 0.35 - 0.2 * tall;
    return { person: true, hue: torsoHue(best.bbox, W, H), head };
  });
  queue = run.catch(() => {});
  return run;
}

/** Dominant hue of the chest area of a person box, or null if it isn't clearly coloured. */
function torsoHue([x, y, w, h], W, H) {
  // Full body (tall box): chest is ~22-52% down. Upper body only (squat box): ~50-85%.
  const tall = Math.min(1, Math.max(0, (h / w - 1.2) / 1.3));
  const top = 0.5 - 0.28 * tall, bottom = 0.85 - 0.33 * tall;
  const rx = Math.max(0, Math.round(x + w * 0.3));
  const ry = Math.max(0, Math.round(y + h * top));
  const rw = Math.max(1, Math.min(W - rx, Math.round(w * 0.4)));
  const rh = Math.max(1, Math.min(H - ry, Math.round(h * (bottom - top))));
  if (rw < 2 || rh < 2) return null;
  return regionHue(rx, ry, rw, rh);
}

/**
 * Shirt hue from the front camera, for matching your colour to the shirt you have on:
 * the box is a share of the frame ({x, y, w, h} from 0 to 1). undefined until the camera
 * has a frame, null when the shirt isn't one clear colour. Same maths as a shot reads.
 */
export function shirtHue(video, box) {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return undefined;
  const W = 160, H = Math.round(W * vh / vw);
  canvas.width = W; canvas.height = H;
  ctx.drawImage(video, 0, 0, W, H);
  return regionHue(Math.round(box.x * W), Math.round(box.y * H), Math.max(2, Math.round(box.w * W)), Math.max(2, Math.round(box.h * H)));
}

/** Dominant hue of a patch of the canvas, or null if it isn't clearly one colour. */
function regionHue(rx, ry, rw, rh) {
  const d = ctx.getImageData(rx, ry, rw, rh).data;

  const bins = new Float32Array(36);
  let total = 0, colourful = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), c = max - min;
    total++;
    const s = max ? c / max : 0;
    if (s < 0.35 || max < 0.22) continue;
    let hue;
    if (max === r) hue = ((g - b) / c) % 6;
    else if (max === g) hue = (b - r) / c + 2;
    else hue = (r - g) / c + 4;
    hue = (hue * 60 + 360) % 360;
    bins[Math.floor(hue / 10) % 36] += s;
    colourful++;
  }
  if (!total || colourful / total < 0.2) return null;

  let sum = 0, best = 0, bi = 0;
  for (let i = 0; i < 36; i++) {
    sum += bins[i];
    const win = bins[(i + 35) % 36] + bins[i] + bins[(i + 1) % 36];
    if (win > best) { best = win; bi = i; }
  }
  if (best / sum < 0.45) return null; // mixed or patterned: no single colour

  let vx = 0, vy = 0;
  for (const k of [bi - 1, bi, bi + 1]) {
    const idx = (k + 36) % 36, a = (idx * 10 + 5) * Math.PI / 180;
    vx += Math.cos(a) * bins[idx]; vy += Math.sin(a) * bins[idx];
  }
  return (Math.atan2(vy, vx) * 180 / Math.PI + 360) % 360;
}
