// The save-garage-style content sections: Money, World clock, Ammo stacks
// and Save data. Rows are label/description on the left, value + actions on
// the right; modified values get the amber border and the "was X" note.

import { esc } from '../ui.js';

export const FIELD_INFO = {
  checking: { label: 'Bank account (checking)', desc: "The bank's own money boxes at this point in the story. Shops can spend all of it." },
  savings: { label: 'Family Savings', desc: 'The family account; the game adds a box for each savings goal.' },
  stash: { label: 'Bed stash', desc: "What's stored at the safehouse bed stash. Up to the save's own mapped cap." },
  cash: { label: 'Wallet cash', desc: "Carried cash. Updates its corroborated statistics when saved; mirrors stay consistent." },
  clockHour: { label: 'Hour', desc: null },
  clockMinute: { label: 'Minute', desc: null },
  clockSecond: { label: 'Second', desc: null },
  checkpointHour: { label: 'Hour', desc: 'The time-of-day the checkpoint stores. The effect depends on when a mission uses it.' },
  checkpointMinute: { label: 'Minute', desc: null }
};

const GROUP_TITLES = {
  money: { title: 'Money', icon: 'i-cash', desc: 'Balances update their corroborated statistics and mirrors together when saved. Limits come from the save itself — the editor refuses to guess.' },
  world: { title: 'World', icon: 'i-clock', desc: 'World clock and checkpoint time. Both saved clock records change together.' },
  ammo: { title: 'Ammo', icon: 'i-crosshair', desc: 'Loose registered stacks. The maxima are observed quantities, not engine caps; the editor only lists stacks it can identify uniquely.' }
};

/** Build the list of section descriptors for the current session. */
export function sessionSections(session) {
  if (!session) {
    return [{ id: 'welcome', label: 'Welcome', icon: 'i-info' }];
  }
  const sections = [];
  if (session.kind === 'story') {
    const fields = session.fields();
    const moneyState = session.mapping?.money ?? {};
    if (Object.values(moneyState).some(m => m && m.value !== null) || fields.stash || fields.cash) {
      sections.push({ id: 'money', label: 'Money', icon: 'i-cash' });
    }
    if (fields.clockHour || fields.checkpointHour) sections.push({ id: 'world', label: 'World', icon: 'i-clock' });
    if (Object.keys(fields).some(k => k.startsWith('item.'))) sections.push({ id: 'ammo', label: 'Ammo', icon: 'i-crosshair' });
    sections.push({ id: 'savedata', label: 'Save data', icon: 'i-file' });
  } else if (session.kind === 'settings') {
    sections.push({ id: 'settings', label: 'Settings', icon: 'i-sliders' });
    sections.push({ id: 'savedata', label: 'Save data', icon: 'i-file' });
  } else {
    sections.push({ id: 'savedata', label: 'Save data', icon: 'i-file' });
  }
  sections.push({ id: 'tree', label: 'All data', icon: 'i-list' });
  sections.push({ id: 'hex', label: 'Hex map', icon: 'i-hex' });
  sections.push({ id: 'changes', label: 'Changes', icon: 'i-save' });
  sections.push({ id: 'raw', label: 'Raw JSON', icon: 'i-code' });
  return sections;
}

// ------------------------------------------------------------------ money

export function renderSection(el, session, sectionId, actions) {
  const view = el.querySelector('#sectionView');
  if (!session) { renderWelcome(view, actions); return; }
  switch (sectionId) {
    case 'money': return renderFieldSection(view, session, 'money', actions);
    case 'world': return renderFieldSection(view, session, 'world', actions);
    case 'ammo': return renderFieldSection(view, session, 'ammo', actions);
    case 'savedata': return renderSaveData(view, session, actions);
    case 'settings': return renderSettingsIntro(view, session, actions);
    case 'tree': return actions.renderTree(view);
    case 'hex': return actions.renderHex(view);
    case 'changes': return actions.renderChanges(view);
    case 'raw': return actions.renderRaw(view);
    default: return renderWelcome(view, actions);
  }
}

function renderWelcome(view, actions) {
  view.innerHTML = `
  <section class="card"><div class="empty" style="padding:70px 20px">
    <svg width="72" height="72" viewBox="0 0 40 40" style="opacity:.85">
      <circle cx="20" cy="20" r="16" fill="url(#sg)"/>
      <rect x="2" y="22" width="36" height="2.4" fill="#1a1033"/>
      <rect x="2" y="27" width="36" height="3.2" fill="#1a1033"/>
      <rect x="2" y="33" width="36" height="4.4" fill="#1a1033"/>
    </svg>
    <div class="big">NO FILE LOADED</div>
    <p>Open a story slot file, a .viss archive or a raw .asav to start editing.<br>
    Money, clocks and ammo come from the save's own corroborated mapping — nothing is guessed.</p>
    <button class="btn primary" id="btnEmptyOpen" style="margin-top:16px">
      <svg class="ic sm"><use href="#i-upload"/></svg>Open save file</button>
  </div></section>`;
  view.querySelector('#btnEmptyOpen').addEventListener('click', () => actions.openFile());
}

