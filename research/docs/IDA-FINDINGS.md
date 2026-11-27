# Format notes from the game executable

These notes come from reading `game_scarlett_master.exe` in IDA. They record
what was confirmed against the real save files and what is still open, so the
work can be picked up later without repeating it.

## The binary

| | |
| --- | --- |
| File | `game_scarlett_master.exe` (Xbox build `Gaming.Xbox.Scarlett.x64`) |
| Image base | `0x140000000` |
| PDB path in the binary | `X:/americas/src/sub_story/game/vs_project/Gaming.Xbox.Scarlett.x64/Build/master/game_scarlett_master.pdb` |

## The two blocks of a container

A connected storage container holds a `manifest` and two blocks:

- `Save Game Data` — the payload. It is an **ASAV container written by the
  game itself**, not by the platform.
- `Save Game Header` — a 296 byte structure, not an ASAV container.

The ASAV container is 368 bytes:

| Offset | Size | Content |
| --- | --- | --- |
| `0x000` | 8 | `"ASAV"` + format version `2` |
| `0x008` | 4 | kind: `1` story, `2` settings, `3` profile, `8` encrypted variant |
| `0x00C` | 4 | flags |
| `0x010` | 4 | flags, with `0x80` and `0x100` set for the encrypted kinds |
| `0x014` | 4 | offset of the payload, `0x170` |
| `0x018` | 4 | payload size |
| `0x01C` | 4 | capacity of the save buffer |
| `0x020` | 8 | timestamp |
| `0x028` | 256 | save name, UTF-16 |
| `0x128` | 42 | block name, ASCII (`SARC0015`, …) |
| `0x160` | 8 | blob id, opaque |
| `0x168` | 4 | total length of the block |

For the story slot the payload starts with a 16 byte nonce at `0x170` and the
ciphertext follows at `0x180`. The ciphertext length is a multiple of 16.

## The save signature — confirmed

The `Save Game Header` block is 296 bytes and carries two 32 bit hashes. The
game recomputes both on load and refuses the save when either one differs.

| Offset | Size | Content |
| --- | --- | --- |
| `0x00` | 4 | version, `6` |
| `0x04` | 4 | length of the data block |
| `0x08` | 4 | hash of the data block |
| `0x0C` | 4 | hash of the header |
| `0x10` | 8 | block id |
| `0x18` | 12 | slot values |
| `0x24` | 256 | save name, UTF-16 |

The hash is the Jenkins one-at-a-time hash with the avalanche finisher, but
the game reads the input as a **signed char**:

```c
uint32_t hash(const signed char *data, uint32_t len, uint32_t seed) {
  uint32_t h = seed;
  for (uint32_t i = 0; i < len; i++) {
    h = (h + data[i]) * 1025u;      // h + (h << 10)
    h ^= h >> 6;
  }
  return h;
}
uint32_t finish(uint32_t h) {
  h += h << 3;  h ^= h >> 11;  h += h << 15;
  return h;
}
```

The data hash covers the whole data block. The header hash chains fixed
ranges: block id (`0x10`, 8 bytes), name (`0x24`, 256 bytes), the three slot
values (`0x18`, `0x1C`, `0x20`) and the data hash (`0x08`). The version, the
size and the hash field itself are excluded.

Verified against all three containers of the real save: `Player` `v17`,
`SARC0015` `v3` and `SettingsProfileSettings` `v3`.

Relevant code:

| Address | What |
| --- | --- |
| `0x144DD1900` | the hash with the finisher |
| `0x144DD1920` | the one-at-a-time loop |
| `0x1428D1930` | chains the header ranges |
| `0x1428D1EA0` | writes the data block and the header |
| `0x1428D3410` | reads the pair back and rejects a mismatch |

## The story encryption — partly confirmed

The game encrypts the story slot itself.

| Address | What |
| --- | --- |
| `0x14289BAD0` | encrypts a block of an encrypted kind |
| `0x14289BBF0` | decrypts a block of an encrypted kind |
| `0x1428D0D60` | true for the kinds that are encrypted (`1` and `8`) |
| `0x144C117E0` | PKCS#7 padding, block size 16 |
| `0x1428D45E0` | padding size, `16 - (len & 15)` |

The cipher is a 16 byte block cipher with PKCS#7 padding, and it is
**not AES**. The block function `0x145612890` (encrypt) and `0x14560A710`
(decrypt) reverse the block, then convert every input byte into 3 bit
symbols through a table at `0x145FBD1D0`, and mix those symbols through
several rounds (`0x14560CFF0`, `0x14560D200`, `0x145604380`, `0x145604460`,
`0x145612630`). The AES T-tables that are also in the binary (`Te` at
`0x145FC1B20`, `Td` at `0x145FC2B50`) belong to other code.

The cipher keeps eight parallel sub contexts of 18 bytes each, and a 32 byte
key state in eight 32 bit words.

### Where the key is

The key is **inside the executable**, not on the console.

- The crypto service is created in `0x145CD3FB0` and its virtual table is at
  `0x1462FE5B0`.
