// SPDX-License-Identifier: Apache-2.0
// The GTA VI save format names every settings field with a Jenkins one-at-a-time
// hash of the original field name. The hash is case sensitive: "fHealth" and
// "fhealth" hash differently, and only the exact casing used by the game
// reproduces the value stored in the save.
(function (GTA) {
  'use strict';

  GTA.joaat = function joaat(text) {
    const str = String(text);
    let h = 0;
    for (let i = 0; i < str.length; i++) {
      h = (h + str.charCodeAt(i)) >>> 0;
      h = (h + (h << 10)) >>> 0;
      h = (h ^ (h >>> 6)) >>> 0;
    }
    h = (h + (h << 3)) >>> 0;
    h = (h ^ (h >>> 11)) >>> 0;
    h = (h + (h << 15)) >>> 0;
    return h >>> 0;
  };

  GTA.hashHex = function hashHex(text) {
    return '0x' + GTA.joaat(text).toString(16).padStart(8, '0');
  };

  // "$0x0834e1d0" -> "0834e1d0"
  GTA.hashKeyToId = function hashKeyToId(key) {
    const match = /^\$0x([0-9a-fA-F]{8})$/.exec(String(key || ''));
    return match ? match[1].toLowerCase() : null;
  };

  GTA.idToHashKey = function idToHashKey(id) {
    return '$0x' + String(id).toLowerCase();
  };
})(window.GTA);
