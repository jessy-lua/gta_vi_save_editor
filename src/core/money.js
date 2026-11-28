// Money mapping over the story document: bank accounts (checking/savings)
// reconstructed from container→currency relationships, corroborated by the
// statistics mirrors and ledger history; plus the experimental bed-stash
// profile that exposes `stash` and `cash` as editable fields.
//
// The policy is deliberately conservative: only uniquely corroborated
// relationships are editable, and unknown container capacities are bounded
// by their loaded quantity rather than an assumed game maximum.

import { readInventories, locate, column } from './inventory.js';
import { joaatLower } from './joaat.js';

const CURRENCY = 2084597891;
const CONTAINER = 1490883802;
const WALLET = 4163145158;
const VALUE = '$0x450ce2f0';
const ID = '$0x92f37a48';
const CHAR = '$0x46be9d78';
export const LIMITS = Object.freeze({ cash: 20000, checking: 2000000, savings: 1000000 });
const STASH_PARENT = 4030395321;
const CASH_PARENT = 3984562790;
const STASH_CAP = 20000;

// Reported capacities apply only to these item/slot pairs, observed in real
// saves. Unknown containers are bounded by their own loaded quantity.
const SPECS = new Map([
  [0x26457c8e, { slot: 6837455, capacity: 15000 }],
  [0xcfefdcf1, { slot: joaatLower('slotid_currency_cash_5000'), capacity: 5000 }],
  [0x33894998, { slot: 2177639769, capacity: 85000 }],
  [0xb84a2da6, { slot: joaatLower('slotid_currency_cash_95000'), capacity: 95000 }],
  [0xa61b8949, { slot: joaatLower('slotid_currency_cash_400000'), capacity: 400000 }],
  [0x6ab81283, { slot: joaatLower('slotid_currency_cash_500000'), capacity: 500000 }],
  [0x88e64edf, { slot: joaatLower('slotid_currency_cash_1000000'), capacity: 1000000 }]
]);

function unique(list, label) {
  if (list.length !== 1) throw new Error('Ambiguous or absent ' + label + '.');
  return list[0];
}

function ledgerOf(doc, key, total, label) {
  const found = unique(locate(doc.root, key), label + ' ledger');
  if (!Array.isArray(found.value) || !found.value.length) {
    throw new Error('Missing ' + label + ' ledger history.');
  }
  for (let i = 0; i < found.value.length; i++) {
    const e = found.value[i];
    if (!e || !Number.isSafeInteger(e.$0xa662d8be) || !Number.isSafeInteger(e.$0x818f6f6d) ||
        Math.abs(e.$0xa662d8be) > 2147483647 || e.$0x818f6f6d < 0 || e.$0x818f6f6d > 2147483647) {
      throw new Error('Invalid ledger scalar.');
    }
    if (i && e.$0x818f6f6d !== found.value[i - 1].$0x818f6f6d + e.$0xa662d8be) {
      throw new Error('Ledger arithmetic mismatch.');
    }
  }
  const last = found.value.length - 1;
  const entry = found.value[last];
  if (entry.$0x818f6f6d !== total) throw new Error('Ledger and account disagree.');
  return {
    path: [...found.path, last],
    delta: entry.$0xa662d8be,
    balance: total,
    count: found.value.length
  };
}

/**
 * Reconstruct everything money-related in the document. Throws when a
 * relationship it relies on is missing or ambiguous.
 */
