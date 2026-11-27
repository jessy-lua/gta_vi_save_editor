// SPDX-License-Identifier: Apache-2.0
// Byte helpers. Everything in this app works on Uint8Array so the same code runs
// in a browser, in Node (tests) and inside Electron's renderer.
(function (GTA) {
  'use strict';

  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8');

  const bytes = {
    utf8(text) {
      return encoder.encode(String(text));
    },
    text(data) {
      return decoder.decode(data instanceof Uint8Array ? data : new Uint8Array(data));
    },
    hex(data) {
      const view = data instanceof Uint8Array ? data : new Uint8Array(data);
      let out = '';
      for (let i = 0; i < view.length; i++) out += view[i].toString(16).padStart(2, '0');
      return out;
    },
    unhex(text) {
      const clean = String(text).replace(/[^0-9a-fA-F]/g, '');
      const out = new Uint8Array(clean.length >> 1);
      for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
      return out;
    },
    base64(data) {
      const view = data instanceof Uint8Array ? data : new Uint8Array(data);
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < view.length; i += chunk) {
        binary += String.fromCharCode.apply(null, view.subarray(i, i + chunk));
      }
      return btoa(binary);
    },
    unbase64(text) {
      const clean = String(text).replace(/[^A-Za-z0-9+/=]/g, '');
      const binary = atob(clean);
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
      return out;
    },
    concat(parts) {
      let total = 0;
      for (const part of parts) total += part.length;
      const out = new Uint8Array(total);
      let at = 0;
      for (const part of parts) {
        out.set(part, at);
        at += part.length;
      }
      return out;
    },
    equal(a, b) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
      return true;
    },
    u32(data, at) {
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      return view.getUint32(at, true);
    },
    setU32(data, at, value) {
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      view.setUint32(at, value >>> 0, true);
    },
    // Shannon entropy in bits per byte. Used to tell structured payloads apart
    // from encrypted ones.
    entropy(data) {
      const counts = new Uint32Array(256);
      for (let i = 0; i < data.length; i++) counts[data[i]]++;
      let entropy = 0;
      for (const count of counts) {
        if (!count) continue;
        const p = count / data.length;
        entropy -= p * Math.log2(p);
      }
      return entropy;
    },
    printableRatio(data) {
      let printable = 0;
      for (let i = 0; i < data.length; i++) {
        const byte = data[i];
        if (byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte <= 126)) printable++;
      }
      return data.length ? printable / data.length : 0;
    },
    sha256Hex(data) {
      // Synchronous SHA-256 is not available in every browser without a
      // dependency, so this is only used for display and never for trust.
      return null;
    }
  };

  GTA.bytes = bytes;
})(window.GTA);
