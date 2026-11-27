# Handoff — GTA VI (Scarlett) story-slot decrypt/re-encrypt

Compact handoff. Editor deliverable: `webapp/`. IDA DB: `D:\Games\game_scarlett\game_scarlett_master.exe.i64` (base `0x140000000`), IDA MCP `127.0.0.1:8737`. Game image = exe byte-for-byte, so RVA math holds: `live = image_base + (va - 0x140000000)`.

## 1. Status
- Save signature (296-byte header, JOAAT-style) — **done & verified** (`js/core/signature.js`, 43/43 tests, browser check 34/34).
- Key derivation — **done & verified** (`work/derive.py`): `aaea10472ccc7c03e451096fab5c7ef48ab43643bdcc06d44261b0ff692bb13a`.
- Header checksums — **done & verified** (see §5).
- Story payload codec — **done as far as symbols go** (see §6/§7): table driven 3-bit symbol unpack in `js/core/cipher.js`, wired into the editor. Still open: turning those indexes into the decoded text/values (§8).

## 2. Settled
- RAGE crypto service is **MAC-only** (`sub_1428D4530`/`...480` → setkey→process→finalize; `sub_14560A930` accumulates 3-bit symbols, no plaintext ever produced). The story block is handed to it verbatim; `sub_1428D3410` only `memcpy`s it.
- Story block: ASAV header (0x170) + payload. `kind=1`, `flags=3`, `flags2=0x180`. Other kinds are plaintext: kind=2 settings = JSON, kind=3 player = 16-byte-record binary.
- Key derivation bugs fixed in `derive.py`: tail writes `out[count2+j]`; missing `sub_145604580` fold step; constants `400120000027CA`/`400120000034EA` taken from disassembly only (decompiler lied).
- Story payload shape: length always multiple of 16; identical 46-byte prefix across saves; position-aligned, non-chained (2–8% exact agreement in every bucket); flat autocorrelation up to lag 2048; no ECB block repetition. Simple transforms (XOR with derived key at any phase, nibble swap, block reversal 2/4/8/16, index XOR/add) do **not** decode it → real keyed 16-byte block mixing, consistent with live-observed `sub_145645D70` (16 input bytes → 4 state words → round tables at RVA `0x60C1BE0`…`0x60C57E0`).

## 3. Save container layout (per slot dir)
```
<prefix>\<name>\vN\
  manifest   plain text: <name> <name> "Save Game Data" "Save Game Header"
  0          Save Game Data: ASAV header (0x170) + payload
  1          Save Game Header: exactly 296 (0x128) bytes
```
`\1` layout: `+0=6`, `+4=size of \0 file`, `+8=data checksum (LE)`, `+0xC=header self-checksum (LE)`.

## 4. ASAV header (`\0`, 0x170 bytes)
```
+0x00  magic "ASAV", version 2
+0x08  kind (1 story / 2 settings / 3 player)
+0x0C  flags  (story=3)
+0x10  flags2 (story=0x180)
+0x14  payload offset = 0x170
+0x18  payload size  (≈ file size − 39, slightly inconsistent)
+0x1C  capacity
```

## 5. Header checksums (verified 10/10 blocks)
```python
def fold(data, n, seed):
    r = seed & 0xFFFFFFFF
    for i in range(n):
        b = data[i]; v = b - 256 if b > 127 else b
        t = (1025 * ((r + v) & 0xFFFFFFFF)) & 0xFFFFFFFF
        r = (t ^ (t >> 6)) & 0xFFFFFFFF
    return r
def full(data, n, seed):
    v0 = fold(data, n, seed)
    x = (9 * v0) & 0xFFFFFFFF; x ^= x >> 11
    return (32769 * x) & 0xFFFFFFFF
# data checksum:   full(data_file_bytes, len(data_file), 0)  -> LE @hdr+8
# header self:      chain over hdr[16:24](8), hdr[36:36+256](256), hdr[24:28](4),
#                  hdr[28:32](4), hdr[32:36](4), hdr[8:12](4), each seeded by prev
#                  -> LE @hdr+0xC
```

