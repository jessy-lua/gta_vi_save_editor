// Hex map: paged byte view of the data block with region coloring.

import { hex } from '../../core/bytes.js';
import { esc, fmtBytes } from '../ui.js';

const ROWS_PER_PAGE = 32; // 16 bytes per row → 512 bytes per page

export function createHex(session) {
  let page = 0;

  function regionClass(offset) {
    if (offset < 0x170) {
      if (offset >= 0x28 && offset < 0x128) return 'name';
      return 'head';
    }
    return 'payload';
  }

  function render(view) {
    const bytes = session.bytes;
    const totalPages = Math.max(1, Math.ceil(bytes.length / (ROWS_PER_PAGE * 16)));
    page = Math.min(page, totalPages - 1);
    const from = page * ROWS_PER_PAGE * 16;
    const to = Math.min(bytes.length, from + ROWS_PER_PAGE * 16);

    let rowsHtml = '';
    for (let at = from; at < to; at += 16) {
      const chunk = bytes.subarray(at, Math.min(at + 16, to));
      let cells = '';
      for (let i = 0; i < 16; i++) {
        const offset = at + i;
        if (i < chunk.length) {
          cells += `<span class="hb ${regionClass(offset)}">${chunk[i].toString(16).padStart(2, '0')}</span>`;
        } else {
          cells += '<span class="hb">  </span>';
        }
      }
      let ascii = '';
      for (const b of chunk) ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '·';
      rowsHtml += `<div class="hrow"><span class="hoff">${at.toString(16).padStart(8, '0')}</span>
        <span class="hbytes">${cells}</span><span class="hascii">${esc(ascii)}</span></div>`;
    }

    view.innerHTML = `
    <section class="card"><div class="hexwrap">
      <div class="hexbar">
        <span class="hleg"><i style="background:#c9a8ff"></i>header</span>
        <span class="hleg"><i style="background:var(--mag)"></i>name</span>
        <span class="hleg"><i style="background:var(--cyan)"></i>payload</span>
        <span id="hexTotal">${fmtBytes(bytes.length)} · ${bytes.length.toLocaleString()} bytes</span>
      </div>
      <div class="hexview">${rowsHtml}</div>
      <div class="hexnav">
        <button class="btn sm" id="hexPrev" ${page === 0 ? 'disabled' : ''}>‹ Prev</button>
        <button class="btn sm" id="hexNext" ${page >= totalPages - 1 ? 'disabled' : ''}>Next ›</button>
        <span id="hexPageInfo">page ${page + 1} / ${totalPages}</span>
        <span style="flex:1"></span>
        <input class="inp" id="hexJump" placeholder="jump 0x…" spellcheck="false">
      </div>
    </div></section>`;

    view.querySelector('#hexPrev').addEventListener('click', () => { page--; render(view); });
    view.querySelector('#hexNext').addEventListener('click', () => { page++; render(view); });
    const jump = view.querySelector('#hexJump');
    jump.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      const target = parseInt(jump.value.replace(/^0x/i, ''), 16);
      if (Number.isSafeInteger(target) && target >= 0 && target < bytes.length) {
        page = Math.floor(target / (ROWS_PER_PAGE * 16));
        render(view);
        view.querySelector('.hexview').scrollTop = 0;
      } else {
        jump.value = '';
      }
    });
  }

  return { render };
}

// byte-level debug aid, re-exported for the inspector
export { hex };
