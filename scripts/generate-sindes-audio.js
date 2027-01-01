'use strict';

const fs = require('fs');
const path = require('path');

const OUT_DIR = path.join(__dirname, '..', 'public', 'audio', 'sindes');
fs.mkdirSync(OUT_DIR, { recursive: true });

const SR = 22050;

function writeWav(filename, samples) {
  const numSamples = samples.length;
  const buf = Buffer.alloc(44 + numSamples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + numSamples * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(numSamples * 2, 40);
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  fs.writeFileSync(path.join(OUT_DIR, filename), buf);
}

function synth(durSec, fn) {
  const len = Math.floor(SR * durSec);
  const out = new Float32Array(len);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    out[i] = fn(t, durSec, rand);
  }
  // Soft 4ms click-free fade-out at end
  const fade = Math.min(len, Math.floor(SR * 0.004));
  for (let i = 0; i < fade; i++) {
    out[len - 1 - i] *= i / fade;
  }
  return out;
}

// 1. BGM Forest (seamless 8s loop: mystical fantasy harp arpeggio + warm pad)
writeWav('bgm-forest.wav', synth(8.0, (t, dur) => {
  const notes = [220, 261.63, 329.63, 392.0, 440.0, 392.0, 329.63, 293.66, 220, 261.63, 329.63, 493.88, 440.0, 392.0, 329.63, 261.63];
  const stepDur = dur / notes.length;
  const idx = Math.min(notes.length - 1, Math.floor(t / stepDur));
  const lt = t - idx * stepDur;
  const freq = notes[idx];
  const harp = Math.sin(2 * Math.PI * freq * lt) * 0.22 * Math.exp(-lt * 4.5)
             + Math.sin(2 * Math.PI * freq * 2 * lt) * 0.08 * Math.exp(-lt * 7.5);
  const padFreq = idx < 8 ? 110 : 130.81;
  const pad = (Math.sin(2 * Math.PI * padFreq * t) + 0.5 * Math.sin(2 * Math.PI * padFreq * 1.5 * t)) * 0.10;
  // Seamless loop envelope at edges
  const edge = Math.min(1, t / 0.05, (dur - t) / 0.05);
  return (harp + pad) * edge;
}));

// 2. BGM Boss (seamless 4s loop: war drums + dark bass ostinato)
writeWav('bgm-boss.wav', synth(4.0, (t, dur, rand) => {
  const beat = t % 0.5;
  const drumEnv = Math.exp(-beat * 14);
  const drum = Math.sin(2 * Math.PI * (95 - beat * 110) * beat) * 0.42 * drumEnv + rand() * 0.08 * Math.exp(-beat * 28);
  const bassNotes = [73.42, 73.42, 87.31, 82.41, 73.42, 73.42, 98.0, 87.31];
  const bIdx = Math.min(7, Math.floor(t / 0.5));
  const bf = bassNotes[bIdx];
  const saw = ((t * bf) % 1) * 2 - 1;
  const bass = saw * 0.16 * (0.65 + 0.35 * Math.exp(-beat * 5));
  const edge = Math.min(1, t / 0.03, (dur - t) / 0.03);
  return (drum + bass) * edge;
}));

// 3. Hero Attacks, Skills & Ultimates
// Alaric (Mage: crystalline arcane & meteor)
writeWav('alaric-atk.wav', synth(0.18, (t) => Math.sin(2 * Math.PI * (620 - t * 1400) * t) * 0.35 * Math.exp(-t * 16) + Math.sin(2 * Math.PI * 1240 * t) * 0.12 * Math.exp(-t * 22)));
writeWav('alaric-sk1.wav', synth(0.32, (t) => Math.sin(2 * Math.PI * (340 + t * 520) * t) * 0.32 * Math.exp(-t * 8) + Math.sin(2 * Math.PI * 880 * t) * 0.15 * Math.exp(-t * 12)));
writeWav('alaric-ult.wav', synth(0.55, (t, d, rand) => Math.sin(2 * Math.PI * (160 - t * 180) * t) * 0.55 * Math.exp(-t * 4.5) + rand() * 0.25 * Math.exp(-t * 6)));

