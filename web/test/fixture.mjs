// Writes the fixed PCM both parity arms read: voice.f32 (mono, 3 s, a voiced
// harmonic source with a 0.4 s silent gap so DTX engages) and music.f32
// (stereo, 2 s, panned chords). Float32 little-endian, 48 kHz.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
let seed = 12345;
const noise = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 31 - 1; };

const voice = new Float32Array(48000 * 3);
let phase = 0;
for (let i = 0; i < voice.length; i++) {
  const t = i / 48000;
  if (t >= 1.2 && t < 1.6) continue;
  const f0 = 140 + 60 * Math.sin(2 * Math.PI * 0.7 * t);
  phase += (2 * Math.PI * f0) / 48000;
  let s = 0;
  for (let h = 1; h <= 12; h++) s += Math.sin(h * phase) / h;
  const env = 0.5 + 0.5 * Math.sin(2 * Math.PI * 3.1 * t);
  voice[i] = 0.18 * env * s + 0.01 * noise();
}

const music = new Float32Array(48000 * 2 * 2);
const chord = [220, 277.18, 329.63, 440];
for (let i = 0; i < music.length / 2; i++) {
  const t = i / 48000;
  let l = 0, r = 0;
  chord.forEach((f, k) => {
    const s = Math.sin(2 * Math.PI * f * (t < 1 ? 1 : 1.122) * t);
    l += s * (k % 2 ? 0.3 : 0.7); r += s * (k % 2 ? 0.7 : 0.3);
  });
  music[2 * i] = 0.12 * l; music[2 * i + 1] = 0.12 * r;
}

writeFileSync(join(dir, 'voice.f32'), new Uint8Array(voice.buffer));
writeFileSync(join(dir, 'music.f32'), new Uint8Array(music.buffer));
