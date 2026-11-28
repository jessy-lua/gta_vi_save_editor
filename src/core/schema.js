// The editable-field schema: binds friendly field names (clocks, checkpoint,
// cash, stash, ammo stacks) to numeric paths inside the JSAV document.
// Only uniquely corroborated bindings become editable.

import { locate } from './inventory.js';
import { readInventories } from './inventory.js';
import { joaat } from './joaat.js';
import { resolveStash, stashReport, stashPlan, bankModel, bankPlan, discover, LIMITS } from './money.js';

const hashKey = name => '$0x' + joaat(name).toString(16).padStart(8, '0');

// Ammo kinds with observed quantity ceilings. The maxima are observed
// quantities, not engine-wide caps.
const AMMO_CATALOG = {
  ammo_pistol: 100,
  ammo_rifle: 300,
  ammo_smg: 300,
  ammo_shotgun: 100,
  ammo_sniper: 80,
  ammo_revolver: 100
};

function findBlock(doc, group, id) {
  const arr = doc.root[group + 'SaveBlocks'];
  const wrapper = hashKey(group + 'SaveBlock');
  const offsets = arr
    .map((v, i) => (v[wrapper] && Object.hasOwn(v[wrapper], id) ? i : -1))
    .filter(i => i >= 0);
  if (offsets.length !== 1) return null;
  return { value: arr[offsets[0]][wrapper][id], path: [group + 'SaveBlocks', offsets[0], wrapper, id] };
}

function bindNumber(doc, fields, bindings, name, paths, max) {
  if (paths.some(p => !p)) return;
  const hits = paths.map(p => doc.numbers.get(JSON.stringify(p)));
  if (hits.some(h => !h || !/^(0|[1-9]\d*)$/.test(h.token) || h.value > max || h.value !== hits[0].value)) return;
  fields[name] = { value: hits[0].value, min: 0, max };
  bindings[name] = paths;
}

/**
 * Map the editable fields of a parsed JSAV document. Returns
 * { fields, bindings, states, wallet, report(), planFunds(targets) } —
 * wallet/report/planFunds stay null when the stash mapping does not qualify.
 */