- The service looks its key up in a two entry registry. The registry table
  lives at `0x1466FD160`, the key blobs at `0x1466FD190` (encrypt) and
  `0x1466FD310` (decrypt). The ids in use are `0x400000000` and
  `0x500000000`.
- A key blob starts with a four byte type tag, `0x65F27725` for the encrypt
  side and `0x6280D0D3` for the decrypt side.

Both blobs are 384 bytes and have the same layout:

| Offset | Size | Content |
| --- | --- | --- |
| `0x00` | 4 | type tag |
| `0x04` | 8 | length, `64` |
| `0x0C` | 100 | 3 bit packed stream, four rows of 66 symbols |
| `0x70` | 8 | zero, copied into the context as is |
| `0x78` | 56 | 3 bit packed stream, eight rows of 18 symbols |
| `0xB0` | 105 | zero padding |
| `0x119` | 97 | 3 bit packed stream, 258 symbols |

`0x145603F60` (encrypt) and `0x1456037A0` (decrypt) unpack the blob with
`0x14560ABB0` and `0x145601180`. Both are **3 bits per value**, read most
significant bit first, and a value that straddles a byte boundary takes the
high part from the first byte and the low part from the next. The unpacked
symbols are the eight sub contexts of the cipher.

The key state is then derived at run time: `0x145604580` hashes each sub
context against a salt table at `0x145FB4E80` through a byte table at
`0x1467E2080` that the game builds during start up, and `0x14560D410` folds
the result into the eight 32 bit key words.

### What is still open

1. The byte table at `0x1467E2080` is filled in at run time, so the key
   cannot be derived from the file alone. Reading it out of a running game,
   or finding the code that fills it, is the next step.
2. The round functions of the cipher have not been translated.
3. The nonce at `0x170` has not been traced back to its generator.

### Catching it in a running game

The cipher runs inside the game, so the fastest way to the plaintext is to
catch the game while it writes or reads a story slot. With the game loaded
in a debugger:

```text
bp 0x14289BAD0     ; encrypt a block of an encrypted kind
bp 0x14289BBF0     ; decrypt a block of an encrypted kind
bp 0x145612890     ; the cipher's encrypt block
bp 0x14560A710     ; the cipher's decrypt block
```

The addresses above are the ones from the IDA database, whose image base is
`0x140000000`. In a live process the game is mapped as
`victory_image_<hash>.dll`, so the runtime address is the RVA plus the
module base. The cipher's decrypt block takes the cipher text in `rcx`, the
length in `rdx` and the cipher context in `r8`.

This was done once, on a running game, and gave the cipher context:

| Offset | Size | Content |
| --- | --- | --- |
| `0x00` | 8 | length of the data being processed |
| `0x08` | 264 | four rows of 66 three bit symbols |
| `0x110` | 8 | eight bytes copied out of the blob |
| `0x118` | 144 | eight sub contexts of 18 symbols |
| `0x1A8` | 1 | flag |
| `0x1A9` | 64 | the working buffer |
| `0x1F0` | 8 | how much of the buffer is used |
| `0x1F8` | 32 | the derived key, eight 32 bit words |

The key that the game derived for the decrypt direction was

```text
d3 db 32 e0 03 e3 69 f3 86 98 ce e8 ff 4f 88 bb
1f de 06 12 be 08 38 5c 1e 7f a1 ef 9d cf c8 ab
```

The same unpacker, run over the decrypt blob, reproduces the rows that were
in the live context, which confirms the bit order of the three bit reader.

### What the round functions need

The cipher's rounds hash the symbols with two tables that the game builds
during start up, so they cannot be read out of the file:

- `byte_1467E2080`, 256 bytes, built in `0x145601240` from two large
  read only streams by xor.
- `word_146E09530`, 0x90000 bytes, built in the same function from a
  compressed read only blob that is unpacked by `0x145603730` and then
  whitened.

A full offline decryptor therefore needs those two builders, the five round
functions and the key derivation, all of which are now identified.


## Driving IDA again

The IDA MCP server on `127.0.0.1:8737` exposes `open_database`,
`execute_python`, `reference` and `list_databases`. `tools/ida-client.mjs` is a
small client for it:

```bash
node tools/ida-client.mjs list                       # the available tools
node tools/ida-client.mjs py analysis.py             # run IDAPython from a file
node tools/ida-client.mjs call open_database '{"path":"D:/Games/game_scarlett/game_scarlett_master.exe.i64"}'
```

`execute_python` runs against the database that is already open in the IDA
window, so the binary does not have to be reopened.

## The blob identifier

The 8 byte value at `0x160` of the ASAV header is not a checksum. Sixteen
algorithms over nine ranges were tried and none reproduces it, so the editor
leaves it alone.

## Field names

The settings profile stores every key as the Jenkins one-at-a-time hash of
the original field name. The hash is **case sensitive**. Note that the field
name hash treats the input as **unsigned** bytes — it matches the plain
`joaat` implementation — while the save signature hash above reads the input
as a signed char. Two different byte conventions, two different call sites.

`webapp/js/core/joaat.js` implements the field name hash, and
`webapp/tools/resolve-structural.mjs` recovers names by hashing candidates
and comparing them with the hashes seen in a save.
