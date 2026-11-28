// Raw JSON view. Story documents render the indexed plaintext (read-only —
// edits go through the tree so the index table stays consistent); settings
// documents offer a byte-length-balanced raw edit.

import { esc } from '../ui.js';

export function createRaw(session, actions) {
  let editing = false;

  function render(view) {
    const text = session.kind === 'settings'
      ? session.doc.text
      : (() => {
          // Story/jsav sessions: show the JSON region only, not the binary framing.
          const doc = session.doc;
          const bytes = (session.plain ?? session.bytes).subarray(doc.start, doc.end);
          return new TextDecoder().decode(bytes);
        })();

    view.innerHTML = `
    <section class="card"><div class="rawwrap">
      <div class="rawbar">
        <button class="btn sm" id="btnRawCopy"><svg class="ic sm"><use href="#i-copy"/></svg>Copy</button>
        ${session.kind === 'settings' ? `
          <button class="btn sm" id="btnRawEdit"><svg class="ic sm"><use href="#i-code"/></svg>Edit raw</button>
          <span style="flex:1"></span>
          <button class="btn sm primary" id="btnRawApply" hidden>Apply JSON</button>
          <button class="btn sm" id="btnRawCancel" hidden>Cancel</button>` : ''}
      </div>
      <pre class="raw" id="rawView"></pre>
      <textarea class="raw" id="rawEditArea" hidden spellcheck="false"></textarea>
      <div class="rawerr" id="rawErr" hidden></div>
      ${session.kind !== 'settings' ? '<p class="hint" style="margin-top:9px">The story body is an indexed document — edit values in the tree so the index table is fixed up for you.</p>' : ''}
    </div></section>`;

    view.querySelector('#rawView').textContent = text;
    view.querySelector('#btnRawCopy').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(text);
        actions.toast('Copied to clipboard.', 'success');
      } catch {
        actions.toast('Clipboard unavailable here — use Edit raw → select all.', 'warn');
      }
    });

    if (session.kind === 'settings') {
      const pre = view.querySelector('#rawView');
      const area = view.querySelector('#rawEditArea');
      const editBtn = view.querySelector('#btnRawEdit');
      const applyBtn = view.querySelector('#btnRawApply');
      const cancelBtn = view.querySelector('#btnRawCancel');
      const err = view.querySelector('#rawErr');
      if (editing) {
        pre.hidden = true;
        area.hidden = false;
        area.value = text;
        applyBtn.hidden = false;
        cancelBtn.hidden = false;
        editBtn.hidden = true;
      }
      editBtn.addEventListener('click', () => { editing = true; render(view); });
      cancelBtn.addEventListener('click', () => { editing = false; render(view); });
      applyBtn.addEventListener('click', () => {
        err.hidden = true;
        try {
          actions.applyRawJson(area.value);
          editing = false;
          render(view);
          actions.toast('Raw JSON applied — length preserved.', 'success');
        } catch (e) {
          err.textContent = e.message;
          err.hidden = false;
        }
      });
    }
  }

  return { render };
}
