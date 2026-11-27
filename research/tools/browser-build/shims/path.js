const path = {
  join(...parts) { return parts.join('/').replace(/\/+/g, '/'); },
  dirname(p) { const i = String(p).lastIndexOf('/'); return i < 0 ? '.' : String(p).slice(0, i); },
  basename(p) { const i = String(p).lastIndexOf('/'); return i < 0 ? String(p) : String(p).slice(i + 1); },
  extname(p) { const b = path.basename(p), i = b.lastIndexOf('.'); return i < 0 ? '' : b.slice(i); },
  resolve(...parts) { return path.join(...parts); }
};
module.exports = path;
