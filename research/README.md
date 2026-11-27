# GTA VI Save Editor (Xbox)

A local, offline editor for the Grand Theft Auto VI Xbox connected storage
save. It lives inside the SaveRift `gta-vi` plugin folder and reuses the
format knowledge that the plugin already established.

**Open `index.html` in Chrome or Edge.** There is no build step, no server and
no network access.

```
webapp/
├── index.html              open this
├── app.css
├── js/
│   ├── core/               format code, no DOM
│   ├── data/               the field name dictionary
│   ├── platform/           browser and Electron storage adapters
│   └── ui/                 the interface
├── electron/               desktop shell for the future build
├── docs/                   what was read out of the game executable
├── tests/                  node test runner
└── tools/                  format probes and the browser check
```

## What it edits

The Xbox connected storage save is a set of containers. Each container holds a
`manifest` and two blocks: `Save Game Data` (an ASAV container) and
`Save Game Header`.

| Container | Payload | Editable |
| --- | --- | --- |
| `SettingsProfileSettings~…` | JSON settings profile | Yes, field by field |
| `Player~…` | binary property table | Yes, by offset |
| `SARC0015~…` | encrypted story slot | No, see below |

Every container also holds a `Save Game Header` block. The editor never edits
it by hand; it rebuilds it after every write. See the next section.

### The settings profile is fully editable

The payload is a nested JSON document. Every key is the Jenkins one-at-a-time
hash of the original field name, so `$0xb80c6ae8` is `audio` and
`$0xee190b4e` is `sfxLevel`. The editor shows the recovered name next to the
hash and keeps the hash visible so nothing is hidden behind a guess.

Names are marked with a confidence chip:

- **verified** – published by the SaveRift `gta-vi` plugin, or confirmed
  against it.
- **resolved** – recovered by hashing candidate names against the hashes in
  the save. A 32 bit hash can collide, so these are suggestions.
- **custom** – a name you gave the field yourself. Renames are stored in the
  browser and win over everything else.

### The save signature

Every container has a `Save Game Header` block of exactly 296 bytes. The game
recomputes its contents every time it loads a save and refuses the save when
something does not match, so an edited data block is worthless without an
edited header.

| Offset | Size | Content |
| --- | --- | --- |
| `0x00` | 4 | format version, always `6` |
| `0x04` | 4 | length of the data block |
| `0x08` | 4 | hash of the data block |
| `0x0C` | 4 | hash of the header |
| `0x10` | 8 | block id |
| `0x18` | 12 | slot values |
| `0x24` | 256 | save name, UTF-16 |
| `0x124` | 4 | reserved |

Both hashes are the Jenkins one-at-a-time hash with the usual avalanche
finisher, chained over fixed byte ranges. One detail matters: the game reads
the input as a *signed* char, so bytes above `0x7f` subtract from the running
value instead of adding to it. The field name hash of the settings profile is
the same algorithm but reads its input as unsigned, so the two must not be
mixed up.

The data hash covers the whole `Save Game Data` block. The header hash covers
the block id, the name field, the three slot values and the data hash, in
that order. The version, the size and the hash field itself are left out.

The editor rebuilds both hashes after every write and verifies them by reading
the files back. `node tools/probe-signature.mjs` checks the pair of every
container in the save folder without writing anything.

### The story slot is packed, not text

The body of `SARC0015` has a flat byte distribution: 8.00 bits per byte,
no repeated 16 byte block and no coincidence peak, and no standard compressor
(zlib, gzip, deflate, brotli, zstd, lz4, xz, lzma) decodes it. The body starts
at offset `0x180`; the 16 bytes before it look like a nonce.

The game executable says what it is. The body is a packed stream: every stored
byte indexes a lookup table inside the executable and yields six small numbers,
which is why the bytes look random while the numbers they stand for do not. The
story panel shows those numbers as an ordinary field table — one row per number,
with the place of the number as its key (`$0x00000000`, written the way a save
writes the key in front of a field), the editable number from 0 to 63, and its
type and byte in the right column. Known keys get their name over the key, as in
the other panels. A number box finds a value by its number and Previous/Next walk
through the body. Editing one value only rewrites its own byte, so the block keeps
its size and the game still accepts the save.

