// SPDX-License-Identifier: Apache-2.0
// Turn the settings profile payload into an editable table.
//
// The payload is a nested JSON document whose keys are the JOAAT hashes of the
// original field names ("$0xb80c6ae8" is "audio"). The table keeps the full
// path of every leaf value so an edit can be expressed as a pointer into the
// original text.
(function (GTA) {
  'use strict';

  // Keys that are structural rather than settings.
  const RESERVED_KEYS = new Set(['$v', '$x', '$y', '$z', '$data']);

  function valueType(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    return typeof value;
  }

  function isEditableValue(value) {
    const type = valueType(value);
    return type === 'number' || type === 'boolean' || type === 'string';
  }

  /**
   * Flatten the settings document.
   * Returns { rows, groups }.
   */
  function flatten(value, names) {
    const rows = [];
    const groups = [];

    function walk(node, path, sectionPath) {
      if (!node || typeof node !== 'object' || Array.isArray(node)) return;
      const entries = Object.entries(node);
      const group = {
        path: sectionPath.join(' / '),
        labelPath: sectionPath.map(key => {
          const found = names.lookup(key);
          return found ? found.label : key;
        }).join(' / '),
        sectionId: GTA.hashKeyToId(sectionPath[sectionPath.length - 1]) || null,
        keys: []
      };
      for (const [key, child] of entries) {
        const here = path.concat([key]);
        if (child && typeof child === 'object' && !Array.isArray(child)) {
          const childSection = RESERVED_KEYS.has(key) ? sectionPath : sectionPath.concat([key]);
          walk(child, here, childSection);
          continue;
        }
        const id = GTA.hashKeyToId(key);
        const label = names.lookup(key);
        const row = {
          pointer: GTA.jsonSource.pathPointer(here),
          path: here,
          key,
          id,
          label,
          group: group.labelPath,
          groupRaw: group.path,
          type: valueType(child),
          value: child,
          editable: isEditableValue(child) && !RESERVED_KEYS.has(key)
        };
        rows.push(row);
        group.keys.push(row);
      }
      if (group.keys.length) groups.push(group);
    }

    walk(value, [], []);
    return { rows, groups };
  }

  /**
   * Parse the settings payload and describe it.
   */
  function inspect(text, names) {
    const { value, nodes } = GTA.jsonSource.parseWithSpans(text);
    const flat = flatten(value, names);
    return {
      text,
      value,
      nodes,
      rows: flat.rows,
      groups: flat.groups,
      editableCount: flat.rows.filter(row => row.editable).length,
      hashCount: flat.rows.filter(row => row.id).length
    };
  }

  /**
   * Convert a user supplied string into the value type the field already has.
   * Booleans accept true/false/on/off/1/0, numbers accept plain decimals.
   */
  function coerce(text, current) {
    const type = valueType(current);
    const raw = String(text);
    if (type === 'boolean') {
      const lowered = raw.trim().toLowerCase();
      if (['true', 'on', 'yes', '1'].includes(lowered)) return true;
      if (['false', 'off', 'no', '0'].includes(lowered)) return false;
      throw new Error('Enter true or false.');
    }
    if (type === 'number') {
      const trimmed = raw.trim();
      if (!/^-?\d+(\.\d+)?$/.test(trimmed)) throw new Error('Enter a number.');
      const value = Number(trimmed);
      if (!Number.isFinite(value)) throw new Error('Enter a number.');
      return value;
    }
    if (type === 'null') return null;
    return raw;
  }

  GTA.settings = { flatten, inspect, coerce, valueType, isEditableValue, RESERVED_KEYS };
})(window.GTA);