// Kael (Swordsman: metallic slash, whirlwind, crescent wave)
writeWav('kael-atk.wav', synth(0.15, (t, d, rand) => rand() * 0.28 * Math.exp(-t * 24) + Math.sin(2 * Math.PI * (900 - t * 3200) * t) * 0.32 * Math.exp(-t * 20)));
writeWav('kael-sk1.wav', synth(0.34, (t, d, rand) => rand() * 0.25 * Math.exp(-t * 9) + Math.sin(2 * Math.PI * (480 + Math.sin(t * 35) * 180) * t) * 0.35 * Math.exp(-t * 7)));
writeWav('kael-ult.wav', synth(0.45, (t, d, rand) => rand() * 0.3 * Math.exp(-t * 7) + Math.sin(2 * Math.PI * (680 - t * 900) * t) * 0.45 * Math.exp(-t * 5.5)));

// Lyra (Archer: bow twang, arrow rain, wind tornado)
writeWav('lyra-atk.wav', synth(0.14, (t, d, rand) => Math.sin(2 * Math.PI * (540 + t * 600) * t) * 0.28 * Math.exp(-t * 26) + rand() * 0.18 * Math.exp(-t * 32)));
writeWav('lyra-sk1.wav', synth(0.32, (t, d, rand) => rand() * 0.32 * Math.exp(-t * 8) + Math.sin(2 * Math.PI * (760 - t * 800) * t) * 0.22 * Math.exp(-t * 11)));
writeWav('lyra-ult.wav', synth(0.50, (t, d, rand) => rand() * 0.34 * Math.exp(-t * 4.5) + Math.sin(2 * Math.PI * (320 + Math.sin(t * 24) * 120) * t) * 0.32 * Math.exp(-t * 5)));

// Scarlett (Card: crisp card flick, fan burst, crimson storm)
writeWav('scarlett-atk.wav', synth(0.12, (t, d, rand) => rand() * 0.22 * Math.exp(-t * 36) + Math.sin(2 * Math.PI * (1100 - t * 4000) * t) * 0.26 * Math.exp(-t * 28)));
writeWav('scarlett-sk1.wav', synth(0.28, (t, d, rand) => Math.sin(2 * Math.PI * (820 + Math.sin(t * 50) * 260) * t) * 0.28 * Math.exp(-t * 10) + rand() * 0.18 * Math.exp(-t * 14)));
writeWav('scarlett-ult.wav', synth(0.48, (t, d, rand) => Math.sin(2 * Math.PI * (420 + Math.sin(t * 36) * 220) * t) * 0.38 * Math.exp(-t * 5.5) + rand() * 0.22 * Math.exp(-t * 7)));

// Leon (Brawler: heavy punch whoosh, charge rush, earth tremor)
writeWav('leon-atk.wav', synth(0.16, (t, d, rand) => Math.sin(2 * Math.PI * (190 - t * 650) * t) * 0.45 * Math.exp(-t * 18) + rand() * 0.2 * Math.exp(-t * 24)));
writeWav('leon-sk1.wav', synth(0.30, (t, d, rand) => Math.sin(2 * Math.PI * (150 + t * 260) * t) * 0.42 * Math.exp(-t * 9) + rand() * 0.24 * Math.exp(-t * 11)));
writeWav('leon-ult.wav', synth(0.55, (t, d, rand) => Math.sin(2 * Math.PI * (110 - t * 120) * t) * 0.62 * Math.exp(-t * 4) + rand() * 0.32 * Math.exp(-t * 5.5)));

// 4. Hit Impact Sounds (per weapon type + crit)
writeWav('hit-blade.wav', synth(0.13, (t, d, rand) => rand() * 0.25 * Math.exp(-t * 28) + Math.sin(2 * Math.PI * (1350 - t * 4500) * t) * 0.35 * Math.exp(-t * 26)));
writeWav('hit-magic.wav', synth(0.16, (t) => Math.sin(2 * Math.PI * (740 + Math.sin(t * 65) * 180) * t) * 0.34 * Math.exp(-t * 18)));
writeWav('hit-arrow.wav', synth(0.11, (t, d, rand) => Math.sin(2 * Math.PI * (420 - t * 1800) * t) * 0.36 * Math.exp(-t * 30) + rand() * 0.16 * Math.exp(-t * 38)));
writeWav('hit-card.wav', synth(0.11, (t, d, rand) => rand() * 0.2 * Math.exp(-t * 35) + Math.sin(2 * Math.PI * (1500 - t * 5000) * t) * 0.28 * Math.exp(-t * 32)));
writeWav('hit-punch.wav', synth(0.15, (t, d, rand) => Math.sin(2 * Math.PI * (135 - t * 500) * t) * 0.52 * Math.exp(-t * 20) + rand() * 0.18 * Math.exp(-t * 25)));
writeWav('hit-crit.wav', synth(0.22, (t, d, rand) => Math.sin(2 * Math.PI * (980 - t * 2200) * t) * 0.42 * Math.exp(-t * 14) + Math.sin(2 * Math.PI * 1480 * t) * 0.24 * Math.exp(-t * 18) + rand() * 0.18 * Math.exp(-t * 20)));