## 6. Story payload model (live capture)
The story payload is **not** an XOR/block cipher — live capture shows a **bit-packed symbol stream** unpacked into node structs. Paired capture this session:

| buffer | zeros | bytes < 8 | printable | entropy |
| --- | --- | --- | --- | --- |
| working buffer (copy of payload) | 0.003 | 0.037 | 0.385 | ~8.0 |
| decoded node array A | 0.333 | 1.000 | 0.000 | low |
| decoded node array B | 0.735 | 0.802 | 0.063 | low |

Every decoded byte in array A is `< 8`, i.e. **3-bit symbols** — matching `sub_14560A930`. Decode = read packed bits, emit small symbol values through the round tables; node bodies are copied verbatim into structs afterwards.

Observed read path (this session, base `0x7FFE1AA70000`):
1. Parser entry (RVA `0x28D0450`): `rcx` = out struct, `rdx` = raw ASAV block; header verified `ASAV` v2 / kind=1 / flags=3 / flags2=0x180 / payload off `0x170` / size `0x4825F` / capacity `0xFCE90`. Payload bytes at `rdx+0x170` are byte-identical to the on-disk payload (same 46-byte prefix), so disk bytes *are* the encoder input.
2. `rep movsb` in `vcruntime140`: copies `payload + 0x1080` (len `0x47090`) verbatim into a zero-filled working buffer — staging memcpy, no transform.
3. Node fill loop at RVA `0x560AB3C` (`movzx ecx,[r14+rax]` / `mov [rdx+rax+1A9],cl`, count = `r8`): copies each node's bytes verbatim from the working buffer into the node array at `struct + 0x1A9`; header/pointer fields live before `+0x1A9`.

Still unknown: how packed bits map to the symbol arrays (plain 3-bit MSB/LSB unpack of the working buffer scored only ~0.14 vs decoded arrays, near chance) — extraction uses the keyed round tables, not raw bit slicing.

## 7. Codec as implemented
`sub_14560A710` is the unpacker. Per 16-byte chunk, bytes are consumed **back to front**; every byte indexes the pair table at RVA `0x5FBB980` (two rows × 256 entries × 3 bytes) with `3 * byte + k`, `k = 0..2`, and emits six 3-bit symbols per lane from `(entry & 7, entry >> 3)`. Row 0 feeds lane `low`, row 1 feeds lane `high`; both are kept because the game scales them separately when it fills the node arrays. All 1536 entries are `< 64`, both halves of every entry fit in three bits, and the 256 twelve-symbol rows are pairwise distinct (0 collisions), so a byte is identified by its symbols and encoding is exact.