export function discover(doc) {
  const inventories = readInventories(doc);
  if (!inventories.length) throw new Error('No recognized inventories.');
  for (const inv of inventories) {
    for (const row of inv.rows) {
      if (!Number.isSafeInteger(row.quantity) || row.quantity < 0 ||
          row.itemHash < 0 || row.itemHash > 0xffffffff ||
          row.slotHash < 0 || row.slotHash > 0xffffffff) {
        throw new Error('Invalid inventory scalar.');
      }
    }
  }
  function account(itemHash, label) {
    const found = inventories.flatMap(inv =>
      inv.rows.filter(row => row.itemHash === itemHash).map(root => ({ inv, root })));
    const { inv, root } = unique(found, label + ' root');
    const boxes = inv.rows.filter(row => row.parentRow === root.row && row.row !== root.row);
    if (!root.registered || boxes.some(b => !b.registered || b.slotHash !== CONTAINER)) {
      throw new Error('Unverified ' + label + ' registration.');
    }
    const rows = inv.rows.filter(row =>
      row.itemHash === CURRENCY && boxes.some(b => b.row === row.parentRow));
    const occupied = new Set();
    for (const row of rows) {
      const box = inv.rows[row.parentRow];
      const spec = SPECS.get(box.itemHash);
      if (!row.registered || occupied.has(box.row)) {
        throw new Error('Ambiguous ' + label + ' currency row.');
      }
      occupied.add(box.row);
      if (spec && row.slotHash !== spec.slot) throw new Error('Unexpected known-container currency slot.');
      if (spec && row.quantity > spec.capacity) {
        throw new Error('Known container quantity exceeds mapped capacity.');
      }
      row.capacity = spec ? spec.capacity : row.quantity;
      row.capacitySource = spec ? 'mapped-item-slot' : 'loaded-quantity-only';
    }
    const total = rows.reduce((n, row) => n + row.quantity, 0);
    if (!Number.isSafeInteger(total)) throw new Error('Unsafe account total.');
    return { inventory: inv, root, boxes, rows, total, label };
  }

  const checking = account(869874572, 'checking');
  const savings = account(1019291102, 'savings');

  const wallets = inventories.flatMap((inv, ordinal) =>
    inv.rows.filter(row => row.itemHash === CURRENCY && row.slotHash === WALLET).map(row => {
      const parent = row.parentRow === null ? null : inv.rows[row.parentRow];
      if (!row.registered || !parent || !parent.registered || parent.slotHash !== CONTAINER) {
        throw new Error('Unverified wallet relationship.');
      }
      return { id: `inventory-${ordinal}-row-${row.row}`, inventory: inv, row };
    }));

  const table = unique(
    locate(doc.root, '$0x97232209')
      .filter(t => t.value && Object.hasOwn(t.value, VALUE) && Object.hasOwn(t.value, ID) && Object.hasOwn(t.value, CHAR)),
    'statistics table');
  const vals = column(table.value[VALUE], [...table.path, VALUE]);
  const ids = column(table.value[ID], []).values;
  const chars = column(table.value[CHAR], []).values;
  if (vals.values.length !== ids.length || ids.length !== chars.length) {
    throw new Error('Unequal statistics columns.');
  }
  const statistics = [];
  for (let i = 0; i < ids.length; i++) {
    if (![262, 265, 274, 275].includes(ids[i])) continue;
    if (!Number.isSafeInteger(chars[i]) || !Number.isSafeInteger(vals.values[i]) ||
        Math.abs(vals.values[i]) > 2147483647) {
      throw new Error('Invalid money statistic.');
    }
    statistics.push({ id: ids[i], characterCode: chars[i], value: vals.values[i], path: [...vals.path, i] });
  }
  const stat = (id, code) =>
    unique(statistics.filter(s => s.id === id && s.characterCode === code), `statistic ${id}/${code}`);
  const codes = [...new Set(statistics.filter(s => s.id === 265).map(s => s.characterCode))];

  function scope(account, value) {
    if (value === account.total) return { kind: 'account-total', rows: account.rows };
    const positive = account.rows.filter(row => row.quantity > 0 && row.quantity <= value);
    if (value <= 0 || positive.length > 16) return null;
    const matches = [];
    (function search(i, sum, rows) {
      if (matches.length > 1) return;
      if (sum === value) { matches.push(rows); return; }
      if (i >= positive.length || sum > value) return;
      search(i + 1, sum, rows);
      search(i + 1, sum + positive[i].quantity, [...rows, positive[i]]);
    })(0, 0, []);
    return matches.length === 1 ? { kind: 'unique-currency-subset', rows: matches[0] } : null;
  }

  const walletOptions = wallets.map(w => ({
    ...w,
    characterCandidates: codes.filter(code => {
      try {
        const bank = stat(262, code);
        return stat(265, code).value === w.row.quantity &&
               scope(checking, bank.value) !== null &&
               stat(274, code).value === w.row.quantity + bank.value;
      } catch {
        return false;
      }
    })
  }));

  return {
    inventories,
    checking,
    savings,
    wallets: walletOptions,
    statistics,
    stat,
    scope,
    ledgers: {
      checking: ledgerOf(doc, '$0x1e1e8a08', checking.total, 'checking'),
      savings: ledgerOf(doc, '$0xf4a14422', savings.total, 'savings')
    }
  };
}

// ----------------------------------------------------------------- bank

/**
 * Full bank mapping (reference: workshop/inventory-profile.cjs). Qualifies
 * only when exactly one wallet is corroborated by the character statistics
 * and the account scopes — this is what makes cash/checking/savings
 * editable. On saves where the accounts are empty (zero balances are not
 * stored), it throws and the editor falls back to display-only.
 */