// 5. Shared Combat & State SFX
writeWav('shield.wav', synth(0.22, (t) => Math.sin(2 * Math.PI * (480 + t * 900) * t) * 0.32 * Math.exp(-t * 12) + Math.sin(2 * Math.PI * 960 * t) * 0.16 * Math.exp(-t * 15)));
writeWav('dash.wav', synth(0.14, (t, d, rand) => rand() * 0.26 * Math.exp(-t * 20) + Math.sin(2 * Math.PI * (260 + t * 1400) * t) * 0.22 * Math.exp(-t * 22)));
writeWav('pickup.wav', synth(0.24, (t) => {
  const f = t < 0.1 ? 587.33 : 880;
  return Math.sin(2 * Math.PI * f * t) * 0.32 * Math.exp(-t * 10);
}));
writeWav('revive.wav', synth(0.38, (t) => {
  const f = t < 0.12 ? 440 : (t < 0.24 ? 554.37 : 659.25);
  return Math.sin(2 * Math.PI * f * t) * 0.34 * Math.exp(-t * 6);
}));
writeWav('explode.wav', synth(0.40, (t, d, rand) => Math.sin(2 * Math.PI * (120 - t * 180) * t) * 0.55 * Math.exp(-t * 6.5) + rand() * 0.38 * Math.exp(-t * 7.5)));
writeWav('boss-slam.wav', synth(0.48, (t, d, rand) => Math.sin(2 * Math.PI * (90 - t * 100) * t) * 0.65 * Math.exp(-t * 4.5) + rand() * 0.34 * Math.exp(-t * 6)));
writeWav('hurt.wav', synth(0.18, (t) => (((t * (155 - t * 280)) % 1) * 2 - 1) * 0.26 * Math.exp(-t * 15)));

// 6. Footsteps by Terrain + Detailed Player Hurt + Gate Open
writeWav('step-stone.wav', synth(0.08, (t, d, rand) => rand() * 0.22 * Math.exp(-t * 45) + Math.sin(2 * Math.PI * (145 - t * 600) * t) * 0.18 * Math.exp(-t * 40)));
writeWav('step-wood.wav', synth(0.09, (t, d, rand) => Math.sin(2 * Math.PI * (195 - t * 420) * t) * 0.26 * Math.exp(-t * 30) + Math.sin(2 * Math.PI * 380 * t) * 0.10 * Math.exp(-t * 38) + rand() * 0.10 * Math.exp(-t * 42)));
writeWav('step-cave.wav', synth(0.12, (t, d, rand) => rand() * 0.18 * Math.exp(-t * 30) + Math.sin(2 * Math.PI * (120 - t * 350) * t) * 0.20 * Math.exp(-t * 24) + Math.sin(2 * Math.PI * 240 * t) * 0.08 * Math.exp(-t * 16)));
writeWav('hurt-melee.wav', synth(0.16, (t, d, rand) => rand() * 0.32 * Math.exp(-t * 22) + Math.sin(2 * Math.PI * (180 - t * 700) * t) * 0.36 * Math.exp(-t * 18)));
writeWav('hurt-magic.wav', synth(0.20, (t) => Math.sin(2 * Math.PI * (520 - t * 1400) * t) * 0.30 * Math.exp(-t * 14) + (((t * 220) % 1) * 2 - 1) * 0.12 * Math.exp(-t * 16)));
writeWav('hurt-explode.wav', synth(0.28, (t, d, rand) => Math.sin(2 * Math.PI * (105 - t * 160) * t) * 0.50 * Math.exp(-t * 8) + rand() * 0.32 * Math.exp(-t * 10)));
writeWav('gate-open.wav', synth(0.45, (t) => Math.sin(2 * Math.PI * (220 + t * 340) * t) * 0.28 * Math.exp(-t * 5) + Math.sin(2 * Math.PI * (440 + t * 680) * t) * 0.14 * Math.exp(-t * 6)));

console.log('✅ Generated Sindes audio pack in', OUT_DIR);