Implemented shape:
- `GTA.cipher.decode(payload)` → `{ low, high }`, `SYMBOLS_PER_BYTE = 6` symbols per lane per byte, chunk order reversed, short last chunk left padded.
- `GTA.cipher.encode(lanes, length, edited)` → packed bytes. Unedited groups hit an exact map lookup; edited groups pick the row matching the edited positions and agreeing on as many remaining symbols as possible, lowest row index on a tie. Byte length is preserved, so all container size fields stay valid.
- The game folds the two symbols of one table read in base 8 (see the `(x ^ (8 * byte)) << 8` mixing in `sub_145604380`/`sub_145604580`), so one read is a plain number `0..63`: `entry = (entry & 7) + 8 * (entry >> 3)`. A packed byte therefore yields six of them, three per lane (`VALUES_PER_BYTE = 6`, `VALUE_MAX = 63`).
- `GTA.cipher.entriesOf(byte)` returns those six numbers for one byte, straight out of the table, without going through the symbol arrays.
- `GTA.storySlot.total(payload)` = `payload.length * VALUES_PER_BYTE`, the number of value slots. `inspect(payload)` reports body size, value count and entropy.
- `GTA.storySlot.values(payload, { limit, from, filter })` is the editor window: rows `{ index, hash, offset, slot, lane, type, value }`, one row per table read. `index` is the place of the read in the body, `hash` is that place written the way a save writes the key in front of a field (`$0x00000000`, eight hex digits), `lane` is `low` or `high`, `slot` is the read inside the lane, `type` is `number` and `value` is the number itself. `from` pages through the body; a numeric `filter` scans the whole body and keeps the rows holding that number, `from` then skipping matches. `matching(payload, wanted)` counts those matches so the toolbar can count pages.
- `GTA.storySlot.applyPatches(payload, patches)` takes `{ index, value }` with `value` in `0..63`; the lane and the read come from `index`. The value is written as the symbol pair of its read, then the lanes are packed again. Untouched bytes come back identical, so the length and every size field stay as they were. A value that no byte of that read carries falls back to the closest row, which is why a target taken from the body itself is exact.
- Editor: the story panel (`renderStory`/`storyRow`) lists the reads as ordinary field rows — key and optional name on the left, one editable number in the middle, `number · byte 0x…` on the right, in the same `row-label`/`row-value`/`row-path` layout the decoded-save table uses — plus a find-by-number box and Previous/Next paging (`STORY_ROWS = 24`). `applyChanges`/`exportBlock` rebuild the payload with `asav.replacePayload` and re-sign with `signature.resign`.
- Table extraction: `node work/tables.mjs` prints the hex blob and checks `cipher.js` is in sync. Probes: `node tools/probe-story-decrypt.mjs` (symbol stats against the game image) and `node tools/probe-story-decode.mjs` (scores every candidate reading of the body against the decoded reference `D:\ps5_decoded_save\SARC0000`: cosine similarity of the character frequencies, the share of characters the reference ever uses, the density of the `":"` separators, and how many `$0x` hash keys the reading spells out; the reference holds 59 distinct characters over 1.59 M of JSON). Measured so far: the best reading of the body reaches 0.55 agreement against a baseline of about 0.08, and no reading has yet produced a single exact key, so the panel lists the numbers rather than pretending to know the text behind them.

Verified on the real story block: payload at `0x180`, 255936 bytes (multiple of 16), decode gives six symbols per byte per lane, every symbol `< 8`, mean ~3.5, so every table read sits below 64; encode(decode) is byte identical, and every `entriesOf(byte)` equals the base-8 fold of its lane symbols. Suites: `node tests/run-tests.mjs` and `node tools/browser-check.mjs`.

## 8. Goal and plan

**Goal:** fully unpack the story body into *normal* values — the shape of
`D:\ps5_decoded_save\SARC0000`: `{"$0x7a47cb05":{"$0x029bbf82":{"$0x2d2c7d8c":930.047974,"$0x2e4a1cda":15}}}`.
Real hashes, real bool/float/int values, editable per row. The current six-numbers-per-byte
list (§7) is only an intermediate view, not the deliverable.

**Acceptance anchors** (must come out of the decoder exactly): money in pocket `19958`,
home storage `2726`. Both are in this save; the decoded text has to show those two numbers
under their hashes. Second check: the decoded text must be plain JSON whose keys match the
`$0x<8 hex>` shape and whose charset stays inside the ~59 characters the reference uses.

Launch **only** via
`D:\bak\source\xbox\AnyXboxX\target\release\anyxboxx.exe run --game-dir D:\Games\game_scarlett --auto-a`.
It sets the `VICTORY_*` env and spawns the window-owning `anyxboxx`/`victory` child; a
hand-rolled env produced no window. Attach x64dbg to the window-owning child. Timing that is
now known: the child loads **game settings first**, and the **story** block only 15–90 s later,
so arm the breakpoints, resume, and expect the story hit inside that window (keep each pause
≤ ~30 s). Read the image base from `ListModules`, pick the big `victory-image-*.dll`
(~`0xB06D000`; several small peers also load), then compute live = base + (IDA VA − 0x140000000):
- parser `0x7FFE1D560450` (RVA `0x28D0450`)
- writer `0x7FFE1D561EA0` (RVA `0x28D1EA0`)
- hash core `0x7FFE202D5D70`/`0x7FFE202D627E` (RVA `0x5645D70`/`0x564627E`)
- node fill loop `0x7FFE2007AB3C` (RVA `0x560AB3C`)

