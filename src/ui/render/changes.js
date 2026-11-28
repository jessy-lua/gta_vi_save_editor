// Changes list: every pending edit with a one-click revert, plus the report.

import { esc } from '../ui.js';

export function createChanges(session, actions) {
  function shortPath(path) {
    if (!path) return '';
    return path.map(k => String(k).replace('$0x', '0x')).join(' / ');
  }

  function render(view) {
    const changes = session.changes();
    const rows = changes.map(c => {
      const where = c.label ? esc(c.label) : esc(shortPath(c.path));
      const kind = c.label ? 'EDIT' : 'EDIT';
      return `
      <div class="chg-item" data-id="${esc(c.id)}">
        <span class="ck ${kind.toLowerCase()}">${kind}</span>
        <span class="chg-path">${where}</span>
        <span class="chg-vals"><span class="old">${esc(String(c.before))}</span>
        <span class="arr">→</span><span class="new">${esc(String(c.after))}</span></span>
        <button class="btn sm" data-act="revert" data-id="${esc(c.id)}">Revert</button>
      </div>`;
    }).join('');
    view.innerHTML = `
    <section class="card">
      <div class="chg-head"><span class="n">${changes.length} EDIT${changes.length === 1 ? '' : 'S'}</span>
        <span style="flex:1"></span>
        <button class="btn sm" id="btnReport"><svg class="ic sm"><use href="#i-file"/></svg>Export report</button>
        <button class="btn sm danger" id="btnRevertAll"><svg class="ic sm"><use href="#i-reset"/></svg>Revert all</button>
      </div>
      <div id="chgList">${rows}</div>
      ${changes.length ? '' : `<div class="empty">
        <div class="big">CLEAN SLATE</div>
        <p>Flip a boolean, tweak a number — every edit lands here with a one-click revert.</p>
      </div>`}
    </section>`;

    view.querySelectorAll('button[data-act="revert"]').forEach(btn => {
      btn.addEventListener('click', () => actions.revert(btn.dataset.id));
    });
    const revertAll = view.querySelector('#btnRevertAll');
    if (revertAll) revertAll.addEventListener('click', () => actions.revertAll());
    const report = view.querySelector('#btnReport');
    if (report) report.addEventListener('click', () => actions.exportReport());
  }

  return { render };
}

export function reportText(session) {
  const meta = session.meta;
  const lines = [
    'ViceForge edit report',
    'File: ' + session.name,
    'Slot: ' + meta.slot,
    'Title: ' + meta.title,
    'Saved: ' + (meta.savedUnixSeconds !== '0' ? new Date(Number(meta.savedUnixSeconds) * 1000).toISOString() : '—'),
    'Edits: ' + session.changes().length,
    ''
  ];
  for (const c of session.changes()) {
    const where = c.label ?? (c.path ? c.path.map(k => String(k).replace('$0x', '0x')).join(' / ') : c.id);
    lines.push(`${where}: ${c.before} -> ${c.after}`);
  }
  return lines.join('\n');
}
