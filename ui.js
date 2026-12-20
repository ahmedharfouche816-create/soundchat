// ui.js - page furniture: bubbles, system notes, the progress bar, warnings.
const $ = (id) => document.getElementById(id);
const log = $('log'), warn = $('warn');
const progWrap = $('progWrap'), progFill = $('progFill'), progPct = $('progPct'), progLabel = $('progLabel');

export const time = () => new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });

export function showWarn(msg) { warn.textContent = msg; warn.classList.remove('hidden'); }
export function clearWarn() { warn.classList.add('hidden'); }

export function bubble(kind, txt) {
  const el = document.createElement('div');
  el.className = 'bubble ' + kind;
  el.textContent = txt;
  const tag = document.createElement('span');
  tag.className = 'tag';
  el.appendChild(tag);
  const empty = $('empty');
  if (empty) empty.classList.add('hidden');
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
  return { el, tag };
}

export function note(msg) {
  const el = document.createElement('div');
  el.className = 'hint';
  el.textContent = msg;
  log.appendChild(el);
  log.scrollTop = log.scrollHeight;
}

export function showProgress(label, pct) {
  progWrap.classList.remove('hidden');
  progLabel.textContent = label;
  progFill.style.width = (pct * 100).toFixed(0) + '%';
  progPct.textContent = Math.round(pct * 100) + '%';
}

export function hideProgress() { progWrap.classList.add('hidden'); }