Arm HW breakpoints, resume with `erun` (never `run` — passes `0xC000001D` for the `monitorx`/`clzero` trap). Keep pauses ≤~30 s (watchdog). Right after attach, delete the auto-added `[Normal]` TLS-callback breakpoints (nvppex, nvwgf2umx, shlwapi, …) — they otherwise consume every resume. Expect `TARGET_EXITED` after long pauses; relaunch and re-arm.

### Live capture recipe
1. Click **Continue / Load** → halts at parser entry. Read `rcx`/`rdx`, confirm the header fields above.
2. Swap the parser BP for a HW **read** watchpoint on the working-buffer copy (`payload + 0x1000`, or the dst buffer once the staging memcpy is seen). Resume.
3. Click **Continue / Load** again. At the node fill loop (RVA `0x560AB3C`) read `r14+rax` (packed source) and `rsi+rax+0x1A9` (decoded array) with the *same* index, plus `r8` for length — that aligned pair is what to model symbol extraction from.
4. Click **Save Game** (pause menu) → hits writer at `0x7FFE1D561EA0` (`mov r8d, 0x128` header size) — confirms write path.

Only needed if a live check is wanted again: the codec itself is offline.

### Plan
1. **Character mapping.** The unpacker emits indexes `< 64`; the reference text uses 59
   distinct characters, so each index is very likely one character index. Read the alphabet
   straight out of the image: the printable run at DLL file offset `0x615b960`
   (` !"#$%&'()*+,-./0123456789:;<=>?@ABC…`, 95 characters) is the only alphabet-like table in
   the image; recompute its RVA from the section headers when a live address is needed. Test
   `char = run[index]` and `char = chr(index + 32)` against the head
   of the decoded reference (`{"CodeSaveBlocks":[` …) with `node tools/probe-story-decode.mjs`,
   which now scores by charset coverage, `":"` density and exact `$0x` key count. Pick the
   assembly whose decoded head actually reads like that reference head.
2. **Read order.** Confirm chunk order (back-to-front), lane interleaving and whether the two
   lanes feed one alternating character stream, against the same head comparison. Highest
   score wins; do not accept a reading that produces no exact `$0x…` keys.
3. **Implement** the text decode in `js/core/cipher.js` (indexes → characters) and parse the
   resulting JSON into typed fields in `js/core/story-slot.js`, reusing the `jsav` field/row
   model. Keep `encode()` so edits repack with identical byte length, and keep resigning on
   apply/export.

## 9. Pipeline replay — verified parts and what is still open

`node tools/trace-check.mjs` now replays the image functions mechanically against dumps of the
live lookup tables (`work/live*-*.bin`, taken at module base + RVA while the game is paused).
Three findings change the earlier plan above:

- **The file copies of `byte_1467E2080` and `word_146E09530` are unusable.** The file has 16
  seeded bytes and `ffff` padding; the running image has full tables filled at load time and
  the filled bytes differ between launches. Only the live dumps reproduce the game's output.
  `word_146E09530` is read as little-endian 16-bit words, not bytes.
- **The lane fold truncates.** `sub_1456046B0` / `sub_1456048C0` write the first six-symbol
  group into an `int` + `int16`, but each of the next fifteen groups into a single `int`, so
  the gather sees `6 + 15 * 4 = 66` bytes, not `16 * 6 = 96`. With that fix, the replay of
  `sub_14560A710` reproduces the 66-byte packed array that was read live at the writer entry
  **byte for byte**, for the captured sixteen-byte input chunk. `foldBytes` merges
  `(state & 0xF8) ^ a[i] ^ ((weight[i] << 3) ^ b[i]) << 8`; `packWords` uses the word table
  with `state & 0xFF8` (no mask in its tail stage).
- **The writer merge is exact for a full chunk.** Feeding the captured packed array into
  `sub_14560A4B0`'s copy branch produces the row `00 03 06 02 06 06 07 04 …`, which is the
  row the live struct held immediately after the call. A before/after pair confirms it.

