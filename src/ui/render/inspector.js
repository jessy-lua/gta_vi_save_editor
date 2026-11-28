// Inspector: details of the selected tree node.

import { esc, fmtBytes } from '../ui.js';

export function createInspector() {
  const body = document.querySelector('#inspBody');

  function render(node, context) {
    if (!node) {
      body.innerHTML = '<p class="hint">Select a field to inspect it.</p>';
      return;
    }
    const path = node.path ?? [];
    const crumbs = path.map((k, i) =>
      `<button data-crumb="${i}">${esc(String(k).replace('$0x', '0x'))}</button>`)
      .join('<span class="sep">/</span>');
    const name = node.label
      ? `<div class="insp-name">${node.tier === 'likely' ? '≈ ' : ''}${esc(node.label)}<span class="badge ${node.tier === 'verified' ? 'b-bool' : 'b-flt'}">${node.tier === 'verified' ? 'verified' : node.tier === 'likely' ? 'likely' : 'resolved'}</span></div>`
      : '';
    body.innerHTML = `
      <div class="crumb">${crumbs || '<span>root</span>'}</div>
      <div class="insp-key">${esc(node.key)}</div>
      ${name}
      <div class="insp-sub">${esc(node.kind)}${context?.size ? ' · ' + fmtBytes(context.size) : ''}</div>
      ${context?.edited ? `<div class="warnchip" style="background:rgba(255,176,32,.12);border-color:rgba(255,176,32,.4);color:#ffd9a0">
        <svg class="ic sm"><use href="#i-alert"/></svg><span>Modified: ${esc(context.before)} → ${esc(context.after)}</span></div>` : ''}
      ${context?.valueHtml ?? ''}
      ${context?.actions ?? ''}
    `;
    for (const btn of body.querySelectorAll('[data-crumb]')) {
      btn.addEventListener('click', () => context?.onCrumb?.(Number(btn.dataset.crumb)));
    }
    for (const btn of body.querySelectorAll('[data-insp]')) {
      btn.addEventListener('click', () => context?.onAction?.(btn.dataset.insp, btn.dataset.arg));
    }
  }

  return { render };
}
