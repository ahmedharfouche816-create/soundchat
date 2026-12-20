// codec.js - receive side: find a burst in a noisy buffer, read it, verify it, hand back the text.
// Pure functions, no DOM. Re-exports the encoder so one import is enough.
export * from './tones.js';
import { symbolSamples, detectSymbol, PREAMBLE, MAX_BYTES, frameSymbols, crc16 } from './tones.js';

// Symbol window: skip the ramp at both edges so the tone is measured clean.
const INSET = 0.12, LEN = 0.76;

// Try to read a whole frame starting exactly at sample `start`. Null when it is not a frame.
export function decodeFrom(x, rate, start) {
  const n = symbolSamples(rate);
  const i0 = Math.round(n * INSET), w = Math.round(n * LEN);
  if (start < 0 || start + frameSymbols(1) * n > x.length) return null;
  let mism = 0;
  for (let k = 0; k < PREAMBLE.length; k++) {
    if (detectSymbol(x, start + k * n + i0, w, rate).tone !== PREAMBLE[k]) mism++;
  }
  if (mism > 1) return null;
  let pos = start + PREAMBLE.length * n;
  const nib = [];
  // Two devices' audio clocks never match exactly, so the symbol grid slowly slips.
  // Recentre every 16 symbols on the strongest tone instead of letting it drift off.
  const realign = (p) => {
    const step = Math.max(2, Math.round(n / 32)), span = Math.max(4, Math.round(n / 8));
    let best = p, bestR = -1;
    for (let d = -span; d <= span; d += step) {
      const s = p + d;
      if (s < 0 || s + i0 + w > x.length) continue;
      const r = detectSymbol(x, s + i0, w, rate);
      if (r.ratio > bestR) { bestR = r.ratio; best = s; }
    }
    return best;
  };
  const read = (count) => {
    for (let i = 0; i < count; i++) {
      if (nib.length && nib.length % 16 === 0) pos = realign(pos);
      if (pos + n > x.length) return false;
      const d = detectSymbol(x, pos + i0, w, rate);
      if (d.ratio < 1.25) return false;
      nib.push(d.tone);
      pos += n;
    }
    return true;
  };
  if (!read(2)) return { ok: false, reason: 'short header' };
  const len = nib[0] * 16 + nib[1];
  if (len === 0 || len > MAX_BYTES) return { ok: false, reason: 'bad length ' + len };
  if (!read((len + 2) * 2)) return { ok: false, reason: 'cut off' };
  const body = new Uint8Array(len + 3);
  for (let i = 0; i < body.length; i++) body[i] = nib[i * 2] * 16 + nib[i * 2 + 1];
  const want = crc16(body.subarray(0, len + 1));
  const got = (body[len + 1] << 8) | body[len + 2];
  if (want !== got) return { ok: false, reason: 'checksum' };
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(1, len + 1));
    return { ok: true, text, start, end: pos };
  } catch (e) {
    return { ok: false, reason: 'utf8' };
  }
}

function rms(x, off, n) {
  let s = 0;
  for (let i = 0; i < n; i++) s += x[off + i] * x[off + i];
  return Math.sqrt(s / n);
}

// The coarse scan lands within a quarter symbol. Slide the start to where the preamble lines up best.
function align(x, rate, off, hop) {
  const n = symbolSamples(rate);
  const i0 = Math.round(n * INSET), w = Math.round(n * LEN);
  const step = Math.max(4, Math.round(n / 32));
  let best = -1, bestScore = -1;
  for (let d = -hop; d <= hop; d += step) {
    const s = off + d;
    if (s < 0 || s + PREAMBLE.length * n + i0 + w > x.length) continue;
    let score = 0;
    for (let k = 0; k < 8; k++) {
      const r = detectSymbol(x, s + k * n + i0, w, rate);
      if (r.tone === PREAMBLE[k] && r.ratio > 1.2) score += 2; else if (r.tone === PREAMBLE[k]) score += 1;
    }
    if (score > bestScore) { bestScore = score; best = s; }
  }
  return bestScore >= 12 ? best : -1;
}

// Where does the next frame start? -1 when there is none.
export function findStart(x, rate, from = 0, minRms = 0.015) {
  const n = symbolSamples(rate);
  const hop = Math.max(1, Math.round(n / 4));
  const gate = Math.max(64, Math.round(n / 4));
  for (let off = from; off + 3 * n < x.length; off += hop) {
    if (rms(x, off, gate) < minRms) continue;
    let hit = 0;
    for (let k = 0; k < 4; k++) {
      if (detectSymbol(x, off + k * n, n, rate).tone === PREAMBLE[k]) hit++;
    }
    if (hit < 3) continue;
    const start = align(x, rate, off, hop);
    if (start >= 0) return start;
  }
  return -1;
}

// How far along an incoming frame are we? For an honest progress bar while receiving.
export function probe(x, rate, from = 0, minRms = 0.015) {
  const n = symbolSamples(rate);
  const start = findStart(x, rate, from, minRms);
  if (start < 0) return { found: false, have: 0, need: 0 };
  const i0 = Math.round(n * INSET), w = Math.round(n * LEN);
  let pos = start + PREAMBLE.length * n;
  const nib = [];
  for (let i = 0; i < 2; i++) {
    if (pos + n > x.length) return { found: true, start, have: 1, need: 0, len: 0 };
    nib.push(detectSymbol(x, pos + i0, w, rate).tone);
    pos += n;
  }
  const len = nib[0] * 16 + nib[1];
  if (len === 0 || len > MAX_BYTES) return { found: false, have: 0, need: 0 };
  const need = frameSymbols(len);
  const have = Math.floor((x.length - start) / n);
  return { found: true, start, len, need, have };
}

// Find the first frame at or after `from`. {ok,text,end} or {ok:false,reason}.
export function decode(x, rate, from = 0, minRms = 0.015) {
  const n = symbolSamples(rate);
  const hop = Math.max(1, Math.round(n / 4));
  const gate = Math.max(64, Math.round(n / 4));
  let lastReason = 'none', lastStart = -1;
  for (let off = from; off + 3 * n < x.length; off += hop) {
    if (rms(x, off, gate) < minRms) continue;
    let hit = 0;
    for (let k = 0; k < 4; k++) {
      if (detectSymbol(x, off + k * n, n, rate).tone === PREAMBLE[k]) hit++;
    }
    if (hit < 3) continue;
    const start = align(x, rate, off, hop);
    if (start < 0) continue;
    const r = decodeFrom(x, rate, start);
    if (r && r.ok) return r;
    if (r) { lastReason = r.reason; lastStart = start; }
    off = start + hop; // past the false start, keep looking
  }
  return { ok: false, reason: lastReason, start: lastStart };
}

export function decodeAll(x, rate, minRms = 0.015) {
  const found = [];
  let from = 0;
  while (from < x.length) {
    const r = decode(x, rate, from, minRms);
    if (!r.ok) break;
    found.push(r.text);
    from = r.end;
  }
  return found;
}