export function schema(doc) {
  const fields = {};
  const bindings = {};
  const states = {};

  // World clock: two code blocks must agree on every component.
  const clocks = ['$0x765fb4e3', '$0x5399d3f4'].map(id => findBlock(doc, 'Code', id));
  for (const [name, max] of [['Hour', 23], ['Minute', 59], ['Second', 59]]) {
    bindNumber(doc, fields, bindings, 'clock' + name,
      clocks.map(c => c && [...c.path, hashKey('GameClock' + name)]), max);
  }

  // Time-of-day checkpoint record.
  const checkpoint = findBlock(doc, 'Script', hashKey('ScriptTimeOfDayCheckpoint'));
  for (const [name, max] of [['Hour', 23], ['Minute', 59]]) {
    bindNumber(doc, fields, bindings, 'checkpoint' + name,
      [checkpoint && [...checkpoint.path, '$0x45a134ec', hashKey('TimeOfDayCheckpointData'), hashKey(name + 's')]],
      max);
  }

  // Informational states: completion records, saved position, checkpoint flag.
  const completed = findBlock(doc, 'Script', hashKey('ScriptGameCompletion'))
    ?.value?.$0x45a134ec?.$0x7ed0c5af;
  if (Array.isArray(completed)) states.completionRecords = completed.length;
  const pos = findBlock(doc, 'Code', hashKey('PlayerPed'))?.value?.[hashKey('Position')];
  if (pos && ['$x', '$y', '$z'].every(k => Number.isFinite(pos[k]))) {
    states.playerPosition = [pos.$x, pos.$y, pos.$z];
  }
  const flag = findBlock(doc, 'Code', '$0x940e954d')?.value?.[hashKey('IsCheckPointSave')];
  if (typeof flag === 'boolean') states.isCheckpointSave = flag;

  // Money storage places: bank accounts first (they own cash/checking/savings
  // when the full mapping qualifies), then the bed-stash profile (stash, and
  // cash on saves where the bank mapping does not qualify). Every place is
  // reported for display even when it is zero or read-only.
  let bank = null;
  try { bank = bankModel(doc); } catch { /* accounts empty or not corroborated */ }
  let stashProfile = null;
  try { stashProfile = resolveStash(doc); } catch { /* no corroborated stash mapping */ }

  const money = {};
  if (bank) {
    money.checking = { value: bank.checking.total, editable: true, max: LIMITS.checking };
    money.savings = { value: bank.savings.total, editable: true, max: LIMITS.savings };
    money.cash = { value: bank.cash.quantity, editable: true, max: LIMITS.cash };
    money.stash = { value: stashProfile ? stashProfile.box.row.quantity : null, editable: false,
      reason: 'bank mapping active — bed stash edits keep the money mirrors consistent only through one plan' };
    fields.checking = { value: money.checking.value, min: 0, max: LIMITS.checking };
    fields.savings = { value: money.savings.value, min: 0, max: LIMITS.savings };
    fields.cash = { value: money.cash.value, min: 0, max: LIMITS.cash };
  } else if (stashProfile) {
    const report = stashReport(stashProfile);
    money.checking = { value: report.balances.checking, editable: false,
      reason: 'bank accounts are not corroborated for this save' };
    money.savings = { value: report.balances.savings, editable: false,
      reason: 'bank accounts are not corroborated for this save' };
    money.stash = { value: report.balances.stash, editable: true };
    if (report.editable.cash) {
      money.cash = { value: report.balances.cash, editable: true };
      fields.cash = { value: money.cash.value, min: 0, max: report.limits.cash };
    } else {
      money.cash = { value: 0, editable: false,
        reason: 'wallet row not stored — hold some cash in-game and save again' };
    }
    fields.stash = { value: money.stash.value, min: 0, max: report.limits.stash };
  } else {
    // Nothing corroborated — try a display-only pass over the accounts.
    try {
      const d = discover(doc);
      money.checking = { value: d.checking.total, editable: false, reason: 'bank accounts are not corroborated for this save' };
      money.savings = { value: d.savings.total, editable: false, reason: 'bank accounts are not corroborated for this save' };
    } catch { /* account structures not recognized at all */ }
    money.stash = { value: null, editable: false, reason: 'no corroborated mapping for this save' };
    money.cash = { value: null, editable: false, reason: 'no corroborated mapping for this save' };
  }

  // Loose ammo stacks: single registered rows in external slots.
  let inventories = [];
  try {
    inventories = readInventories(doc);
  } catch { /* unknown inventory variants keep their original bytes */ }
  for (const inv of inventories) {
    for (const [item, limit] of Object.entries(AMMO_CATALOG)) {
      const hash = joaat(item);
      const rows = inv.rows.filter(r => r.itemHash === hash);
      if (rows.length !== 1) continue;
      const row = rows[0];
      if (!row.registered || row.equipped || row.parentKind !== 'external' ||
          row.slotHash !== 2953934914 || row.quantity < 1 || row.quantity > limit) {
        continue;
      }
      const id = `item.${inv.inventoryIndex}.${item}`;
      bindings[id] = [row.quantityPath];
      fields[id] = {
        value: row.quantity,
        min: 1,
        max: limit,
        label: `Inventory ${inv.inventoryIndex} · ${item.replaceAll('_', ' ')}`
      };
    }
  }

  return {
    fields,
    bindings,
    states,
    wallet: stashProfile,
    bank,
    money,
    report: stashProfile ? () => stashReport(stashProfile) : null,
    /**
     * Apply money targets (any subset of stash/cash/checking/savings).
     * Single-owner policy: when the bank mapping qualifies it owns
     * cash/checking/savings; otherwise the stash profile owns stash+cash.
     * The bed stash is never edited while the bank plan is active — both
     * plans would write the same combined-money mirrors.
     */
    planFunds: targets => {
      const current = {};
      for (const k of ['stash', 'cash', 'checking', 'savings']) {
        current[k] = money[k]?.value ?? 0;
      }
      const full = { ...current, ...targets };
      if (bank) {
        if (targets.stash !== undefined && targets.stash !== current.stash) {
          throw new Error('Bed stash edits are disabled while the bank mapping is active.');
        }
        return bankPlan(doc, { cash: full.cash, checking: full.checking, savings: full.savings });
      }
      if (stashProfile) {
        return stashPlan(stashProfile, full);
      }
      throw new Error('No money mapping is corroborated for this save.');
    }
  };
}

// Re-exported for the UI's exploration panels.
export { locate };
