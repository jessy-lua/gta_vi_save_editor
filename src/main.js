// Entry point: load the codec tables, build the codec, start the app.

import './styles/fonts.css';
import './styles/base.css';
import './styles/panels.css';
import './styles/overlays.css';
import './styles/savegarage.css';

import { createTables } from './core/tables.js';
import { createCodec } from './core/story-codec.js';
import { createApp } from './ui/app.js';
import { toast } from './ui/ui.js';
import { platform } from './platform/files.js';
import { APP_VERSION } from './version.js';

import tablesUrl from './core/data/codec-tables.bin?url';

async function boot() {
  let codec = null;
  try {
    const res = await fetch(tablesUrl);
    if (!res.ok) throw new Error(`codec tables: HTTP ${res.status}`);
    const tables = createTables(new Uint8Array(await res.arrayBuffer()));
    codec = createCodec(tables);
  } catch (e) {
    toast('Codec failed to load: ' + e.message, 'danger');
  }

  const app = createApp({ codec });
  document.getElementById('brandVersion').textContent = APP_VERSION;
  document.querySelector('#abSub').textContent =
    platform === 'electron'
      ? 'Desktop mode — saves write new version folders directly.'
      : 'Browser mode — everything stays local; nothing is uploaded.';
  // Test hook for the automated browser checks — dev builds only; never in
  // a production bundle.
  if (import.meta.env.DEV) {
    window.__viceforgeDebug = {
      openBytes: (name, bytes) => app.openBytes(name, bytes),
      session: () => app.state.session,
      sealCurrent: async () => {
        const s = app.state.session;
        const sealed = await s.seal();
        return { bytes: sealed.data, head: sealed.head, changes: sealed.changes.length };
      }
    };
  }

  // The app is up: drop the boot skeleton.
  document.body.classList.remove('booting');
  document.getElementById('bootSkeleton')?.remove();
}

boot();
