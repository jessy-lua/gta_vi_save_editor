# ViceForge — GTA VI Save Editor

[![Make release](https://github.com/jessy-lua/gta_vi_save_editor/actions/workflows/release.yml/badge.svg)](https://github.com/jessy-lua/gta_vi_save_editor/actions/workflows/release.yml)

A local, offline editor for Grand Theft Auto VI saves. One codebase that runs
identically as a web app and as an Electron desktop app: open one save file,
edit values, save. Nothing is uploaded anywhere.

![ViceForge with a story slot open and one value changed — the money row shows the original balance and the save is pending](docs/editor.jpg)

## What it opens

One file at a time — no folder workflows in the primary UI:

| File | What it is |
| --- | --- |
| `SARC…\vN\0` (or any story ASAV) | The encrypted story data block of a Victory slot |
| `.viss` | A portable StorySave archive (manifest + blobs + SHA-256) |
| `.asav` | A raw ASAV block (story, settings profile or player profile) |
| `.jsav` | A fully decoded, indexed JSAV document |

### Story slots (SARC0000–0015)

The story payload is protection (a 16-byte table-driven block cipher in
counter mode) → LZ4 block → indexed JSAV v3 document, sealed with a 32-byte
integrity trailer. The editor decodes it, maps the corroborated editable
fields, and re-encodes and re-signs on save:

- **Money** — bed stash and wallet cash, through the save's own corroborated
  wallet/statistic/ledger relationships. Limits come from the save; edits
  update their mirrors together or are refused.
- **World** — clock and checkpoint time.
- **Ammo** — uniquely identified registered stacks.
- **Save data** — title, slot id, timestamp.
- Any numeric value in the tree (the index table is fixed up automatically).

Saving writes a **new version folder** (`vN+1`) beside the latest one or a
`.viss` archive — the original file is never modified.

### Settings profile (SettingsProfileSettings~)

A hash-keyed JSON payload. Every edit keeps the exact byte length by
balancing whitespace, so container bookkeeping stays valid; the 296-byte
companion header is re-signed after every write.

### Player profile (Player~)

Binary property table — shown read-only with a hex map.

## Hash keys

Every `$0x…` key is a Jenkins one-at-a-time hash of a field name. The Hash
Lab computes hashes as you type; the built-in dictionary (5,200+ names from
the community database) labels keys as verified or likely.

## Releases

Releases are fully automated. In the repo's **Actions** tab, pick
**Make release → Run workflow** and it will:

1. bump the version (`1.0 → 1.1 … 1.9 → 2.0 → 2.1 …`), commit and tag it;
2. build the desktop app on three runners — **Windows x64** (NSIS installer
   + portable zip), **Linux x64** (AppImage + tar.gz) and **macOS Apple
   Silicon** (dmg + zip);
3. publish a GitHub release with the artifacts and their SHA-256 checksums.

The version lives in `package.json` and shows in the header next to the
wordmark; the app itself never ships a dev or stale number, because every
release build is cut from the tagged commit.

Manual desktop builds stay available: `build-electron.bat` (Windows) and
`build-electron.sh` (macOS/Linux).

## Running

```bash
npm install
npm run dev        # web app on http://localhost:5180
npm test           # vitest: unit tests + golden-fixture integration tests
npm start          # Electron desktop app (uses dist/, or the dev server)
npm run build      # production build to dist/
```

### Electron

`npm start` loads `dist/index.html` (build first). For development:
`VITE_DEV_SERVER_URL=http://localhost:5180 npx electron .`
In desktop mode, saving writes the new version folder directly next to the
loaded slot; in browser mode, saving exports a `.viss`/`.asav` file or asks
for the slot folder to write `vN+1` into.

## Layout

```
src/
├── core/            format engine — no DOM, shared by web and Electron
│   ├── bytes.js         byte helpers + pure-JS SHA-256
│   ├── joaat.js         Jenkins one-at-a-time (exact-case, lowercase, signed)
│   ├── signature.js     the 296-byte Save Game Header + its two hashes
│   ├── asav.js          the 0x170 ASAV block container
│   ├── lz4.js           raw LZ4 block decode/encode
│   ├── protection.js    block transform + counter mode
│   ├── jsav.js          indexed JSAV v3 parse + numeric patching
│   ├── tables.js        static codec tables (see below)
│   ├── story-codec.js   protection → LZ4 → JSAV + trailer signer
│   ├── story.js         metadata, side header, open/seal/rebuild
│   ├── schema.js        editable-field bindings (money/clock/ammo)
│   ├── inventory.js     inventory rows in the story document
│   ├── money.js         bank accounts + the bed-stash mapping
│   ├── settings.js      byte-preserving settings JSON edits
│   ├── container.js     victory folders + .viss archives
│   ├── names.js         hash-name dictionary
│   ├── image.js         title-image table extraction (build-time only)
│   ├── trailer/         sha256 continuation, encoded ops, word codec,
│   │                    arithmetic model, trailer generator
│   └── data/            codec-tables.bin + trailer-program.json
├── ui/              session state + renderers (ViceForge design)
├── platform/        file access: web File System Access API ↔ Electron bridge
├── styles/          the design's CSS, split by concern
electron/            main process + preload bridge
tests/               vitest: synthetic units + golden-fixture integration
tools/               build-tables.mjs, build-hash-names.mjs
```

### Static codec tables

`src/core/data/codec-tables.bin` (~790 KB) holds every table the codec needs
— protection tables, trailer tables and the fixed static-memory spans the
arithmetic model reads. The app therefore runs **without the game
executable**. To regenerate it for a new supported image build:

```bash
node tools/build-tables.mjs "D:/Games/game_scarlett/game_scarlett_master.exe"
```

`trailer-program.json` is the instruction listing of the ten allowlisted
trailer procedures, executed by the pure-JS arithmetic model in
`core/trailer/model.js` — no native code runs, ever.

## Correctness

The pipeline is verified byte-for-byte against a reference implementation on
real saves: decoding all six story slots of a live save, field edits
(money, clocks, ammo), resealing, `.viss` archives and the reconstructed
296-byte headers all match the reference output exactly. `npm test` runs
53 tests, including golden-fixture integration tests that are skipped when
the fixtures are absent.

## Credits

- Format knowledge: the research folder's reverse-engineering notes and the
  three reference repositories (save-garage, gta6-save-editor,
  gta6-hash-database).
- Hash dictionary: derived from the gta6-hash-database project's TSVs via
  `tools/build-hash-names.mjs`.
- `/research` and `/references` are gitignored and never committed.