export function bankModel(doc, selection = {}) {
  const found = discover(doc);
  const eligible = selection.walletId
    ? found.wallets.filter(w => w.id === selection.walletId)
    : found.wallets.filter(w => w.characterCandidates.length === 1);
  const wallet = unique(eligible, 'wallet selection; choose a wallet with corroborating statistics');
  const code = selection.characterCode === undefined
    ? unique(wallet.characterCandidates, 'character mapping')
    : selection.characterCode;
  if (!wallet.characterCandidates.includes(code)) {
    throw new Error('Chosen character code is not corroborated by the wallet and shared-account mirrors.');
  }
  const checkingStats = found.statistics
    .filter(s => s.id === 262)
    .map(s => ({ ...s, scope: found.scope(found.checking, s.value) }))
    .filter(s => s.scope);
  if (!checkingStats.length) throw new Error('No matching checking mirrors.');
  const combined = checkingStats.map(s => {
    const cash = found.stat(265, s.characterCode);
    const total = found.stat(274, s.characterCode);
    if (total.value !== cash.value + s.value) {
      throw new Error('Combined money mirror mismatch.');
    }
    return { ...total, cashValue: cash.value, selected: s.characterCode === code, scope: s.scope };
  });
  const savingsStats = found.statistics
    .filter(s => s.id === 275)
    .map(s => ({ ...s, scope: found.scope(found.savings, s.value) }))
    .filter(s => s.scope);
  if (!savingsStats.length) throw new Error('No matching savings mirrors.');
  return {
    ...found,
    cash: wallet.row,
    walletId: wallet.id,
    characterCode: code,
    stats: {
      cash: found.stat(265, code),
      checking: checkingStats,
      combined,
      savings: savingsStats
    }
  };
}

/**
 * Bank edit plan: moves cash/checking/savings to the target balances,
 * distributing account totals across the mapped containers and updating
 * every corroborated statistic mirror and the ledger history.
 */
export function bankPlan(doc, targets, selection = {}) {
  const m = bankModel(doc, selection);
  for (const k of Object.keys(LIMITS)) {
    if (!Number.isSafeInteger(targets[k]) || targets[k] < 0 || targets[k] > LIMITS[k]) {
      throw new Error(k + ' outside editor policy range.');
    }
  }
  const changes = [];
  const add = (path, value, old) => {
    if (!Number.isSafeInteger(value) || Math.abs(value) > 2147483647) {
      throw new Error('Unsafe money scalar.');
    }
    if (value !== old) changes.push({ path, value });
  };
  add(m.cash.quantityPath, targets.cash, m.cash.quantity);
  add(m.stats.cash.path, targets.cash, m.stats.cash.value);

  function distribute(account, total) {
    let left = total;
    for (const row of account.rows) {
      const amount = Math.min(left, row.capacity);
      left -= amount;
      add(row.quantityPath, amount, row.quantity);
    }
    if (left) {
      throw new Error(account.label + ' needs more independently mapped container capacity; refusing to overfill an unknown box.');
    }
  }
  distribute(m.checking, targets.checking);
  distribute(m.savings, targets.savings);

  const changedValues = new Map(changes.map(c => [JSON.stringify(c.path), c.value]));
  function scopedTotal(scope, total) {
    return scope.kind === 'account-total'
      ? total
      : scope.rows.reduce((n, r) => n + (changedValues.get(JSON.stringify(r.quantityPath)) ?? r.quantity), 0);
  }
  for (const s of m.stats.checking) add(s.path, scopedTotal(s.scope, targets.checking), s.value);
  for (const s of m.stats.combined) {
    add(s.path, scopedTotal(s.scope, targets.checking) + (s.selected ? targets.cash : s.cashValue), s.value);
  }
  for (const s of m.stats.savings) add(s.path, scopedTotal(s.scope, targets.savings), s.value);

  for (const k of ['checking', 'savings']) {
    const l = m.ledgers[k];
    if (targets[k] !== l.balance) {
      add([...l.path, '$0x818f6f6d'], targets[k], l.balance);
      add([...l.path, '$0xa662d8be'], l.delta + targets[k] - l.balance, l.delta);
    }
  }
  return {
    changes,
    before: { cash: m.cash.quantity, checking: m.checking.total, savings: m.savings.total },
    after: { ...targets },
    limits: { ...LIMITS },
    selection: { walletId: m.walletId, characterCode: m.characterCode },
    mapping: 'current-document relationships with statistic/ledger corroboration; no protagonist name inferred'
  };
}

// ---------------------------------------------------------------- stash

/**
 * Experimental bed-stash mapping: exactly one registered stash whose parent
 * is the known stash container, plus one uniquely corroborated cash wallet.
 */