function sectionHead(group, session, count) {
  return `
  <div class="sec-head">
    <h2>${group.title}</h2>
    ${count ? `<span class="badge b-flt" style="font-size:12px">${count} edit${count === 1 ? '' : 's'}</span>` : ''}
    <span class="tested"><i></i>Local · offline</span>
  </div>
  <p class="sec-desc">${group.desc}</p>`;
}

function renderFieldSection(view, session, group, actions) {
  const fields = session.fields();
  let ids;
  if (group === 'money') {
    const money = session.mapping?.money ?? {};
    ids = ['stash', 'cash', 'checking', 'savings'].filter(f => money[f] && money[f].value !== null);
  }
  else if (group === 'world') ids = ['clockHour', 'clockMinute', 'clockSecond', 'checkpointHour', 'checkpointMinute'].filter(f => fields[f]);
  else ids = Object.keys(fields).filter(k => k.startsWith('item.'));

  const changed = ids.filter(f => fields[f]?.edited).length;
  const rows = ids.map(id => moneyRow(id, fields[id], session, actions)).join('');
  view.innerHTML = `
  <section class="card">
    <div class="card-b">
      ${sectionHead(GROUP_TITLES[group], session, changed)}
      <div class="sec-rule"></div>
      ${rows || '<p class="hint" style="padding:20px 4px">No corroborated fields of this kind in this save.</p>'}
    </div>
  </section>`;
  wireFieldRows(view, session, actions);
}

function moneyRow(id, def, session, actions) {
  const info = FIELD_INFO[id] ?? { label: id, desc: null };
  const label = info.label || id;
  const state = session.mapping?.money?.[id] ?? {};
  // Read-only storage place (zero / not stored / mapping not corroborated).
  if (state.editable === false || !def) {
    const shown = state.value === null ? '—' : Number(state.value).toLocaleString();
    return `
    <div class="srow" data-field="${esc(id)}">
      <div>
        <div class="srow-label">${esc(label)}</div>
        ${info.desc ? `<div class="srow-desc">${esc(info.desc)}</div>` : ''}
      </div>
      <div class="srow-edit">
        <label>Stored balance</label>
        <div class="srow-line"><span class="svalue readonly" id="s-${esc(id)}">${shown}</span></div>
        <div class="swas">${esc(state.reason ?? '')}</div>
      </div>
    </div>`;
  }
  return fieldRow(id, def, actions);
}

function fieldRow(id, def, actions) {
  const info = FIELD_INFO[id] ?? { label: def.label || id, desc: null };
  const label = info.label || id;
  return `
  <div class="srow" data-field="${esc(id)}">
    <div>
      <div class="srow-label">${esc(label)}</div>
      ${info.desc ? `<div class="srow-desc">${esc(info.desc)}</div>` : ''}
    </div>
    <div class="srow-edit">
      <label>Value · 0 – ${def.max.toLocaleString()}</label>
      <div class="srow-line">
        <input class="svalue ${def.edited ? 'modified' : ''}" id="s-${esc(id)}" value="${esc(String(def.value))}"
          inputmode="numeric" spellcheck="false" data-field="${esc(id)}" aria-label="${esc(label)}">
        <button class="btn max" data-act="max" data-field="${esc(id)}">Max</button>
      </div>
      <div class="swas" id="was-${esc(id)}">${def.edited ? 'was ' + Number(def.prev).toLocaleString() : ''}</div>
      <div class="qchips">
        <button class="chip" data-act="set" data-field="${esc(id)}" data-amount="1000">+1,000</button>
        <button class="chip" data-act="set" data-field="${esc(id)}" data-amount="100">+100</button>
        ${def.edited ? '<button class="chip" data-act="revert" data-field="' + esc(id) + '">Revert</button>' : ''}
      </div>
    </div>
  </div>`;
}

function wireFieldRows(view, session, actions) {
  view.querySelectorAll('input.svalue').forEach(input => {
    const id = input.dataset.field;
    input.addEventListener('change', () => {
      const v = Number(input.value.trim());
      const fail = () => {
        input.classList.add('shake');
        setTimeout(() => input.classList.remove('shake'), 450);
        const current = session.fields()[id];
        input.value = String(current.value);
        actions.toast('Enter a whole number inside the range.', 'warn');
      };
      if (!Number.isSafeInteger(v) || v < 0) return fail();
      try {
        actions.editField(id, v);
      } catch (e) {
        input.value = String(session.fields()[id].value);
        actions.toast(e.message, 'warn');
      }
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') input.blur();
      if (e.key === 'Escape') input.blur();
    });
    input.addEventListener('focus', () => input.select());
  });
  view.querySelectorAll('button[data-act]').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.field;
      const def = session.fields()[id];
      if (btn.dataset.act === 'max') {
        actions.editField(id, def.max);
      } else if (btn.dataset.act === 'set') {
        actions.editField(id, Math.min(def.max, def.value + Number(btn.dataset.amount)));
      } else if (btn.dataset.act === 'revert') {
        actions.revert(id);
      }
    });
  });
}

