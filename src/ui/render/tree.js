// The tree editor. For story sessions it walks the indexed JSAV document's
// hash-keyed blocks; for settings sessions it walks the order-preserving
// JSON document. Rendering is lazy: children render only inside expanded
// nodes, and long object levels paginate with a "show more" row.

import { esc, hex8 } from '../ui.js';
import { displayName } from '../../core/names.js';
import { joaat } from '../../core/joaat.js';

const PAGE = 60;

export function createTree(session, actions) {
  const state = {
    expanded: new Set(),
    search: '',
    filter: 'all',
    sort: 'file',
    selected: null,
    pages: new Map() // path → page count
  };

  // ---- node model -------------------------------------------------------
  // A node: { path, key, id, kind: 'group'|'object'|'leaf', label, tier,
  //           children(fn), leaf(fn) }
  function nameOf(key) {
    const hit = displayName(key);
    return hit ? { name: hit.name, tier: hit.tier } : null;
  }

  function storyGroups() {
    const groups = [];
    for (const arrName of ['CodeSaveBlocks', 'ScriptSaveBlocks']) {
      groups.push({
        path: [arrName],
        key: arrName,
        kind: 'array',
        arrayKind: 'blocks', // top-level block lists — not generic arrays
        label: arrName,
        tier: 'verified'
      });
    }
    return groups;
  }

  function blockNode(arrName, index) {
    const arr = session.doc.root[arrName];
    const block = arr[index];
    const wrapperKey = Object.keys(block)[0];
    const innerKey = Object.keys(block[wrapperKey])[0];
    const info = nameOf(innerKey);
    const path = [arrName, index, wrapperKey, innerKey];
    return {
      path,
      key: innerKey,
      kind: 'object',
      label: info?.name,
      tier: info?.tier,
      badge: 'BLOCK',
      children: () => objectChildren(block[wrapperKey][innerKey], path)
    };
  }

  function objectChildren(obj, basePath) {
    return Object.keys(obj).map(key => {
      const child = obj[key];
      const path = [...basePath, key];
      const info = nameOf(key);
      if (child && typeof child === 'object' && !Array.isArray(child)) {
        return {
          path, key, kind: 'object', label: info?.name, tier: info?.tier,
          badge: 'STRUCT',
          children: () => objectChildren(child, path)
        };
      }
      if (Array.isArray(child)) {
        return {
          path, key, kind: 'array', label: info?.name, tier: info?.tier,
          badge: 'LIST',
          children: () => arrayChildren(child, path)
        };
      }
      return { path, key, kind: 'leaf', label: info?.name, tier: info?.tier, badge: null };
    });
  }

  function arrayChildren(arr, basePath) {
    return arr.map((child, i) => {
      const path = [...basePath, i];
      if (child && typeof child === 'object') {
        return {
          path, key: String(i), kind: 'object', label: '#' + i, tier: null,
          badge: 'ITEM',
          children: () => objectChildren(child, path)
        };
      }
      return { path, key: String(i), kind: 'leaf', label: '#' + i, tier: null, badge: null };
    });
  }

  // settings tree: the document root itself
  function settingsRoot() {
    const root = session.doc.root;
    if (!root || root.type !== 'object') return [];
    return root.children.map(c => settingsNode(c));
  }
  function settingsNode(node) {
    const info = nameOf(node.key);
    if (node.type === 'object') {
      return {
        path: node.path, key: node.key, kind: 'object',
        label: info?.name, tier: info?.tier, badge: 'STRUCT',
        children: () => node.children.map(settingsNode)
      };
    }
    return { path: node.path, key: node.key, kind: 'leaf', label: info?.name, tier: info?.tier, badge: null };
  }

  function rootNodes() {
    if (session.kind === 'settings') return settingsRoot();
    return storyGroups();
  }

  function childrenOf(node) {
    if (node.kind === 'array' && node.arrayKind === 'blocks') {
      const count = session.doc.root[node.path[0]].length;
      return Array.from({ length: count }, (_, i) => blockNode(node.path[0], i));
    }
    if (node.kind === 'array') return node.children();
    if (node.kind === 'object') return node.children();
    return [];
  }

  // ---- visibility (search + filter) --------------------------------------
  function matches(node) {
    const q = state.search.trim().toLowerCase();
    const label = (node.label || '').toLowerCase();
    const selfQ = !q || node.key.toLowerCase().includes(q) || label.includes(q);
    return selfQ;
  }

  function filterLeaf(leaf) {
    if (state.filter === 'all') return true;
    if (state.filter === 'modified') return isEdited(leaf);
    if (state.filter === 'boolean') return leafType(leaf) === 'boolean';
    if (state.filter === 'number') return leafType(leaf) === 'number';
    if (state.filter === 'object') return false;
    return true;
  }

  function leafType(node) {
    if (session.kind === 'settings') {
      const n = session.doc.node(node.path);
      return n?.type;
    }
    const v = rawValue(node.path);
    if (typeof v === 'boolean') return 'boolean';
    if (typeof v === 'number') return 'number';
    if (typeof v === 'string') return 'string';
    return 'object';
  }

  function rawValue(path) {
    if (session.kind === 'settings') {
      const n = session.doc.node(path);
      return n?.value;
    }
    // walk the jsav doc
    let cur = session.doc.root;
    for (const k of path) cur = cur?.[k];
    return cur;
  }

  function isEdited(node) {
    const pk = JSON.stringify(node.path);
    if (session.kind === 'settings') return session.leafAt(node.path).edited;
    return !!session.numberAt?.(node.path)?.edit || !!session.edits?.get?.(pk);
  }

  // A node is visible when it or a descendant matches search/filter.
  // {self, sub} is memoized per (search, filter) pass so each subtree is
  // walked once; the ancestor-match part is threaded through rendering.
  let visibilityCache = { key: '', map: new Map() };
  function visibleInfo(node) {
    const cacheKey = state.search + '\u0000' + state.filter;
    if (visibilityCache.key !== cacheKey) visibilityCache = { key: cacheKey, map: new Map() };
    const pk = JSON.stringify(node.path);
    const hit = visibilityCache.map.get(pk);
    if (hit) return hit;
    const self = matches(node) && (node.kind !== 'leaf' || filterLeaf(node));
    let sub = false;
    if (node.kind === 'object' || node.kind === 'array') {
      for (const c of childrenOf(node)) {
        const v = visibleInfo(c);
        if (v.self || v.sub) { sub = true; break; }
      }
    }
    const result = { self, sub };
    visibilityCache.map.set(pk, result);
    return result;
  }

  // ---- values -------------------------------------------------------------
  function leafValue(node) {
    if (session.kind === 'settings') {
      const { node: n, raw, edited } = session.leafAt(node.path);
      return { type: n.type, raw, value: n.value, float: n.float, decimals: n.decimals, edited, key: node.key };
    }
    // jsav story: only numbers are patchable; bools/strings stay read-only
    const v = rawValue(node.path);
    const num = typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
      ? session.numberAt(node.path) : null;
    if (num?.edit) return { type: 'number', raw: String(num.edit.value), value: num.edit.value, edited: true, key: node.key };
    return {
      type: typeof v,
      raw: typeof v === 'string' ? JSON.stringify(v) : String(v),
      value: v,
      edited: false,
      key: node.key
    };
  }

  function commitLeaf(node, raw) {
    if (session.kind === 'settings') {
      actions.editLeaf(node.path, raw);
      return;
    }
    const current = rawValue(node.path);
    if (typeof current === 'number') {
      const v = Number(raw);
      if (!Number.isSafeInteger(v) || v < 0 || String(v) !== String(Number(raw))) {
        if (!Number.isSafeInteger(v) || v < 0) throw new Error('Nonnegative integers only.');
      }
      actions.editNumber(node.path, v);
      return;
    }
    throw new Error('This value is not editable in the encrypted body.');
  }

  // ---- rendering ----------------------------------------------------------
  function badgeClass(badge, node) {
    if (node.kind === 'leaf') {
      const t = leafType(node);
      return { number: 'b-int', boolean: 'b-bool', string: 'b-str' }[t] || 'b-obj';
    }
    return node.kind === 'array' ? 'b-obj' : 'b-obj';
  }
  function badgeText(badge, node) {
    if (node.kind === 'leaf') {
      const t = leafType(node);
      return { number: 'INT', boolean: 'BOOL', string: 'STR' }[t] || 'REF';
    }
    return node.kind === 'array' ? 'LIST' : 'STRUCT';
  }

  function leafControl(node, value) {
    const pk = JSON.stringify(node.path);
    if (value.type === 'boolean') {
      const on = session.kind === 'settings' ? value.value : Boolean(value.value);
      const editable = session.kind === 'settings';
      return `<button class="switch" role="switch" aria-checked="${on}" data-act="bool" data-path="${esc(pk)}"
        ${editable ? '' : 'disabled aria-disabled="true"'} aria-label="Toggle ${esc(node.key)}"></button>`;
    }
    if (value.type === 'number' && session.kind === 'settings') {
      const w = Math.max(4, value.raw.length + 1);
      return `<input class="vinput${value.float ? ' flt' : ''}" data-act="raw" data-path="${esc(pk)}"
        value="${esc(value.raw)}" style="width:${w}ch" inputmode="decimal" spellcheck="false" aria-label="Value of ${esc(node.key)}">`;
    }
    if (value.type === 'number' && session.kind !== 'settings') {
      const editable = Number.isSafeInteger(value.value) && value.value >= 0;
      if (!editable) return `<span class="objcount">${esc(value.raw)}</span>`;
      const w = Math.max(4, String(value.value).length + 1);
      return `<input class="vinput" data-act="num" data-path="${esc(pk)}"
        value="${esc(String(value.value))}" style="width:${w}ch" inputmode="numeric" spellcheck="false" aria-label="Value of ${esc(node.key)}">`;
    }
    if (value.type === 'string') {
      const shown = node.key === '$data' ? value.raw : String(value.value);
      const w = Math.max(8, Math.min(24, shown.length + 2));
      const editable = session.kind === 'settings';
      return `<input class="vinput ${node.key === '$data' ? 'data' : 'str'}" data-act="raw" data-path="${esc(pk)}"
        value="${esc(shown)}" style="width:${w}ch" spellcheck="false" ${editable ? '' : 'readonly aria-readonly="true"'} aria-label="Value of ${esc(node.key)}">`;
    }
    return `<span class="objcount">${esc(value.raw)}</span>`;
  }

  function sortKids(kids) {
    if (state.sort === 'file') return kids;
    const arr = kids.slice();
    if (state.sort === 'key') arr.sort((a, b) => a.key.localeCompare(b.key));
    else if (state.sort === 'value') arr.sort((a, b) => {
      const av = a.kind === 'leaf' ? Number(rawValue(a.path)) || 0 : Infinity;
      const bv = b.kind === 'leaf' ? Number(rawValue(b.path)) || 0 : Infinity;
      return av - bv;
    });
    return arr;
  }

  function render() {
    const tree = document.createElement('div');
    tree.id = 'treePanel';
    let matchCount = 0;
    const roots = rootNodes();
    const html = [];
    for (const node of roots) renderNode(node, 0, html, () => matchCount++);
    tree.innerHTML = `
      <div class="toolbar">
        <div class="search-wrap">
          <svg class="ic"><use href="#i-search"/></svg>
          <input class="inp" id="treeSearch" placeholder="Search hash or name…  ( / )" spellcheck="false" autocomplete="off" value="${esc(state.search)}">
          <span class="cnt" id="treeCount">${state.search ? matchCount + ' hits' : ''}</span>
        </div>
        <div class="chips">
          ${['all', 'modified', 'boolean', 'number'].map(f =>
            `<button class="chip ${state.filter === f ? 'on' : ''}" data-filter="${f}">${{ all: 'All', modified: 'Modified', boolean: 'Bools', number: 'Numbers' }[f]}</button>`).join('')}
        </div>
        <select class="inp" id="treeSort" aria-label="Sort view">
          <option value="file" ${state.sort === 'file' ? 'selected' : ''}>File order</option>
          <option value="key" ${state.sort === 'key' ? 'selected' : ''}>Key A→F</option>
          <option value="value" ${state.sort === 'value' ? 'selected' : ''}>By value</option>
        </select>
      </div>
      <div id="tree">${html.join('') || '<div class="empty"><div class="big">NO MATCHES</div><p>Nothing matches the current search or filter.</p></div>'}</div>`;

    // events
    const search = tree.querySelector('#treeSearch');
    search.addEventListener('input', () => { state.search = search.value; renderInto(search.closest('#sectionView')); });
    for (const chip of tree.querySelectorAll('.chip')) {
      chip.addEventListener('click', () => { state.filter = chip.dataset.filter; renderInto(tree.closest('#sectionView')); });
    }
    tree.querySelector('#treeSort').addEventListener('change', e => { state.sort = e.target.value; renderInto(tree.closest('#sectionView')); });
    tree.querySelector('#tree').addEventListener('click', onClick);
    tree.querySelector('#tree').addEventListener('change', onChange);
    tree.querySelector('#tree').addEventListener('keydown', onKeydown);
    return tree;
  }

  function renderInto(view) {
    const tree = render();
    view.innerHTML = '';
    view.appendChild(tree);
  }

  function renderNode(node, depth, out, countMatch, ancestorMatch) {
    const vis = visibleInfo(node);
    const show = vis.self || vis.sub || ancestorMatch;
    if (!show) return;
    if (vis.self) countMatch();
    const pk = JSON.stringify(node.path);
    const open = (isObjNode(node)) && (state.expanded.has(pk) || (state.search && vis.sub));
    const isObj = isObjNode(node);
    const modified = isEdited(node);
    // Label-first: a known hash shows its name as the primary text; the raw
    // key shows only when the dictionary has no name. The full hash stays
    // available on hover and in the inspector.
    const primary = node.label ?? node.key;
    out.push(`<div class="row${depth === 0 ? ' rootrow' : ''}" style="--d:${depth}" data-node="${esc(pk)}" data-kind="${node.kind}"${node.label ? ` title="${esc(node.key)}"` : ''}>`);
    out.push(`<button class="chev${isObj ? (open ? ' open' : '') : ' leafpad'}" data-act="toggle" data-path="${esc(pk)}" ${isObj ? '' : 'tabindex="-1"'} aria-label="Expand"><svg class="ic sm"><use href="#i-chev"/></svg></button>`);
    // The whole key — label or hash — toggles groups and selects leaves.
    const keyAct = isObj ? 'toggle' : 'select';
    out.push(`<button class="keybtn" data-act="${keyAct}" data-path="${esc(pk)}"${isObj ? ` aria-expanded="${open}"` : ''}><span class="hash">${esc(primary)}</span></button>`);
    out.push(`<span class="badge ${badgeClass(null, node)}">${badgeText(null, node)}</span>`);
    out.push('<span class="valzone">');
    if (node.kind === 'leaf') {
      const v = leafValue(node);
      out.push(leafControl(node, v));
      if (modified) out.push('<span class="moddot" title="Modified"></span>');
    } else {
      const kids = childrenOf(node);
      out.push(`<span class="objcount">{ ${kids.length} }</span>`);
      if (modified) out.push('<span class="moddot" title="Contains edits"></span>');
    }
    out.push('</span>');
    if (modified && node.kind === 'leaf') {
      out.push(`<button class="icbtn" data-act="revert" data-path="${esc(pk)}" aria-label="Revert" title="Revert"><svg class="ic sm"><use href="#i-reset"/></svg></button>`);
    }
    out.push('</div>');
    if (isObj && open) {
      const kids = sortKids(childrenOf(node));
      const page = state.pages.get(pk) || 1;
      const shown = kids.slice(0, page * PAGE);
      out.push(`<div class="kids open" data-kids="${esc(pk)}"><div class="kids-in">`);
      for (const kid of shown) renderNode(kid, depth + 1, out, countMatch, ancestorMatch || vis.self);
      if (shown.length < kids.length) {
        out.push(`<div class="row" style="--d:${depth + 1}"><span class="keybtn"><span class="anno">… ${kids.length - shown.length} more</span></span>
          <button class="btn sm" data-act="more" data-path="${esc(pk)}">Show more</button></div>`);
      }
      out.push('</div></div>');
    }
  }

  function isObjNode(node) {
    return node.kind === 'object' || node.kind === 'array';
  }

  function findNode(pk) {
    const path = JSON.parse(pk);
    // rebuild a matching node descriptor by walking from the roots
    function walk(candidates, remaining) {
      for (const node of candidates) {
        if (JSON.stringify(node.path) === pk) return node;
        if (remaining.length && (node.kind === 'object' || node.kind === 'array')) {
          const hit = walk(childrenOf(node), remaining.slice(1));
          if (hit) return hit;
        }
      }
      return null;
    }
    return walk(rootNodes(), path);
  }

  // ---- events ---------------------------------------------------------------
  function onClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    const pk = btn.dataset.path;
    if (act === 'toggle') {
      if (state.expanded.has(pk)) state.expanded.delete(pk);
      else state.expanded.add(pk);
      const node = findNode(pk);
      if (node) actions.inspect(node);
      renderInto(btn.closest('#sectionView'));
    } else if (act === 'select') {
      state.selected = pk;
      const node = findNode(pk);
      if (node) actions.inspect(node);
    } else if (act === 'more') {
      state.pages.set(pk, (state.pages.get(pk) || 1) + 1);
      renderInto(btn.closest('#sectionView'));
    } else if (act === 'revert') {
      actions.revert(pk);
    } else if (act === 'bool') {
      const node = findNode(pk);
      const v = session.leafAt(node.path);
      if (v.node.type === 'boolean') {
        actions.editLeaf(node.path, v.node.value ? 'false' : 'true');
      }
    }
  }

  function onChange(e) {
    const input = e.target.closest('.vinput');
    if (!input) return;
    const pk = input.dataset.path;
    const raw = input.value.trim();
    try {
      const node = findNode(pk);
      if (!node) throw new Error('Node not found.');
      commitLeaf(node, raw);
    } catch (err) {
      input.classList.add('shake');
      setTimeout(() => input.classList.remove('shake'), 450);
      const node = findNode(pk);
      if (node) input.value = String(leafValue(node).raw);
      actions.toast(err.message, 'warn');
    }
  }

  function onKeydown(e) {
    if (e.target.classList.contains('vinput')) {
      if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
      if (e.key === 'Escape') e.target.blur();
    }
  }

  return { render, renderInto, state, findNode, expandTo(pathKeys) { pathKeys.forEach(p => state.expanded.add(JSON.stringify(p))); } };
}

// hash used for exact-case key display sanity
void joaat;
void hex8;
