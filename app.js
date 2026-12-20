// app.js - the page: send a message as a burst, hear bursts with the mic open.
import { encode, decode, probe, MAX_BYTES, burstSeconds } from './codec.js';
import { Mic } from './mic.js';
import { time, showWarn, clearWarn, bubble, note, showProgress, hideProgress } from './ui.js';

const $ = (id) => document.getElementById(id);
const input = $('text'), form = $('form'), sendBtn = $('send');
const micChip = $('micChip'), recvChip = $('recvChip');
const bytesEl = $('bytes'), etaEl = $('eta');
const micBtn = $('micBtn'), stopBtn = $('stopBtn');

let ctx = null, mic = null, busy = false, scanFrom = 0, lastProbe = 0, wakeLock = null;
const sent = [];

function getCtx() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
  return ctx;
}

function updateCount() {
  const n = new TextEncoder().encode(input.value).length;
  bytesEl.textContent = n + ' من ' + MAX_BYTES + ' بايت';
  bytesEl.style.color = n > MAX_BYTES ? '#ff9b8a' : '';
  etaEl.textContent = n ? 'حوالي ' + burstSeconds(n).toFixed(1) + ' ث بالصوت' : '';
  sendBtn.disabled = busy || n === 0 || n > MAX_BYTES;
}

async function doSend(e) {
  if (e) e.preventDefault();
  const txt = input.value.trim();
  if (!txt || busy) return;
  const c = getCtx();
  if (c.state === 'suspended') { try { await c.resume(); } catch (err) {} }
  let samples;
  try { samples = encode(txt, c.sampleRate); }
  catch (err) { showWarn('الرسالة أطول من اللي الصوت يشيله. قصّرها شوية.'); return; }
  const buf = c.createBuffer(1, samples.length, c.sampleRate);
  buf.copyToChannel(samples, 0);
  const src = c.createBufferSource();
  src.buffer = buf;
  src.connect(c.destination);
  const t0 = c.currentTime + 0.06;
  src.start(t0);
  const dur = samples.length / c.sampleRate;
  const b = bubble('me', txt);
  b.tag.textContent = 'بتبعت… ' + dur.toFixed(1) + ' ث';
  const rec = { text: txt, at: Date.now(), tag: b.tag, el: b.el, heard: false };
  sent.push(rec);
  busy = true;
  input.value = '';
  updateCount();
  showProgress('ببعت بالصوت', 0);
  const tick = () => {
    const p = Math.max(0, Math.min(1, (c.currentTime - t0) / dur));
    showProgress('ببعت بالصوت', p);
    if (p < 1) requestAnimationFrame(tick);
    else {
      hideProgress();
      b.tag.textContent = 'اتبعتت ' + time();
      busy = false;
      updateCount();
    }
  };
  requestAnimationFrame(tick);
}

function handleIncoming(txt) {
  const now = Date.now();
  for (let i = sent.length - 1; i >= 0; i--) {
    const s = sent[i];
    if (!s.heard && s.text === txt && now - s.at < 40000) {
      s.heard = true;
      s.el.classList.add('heard');
      s.tag.textContent = '✓ الموبايل سمع الرسالة بالصوت ' + time();
      return;
    }
  }
  const b = bubble('them', txt);
  b.tag.textContent = 'وصلت بالصوت ' + time();
}

function tickRecv() {
  if (!mic || !mic.running) return;
  const ring = mic.ring, rate = ring.rate;
  if (scanFrom < ring.start) scanFrom = ring.start;
  if (ring.end - scanFrom < rate * 0.25) return;
  const data = ring.copy(scanFrom, ring.end);
  const p = probe(data, rate, 0);
  if (!p.found) {
    if (Date.now() - lastProbe > 1500) hideProgress();
    return;
  }
  // A burst is still arriving: show honest progress and do not judge it yet.
  if (p.need === 0 || p.have < p.need) {
    showProgress('بستقبل رسالة', p.need ? Math.min(0.97, p.have / p.need) : 0.02);
    lastProbe = Date.now();
    return;
  }
  const r = decode(data, rate, 0);
  if (r.ok) {
    scanFrom += r.end;
    hideProgress();
    handleIncoming(r.text);
  } else {
    scanFrom += p.start + p.need * Math.round(0.03 * rate);
    hideProgress();
    note('رسالة وصلت ناقصة أو مخربطة، اترفضت وماعرضتهاش. جرب تبعتها تاني.');
  }
}

async function startMic() {
  clearWarn();
  if (!window.isSecureContext) {
    showWarn('المتصفح بيسمح بالمايك على https بس. افتح الصفحة على الرابط الآمن مش على ملف محلي.');
    return;
  }
  const c = getCtx();
  if (c.state === 'suspended') { try { await c.resume(); } catch (err) {} }
  try {
    if (!mic) mic = new Mic(c, 15);
    await mic.start();
  } catch (err) {
    const name = (err && err.name) || 'خطأ';
    let m = 'المتصفح رفض المايك. ';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      m += 'دوس على علامة القفل جنب العنوان، اسمح بالمايك للموقع، وبعدين جرب تاني.';
    } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      m += 'مفيش مايك متاح في الجهاز ده.';
    } else if (name === 'NotReadableError') {
      m += 'المايك مشغول بتطبيق تاني. اقفل التطبيق اللي بيسجّل وجرب تاني.';
    } else {
      m += '(' + name + ')';
    }
    showWarn(m);
    return;
  }
  micChip.textContent = 'المايك: شغال';
  micChip.classList.add('on');
  recvChip.textContent = 'الاستقبال: مستني نغمات';
  recvChip.classList.add('on');
  micBtn.classList.add('hidden');
  stopBtn.classList.remove('hidden');
  scanFrom = mic.ring.end;
  if ('wakeLock' in navigator) { try { wakeLock = await navigator.wakeLock.request('screen'); } catch (err) {} }
}

function stopMic() {
  if (mic) mic.stop();
  micChip.textContent = 'المايك: مقفول';
  micChip.classList.remove('on');
  recvChip.textContent = 'الاستقبال: واقف';
  recvChip.classList.remove('on');
  micBtn.classList.remove('hidden');
  stopBtn.classList.add('hidden');
  hideProgress();
  if (wakeLock) { try { wakeLock.release(); } catch (err) {} wakeLock = null; }
}

form.addEventListener('submit', doSend);
input.addEventListener('input', updateCount);
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doSend(); }
});
micBtn.addEventListener('click', startMic);
stopBtn.addEventListener('click', stopMic);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && mic && mic.running) note('الصفحة راحت في الخلفية. سيبها مفتوحة قدامك عشان تفضل تسمع.');
});
setInterval(tickRecv, 250);
updateCount();

// Small hook so the page can be poked from the console or a test: no other use.
window.__soundchat = { ring: () => (mic ? mic.ring : null), scan: () => scanFrom, encode, decode };