The story body carries no field names, so its values are listed by their place in
the body. For a labelled view of the gameplay fields, open a **decoded** artifact:
the `memory.dat` a decoder such as GarlicSaves produces, either on its own or
inside the ZIP archive it exports. That file is a JSAV save, and the editor
lists the fields the plugin published for it (`Health`, `Armour`, `Position`,
`Items`, `Properties`, `Vehicles`, `Balance`, `Progress`,
`relationshipLevel`), edits them, and exports the result as a new `memory.dat`
or a new archive with every other entry untouched.

### Every edit keeps the byte length

The ASAV header stores the payload size, the container header stores the file
size and the sibling `Save Game Header` block stores the size of the block it
describes. An edit that changed the length would have to rewrite all of that
bookkeeping, so the editor never does. Instead:

- A JSON value that gets shorter is padded with insignificant whitespace.
- A JSON value that gets longer borrows the whitespace the file already has.
  If there is not enough, the edit is refused with a clear message.
- A gameplay number has to occupy the same number of characters as the number
  it replaces.

Only the payload bytes change. Every other byte of the block, and every other
block in the container, is left exactly as it was.

## Writing a change

1. Pick the save folder with **Open save folder**.
2. Choose a container on the left.
3. Change a value. It appears under **Pending changes**.
4. **Apply changes** writes the block.

Before anything is written, the original block is copied to
`gta-backups/<timestamp>/…` inside the save folder. The **Backups** button
lists them and can restore or delete them. After the write the editor reads
the file back and compares it with what it intended to write.

The `Save Game Header` block is written in the same step and is rebuilt from
the new data block, so the signature stays valid. When the browser cannot
write to the save folder, **Export block** downloads both blocks for the same
reason.

The container's 8 byte blob identifier is left untouched. It is not a checksum:
no CRC, xxHash, FNV, Murmur, MD5 or SHA variant over the payload reproduces
it, so it is an opaque value and rewriting it would be a guess.

## Browser support

| Browser | Folder access | Writing |
| --- | --- | --- |
| Chrome, Edge | File System Access API | Direct, with backup |
| Firefox, Safari | Directory input | Read only, export a block instead |

`file://` is treated as a secure context, so the File System Access API works
when the page is opened straight from disk.

## The desktop build

The renderer is the same `index.html`. Electron only adds file system access:

```bash
cd webapp
npm install
npm start
```

`electron/main.js` opens the save folder that `electron/preload.js` exposes
through `window.gtaBridge`, and `js/platform/storage.js` picks that adapter up
automatically. The folder can be changed from the **Open save folder** button
and is remembered between runs.

## Tests

```bash
node tests/run-tests.mjs     # format logic against the real save, read only
node tools/browser-check.mjs  # drives the real interface in a headless browser
node tools/probe-signature.mjs # checks the save signature of every container
node tools/screenshot.mjs     # writes docs/*.png
```

The browser check copies the save to a temporary folder, edits it there and
verifies that the original is untouched.

`GTA_SAVE_ROOT` overrides the save folder for the tests and the probes.

## Probes

The format facts in this editor came from the tools in `tools/`:

- `probe-integrity.mjs` – shows that the container identifier is not a
  checksum.
- `probe-encoding.mjs` – shows that the story body is encrypted rather than
  compressed.
- `probe-signature.mjs` – recomputes the two hashes of every container and
  reports whether the pair on disk still verifies.
- `probe-story-cipher.mjs` – finds the two key blobs of the story cipher in
  the game executable and unpacks them.
- `resolve-structural.mjs` – recovers field names by hashing candidates and
  comparing them with the hashes observed in a save.

## Scope

This is an editor, not a save manager. It does not talk to a console, does not
decrypt the story slot and has not been tested against a save that the game
accepted. Keep the backup and test a change on a copy first.