Open: the captured *before* window of that call contains four rows that no chunk of the save
files reproduces with the copy branch; the live struct counter runs ahead of the input file
offset (295616 at file offset 295552), so the game evidently continues one writer state
across several containers. A later live capture showed the unpacker is entered with `a2 = 48`
(three sixteen-byte chunks per call) and the writer counter advances by sixteen per chunk;
the chunks immediately before the captured one are therefore not guaranteed to come from the
same container as its input bytes. The replay therefore cannot yet line up its four-row window with
the live checkpoint, and the cascade in `sub_1456094A0` that turns four rows into the decoded
node buffer has not been transcribed. Anchors `19958` and `2726` are consequently still not
visible in decoded output; the story panel remains the symbol/value view from `story-slot.js`.
`node tools/fit-symbols.mjs` checks the obvious shortcut: the replayed flushed stream has
about **1.414 characters of decoded JSON per symbol**, and no simple per-symbol map
(alphabet index, `chr(symbol + 32/48/64)`, shifts or strides) scores above noise (best 4.15%
against the decoded reference). The `sub_1456094A0` cascade is therefore required; there is
no single-character substitution to port instead.

## 10. Serializer located (IDA xrefs)

The decoded JSON is assembled by three separate layers, all found from string xrefs:

- `sub_1428AEBD0` is the canonical-JSON validator. It hashes the exact literals
  `{"CodeSaveBlocks":[\r\n`, `"],\r\n\"ScriptSaveBlocks\":[\r\n"` and `"]\r\n}"` from
  `a1`'s index arrays (20-byte records), i.e. it checks the shape of the decoded file, not
  the packed payload.
- `sub_1440692C0` writes `"$0x%08x":` and `sub_14406C3D0` writes `"$data":`; these are the
  JSON writers that emit the key/value pairs of the reference file.
- The top-level driver `sub_14560A930` calls the unpacker in batches of
  `min(a2, (-counter) & 0x3f)` bytes (hence `a2 = 48` at counter 295616), then folds the
  node buffer at `struct+280` (via `sub_145604580` + `sub_145604AD0` into `struct+504..532`)
  and calls `sub_145600780(struct+504, struct+425)`. `sub_145604AD0` uses table
  `byte_145FBBF80` to turn an 18-byte node block into eight four-bit nibbles packed into a
  32-bit word — this is where hash digits and numeric digits are recovered.
  `sub_145600780` then combines those eight words with 64 accumulated plain bytes into
  the 64 decoded values for one batch.

So the complete offline path is: replay pipeline → `sub_1456094A0` → `sub_145604AD0` →
`sub_145600780` → the JSON writers. Only the first step is ported so far. The next concrete
task is to transcribe `sub_145604AD0` (small) and `sub_145600780` (large but mechanical),
then capture their live input/output to verify them before touching the browser code.

## 11. Ported nibble decoder, open verification

`decodeNibbles()` in `tools/trace-check.mjs` now transcribes `sub_145604AD0`: it folds an
18-byte node block through `0x12000002E3D` and `0xC00F000C01A08`, then loops eight times
through `0x4000001062` / `0x801000080491C` / `0x40000061A3`, reading the static nibble table
`byte_145FBBF80` (DLL file offset `0x5FBAD80`) to assemble eight four-bit digits into a
32-bit word. Sanity calls on zero and sequential blocks return `aa566956` and `cb4d66cd`.

Live verification of this one function is still open: a hardware breakpoint at its entry
does hit about 18 s after launch, but the target exits before the capture can be read. The
code-xref search for the JSON writers found only `RUNTIME_FUNCTION` data references, so the
writers are called indirectly; the decoded file is not emitted anywhere on disk either.

Next: capture `sub_145604AD0`'s input/output with a fast-resume logging breakpoint, then
trace the indirect caller of `sub_1440692C0` from the live writer state.

A byte search for the address of `sub_1440692C0` found exactly one copy at `0x1465A0438`:
it is slot 13 of a virtual-function table starting at `0x1465A03D0`. The JSON writers are
therefore reached through a vtable, which is why no direct code xref exists. The table's
other entries (`sub_14406F750`, `sub_14406CD90`, …) belong to the same JSON writer object.

