// Tiny synthesized sound effects, no audio files.

let ac = null;

export function unlockAudio() {
  try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended') ac.resume();
  } catch { ac = null; }
}

function tone({ freq = 440, to = freq, dur = 0.12, type = 'square', vol = 0.15, delay = 0 }) {
  if (!ac) return;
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

export const sfx = {
  shoot: () => tone({ freq: 900, to: 120, dur: 0.15, type: 'sawtooth', vol: 0.12 }),
  hit: () => { tone({ freq: 660, dur: 0.08, type: 'square' }); tone({ freq: 990, dur: 0.12, type: 'square', delay: 0.08 }); },
  miss: () => tone({ freq: 220, to: 160, dur: 0.12, type: 'triangle', vol: 0.1 }),
  hurt: () => tone({ freq: 160, to: 60, dur: 0.3, type: 'sawtooth', vol: 0.2 }),
  kill: () => [523, 659, 784, 1047].forEach((f, i) => tone({ freq: f, dur: 0.12, type: 'square', delay: i * 0.09 })),
  out: () => [392, 330, 262, 196].forEach((f, i) => tone({ freq: f, dur: 0.2, type: 'triangle', vol: 0.2, delay: i * 0.15 })),
};
