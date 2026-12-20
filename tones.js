// tones.js - the tones, the framing and the encoder. Pure functions, no DOM.

export const TONE_COUNT = 16;
export const BASE_FREQ = 1000;
export const TONE_SPACING = 100;
export const SYMBOL_SEC = 0.03;
export const MAX_BYTES = 180;
export const AMPLITUDE = 0.6;
export const PREAMBLE = [0, 15, 0, 15, 0, 15, 0, 15, 0, 15, 0, 15];

export const symbolSamples = (rate) => Math.round(SYMBOL_SEC * rate);
export const toneFreq = (i) => BASE_FREQ + i * TONE_SPACING;
export const frameSymbols = (len) => PREAMBLE.length + (len + 3) * 2;
export const burstSeconds = (len) => frameSymbols(len) * SYMBOL_SEC;

export function crc16(bytes) {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let b = 0; b < 8; b++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

// Goertzel power of one frequency over x[off .. off+n).
export function tonePower(x, off, n, freq, rate) {
  const c = 2 * Math.cos(2 * Math.PI * freq / rate);
  let s1 = 0, s2 = 0;
  for (let i = 0; i < n; i++) {
    const s0 = x[off + i] + c * s1 - s2;
    s2 = s1; s1 = s0;
  }
  return s1 * s1 + s2 * s2 - c * s1 * s2;
}

// Which of the 16 tones is strongest in this window.
export function detectSymbol(x, off, n, rate) {
  let best = -1, bestP = 0, secondP = 0;
  for (let i = 0; i < TONE_COUNT; i++) {
    const p = tonePower(x, off, n, toneFreq(i), rate);
    if (p > bestP) { secondP = bestP; bestP = p; best = i; }
    else if (p > secondP) secondP = p;
  }
  return { tone: best, power: bestP, ratio: secondP > 0 ? bestP / secondP : 99 };
}

function renderSymbol(out, off, n, tone, rate) {
  const w = 2 * Math.PI * toneFreq(tone) / rate;
  const ramp = Math.max(1, Math.round(rate * 0.004));
  for (let i = 0; i < n; i++) {
    let env = 1;
    if (i < ramp) env = 0.5 - 0.5 * Math.cos(Math.PI * i / ramp);
    else if (i >= n - ramp) env = 0.5 - 0.5 * Math.cos(Math.PI * (n - 1 - i) / ramp);
    out[off + i] = AMPLITUDE * env * Math.sin(w * i);
  }
}

export function encode(text, rate = 48000) {
  const payload = new TextEncoder().encode(text);
  if (payload.length > MAX_BYTES) throw new Error('too long: ' + payload.length + ' bytes');
  const body = new Uint8Array(payload.length + 3);
  body[0] = payload.length;
  body.set(payload, 1);
  const c = crc16(body.subarray(0, payload.length + 1));
  body[payload.length + 1] = c >> 8;
  body[payload.length + 2] = c & 0xff;
  const nibbles = [];
  for (const b of body) nibbles.push(b >> 4, b & 15);
  const n = symbolSamples(rate);
  const lead = Math.round(rate * 0.05), tail = Math.round(rate * 0.12);
  const out = new Float32Array(lead + (PREAMBLE.length + nibbles.length) * n + tail);
  PREAMBLE.forEach((t, k) => renderSymbol(out, lead + k * n, n, t, rate));
  nibbles.forEach((t, k) => renderSymbol(out, lead + (PREAMBLE.length + k) * n, n, t, rate));
  return out;
}
