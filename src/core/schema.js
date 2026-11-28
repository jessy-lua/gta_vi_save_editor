// The editable-field schema: binds friendly field names (clocks, checkpoint,
// cash, stash, ammo stacks) to numeric paths inside the JSAV document.
// Only uniquely corroborated bindings become editable.

import { locate } from './inventory.js';
import { readInventories } from './inventory.js';
import { joaat } from './joaat.js';
import { resolveStash, stashReport, stashPlan } from './money.js';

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

  // Bed stash / wallet cash — only when the experimental mapping qualifies.
  let wallet = null;
  try {
    wallet = resolveStash(doc);
    const report = stashReport(wallet);
    for (const name of ['stash', 'cash']) {
      if (report.editable[name]) {
        fields[name] = { value: report.balances[name], min: 0, max: report.limits[name] };
      }
    }
  } catch { /* real Prologue samples lack a corroborated stash mapping */ }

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
    wallet,
    report: wallet ? () => stashReport(wallet) : null,
    planFunds: wallet ? targets => stashPlan(wallet, targets) : null
  };
}

// Re-exported for the UI's exploration panels.
export { locate };
