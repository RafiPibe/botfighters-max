// Tiny synth sound effects (same approach as Heat Streak): no audio files, everything is generated with Web Audio.
let ctx = null;
let muted = false;
try { muted = localStorage.getItem('bfm-muted') === '1'; } catch {}

// Browsers only allow audio after a user gesture, so the first tap or key unlocks it.
const unlock = () => { ctx ??= new AudioContext(); ctx.resume(); };
addEventListener('pointerdown', unlock, { once: true });
addEventListener('keydown', unlock, { once: true });

export const isMuted = () => muted;
export function setMuted(v) {
  muted = v;
  try { localStorage.setItem('bfm-muted', v ? '1' : '0'); } catch {}
}

function tone(freq, dur, { type = 'sine', vol = 0.12, at = 0, to } = {}) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur);
}

function noise(dur, { vol = 0.15, at = 0, freq = 2000 } = {}) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + at;
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
  const src = ctx.createBufferSource();
  const f = ctx.createBiquadFilter();
  const g = ctx.createGain();
  src.buffer = buf;
  f.frequency.value = freq;
  g.gain.value = vol;
  src.connect(f).connect(g).connect(ctx.destination);
  src.start(t);
}

export const sfx = {
  click: () => tone(1400, 0.04, { type: 'square', vol: 0.04 }),
  coin: () => { tone(1250, 0.08, { type: 'square', vol: 0.06 }); tone(1650, 0.16, { type: 'square', vol: 0.06, at: 0.08 }); },
  // louder and lower for bigger hits; crits ring like struck metal
  hit: (dmg, crit) => {
    const k = Math.min(1, dmg / 40);
    noise(0.08 + k * 0.12, { freq: 1800 - k * 1000, vol: 0.12 + k * 0.18 });
    tone(220 - k * 120, 0.12, { type: 'triangle', vol: 0.1 + k * 0.1, to: 60 });
    if (crit) { tone(1900, 0.35, { type: 'square', vol: 0.05, to: 1500 }); tone(2850, 0.25, { type: 'square', vol: 0.03, to: 2300 }); }
  },
  tick: () => tone(880, 0.09, { type: 'square', vol: 0.06 }),
  start: () => { tone(523, 0.18, { type: 'sawtooth', vol: 0.08 }); tone(784, 0.4, { type: 'sawtooth', vol: 0.08, at: 0.18 }); },
  ko: () => { noise(0.6, { freq: 500, vol: 0.35 }); tone(160, 0.7, { type: 'sawtooth', vol: 0.16, to: 40 }); },
  buzzer: () => tone(140, 0.9, { type: 'square', vol: 0.1 }),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.28, { type: 'square', vol: 0.07, at: i * 0.13 })),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, 0.3, { type: 'triangle', vol: 0.1, at: i * 0.18, to: f * 0.94 })),
};
