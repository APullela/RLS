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

const PERSON_MIN = 0.45; // a box this sure, that no surer box of something else overlaps, is a person
const PART_MIN = 0.2;   // a weaker one right under the crosshair is part of someone (half hidden)

/**
 * Boxes in the canvas ([x, y, w, h] in pixels). persons: people in view, found as the
 * library's own detect() finds them (each box filed under its likeliest class, and a box
 * overlapped by a surer one dropped). parts: every box with some person score, so that
 * someone half behind a car or a bench, whom detect() files under the car, still shows.
 */
async function people() {
  const tf = window.tf;
  const input = tf.tidy(() => tf.expandDims(tf.browser.fromPixels(canvas)));
  let out;
  try { out = await model.model.executeAsync(input); } finally { input.dispose(); }
  const [scores, boxes] = await Promise.all([out[0].data(), out[1].data()]);
  const n = out[0].shape[1], classes = out[0].shape[2];
  tf.dispose(out);
  const W = canvas.width, H = canvas.height, sure = [], some = [];
  for (let i = 0; i < n; i++) {
    let best = 0, cls = 0;
    for (let k = 0; k < classes; k++) if (scores[i * classes + k] > best) { best = scores[i * classes + k]; cls = k; }
    const person = scores[i * classes]; // class 0 is person
    if (best < PERSON_MIN && person < PART_MIN) continue;
    const y0 = boxes[i * 4] * H, x0 = boxes[i * 4 + 1] * W, y1 = boxes[i * 4 + 2] * H, x1 = boxes[i * 4 + 3] * W;
    if (!(x1 > x0 && y1 > y0)) continue;
    const bbox = [x0, y0, x1 - x0, y1 - y0];
    if (best >= PERSON_MIN) sure.push({ score: best, person: cls === 0, bbox });
    if (person >= PART_MIN) some.push({ score: person, bbox });
  }
  const persons = suppress(sure, 0.45).filter((b) => b.person);
  return { persons, parts: suppress(some, 0.5) };
}

/** Greedy non-maximum suppression: the surest boxes, dropping any that overlap a kept one too much. */
function suppress(list, iou) {
  list.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const b of list) if (kept.length < 10 && kept.every((k) => overlap(k.bbox, b.bbox) < iou)) kept.push(b);
  return kept;
}

/** Intersection over union of two [x, y, w, h] boxes. */
function overlap([ax, ay, aw, ah], [bx, by, bw, bh]) {
  const iw = Math.max(0, Math.min(ax + aw, bx + bw) - Math.max(ax, bx));
  const ih = Math.max(0, Math.min(ay + ah, by + bh) - Math.max(ay, by));
  const i = iw * ih;
  return i / (aw * ah + bw * bh - i);
}

/**
 * Looks at the current frame. Returns { person, part, hue, head }: person says whether
 * someone is under the screen centre, hue is their dominant shirt hue (or null) and head
 * says whether the crosshair is on their head. When nobody is fully in view, part says
 * whether part of someone is: a half-hidden person, or skin (an arm or a face round a
 * corner). GPS alone decides whom a part shot hits. Calls are queued so the model never
 * runs twice at once.
 */
export function analyzeFrame(video, zoom = 1) {
  const run = queue.then(async () => {
    const none = { person: false, part: false, hue: null, head: false };
    if (!model || !grabVisible(video, zoom)) return none;
    const W = canvas.width, H = canvas.height;
    const { persons, parts } = await people();
    const mx = W / 2, my = H / 2;
    const under = ([x, y, w, h], tol) => mx >= x - tol && mx <= x + w + tol && my >= y - tol && my <= y + h + tol;
    const tol = W * 0.06;
    let best = null;
    for (const p of persons) {
      if (!under(p.bbox, tol)) continue;
      if (!best || p.bbox[2] * p.bbox[3] > best.bbox[2] * best.bbox[3]) best = p; // nearest = biggest
    }
    if (best) {
      const [, y, w, h] = best.bbox;
      // Full body (tall box): the head is the top ~15%. Upper body only: the top ~35%.
      const tall = Math.min(1, Math.max(0, (h / w - 1.2) / 1.3));
      const head = my >= y - tol && (my - y) / h < 0.35 - 0.2 * tall;
      return { person: true, part: false, hue: torsoHue(best.bbox, W, H), head };
    }
    const part = parts.some((p) => under(p.bbox, W * 0.02)) || skinAt(mx, my, W, H);
    return { ...none, part };
  });
  queue = run.catch(() => {});
  return run;
}

