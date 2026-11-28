// Left rail: the section nav (save-garage style, with edit-count badges)
// plus the hash lab (joaat) and dictionary lookup.

import { esc } from '../ui.js';
import { hashHex, hashKey } from '../../core/joaat.js';
import { displayName, normalizeId } from '../../core/names.js';

export function renderSections(el, sections, active, perSectionCounts, actions) {
  const list = el.querySelector('#sectionList');
  list.innerHTML = sections.map((s, i) => {
    const count = perSectionCounts[s.id];
    return `<button class="sec-item ${s.id === active ? 'on' : ''}" data-section="${esc(s.id)}">
      <span class="hue" style="background:${HUES[i % HUES.length]};color:${HUES[i % HUES.length]}"></span>
      <span class="inf"><span class="nm">${esc(s.label)}</span></span>
      ${count ? `<span class="ct">${count}</span>` : ''}
    </button>`;
  }).join('');
  for (const btn of list.querySelectorAll('[data-section]')) {
    btn.addEventListener('click', () => actions.showSection(btn.dataset.section));
  }
}

const HUES = ['#ff2e88', '#22e4ff', '#ffb020', '#3dff9a', '#5b8cff', '#2ff0c3', '#a06bff', '#ff6a3d'];

// add the "on" style for sec-item (design had hover only)
document.head.insertAdjacentHTML('beforeend',
  `<style>.sec-item.on{background:rgba(255,46,136,.14);border-color:rgba(255,46,136,.4);transform:translateX(3px)}
  .sec-item.on .nm{color:#fff}</style>`);

// ---------------------------------------------------------------- hash lab

export function initHashLab(actions) {
  const input = document.querySelector('#hashInput');
  const out = document.querySelector('#hashOut');
  const crackBtn = document.querySelector('#btnCrack');
  const results = document.querySelector('#crackResults');

  const update = () => {
    const text = input.value.trim();
    if (!text) { out.textContent = '0x00000000'; return; }
    out.textContent = hashHex(text);
  };
  input.addEventListener('input', update);

  document.querySelector('#btnCopyHash').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(hashKey(input.value.trim() || ''));
      actions.toast('Hash key copied.', 'success');
    } catch {
      actions.toast('Clipboard unavailable here.', 'warn');
    }
  });

  crackBtn.addEventListener('click', () => {
    // Look up hashes appearing in the current document (or the typed ones).
    const hashes = actions.collectHashes?.() ?? [];
    const rows = hashes.slice(0, 200).map(h => {
      const hit = displayName(h);
      return `<div class="crack-item" data-hash="${esc(h)}"><span>${esc('0x' + h)}</span><b>${hit ? esc(hit.name) : '—'}</b></div>`;
    }).join('');
    results.innerHTML = rows || '<p class="hint">Load a save first — the lab lists its keys and looks them up.</p>';
    for (const row of results.querySelectorAll('[data-hash]')) {
      row.addEventListener('click', () => {
        input.value = row.dataset.hash;
        update();
      });
    }
  });

  // live single-key lookup while typing a raw hash
  input.addEventListener('input', () => {
    const id = normalizeId(input.value);
    if (id) {
      const hit = displayName(id);
      if (hit) {
        results.innerHTML = `<div class="crack-item"><span>${esc('0x' + id)}</span><b>${esc(hit.name)}</b></div>`;
        return;
      }
    }
  });
}
