// Synthesized sound effects: no audio files to download.

let ac = null;
let noiseBuf = null;
export const audio = { on: localStorage.getItem('camtag-sound') !== 'off' };

export function setSound(on) {
  audio.on = on;
  localStorage.setItem('camtag-sound', on ? 'on' : 'off');
}

export function unlockAudio() {
  unlockVoice();
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended') ac.resume();
    if (!noiseBuf) {
      noiseBuf = ac.createBuffer(1, ac.sampleRate * 0.6, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
  } catch { ac = null; }
}

const ready = () => ac && audio.on;

/* ---------- announcer: short callouts through the phone's own speech engine ---------- */

export const voice = { on: localStorage.getItem('camtag-voice') !== 'off' };
let spoken = false, chosen;

export function setVoice(on) {
  voice.on = on;
  localStorage.setItem('camtag-voice', on ? 'on' : 'off');
  if (!on) try { window.speechSynthesis?.cancel(); } catch { /* nothing to stop */ }
}

/** iOS only speaks once something has been spoken from a tap. */
function unlockVoice() {
  if (spoken || !window.speechSynthesis) return;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
    spoken = true;
  } catch { /* no speech on this phone */ }
}

function pickVoice() {
  if (chosen !== undefined) return chosen;
  const all = window.speechSynthesis.getVoices();
  if (!all.length) return null; // still loading: the default voice will do this time
  const en = all.filter((v) => /^en[-_]/i.test(v.lang));
  chosen = en.find((v) => /Daniel|Arthur|Google UK English Male|Aaron|Fred/i.test(v.name)) || en.find((v) => v.localService) || en[0] || null;
  return chosen;
}

export function say(text) {
  if (!audio.on || !voice.on || !window.speechSynthesis) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice();
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-US';
    u.rate = 1.08; u.pitch = 0.7;
    // Drop a stale backlog, but give Safari a moment after cancel() or it skips the next line.
    if (speechSynthesis.pending) { speechSynthesis.cancel(); setTimeout(() => speechSynthesis.speak(u), 80); }
    else speechSynthesis.speak(u);
  } catch { /* no speech on this phone */ }
}

function tone({ freq = 440, to = freq, dur = 0.12, type = 'square', vol = 0.15, delay = 0 }) {
  if (!ready()) return;
  const t = ac.currentTime + delay;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ac.destination);
  o.start(t); o.stop(t + dur + 0.02);
}

/** Filtered noise burst: the body of a gunshot or a mechanical click. */
function noise({ dur = 0.2, vol = 0.4, freq = 1200, q = 0.8, type = 'lowpass', delay = 0, sweep = null }) {
  if (!ready()) return;
  const t = ac.currentTime + delay;
  const src = ac.createBufferSource();
  src.buffer = noiseBuf;
  const f = ac.createBiquadFilter();
  f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(freq, t);
  if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t + dur);
  const g = ac.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(ac.destination);
  src.start(t); src.stop(t + dur + 0.02);
}

const GUNS = {
  rifle:   () => { noise({ dur: 0.16, vol: 0.55, freq: 2600, sweep: 400 }); tone({ freq: 140, to: 50, dur: 0.12, type: 'sine', vol: 0.35 }); },
  smg:     () => { noise({ dur: 0.09, vol: 0.4, freq: 3200, sweep: 700 }); tone({ freq: 180, to: 70, dur: 0.07, type: 'sine', vol: 0.22 }); },
  shotgun: () => { noise({ dur: 0.45, vol: 0.8, freq: 1800, sweep: 150 }); tone({ freq: 90, to: 35, dur: 0.3, type: 'sine', vol: 0.5 }); },
  sniper:  () => { noise({ dur: 0.6, vol: 0.75, freq: 4000, sweep: 120 }); tone({ freq: 110, to: 30, dur: 0.45, type: 'sine', vol: 0.5 }); tone({ freq: 1800, to: 900, dur: 0.05, type: 'square', vol: 0.05 }); },
  pistol:  () => { noise({ dur: 0.14, vol: 0.5, freq: 3000, sweep: 500 }); tone({ freq: 200, to: 80, dur: 0.1, type: 'sine', vol: 0.25 }); },
};