The writer/parser bridge is also virtual: `sub_1428AEB70` validates a decoded JSON buffer with
`sub_1428AEBD0` and then parses it with `sub_1428AF230`; its only references are vtable/data
entries. `sub_14406CC20` is the constructor of the JSON-writer object (vtable `off_1465A03D0`,
stream at `+8`, record array at `+56`, count at `+52`). No non-virtual caller of the JSON
writer exists in the analysis, so its input must be reached through a live vtable call.

## 12. C harness — call the game's own code (supersedes hand ports)

`tools/harness.c` (compile with
`& 'C:\Program Files\LLVM\bin\clang-cl.exe' /O2 /D_CRT_SECURE_NO_WARNINGS /Fe:work\harness.exe tools\harness.c`,
run from `webapp/`) maps `victory-image-…dll` at its preferred base `0x140000000`, copies the
PE sections, patches the runtime tables from `work/live-*.bin`, and calls functions by RVA
through plain function pointers. The Windows x64 calling convention matches the game's
`__fastcall`, so **no function needs to be reimplemented**. This is the tool to use from now
on; the partial JS ports in `tools/flush-port.mjs` were removed.

Verified with the harness:
- `sub_14560A710` (unpack), `sub_1456094A0` (flush), `sub_145604AD0` (nibble decode) all
  execute standalone; a 256 KB story payload yields 32,040 recovered 32-bit words.
- The top-level `sub_14560A930` processes only `(-counter) & 0x3f` bytes through the unpacker
  and then copies 64-byte blocks through `sub_145600780`, which is a SHA-256-style compression
  (state at `struct+504`, K constants at `dword_145F458B0`). `sub_14560CC30` finalizes it.
  **This chain is the save hash/signature, not the value decoder.**
- No known hash from the decoded reference (`7a47cb05`, `029bbf82`, …) and none of ~47,000
  numeric forms from that reference appear among the recovered words, and no JSON text appears
  in the struct. Stop treating the unpack/flush/nibble path as the semantic decode.
- The save-header parser `sub_1428D0450` copies the 368-byte ASAV header and checks a hash;
  it does not decrypt the payload.

Next: locate the function that consumes the payload bytes from `+0x180` (xrefs to the parser's
header struct / the key derivation `aaea1047…`) and call it from the harness.

The JSON writers belong to a generic serialization framework: `sub_145A7DE40` registers
`xml`, `json`, `rbf` and `pso` formats (ids 1–4) through `sub_145A7E0B0`, and
`sub_145BBC190` is the factory for the JSON writer. No save-specific code path reaches these
functions by a static xref, so the payload is most likely read directly through that framework
rather than converted to text by the codec functions above. Reproducing the decoded reference
therefore needs the framework's reader for the `pso`/binary format, not more fold transcription.

## 13. Save loader confirmed (no JSON is produced on load)

`sub_1428D3410` is the save loader: it reads the container parts, matches `"Save Game Header"`
(296 bytes) and `"Save Game Data"`, validates the header through `sub_1428D0450`, and then does
`memcpy(*(a1 + 1616), data, length)` — the **raw payload is copied verbatim** into the save
object. No function in this path decodes the payload to JSON text. Gameplay therefore reads
the binary object stream directly, which is why the codec functions we traced belong to the
signature/hash path and why the decoded reference file must come from a separate serializer.

This confirms that a real-value editor needs either the binary object format (`pso`/rbf
reader) or a differential pair of saves; guessing from low 16-bit coincidences is unsafe.

## 14. Integrated working editor (story values are readable and editable)

The offline codec from `D:\bak\source\xbox\save-related\gta6-save-editor` is now integrated in
`vendor/storysave/` (its own `lib/` and `vendor/`). `tools/storysave.mjs` bridges it:

```
node tools/storysave.mjs inspect <slot-file>
node tools/storysave.mjs edit <slot-file> --set cash=15000 --set stash=8000 \
     --set clockMinute=23 --out work/edited.viss
```

