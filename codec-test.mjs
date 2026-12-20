// Round-trip test: encode -> impairments -> decode. Node only, no browser.
import { encode, decode, decodeAll, probe, burstSeconds, MAX_BYTES } from './codec.js';

const RATES = [44100, 48000];
const messages = [
  'hi', 'salam', 'السلام عليكم', 'ازيك يا صاحبي، اخبارك ايه؟',
  'hello, world! 100% sure?', 'emoji test 😀🎧🔥👨‍👩‍👧‍👦',
  'mixed: عربي + english + 123 + «quotes» + "curly"',
  'line1\nline2\ttab', 'مرحبا بالعالم! Hello 🌍', 'x'.repeat(100), 'ا'.repeat(60),
  'The quick brown fox jumps over the lazy dog. 0123456789',
  '؟!.,;:()[]{}<>@#$%^&*-_=+', 'ابعتلي الصورة بكرة الساعة ٧',
  'ا'.repeat(MAX_BYTES / 2), 'a'.repeat(MAX_BYTES),
];

let seed = 12345;
const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 * 2 - 1; };
const power = (x) => { let p = 0; for (let i = 0; i < x.length; i++) p += x[i] * x[i]; return p / x.length; };
function noise(x, snrDb) {
  const nr = Math.sqrt(power(x)) / Math.pow(10, snrDb / 20);
  const y = Float32Array.from(x);
  for (let i = 0; i < y.length; i++) y[i] += rand() * nr * 1.7;
  return y;
}
// One-pole high-pass then low-pass: roughly what a phone speaker and mic do to the band.
function bandLimit(x, rate) {
  const y = Float32Array.from(x);
  const ah = Math.exp(-2 * Math.PI * 300 / rate), al = Math.exp(-2 * Math.PI * 6000 / rate);
  let px = 0, py = 0, l = 0;
  for (let i = 0; i < y.length; i++) { const v = y[i]; py = ah * (py + v - px); px = v; y[i] = py; }
  for (let i = 0; i < y.length; i++) { l = (1 - al) * y[i] + al * l; y[i] = l; }
  return y;
}
// Linear resample: simulates the two devices' clocks not matching.
function resample(x, factor) {
  const out = new Float32Array(Math.floor(x.length / factor));
  for (let i = 0; i < out.length; i++) {
    const p = i * factor, j = Math.floor(p), f = p - j;
    out[i] = (x[j] || 0) * (1 - f) + (x[j + 1] || 0) * f;
  }
  return out;
}
function pad(x, sec, rate) {
  const out = new Float32Array(x.length + Math.round(sec * rate) + Math.round(0.2 * rate));
  out.set(x, Math.round(sec * rate));
  return out;
}

const cases = [
  ['clean', (x, r) => x],
  ['noise 20 dB', (x, r) => noise(x, 20)],
  ['noise 10 dB', (x, r) => noise(x, 10)],
  ['band-limited + 15 dB', (x, r) => noise(bandLimit(x, r), 15)],
  ['clock drift 0.3%', (x, r) => resample(x, 1.003)],
  ['clock drift 0.6%', (x, r) => resample(x, 1.006)],
];

let pass = 0, fail = 0;
const fails = [];
for (const rate of RATES) {
  for (const msg of messages) {
    for (const [name, hurt] of cases) {
      let why = '';
      try {
        const dec = decode(pad(hurt(encode(msg, rate), rate), 0.6, rate), rate);
        if (dec.ok && dec.text === msg) pass++; else { fail++; why = dec.ok ? 'text mismatch' : dec.reason; }
      } catch (e) { fail++; why = e.message; }
      if (why) fails.push([rate, name, msg.slice(0, 14), why]);
    }
  }
}

// Damage: 100 ms of a burst wiped out. It must never come out as different text.
let wiped = 0, rejected = 0, intact = 0, wrong = 0;
for (const msg of ['السلام عليكم', 'hello there', 'test 123']) {
  const rate = 48000, x = encode(msg, rate);
  for (let cut = 0.25; cut < 0.85; cut += 0.15) {
    const y = Float32Array.from(x), at = Math.round(y.length * cut);
    for (let i = 0; i < rate * 0.1 && at + i < y.length; i++) y[at + i] = 0;
    wiped++;
    const dec = decode(y, rate);
    if (!dec.ok) rejected++; else if (dec.text === msg) intact++; else wrong++;
  }
}

// Progress probe mid-burst: partial while arriving, complete when done.
const rate = 48000, full = encode('بروجرس تست 123', rate);
const half = full.subarray(0, Math.round(full.length * 0.6));
const p1 = probe(Float32Array.from(half), rate), p2 = probe(full, rate);

// Two bursts back to back in one stream, in order.
const a = encode('الاول', rate), b = encode('second', rate);
const both = new Float32Array(a.length + b.length + rate * 0.5);
both.set(a, rate * 0.2); both.set(b, rate * 0.2 + a.length);
const seq = decodeAll(both, rate);

console.log('messages x cases x rates:', messages.length * cases.length * RATES.length);
console.log('PASS', pass, 'FAIL', fail);
console.log('wiped 100ms bursts:', wiped, '| rejected', rejected, '| still decoded correctly', intact, '| WRONG TEXT', wrong);
console.log('probe mid-burst:', JSON.stringify(p1), '| after:', JSON.stringify({ have: p2.have, need: p2.need }));
console.log('two in a row:', JSON.stringify(seq), seq.length === 2 && seq[0] === 'الاول' && seq[1] === 'second' ? 'OK' : 'FAIL');
console.log('burst length: 10 bytes', burstSeconds(10).toFixed(2) + 's,', MAX_BYTES + ' bytes', burstSeconds(MAX_BYTES).toFixed(1) + 's');
if (fails.length) console.log('failures:', JSON.stringify(fails.slice(0, 10)));