// --------------------------------------------------------------- save data

function renderSaveData(view, session, actions) {
  const meta = session.displayMeta?.() ?? session.meta;
  const canEditMeta = session.kind === 'story';
  const saved = meta.savedUnixSeconds !== '0'
    ? new Date(Number(meta.savedUnixSeconds) * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
    : '—';
  const slots = meta.slot === 'SARC0015'
    ? ['SARC0015'] // the autosave class never moves to a manual slot id
    : [...Array(15).keys()].map(i => 'SARC00' + String(i).padStart(2, '0'));
  view.innerHTML = `
  <section class="card"><div class="card-b">
    <div class="sec-head"><h2>Save data</h2><span class="tested"><i></i>Local · offline</span></div>
    <p class="sec-desc">Container facts straight from the file. ${canEditMeta ? 'The title, slot id and timestamp rewrite the story header on save.' : 'These fields are read-only for this format.'}</p>
    <div class="sec-rule"></div>
    ${canEditMeta ? `
    <div class="srow">
      <div><div class="srow-label">Title</div><div class="srow-desc">The name the game menu shows. 1–127 characters.</div></div>
      <div class="srow-edit"><label>UTF-16 title</label>
        <div class="srow-line"><input class="svalue str" id="sd-title" style="color:#9db8ff;text-align:left;max-width:420px"
          value="${esc(meta.title)}" spellcheck="false" maxlength="127"></div></div>
    </div>
    <div class="srow">
      <div><div class="srow-label">Slot id</div><div class="srow-desc">SARC0015 is the autosave class; manual saves move between SARC0000–SARC0014. Autosave and manual classes cannot be interchanged.</div></div>
      <div class="srow-edit"><label>Container id</label>
        <div class="srow-line"><select class="inp" id="sd-slot" style="font-family:var(--mono)">
          ${slots.map(s => `<option ${s === meta.slot ? 'selected' : ''}>${s}</option>`).join('')}
        </select></div></div>
    </div>
    <div class="srow">
      <div><div class="srow-label">Saved at</div><div class="srow-desc">Unix seconds through year 9999.</div></div>
      <div class="srow-edit"><label>Unix timestamp</label>
        <div class="srow-line"><input class="svalue" id="sd-savedat" style="max-width:230px"
          value="${esc(meta.savedUnixSeconds)}" spellcheck="false"></div></div>
    </div>` : ''}
    <dl class="meta-grid" style="margin:14px 6px 6px">
      <dt>Slot</dt><dd>${esc(meta.slot)}</dd>
      <dt>Title</dt><dd>${esc(meta.title)}</dd>
      <dt>Saved</dt><dd>${esc(saved)}</dd>
      <dt>Completion</dt><dd>${meta.completionPercent != null ? meta.completionPercent.toFixed(2) + ' %' : '—'}</dd>
      <dt>Data block</dt><dd>${meta.bytes.toLocaleString()} bytes</dd>
      ${session.kind === 'player' ? '<dt>Payload</dt><dd>binary property table (read-only)</dd>' : ''}
    </dl>
  </div></section>`;

  if (canEditMeta) {
    const title = view.querySelector('#sd-title');
    title.addEventListener('change', () => actions.editMeta('title', title.value));
    const slot = view.querySelector('#sd-slot');
    slot.addEventListener('change', () => actions.editMeta('slot', slot.value));
    const savedAt = view.querySelector('#sd-savedat');
    savedAt.addEventListener('change', () => actions.editMeta('savedAt', savedAt.value.trim()));
  }
}

function renderSettingsIntro(view, session, actions) {
  void actions;
  view.innerHTML = `
  <section class="card"><div class="card-b">
    <div class="sec-head"><h2>Settings</h2><span class="tested"><i></i>Local · offline</span></div>
    <p class="sec-desc">A hash-keyed JSON profile. Every key is the Jenkins hash of the original field name —
    the dictionary marks recovered names as verified or likely. Open <b>All data</b> for the tree editor;
    every edit keeps the block's byte length, so the container bookkeeping stays valid.</p>
    <div class="sec-rule"></div>
    <dl class="meta-grid" style="margin:12px 6px 6px">
      <dt>Container</dt><dd>${esc(session.meta.slot)}</dd>
      <dt>Block kind</dt><dd>2 — plain JSON payload</dd>
      <dt>Payload</dt><dd>${session.block.payload.length.toLocaleString()} bytes, exact JSON, no padding</dd>
      <dt>Keys</dt><dd>${session.doc.ids().length}</dd>
    </dl>
  </div></section>`;
}