export const sfx = {
  shoot: (weapon) => (GUNS[weapon] || GUNS.rifle)(),
  empty: () => noise({ dur: 0.04, vol: 0.3, freq: 4000, type: 'highpass' }),
  reload: (ms = 2000) => {
    const s = Math.min(ms / 1000, 3);
    noise({ dur: 0.06, vol: 0.35, freq: 2500, type: 'bandpass', q: 3 });                 // mag out
    noise({ dur: 0.08, vol: 0.4, freq: 1800, type: 'bandpass', q: 3, delay: s * 0.55 });  // mag in
    noise({ dur: 0.05, vol: 0.45, freq: 3500, type: 'bandpass', q: 4, delay: s * 0.85 }); // rack
    noise({ dur: 0.05, vol: 0.45, freq: 2200, type: 'bandpass', q: 4, delay: s * 0.9 });
  },
  hit: () => tone({ freq: 1400, to: 1300, dur: 0.05, type: 'square', vol: 0.12 }),
  head: () => { tone({ freq: 2200, dur: 0.07, type: 'triangle', vol: 0.25 }); tone({ freq: 3300, dur: 0.12, type: 'triangle', vol: 0.18, delay: 0.05 }); },
  miss: () => {},
  kill: () => [523, 659, 784, 1047].forEach((f, i) => tone({ freq: f, dur: 0.12, type: 'square', vol: 0.12, delay: i * 0.08 })),
  hurt: () => { noise({ dur: 0.25, vol: 0.5, freq: 600, sweep: 120 }); tone({ freq: 160, to: 60, dur: 0.25, type: 'sawtooth', vol: 0.15 }); },
  out: () => [392, 330, 262, 196].forEach((f, i) => tone({ freq: f, dur: 0.2, type: 'triangle', vol: 0.2, delay: i * 0.15 })),
  heal: () => [440, 554, 659].forEach((f, i) => tone({ freq: f, dur: 0.15, type: 'sine', vol: 0.15, delay: i * 0.1 })),
  beep: (hi = false) => tone({ freq: hi ? 1320 : 880, dur: hi ? 0.35 : 0.12, type: 'square', vol: 0.12 }),
  heartbeat: () => { tone({ freq: 60, to: 45, dur: 0.12, type: 'sine', vol: 0.5 }); tone({ freq: 55, to: 40, dur: 0.12, type: 'sine', vol: 0.4, delay: 0.18 }); },
  zone: () => tone({ freq: 300, to: 250, dur: 0.2, type: 'sawtooth', vol: 0.1 }),
  scan: () => [1200, 900, 1200].forEach((f, i) => tone({ freq: f, dur: 0.08, type: 'sine', vol: 0.12, delay: i * 0.12 })),
  zoom: () => noise({ dur: 0.05, vol: 0.2, freq: 5000, type: 'highpass' }),
  ping: () => { tone({ freq: 1568, dur: 0.07, type: 'sine', vol: 0.18 }); tone({ freq: 2093, dur: 0.12, type: 'sine', vol: 0.15, delay: 0.08 }); },
  whizz: (dist = 30) => {
    noise({ dur: 0.22, vol: 0.3, freq: 7000, sweep: 1800, type: 'bandpass', q: 5 });            // the round going past
    noise({ dur: 0.14, vol: 0.18, freq: 900, type: 'lowpass', delay: Math.min(dist / 340, 0.4) }); // the shot, a moment later
  },
  swap: () => { noise({ dur: 0.05, vol: 0.3, freq: 1400, type: 'bandpass', q: 3 }); noise({ dur: 0.05, vol: 0.35, freq: 3200, type: 'bandpass', q: 4, delay: 0.22 }); },
  pin: () => { noise({ dur: 0.04, vol: 0.35, freq: 5000, type: 'highpass' }); noise({ dur: 0.05, vol: 0.3, freq: 3000, type: 'bandpass', q: 5, delay: 0.08 }); },
  toss: () => noise({ dur: 0.25, vol: 0.25, freq: 800, type: 'bandpass', q: 1.5, sweep: 2400 }),
  boom: (dist = 20) => {
    const v = Math.max(0.15, Math.min(1, 1 - dist / 70));
    noise({ dur: 1.1, vol: 0.9 * v, freq: 900, sweep: 60 });
    tone({ freq: 70, to: 25, dur: 0.8, type: 'sine', vol: 0.7 * v });
  },
  alarm: () => [0, 0.15, 0.3].forEach((d) => tone({ freq: 1500, dur: 0.07, type: 'square', vol: 0.12, delay: d })),
  drop: () => [523, 784, 1046].forEach((f, i) => tone({ freq: f, dur: 0.18, type: 'triangle', vol: 0.15, delay: i * 0.12 })),
  loot: () => { noise({ dur: 0.08, vol: 0.3, freq: 2000, type: 'bandpass', q: 2 }); [880, 1175, 1568].forEach((f, i) => tone({ freq: f, dur: 0.1, type: 'square', vol: 0.1, delay: 0.05 + i * 0.07 })); },
  tick: () => tone({ freq: 1760, dur: 0.035, type: 'sine', vol: 0.07 }),
  medal: () => [1047, 1319, 1568].forEach((f, i) => tone({ freq: f, dur: 0.09, type: 'triangle', vol: 0.16, delay: 0.25 + i * 0.06 })),
  wanted: () => [440, 330].forEach((f, i) => tone({ freq: f, dur: 0.12, type: 'sawtooth', vol: 0.07, delay: i * 0.14 })),
  streak: () => [659, 784, 988, 1319].forEach((f, i) => tone({ freq: f, dur: 0.14, type: 'square', vol: 0.12, delay: i * 0.07 })),
  win: () => {
    [523, 659, 784].forEach((f, i) => tone({ freq: f, dur: 0.13, type: 'square', vol: 0.12, delay: i * 0.11 }));
    [523, 659, 784, 1047].forEach((f) => tone({ freq: f, dur: 0.9, type: 'triangle', vol: 0.1, delay: 0.36 }));
  },
  lose: () => [440, 349, 294].forEach((f, i) => tone({ freq: f, to: f * 0.97, dur: i === 2 ? 0.7 : 0.25, type: 'triangle', vol: 0.18, delay: i * 0.24 })),
};