It opens `D:/Games/game_scarlett/game_scarlett_master.exe` as **data only** (SHA-256
`e95020b2…08993`) and decodes the whole story: 16-byte counter-mode block protection → LZ4
block → indexed JSAV. Verified on `SARC0014` v18: `cash=11893`, `stash=7988`, clocks,
checkpoint, position, completion and ammo stacks; an edit round-trip produced
`cash=15000`, `stash=8000`, `clockMinute=23` and re-verified after writing. A dedicated
`tests/storysave-check.mjs` covers the round-trip (3/3).

All hashes from every repository under `D:\bak\source\xbox\save-related` are now collected by
`tools/collect-all-hashes.mjs` (Python dicts in `save-garage`, TSVs in all three projects):
1,366,152 pairs, including `$0x24d043f2` → `ScriptSaveBlock`. The browser copy is
`js/data/hash-names.js`; the full map is `data/hash-index.json`.

The codec is also bundled for the plain browser in `js/core/storysave-browser.js` (esbuild,
with small Node shims and the embedded iced wasm). Browser mode needs no server: select the
Xbox title image once, then a raw slot blob; the slot is decoded immediately on selection,
edit values, and **Write edited slot** exports a signed `.viss`; **Export signed save** saves
the untouched signed slot. The Electron build needs no clicks either: selecting a story
container auto-decodes it. The bundle is covered by `tests/browser-codec-check.mjs`.

After a successful decode the old packed-symbol table is hidden: the story panel shows one row
per real field with its stored `$0x…` hash, the name resolved by `field-names.js` (verified /
resolved / 1.36 M-hash database tier), its type (`number`) and an editable value. The entries
`cash`, `stash`, clocks, checkpoint and ammo stacks are the supported real fields.

In the Electron build the codec is exposed to the renderer through `gta:storyInspect` and
`gta:storyEdit` in `electron/main.js` and `preload.js`. The story panel now has a "Story slot —
real values" card: paste the relative blob path (or open a story container), press **Decode
slot**, edit `cash`, `stash`, clocks and ammo, then **Write edited slot** (optionally to a new
path). No HTTP server is used; the plain browser build shows a notice instead.

The full GTA VI hash database from `D:\bak\source\xbox\save-related\gta6-hash-database` is
copied into `data/hash-database/` (68 MB, 1,364,728 known hashes) and merged by
`tools/build-hash-index.mjs` into `data/hash-index.json` plus a 258 KB browser subset
`js/data/hash-names.js`. `field-names.js` now uses that database as a third naming tier.

Both suites stay green (43 tests, 34 browser checks), plus 3 integration checks.
4. **Render** the story panel exactly like SettingsProfile: hash → resolved name from
   `js/data/field-names.js` → type → editable value, using the existing `renderRow` row style.
5. **Verify** `19958` and `2726` appear in the decoded view for this save, edit one, apply,
   reload and confirm it survives on disk and the signature still verifies.
6. Re-run `node tests/run-tests.mjs` and `node tools/browser-check.mjs`, keep both green, and
   align README.md §story with the final shape. Remove the scratch probe once settled.

## 9. Settled (do not re-derive)
- ASAV header layout, 296-byte Save Game Header, JOAAT signature (`js/core/signature.js` green).
- Three run-time tables + offline formulas (`work/cmp_tables.py`).
- RAGE crypto service is MAC-only; full setkey→process→finalize chain.
- Key derivation + blob layout + 3-bit reader (verified live).
- `sub_1428D0450` parses header only; `sub_1428D1EA0` writes; `sub_1428D3410` reads + validates hashes.
- Header checksums (§5), verified 10/10.
- AES tables are not standard AES; AES with derived key does not decrypt the payload.
- The story body carries no field names: hashing the 78 known names and scanning the block found no match (`tools/probe-story-values.mjs`), so story values are addressed by lane and index, and labels only come from a decoded JSAV artifact.

## 10. Live-game notes
- Attach after window up; use HW BPs only (INT3 in `.text` trips code-integrity).
- `erun` not `run`; watchdog 30 s; `bc` clears all BPs.
- Image base changes per run — compute addresses in a script.
- `VICTORY_DEBUG_PAUSE` env is set by the launcher; manual recipe is obsolete.