/**
 * Skin under the crosshair: most of a patch there, and clearly less of the area around it,
 * in a clearly different colour. Tried at three sizes, so a hand far off and a face close up
 * both count. A wall or floor of skin colour (wood, brick, sand, murky water) is about the
 * same everywhere, so it is a surface, not someone.
 */
function skinAt(cx, cy, W, H) {
  for (const f of [0.025, 0.05, 0.1]) {
    const s = Math.max(4, Math.round(W * f));
    const a = patch(cx - s / 2, cy - s / 2, s, s, W, H);
    const inner = a.skin / (a.n || 1);
    if (inner < 0.6) continue;
    const b = patch(cx - 1.5 * s, cy - 1.5 * s, 3 * s, 3 * s, W, H);
    const n = b.n - a.n || 1;
    const ring = (b.skin - a.skin) / n;
    // Camera noise on a plain surface can fool the counts, but not the average colour.
    const apart = Math.hypot(a.r / a.n - (b.r - a.r) / n, a.g / a.n - (b.g - a.g) / n, a.b / a.n - (b.b - a.b) / n);
    if (ring <= Math.min(0.45, inner - 0.45) && apart >= 30) return true;
  }
  return false;
}

/** Pixel count, skin pixel count and colour sums of a patch of the canvas (clipped to it). */
function patch(x, y, w, h, W, H) {
  const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(W, Math.round(x + w)), y1 = Math.min(H, Math.round(y + h));
  const sum = { n: 0, skin: 0, r: 0, g: 0, b: 0 };
  if (x1 - x0 < 1 || y1 - y0 < 1) return sum;
  const d = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
  for (let i = 0; i < d.length; i += 4) {
    sum.n++; sum.r += d[i]; sum.g += d[i + 1]; sum.b += d[i + 2];
    if (isSkin(...hsv(d[i], d[i + 1], d[i + 2]))) sum.skin++;
  }
  return sum;
}

/** [hue in degrees, saturation, value, chroma] of an RGB pixel (0-255). */
function hsv(R, G, B) {
  const r = R / 255, g = G / 255, b = B / 255;
  const max = Math.max(r, g, b), c = max - Math.min(r, g, b);
  let h = 0;
  if (c) {
    if (max === r) h = ((g - b) / c) % 6;
    else if (max === g) h = (b - r) / c + 2;
    else h = (r - g) / c + 4;
    h = (h * 60 + 360) % 360;
  }
  return [h, max ? c / max : 0, max, c];
}

/**
 * Skin, of any tone and in shade: orange-ish (red above green above blue) and only moderately
 * saturated. Shirts dyed red, orange or amber are more saturated than skin, so they still read.
 */
export function isSkin(h, s, v) {
  if (v < 0.15 || s < 0.12) return false;
  if (h >= 6 && h <= 42) return s <= (v < 0.35 ? 0.7 : 0.62);
  if (h < 6 || h >= 350) return s <= 0.5; // ruddy or pink skin; a red shirt is redder
  return false;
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

/**
 * Dominant hue of a patch of the canvas, or null if it isn't clearly one colour. Shade only
 * darkens a colour, it doesn't change its hue, so dark pixels count (very dark ones a little
 * less: their hue is mostly camera noise). Skin is left out, so an arm or a face across the
 * chest doesn't read as an orange or red shirt.
 */
function regionHue(rx, ry, rw, rh) {
  const d = ctx.getImageData(rx, ry, rw, rh).data;

  const bins = new Float32Array(36);
  let total = 0, colourful = 0;
  for (let i = 0; i < d.length; i += 4) {
    const [hue, s, v, c] = hsv(d[i], d[i + 1], d[i + 2]);
    total++;
    if (s < 0.25 || v < 0.09 || c < 0.045 || isSkin(hue, s, v)) continue;
    bins[Math.floor(hue / 10) % 36] += s * Math.min(1, c / 0.12);
    colourful++;
  }
  if (!total || colourful / total < 0.15) return null;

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