export function resolveStash(doc, selection = {}) {
  const d = discover(doc);
  const parentOf = w => w.inventory.rows[w.row.parentRow]?.itemHash;
  const stash = d.wallets.filter(w => parentOf(w) === STASH_PARENT);
  if (stash.length !== 1) {
    throw new Error('Experimental stash profile requires exactly one registered stash.');
  }
  const box = stash[0];
  const cash = d.wallets.filter(w => parentOf(w) === CASH_PARENT);
  const candidates = [];
  for (const code of [...new Set(d.statistics.filter(s => s.id === 265).map(s => s.characterCode))]) {
    try {
      const cs = d.stat(265, code);
      const bank = d.stat(262, code);
      const combined = d.stat(274, code);
      if (!d.scope(d.checking, bank.value) || combined.value !== cs.value + bank.value + box.row.quantity) continue;
      const matching = cash.filter(w => w.row.quantity === cs.value);
      if (matching.length === 1) candidates.push({ code, cash: matching[0], cashStat: cs });
      else if (cs.value === 0 && cash.length === 0) candidates.push({ code, cash: null, cashStat: cs });
    } catch { /* this character is not corroborated */ }
  }
  const filtered = candidates.filter(c =>
    (selection.characterCode === undefined || c.code === selection.characterCode) &&
    (!selection.walletId || selection.walletId === box.id || selection.walletId === c.cash?.id));
  if (filtered.length !== 1) {
    throw new Error('Stash ownership is ambiguous or its money mirrors disagree.');
  }
  const chosen = filtered[0];
  // Stale mirrors remain untouched; only uniquely matching relationships qualify.
  const mirrors = d.statistics.filter(s => s.id === 274).filter(s => {
    try {
      return s.value === d.stat(265, s.characterCode).value +
             d.stat(262, s.characterCode).value + box.row.quantity;
    } catch {
      return false;
    }
  });
  return { d, box, ...chosen, mirrors };
}

export function stashReport(m) {
  return {
    mode: 'experimental-stash',
    mappingReady: true,
    protagonistNamesInferred: false,
    selection: { walletId: m.box.id, characterCode: m.code },
    wallets: [{ id: m.box.id, quantity: m.box.row.quantity, characterCandidates: [m.code], kind: 'Bed stash' }],
    balances: {
      stash: m.box.row.quantity,
      cash: m.cash?.row.quantity || 0,
      checking: m.d.checking.total,
      savings: m.d.savings.total
    },
    limits: {
      stash: Math.max(STASH_CAP, m.box.row.quantity),
      cash: 20000,
      checking: 2000000,
      savings: 1000000
    },
    editable: { stash: true, cash: !!m.cash, checking: false, savings: false },
    note: 'Experimental bed stash mapping. Bank/savings preserved, even when present. ' +
          'Missing cash wallets are not created. Stash policy is not a verified game maximum.'
  };
}

/** Edits that move stash/cash to the target balances, mirrors included. */
export function stashPlan(m, targets) {
  const before = stashReport(m).balances;
  for (const k of ['stash', 'cash', 'checking', 'savings']) {
    if (!Number.isSafeInteger(targets[k]) || targets[k] < 0) {
      throw new Error('Enter whole nonnegative balances.');
    }
  }
  if (targets.stash > Math.max(STASH_CAP, before.stash) || targets.cash > 20000) {
    throw new Error('Outside experimental stash/cash policy.');
  }
  if (targets.checking !== before.checking || targets.savings !== before.savings) {
    throw new Error('Bank/savings edits are disabled in the experimental stash profile.');
  }
  if (!m.cash && targets.cash !== 0) {
    throw new Error('No corroborated cash wallet exists; creating one is unsupported.');
  }
  const changes = [];
  const add = (path, value, old) => {
    if (value !== old) {
      if (!Number.isSafeInteger(value) || value < 0 || value > 2147483647) {
        throw new Error('Unsafe mirror value.');
      }
      changes.push({ path, value });
    }
  };
  add(m.box.row.quantityPath, targets.stash, before.stash);
  if (m.cash) {
    add(m.cash.row.quantityPath, targets.cash, before.cash);
    add(m.cashStat.path, targets.cash, m.cashStat.value);
  }
  for (const s of m.mirrors) {
    add(s.path,
      s.value + targets.stash - before.stash + (s.characterCode === m.code ? targets.cash - before.cash : 0),
      s.value);
  }
  return {
    before,
    after: { ...targets },
    changes,
    selection: { walletId: m.box.id, characterCode: m.code },
    experimentalStash: true,
    bankAndSavingsPreserved: true
  };
}
