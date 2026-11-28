// Small UI helpers: toasts, modal, status bar, dom utilities.

export const $ = s => document.querySelector(s);
export const $$ = s => Array.from(document.querySelectorAll(s));

export function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function fmtBytes(n) {
  return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB';
}

export function hex8(n) {
  return '0x' + (n >>> 0).toString(16).padStart(8, '0');
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// ---------------------------------------------------------------- toasts

export function toast(msg, type = 'info', action = null) {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  const icon = type === 'success' ? 'i-check' : type === 'warn' ? 'i-alert' : type === 'danger' ? 'i-alert' : 'i-info';
  el.innerHTML = `<svg class="ic"><use href="#${icon}"/></svg><span>${esc(msg)}</span>`
    + (action ? `<button class="tact">${esc(action.label)}</button>` : '')
    + `<i class="prog" style="animation-duration:${action ? 8000 : 3600}ms"></i>`;
  $('#toasts').appendChild(el);
  const kill = () => { el.classList.add('out'); setTimeout(() => el.remove(), 260); };
  const timer = setTimeout(kill, action ? 8000 : 3600);
  if (action) el.querySelector('.tact').addEventListener('click', () => { clearTimeout(timer); action.fn(); kill(); });
  el.addEventListener('click', e => { if (!e.target.closest('.tact')) { clearTimeout(timer); kill(); } });
}

// ---------------------------------------------------------------- modal

let modalPrevFocus = null;
export function openModal(html, wide = false) {
  modalPrevFocus = document.activeElement;
  const box = $('#modalBox');
  box.className = 'mbox' + (wide ? ' wide' : '');
  box.innerHTML = html;
  $('#modalScrim').classList.add('open');
  const f = box.querySelector('input,select,textarea,button');
  if (f) setTimeout(() => f.focus(), 60);
}
export function closeModal() {
  $('#modalScrim').classList.remove('open');
  if (modalPrevFocus?.focus) modalPrevFocus.focus();
}

// ------------------------------------------------------------ status bar

export function updateStatus({ mode, format, region, nodes, changes, saved }) {
  if (mode !== undefined) set('#stMode', mode);
  if (format !== undefined) set('#stFormat', format);
  if (region !== undefined) set('#stRegion', region);
  if (nodes !== undefined) set('#stNodes', nodes);
  if (changes !== undefined) set('#stChanges', changes);
  if (saved !== undefined) set('#stSaved', saved);
}

function set(selector, value) {
  const el = document.querySelector(selector);
  if (el) el.textContent = value;
}

// The redesigned header carries no file chip; the slot strip and action bar
// show the file identity instead. Kept as a safe no-op-capable hook.
export function setFileChip(name, meta, loaded) {
  const chip = document.querySelector('#fileChip');
  if (!chip) return;
  chip.classList.toggle('binary', !!loaded);
  const el = document.querySelector('#fcName');
  const metaEl = document.querySelector('#fcMeta');
  if (el) el.textContent = name || '—';
  if (metaEl) metaEl.textContent = meta || 'no file loaded';
}
