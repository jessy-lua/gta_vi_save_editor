// App orchestration: session lifecycle, section navigation, the save
// pipeline and the action bar.

import { createSession, labelFor } from './session.js';
import { sessionSections, renderSection } from './render/sections.js';
import { createTree } from './render/tree.js';
import { createHex } from './render/hex.js';
import { createChanges, reportText } from './render/changes.js';
import { createRaw } from './render/raw.js';
import { createInspector } from './render/inspector.js';
import { renderSections, initHashLab } from './render/rail.js';
import { toast, openModal, closeModal, setFileChip, updateStatus, esc } from './ui.js';
import { openFile, saveFile, pickDirectory, writeVictoryVersion, listVersions, detectVictoryContext, platform } from '../platform/files.js';
import { sha256Hex } from '../core/bytes.js';

export function createApp({ codec }) {
  // Multiple saves can be open at once — one slot-strip tab each, with the
  // whole edit session (undo stack, pending edits, view state) kept per tab.
  const state = {
    sessions: [],
    session: null,
    section: 'welcome',
    tree: null,
    hex: null,
    changes: null,
    raw: null,
    inspector: createInspector()
  };
  let tabCounter = 0;

  const actions = {
    toast,
    openFile: () => loadFromPicker(),
    editField: (id, value) => { state.session.editField(id, value); refresh(true); },
    editNumber: (path, value) => { state.session.editNumber(path, value); refresh(true); },
    editLeaf: (path, raw) => { state.session.editLeaf(path, raw); refresh(true); },
    editMeta: (id, value) => { state.session.editMeta(id, value); refresh(true); },
    applyRawJson: text => { state.session.applyRawJson(text); refresh(true); },
    revert: id => { state.session.revert(id); refresh(true); },
    revertAll: () => { state.session.revertAll(); refresh(true); },
    undo: () => { if (state.session?.undo()) refresh(true); },
    redo: () => { if (state.session?.redo()) refresh(true); },
    showSection: id => showSection(id),
    inspect: node => inspectNode(node),
    exportReport: () => exportReport(),
    collectHashes: () => collectHashes(),
    renderTree: view => { state.tree.renderInto(view); },
    renderHex: view => { state.hex.render(view); },
    renderChanges: view => { state.changes.render(view); },
    renderRaw: view => { state.raw.render(view); }
  };

  initHashLab(actions);
  wireChrome();

  // ------------------------------------------------------------ loading

  async function loadFromPicker() {
    const picked = await openFile();
    if (!picked) return;
    let container = null;
    if (picked.path) {
      // Electron: a blob opened from a Victory version folder carries its
      // slot with it — saves then go to a fresh vN+1 automatically. The
      // uploaded filename is kept exactly as picked.
      const context = await detectVictoryContext(picked.path);
      if (context) {
        container = {
          names: context.names,
          head: context.head,
          folder: context.slotDir,
          versionDir: context.versionDir
        };
      }
    }
    openBytes(picked.name, picked.bytes, { ...picked, container });
  }

  function openBytes(name, bytes, picked = null) {
    try {
      // Re-opening the identical file activates its existing tab.
      const fingerprint = name + ':' + sha256Hex(bytes);
      const existing = state.sessions.find(s => s.fingerprint === fingerprint);
      if (existing) {
        activate(existing);
        toast(`${existing.meta.slot} “${existing.meta.title}” is already open.`, 'info');
        return;
      }
      const session = createSession({ name, bytes, container: picked?.container ?? null, codec });
      session.picked = picked;
      session.tabId = ++tabCounter;
      session.fingerprint = fingerprint;
      state.sessions.push(session);
      activate(session);
      toast(`Loaded ${name} — ${session.meta.slot} “${session.meta.title}”`, 'success');
      void labelFor;
    } catch (e) {
      toast(e.message, 'danger');
    }
  }

  /** Lazily create this session's view objects (tree state, hex pager, …). */
  function ensureViews(session) {
    if (!session.views) {
      session.views = {
        tree: createTree(session, actions),
        hex: createHex(session),
        changes: createChanges(session, actions),
        raw: createRaw(session, actions)
      };
    }
    return session.views;
  }

  /** Make a tab active: swap the session, its views and its last section. */
  function activate(session) {
    const views = ensureViews(session);
    state.session = session;
    state.tree = views.tree;
    state.hex = views.hex;
    state.changes = views.changes;
    state.raw = views.raw;
    const sections = sessionSections(session);
    if (!sections.some(x => x.id === session.section)) session.section = sections[0].id;
    state.section = session.section;
    setFileChip(session.name, describeChip(session), true);
    updateStatus({
      mode: session.kind.toUpperCase(),
      format: session.kind === 'jsav' ? 'indexed JSAV v3' : session.kind === 'story' ? 'ASAV story slot' : session.kind === 'settings' ? 'ASAV settings profile' : 'ASAV player profile',
      region: '—',
      nodes: countNodes(session)
    });
    renderAll();
  }

  function describeChip(session) {
    const size = (session.bytes.length / 1024).toFixed(0) + ' KB';
    return `${session.meta.slot} · ${size}${session.dirty ? ' · edited' : ''}`;
  }

  function countNodes(session) {
    if (session.kind === 'story' || session.kind === 'jsav') {
      return session.doc.numbers.size + session.doc.entries.length;
    }
    if (session.kind === 'settings') return session.doc.ids().length;
    return 0;
  }

  // drag & drop
  window.addEventListener('dragover', e => { e.preventDefault(); document.querySelector('#dropZone').classList.add('on'); });
  window.addEventListener('dragleave', e => { if (e.relatedTarget === null) document.querySelector('#dropZone').classList.remove('on'); });
  window.addEventListener('drop', async e => {
    e.preventDefault();
    document.querySelector('#dropZone').classList.remove('on');
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    openBytes(file.name, new Uint8Array(await file.arrayBuffer()), { name: file.name });
  });

  // ------------------------------------------------------------ sections

  function renderAll() {
    renderSlotStrip();
    renderRail();
    renderSectionView();
    renderActionBar();
  }

  function refresh(structural) {
    if (!state.session) return;
    renderSlotStrip();
    renderRail();
    renderSectionView();
    renderActionBar();
    setFileChip(state.session.name, describeChip(state.session), true);
    if (structural) updateStatus({ nodes: countNodes(state.session) });
    updateStatus({ changes: state.session.editCount });
  }

  function renderSlotStrip() {
    const strip = document.querySelector('#slotStrip');
    const cards = state.sessions.map(s => {
      const active = s === state.session;
      return `
      <div class="slotcard ${active ? 'on' : 'inactive'}" data-tab="${s.tabId}" role="tab" aria-selected="${active}" tabindex="0">
        <button class="tabclose" data-close-tab="${s.tabId}" aria-label="Close ${esc(s.name)}"><svg class="ic sm"><use href="#i-x"/></svg></button>
        <span class="slot-kind">${esc(kindLabel(s))}</span>
        <span class="slot-title">${esc(s.displayMeta?.().title || s.name)}</span>
        <span class="slot-sub">${esc(s.meta.slot)} · ${esc(s.name)}</span>
        ${s.dirty ? '<span class="tabdirty" title="Unsaved edits"></span>' : ''}
      </div>`;
    }).join('');
    strip.innerHTML = cards + `
      <button class="slotcard add" data-add-tab aria-label="Open another save">
        <svg class="ic"><use href="#i-plus"/></svg><span class="slot-kind">Open save</span>
      </button>`;

    for (const card of strip.querySelectorAll('[data-tab]')) {
      const target = state.sessions.find(s => String(s.tabId) === card.dataset.tab);
      card.addEventListener('click', e => {
        if (e.target.closest('[data-close-tab]')) return;
        if (target && target !== state.session) activate(target);
      });
      card.addEventListener('keydown', e => {
        if ((e.key === 'Enter' || e.key === ' ') && target && target !== state.session) {
          e.preventDefault();
          activate(target);
        }
      });
    }
    const addBtn = strip.querySelector('[data-add-tab]');
    if (addBtn) addBtn.addEventListener('click', () => actions.openFile());
    for (const btn of strip.querySelectorAll('[data-close-tab]')) {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        closeSession(state.sessions.find(s => String(s.tabId) === btn.dataset.closeTab));
      });
    }
  }

  /** Close a tab. Unsaved edits ask for confirmation first. */
  function closeSession(session) {
    if (!session) return;
    const finish = () => {
      const at = state.sessions.indexOf(session);
      state.sessions.splice(at, 1);
      if (state.session === session) {
        const neighbour = state.sessions[Math.min(at, state.sessions.length - 1)] ?? null;
        if (neighbour) activate(neighbour);
        else { state.session = null; state.section = 'welcome'; renderAll(); }
      } else {
        renderSlotStrip();
      }
      toast(`Closed ${session.meta.slot} “${session.meta.title}”.`, 'info');
    };
    if (!session.dirty) return finish();
    openModal(`
      <div class="m-h"><svg class="ic"><use href="#i-alert"/></svg><h3>CLOSE TAB</h3>
        <button class="icbtn" data-close><svg class="ic"><use href="#i-x"/></svg></button></div>
      <div class="m-b"><p style="color:var(--tx2)">${session.editCount} unsaved edit${session.editCount === 1 ? '' : 's'} on
        ${esc(session.meta.slot)} “${esc(session.meta.title)}”. Closing the tab discards them.</p></div>
      <div class="m-f">
        <button class="btn" data-close>Cancel</button>
        <button class="btn danger" id="tabCloseYes">Discard and close</button>
      </div>`);
    document.querySelector('#modalBox [data-close]').addEventListener('click', closeModal);
    document.querySelector('#tabCloseYes').addEventListener('click', () => { closeModal(); finish(); });
  }

  function kindLabel(session) {
    return {
      story: session.meta.slot === 'SARC0015' ? 'Autosave' : 'Manual save',
      settings: 'Settings profile',
      player: 'Player profile',
      jsav: 'Decoded save'
    }[session.kind];
  }

  function renderRail() {
    const s = state.session;
    const sections = sessionSections(s);
    const counts = {};
    if (s) {
      const changes = s.changes();
      for (const c of changes) {
        const where = c.label ? 'money' : null;
        void where;
      }
      counts.changes = s.editCount;
      for (const sec of sections) {
        if (sec.id === 'changes') sec.count = s.editCount;
        else if (sec.id === 'money' || sec.id === 'world' || sec.id === 'ammo') {
          sec.count = s.changes().filter(c => c.label && sectionOfField(c.label) === sec.id).length;
        }
      }
    }
    renderSections(document, sections, state.section, Object.fromEntries(sections.map(x => [x.id, x.count])), actions);
  }

  function sectionOfField(label) {
    if (label === 'stash' || label === 'cash') return 'money';
    if (label.startsWith('clock') || label.startsWith('checkpoint')) return 'world';
    if (label.startsWith('item.')) return 'ammo';
    return null;
  }

  function renderSectionView() {
    renderSection(document, state.session, state.section, actions);
  }

  function showSection(id) {
    state.section = id;
    if (state.session) state.session.section = id;
    renderRail();
    renderSectionView();
  }

  // ---------------------------------------------------------- action bar

  function renderActionBar() {
    const s = state.session;
    const title = document.querySelector('#abTitle');
    const sub = document.querySelector('#abSub');
    const save = document.querySelector('#btnSave');
    const review = document.querySelector('#btnReview');
    const discard = document.querySelector('#btnDiscard');
    const ping = save.querySelector('.ping');
    if (!s) {
      title.textContent = 'Nothing loaded';
      title.classList.remove('dirty');
      sub.textContent = 'Open a story slot, a .viss archive or a raw .asav — everything stays local.';
      save.disabled = review.disabled = discard.disabled = true;
      if (ping) ping.hidden = true;
      return;
    }
    const n = s.editCount;
    title.textContent = n ? `${n} change${n === 1 ? '' : 's'} not saved yet` : 'No pending changes';
    title.classList.toggle('dirty', n > 0);
    sub.textContent = `${s.meta.slot} — saving re-encodes and re-signs the save locally.`;
    save.disabled = n === 0;
    review.disabled = n === 0;
    discard.disabled = n === 0;
    if (ping) { ping.hidden = n === 0; ping.textContent = n; }
    updateStatus({ changes: n });
  }

  // ------------------------------------------------------------ inspector

  function inspectNode(node) {
    const s = state.session;
    let context = {};
    if (node.kind === 'leaf') {
      if (s.kind === 'settings') {
        const leaf = s.leafAt(node.path);
        context = {
          edited: leaf.edited,
          before: leaf.edited ? leaf.prev : null,
          after: leaf.edited ? leaf.raw : null,
          valueHtml: `<div class="fld"><label>VALUE</label>
            <input class="inp" id="inspValue" value="${esc(leaf.raw)}" spellcheck="false"></div>
            <div class="insp-acts"><button class="btn sm primary" data-insp="apply">Apply</button>
            ${leaf.edited ? '<button class="btn sm" data-insp="revert">Revert</button>' : ''}</div>`,
          size: leaf.raw.length
        };
      } else {
        const v = rawOf(node.path);
        context = {
          valueHtml: `<dl class="meta-grid"><dt>Type</dt><dd>${esc(typeof v)}</dd><dt>Value</dt><dd>${esc(String(v))}</dd></dl>
            ${typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? '<div class="insp-acts"><span class="hint">Editable in the tree — nonnegative integers patch the encrypted body safely.</span></div>' : typeof v !== 'number' ? '<span class="hint">This value is part of the encrypted body and stays read-only.</span>' : ''}`
        };
      }
    }
    state.inspector.render(node, {
      ...context,
      onCrumb: i => { /* focus that ancestor in the tree later */ void i; },
      onAction: (act) => {
        if (act === 'apply') {
          const input = document.querySelector('#inspValue');
          try {
            actions.editLeaf(node.path, input.value.trim());
            toast('Applied.', 'success');
          } catch (e) { toast(e.message, 'warn'); }
        } else if (act === 'revert') {
          actions.revert(JSON.stringify(node.path));
        }
      }
    });
  }

  function rawOf(path) {
    let cur = state.session.kind === 'settings' ? null : state.session.doc.root;
    for (const k of path) cur = cur?.[k];
    return cur;
  }

  // ------------------------------------------------------------- saving
  //
  // Saving keeps the representation the file arrived in — no format choice:
  //   victory folder context (Electron)  → new vN+1 with 0 + 1 + manifest
  //   .viss archive                      → re-encoded .viss
  //   raw .asav                          → .asav (with a companion-header
  //                                        warning: a slot's `1` must be
  //                                        regenerated with the new block)
  //   .jsav                              → re-encoded .jsav

  async function doSave() {
    const s = state.session;
    if (!s || !s.dirty) return;
    try {
      const sealed = await s.seal();
      if (s.container?.folder) {
        await saveVictory(sealed);
        return;
      }
      await saveAsUploaded(sealed);
    } catch (e) {
      toast(e.message, 'danger');
    }
  }

  async function saveVictory(sealed) {
    const s = state.session;
    const files = s.victoryFiles(sealed.data);
    if (s.container?.folder) {
      const version = await nextVersionName(s.container.folder);
      await writeVictoryVersion(s.container.folder, { versionName: version, files: files.files ?? files });
      toast(`Saved ${s.displayMeta().slot} ${version} — new version folder, verified on write.`, 'success');
      acceptSaved(sealed);
      return;
    }
    // Web: pick the slot folder, then write vN+1 inside it.
    const dir = await pickDirectory();
    if (!dir) return;
    const version = await nextVersionHandle(dir);
    await writeVictoryVersion(dir, { versionName: version, files: files.files ?? files });
    toast(`Saved ${s.displayMeta().slot} ${version}.`, 'success');
    acceptSaved(sealed);
  }

  async function saveAsUploaded(sealed) {
    const s = state.session;
    const rep = s.sourceRepresentation;
    // Saves keep the exact filename the file was loaded with — no suffix,
    // no added extension (Victory blobs usually have none at all).
    const upload = s.uploadName || s.name;
    if (rep === 'archive') {
      await exportFile(upload, s.exportViss(sealed.data));
    } else if (rep === 'jsav') {
      await exportFile(upload, sealed.data);
    } else {
      // raw ASAV (story, settings or player). Warn when a slot's companion
      // header must be regenerated with the new block — a bare `0` alone
      // leaves the version folder inconsistent.
      if (s.kind === 'story') {
        toast('Tip: a slot loads only with its regenerated 296-byte header. '
          + 'Use the desktop app (writes vN+1 for you) or import the exported '
          + 'block as a .viss archive.', 'info');
      }
      await exportFile(upload, sealed.data);
    }
    acceptSaved(sealed);
  }

  /** After a successful save the sealed bytes become the new baseline. The
   * replacement stays at the same tab position and stays active. */
  function acceptSaved(sealed) {
    const s = state.session;
    const session = createSession({
      name: s.name,
      bytes: sealed.data,
      container: {
        names: s.names,
        head: sealed.head ?? s.head,
        folder: s.container?.folder ?? null,
        versionDir: s.container?.versionDir ?? null
      },
      codec
    });
    session.sourceRepresentation = s.sourceRepresentation;
    session.uploadName = s.uploadName;
    session.picked = s.picked;
    session.tabId = s.tabId;
    session.fingerprint = s.name + ':' + sha256Hex(sealed.data);
    session.section = s.section;
    const at = state.sessions.indexOf(s);
    if (at >= 0) state.sessions[at] = session;
    else state.sessions.push(session);
    activate(session);
  }

  async function nextVersionName(folderPath) {
    const versions = (await listVersions(folderPath)) ?? [];
    return bumpVersion(versions);
  }

  async function nextVersionHandle(dir) {
    const versions = [];
    for await (const [name] of dir.entries()) {
      if (/^v[1-9]\d*$/.test(name)) versions.push(name);
    }
    return bumpVersion(versions);
  }

  function bumpVersion(versions) {
    const max = versions.reduce((m, v) => Math.max(m, Number(v.slice(1))), 0);
    return 'v' + (max + 1);
  }

  async function exportFile(name, bytesPromise) {
    const bytes = await bytesPromise;
    const ok = await saveFile(name, bytes);
    toast(ok ? `Saved ${name}.` : 'Save cancelled.', ok ? 'success' : 'info');
  }

  function exportReport() {
    exportFile(state.session.meta.slot + '.report.txt', reportText(state.session));
  }

  function collectHashes() {
    const s = state.session;
    if (!s) return [];
    if (s.kind === 'settings') return s.doc.ids().map(k => k.replace(/^\$?0x/, ''));
    if (s.kind === 'story' || s.kind === 'jsav') {
      const out = new Set();
      (function walk(node, depth) {
        if (!node || typeof node !== 'object' || depth > 6) return;
        for (const [k, v] of Object.entries(node)) {
          const id = k.replace(/^\$?0x/, '');
          if (/^[0-9a-f]{8}$/.test(id)) out.add(id);
          walk(v, depth + 1);
        }
      })(s.doc.root, 0);
      return [...out];
    }
    return [];
  }

  // ------------------------------------------------------------- chrome

  function wireChrome() {
    document.querySelector('#btnOpen').addEventListener('click', () => loadFromPicker());
    document.querySelector('#btnSave').addEventListener('click', () => doSave());
    document.querySelector('#btnReview').addEventListener('click', () => showSection('changes'));
    document.querySelector('#btnDiscard').addEventListener('click', () => { actions.revertAll(); toast('All edits reverted.', 'info'); });
    document.querySelector('#btnUndo').addEventListener('click', () => actions.undo());
    document.querySelector('#btnRedo').addEventListener('click', () => actions.redo());
    document.querySelector('#btnIntel').addEventListener('click', () => showIntel());
    document.querySelector('#btnRail').addEventListener('click', () => document.querySelector('#rail').classList.toggle('open'));
    document.querySelector('#btnInspector').addEventListener('click', () => document.querySelector('#inspector').classList.toggle('open'));
    document.querySelector('#btnInspClose').addEventListener('click', () => document.querySelector('#inspector').classList.remove('open'));
    document.querySelector('#modalScrim').addEventListener('click', e => { if (e.target === e.currentTarget) closeModal(); });
    document.addEventListener('keydown', e => {
      if (e.target.matches('input,textarea,select')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.shiftKey ? actions.redo() : actions.undo();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); doSave(); }
      if (e.key === '/') { e.preventDefault(); document.querySelector('#treeSearch')?.focus(); }
    });
  }

  function showIntel() {
    openModal(`
      <div class="m-h"><svg class="ic"><use href="#i-info"/></svg><h3>FORMAT INTEL</h3>
        <button class="icbtn" data-close><svg class="ic"><use href="#i-x"/></svg></button></div>
      <div class="m-b intel-sec">
        <h4>VICTORY SLOT</h4>
        <p>Native container: <code>SARCnnnn~hash\\vN\\</code> with <code>manifest</code>, <code>0</code> (ASAV data) and <code>1</code> (296-byte header). Saves always write a <b>new version folder</b> — the original stays untouched.</p>
        <h4>STORY PAYLOAD</h4>
        <p>Protection (16-byte table block cipher in counter mode) → LZ4 block → indexed JSAV v3 document. A 32-byte integrity trailer signs the sealed block. All codec tables ship with the app.</p>
        <h4>.VISS ARCHIVE</h4>
        <p>Portable StorySave archive: manifest + blobs + SHA-256. Use it to move a save between machines or to keep verified backups.</p>
        <h4>SETTINGS PROFILE</h4>
        <p>Plain JSON under an ASAV header; edits keep the exact byte length by balancing whitespace, so container sizes never change.</p>
        <h4>SIGNATURES</h4>
        <p>The 296-byte Save Game Header carries two Jenkins one-at-a-time hashes (signed-char variant). Both are recomputed on every save; the game refuses saves that fail them.</p>
      </div>
      <div class="m-f"><button class="btn primary" data-close>Got it</button></div>`);
    document.querySelector('#modalBox [data-close]').addEventListener('click', closeModal);
  }

  // first paint
  renderAll();

  return { openBytes, state };
}

// page-level helpers
void esc;
