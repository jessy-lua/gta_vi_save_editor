// SPDX-License-Identifier: Apache-2.0
// Field name dictionary.
//
// The save stores every settings field under the JOAAT hash of its original
// name. Two tiers of evidence live here:
//
//   verified - published by the SaveRift gta-vi plugin (data/save-mappings and
//              src/shared/field-names.mjs) or confirmed against those files.
//   resolved - recovered by hashing candidate names and matching the observed
//              hashes in a real save. A 32 bit hash can collide, so these are
//              shown as suggestions and can be renamed in the app.
//
// User renames are kept in local storage and win over both tiers.
(function (GTA) {
  'use strict';

  const VERIFIED = {
    // Published by the SaveRift gta-vi plugin.
    '$0x0834e1d0': 'fHealth',
    '$0x45b925e3': 'fArmour',
    '$0x0c928991': 'Position',
    '$0xabb1e011': 'Items',
    '$0xb4ca9f4d': 'Properties',
    '$0x7e56d644': 'Vehicles',
    '$0x818f6f6d': 'Balance',
    '$0x928c3ffd': 'Progress',
    '$0x650b110b': 'relationshipLevel',
    // Settings labels published by src/xbox/gta-vi-asav.mjs.
    '$0x00ba555f': 'closedCaptions',
    '$0x10d6ddf3': 'heistsEpicAmount',
    '$0x125b4637': 'ammo',
    '$0x17d82a47': 'display',
    '$0x1abb5826': 'objective',
    '$0x203e2854': 'ragdoll',
    '$0x2202fbe1': 'autoLevel',
    '$0x23683a0d': 'controls',
    '$0x25584db6': 'camera',
    '$0x2af4b66c': 'colorblindMode',
    '$0x3300c23e': 'musicLevel',
    '$0x3301e662': 'vibration',
    '$0x33bc3e71': 'subtitlesBackground',
    '$0x36f410b7': 'uiSfxLevel',
    '$0x44c0d1e9': 'crew_autoshop',
    '$0x490691e6': 'cameraBob',
    '$0x4b62d3b2': 'language',
    '$0x557759b4': 'moneyStorySpeed',
    '$0x6293d9ce': 'autoSave',
    '$0x65b0928e': 'vibrationSettings',
    '$0x66d342f5': 'coverScoreMode',
    '$0x6a510681': 'fov',
    '$0x8372d0df': 'radioStation',
    '$0x907ca2e1': 'allowAspectIdle',
    '$0x944fa9d9': 'hud',
    '$0x9c7b93d4': 'vehicleDefaultPitch',
    '$0xa49d0765': 'money',
    '$0xb80c6ae8': 'audio',
    '$0xbf1a0b77': 'aimMode',
    '$0xc63c7f4b': 'dialogueLevel',
    '$0xc89952df': 'subtitles',
    '$0xd649ef0f': 'temperature',
    '$0xd7019faa': 'voiceSettings',
    '$0xd934e616': 'weaponPreview',
    '$0xe608de7b': 'clock',
    '$0xe8c91000': 'controllerSettings',
    '$0xee190b4e': 'sfxLevel',
    '$0xf8175bd0': 'subtitlesSpeaker',
    '$0xf9713d90': 'aimAcceleration'
  };

  const RESOLVED = {
    '$0x0db758b2': 'lookVerticalSensitivity',
    '$0x47b6d29d': 'aimHorizontalSensitivity',
    '$0x55c189fe': 'lookAcceleration',
    '$0xdd86be4c': 'lookHorizontalSensitivity',
    '$0xa9666ef8': 'aimVerticalSensitivity',
    '$0x3c65ddf2': 'reticleDisplayType',
    '$0x4363a460': 'outputMonoAudio',
    '$0x68e02bfa': 'mapMenu',
    '$0x75953d64': 'radarMode',
    '$0x9c002b5e': 'cinematic',
    '$0xcb20b040': 'accessibility',
    '$0xfb387d8b': 'controlPresets',
    // Structural sections of the settings profile.
    '$0x6b34fe60': 'general',
    '$0x8f12d59c': 'thirdPerson',
    '$0x3588d43d': 'playerStatus',
    // Leaf values recovered by hashing candidate names.
    '$0x316ef516': 'mouseAimVerticalSensitivity',
    '$0x4f0176b6': 'mouseAimHorizontalSensitivity',
    '$0x4b6fbf61': 'wantedStars',
    '$0x525fbf2c': 'radarSize',
    '$0xc7fbada1': 'compassMode',
    '$0xf201661a': 'vehicleFollowPitch'
  };

  // The labelled fields of a decoded story save, published by the SaveRift
  // gta-vi plugin in src/shared/field-names.mjs. These are the gameplay
  // values a decoded artifact exposes.
  const SAVE_FIELDS = {
    '$0x0834e1d0': 'Health',
    '$0x45b925e3': 'Armour',
    '$0x0c928991': 'Position',
    '$0xabb1e011': 'Items',
    '$0xb4ca9f4d': 'Properties',
    '$0x7e56d644': 'Vehicles',
    '$0x818f6f6d': 'Balance',
    '$0x928c3ffd': 'Progress',
    '$0x650b110b': 'relationshipLevel'
  };

  const STORAGE_KEY = 'gta-vi.field-names.overrides';

  function readOverrides() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeOverrides(overrides) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
      return true;
    } catch {
      return false;
    }
  }

  function createNames() {
    const overrides = readOverrides();
    const names = {
      lookup(key) {
        const override = overrides[key];
        if (override) return { label: override, confidence: 'custom' };
        if (VERIFIED[key]) return { label: VERIFIED[key], confidence: 'verified' };
        if (RESOLVED[key]) return { label: RESOLVED[key], confidence: 'resolved' };
        // Third tier: the full save-name section of the GTA VI hash database.
        const db = GTA.hashNames && GTA.hashNames[key.slice(3)];
        if (db) return { label: db.split(',')[0], confidence: 'database' };
        return null;
      },
      label(key) {
        const found = names.lookup(key);
        return found ? found.label : null;
      },
      rename(key, label) {
        const next = Object.assign({}, readOverrides());
        if (label) next[key] = label;
        else delete next[key];
        writeOverrides(next);
        overrides[key] = label;
      },
      reset() {
        writeOverrides({});
        for (const key of Object.keys(overrides)) delete overrides[key];
      },
      verified: VERIFIED,
      resolved: RESOLVED,
      // True when the stored hash equals the hash of the label. This is the
      // check that makes a "resolved" label trustworthy.
      selfCheck(key) {
        const found = names.lookup(key);
        if (!found) return null;
        const id = GTA.hashKeyToId(key);
        if (!id) return null;
        return GTA.joaat(found.label).toString(16).padStart(8, '0') === id;
      }
    };
    return names;
  }

  GTA.fieldNames = { VERIFIED, RESOLVED, SAVE_FIELDS, createNames, readOverrides, writeOverrides, STORAGE_KEY };
})(window.GTA);
