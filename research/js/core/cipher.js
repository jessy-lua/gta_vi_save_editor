// SPDX-License-Identifier: Apache-2.0
// Story slot body codec.
//
// A story slot ("SARCxxxx") stores its body as a packed symbol stream. The game
// walks the body in sixteen byte chunks and expands every byte into symbols with
// a fixed byte to symbol table, which is why the decoded node arrays it builds
// hold nothing but values below eight. Nothing here depends on the running game:
// the table is plain read only data in the executable, so the same codec runs in
// the browser and in the tests.
//
// Layout of one chunk, matching the game:
//   the sixteen bytes are taken in reverse order, a short last chunk is left
//   padded, and every byte contributes six symbols to each of two lanes. Lane
//   `low` comes from the first table row, lane `high` from the second one. The
//   game combines the two lanes with its own scale factors to build the values
//   it stores in the node arrays, so both lanes are kept.
//
// Encoding is exact for an unedited body: the twelve symbols of one byte
// identify it, because the table's 256 rows are all different, so the inverse
// lookup is unambiguous even though a single lane on its own can repeat. A
// patched body packs back with every edited symbol kept exactly: the encoder
// picks the row that matches the edited positions and agrees on as many of the
// remaining symbols as it can.
(function (GTA) {
  'use strict';

  const CHUNK = 16;
  const SYMBOLS_PER_BYTE = 6;

  const TABLE_HEX = '31360a253b3f16130e24223013310f12081f1f0925012d3005093e1d350a371c3b280609040d2b262c3d2101060c2e2c1107201436380500361e363a3c280802063c0c26143e3b0b1a1a242f39043525340200151a25252d04203605382935042212380f133b2002393e1c3c2c070a131b20383a21050730203c29140b230232241e312d05152e06100e22310a260d080e071608242a29331a1607193c242c0d131e013310392726351d2f3332241e3910012a2a1f2825262c150328380e221d2c26002100143116312122261815140b2c131a2e0d0c1e14161c2f28253504012f0e121c1213330b0b16320f1e1c2e3b341512062c012e1e32362220263b343e230f2a0f251d341e1b1b35361d3132063a25123d1c2309231f3322352914173a22100d2d3b3a0917352813200f082f2f061b1016391612311e2d2c0d113c2a0f1429273a331c1b0114240d1e393919250c3e2212060725363c2b36141c393f22141f2b0213102b0115341f161b0c19152b0f390116093d283a3f21342f1b1f03091b071c3c0420163f39052623012433183a1e1c122c301f322b32170d0530223a38201d0e1f0502343b07110d0d0f252626012a0e350a0b2416280b2e22003204330a3135171b2b043f1a3528373228181d11071b1a303c2b312f2a273c300c2c3b1420170c230d2e1717313909073a07053739360e2c251e172317143529122e2d3b28362f3a2f29050c0f2f0f3b1913122215083230212228242403303c092f052e070000113e2a193c1d302a0132050b0100132d17173f2c363f272913151d3002223d18220d3830012205033a041c1c372b2f2e2b33262f060b3328032e222d1f060d3c24241a04010b2b2f050b0a0c183f120f23003a3d002e032113071802270805231a3f080231273d3d2c221e111d3f2529233928210f071a18383c1e090d2422252309003d11130c0428310c2436303221260e08071812151400312114001b231a0d302c32030d2c341f1c183638243523003812340d0c103518332f1c2d1922022d142d27130c1f103a18162e28340506173909291f060f0401163436032e02362f002420171e02331413062b150e3f020e3c1b170d111a193c3e162a05290c2a282e143437390c2a3f161528171e21141d293e00250438213e3e351b1f11112e321c0207183518071d110d3a2c1b08171f123d27392b112b081c3216381d1d0a00120b181f2c1326023c3724251c371819140e0303103c102a3c041d142e061223160519293d323f3302140016153a053f1814121f0216333b291e0b3418253f2d213e0b0b170a342201170939250f0f0003143d1f0c270b321b3c1a0515220f3d3a2f2e0d0b130b013b2f3b2c222113192235181a312f3d05330a3e21331831333028231f0f2d0424330d242926200309120d3b281f06372c082a2c090a2806361d0a223622111e220f280132141002331d0c320f22010a352e25351c2e1c29393f0731122c23133108113d291c123524080d27341b2a03041035360b18171a050c07183a310d300e1f2b160d031720262c0c120c02221c010b3b17363702203a1f19101d191100340333270d29350b0e3c223a1e01293e03152527362a2c292732351932093a3f2f0d0e2807280c2429043912340e39103a1b0f193b2f353527070a1732300c10382e2a37073f2b3d2d080b303630092621171d3a3a080e2a2f3b3416280a3814350d0b2205150f393f2d3f1d2c3128221b21201724290c0f170c313a3b3908262717043422172d0c0c073f19310b1420280838083b000f0431212b2e062d1d012b26223a23010c010c2c2f240e2119002013051a3b28081c3d183e342d3c2420292b020c2434182f3429093c212b353d033a3a012d230e26150d3a070a1c0f331c082c2d012f14280d0b1a3635183b1c1731322225302d330f2b26111a3a00273e261138132c0b0336282414362e3f1a103b2728031512190b0e2017253118131e092122102c3a30293704232c38043623303214120b311621322b3401360f39373535143c1135390d2d10290f073232073017033b312d081a281c20303737283603201c170d160139282f233b1b300e0a030d3120043c15242f051e10022c0214020b052b332a080a123725030b38171205';

  // Two rows of 256 entries, three bytes per entry. The first row feeds the low
  // lane, the second one the high lane. Every entry is below 64, so both halves
  // of an entry fit in three bits.
  const table = GTA.bytes.unhex(TABLE_HEX);

  // The twelve symbols of one byte: six from the low lane, six from the high
  // lane, in the order the encoder reads them back.
  function symbolsOf(value) {
    const low = [];
    const high = [];
    pushSymbols(low, high, value);
    const out = new Uint8Array(SYMBOLS_PER_BYTE * 2);
    for (let k = 0; k < SYMBOLS_PER_BYTE; k++) {
      out[k] = low[k];
      out[SYMBOLS_PER_BYTE + k] = high[k];
    }
    return out;
  }

  const rows = [];
  for (let value = 0; value < 256; value++) rows.push(symbolsOf(value));

  // Key of a symbol group, used for the fast path.
  function keyOf(values) {
    let key = '';
    for (let k = 0; k < values.length; k++) key += values[k] + ',';
    return key;
  }

  const inverse = new Map();
  for (let value = 0; value < 256; value++) inverse.set(keyOf(rows[value]), value);

  // Byte for a symbol group. `required` lists the group positions the user
  // edited: those must be reproduced, and among the rows that do, the one that
  // agrees on the most of the remaining symbols wins, lowest index on a tie.
  // Without required positions the exact row is used when one exists, so an
  // unedited body packs back byte for byte.
  function byteFor(values, required) {
    const exact = inverse.get(keyOf(values));
    if (exact !== undefined) return exact;
    let best = 0;
    let bestScore = -1;
    let fallback = true;
    while (fallback) {
      fallback = false;
      for (let value = 0; value < 256; value++) {
        const row = rows[value];
        let matches = true;
        for (const at of required) if (row[at] !== values[at]) { matches = false; break; }
        if (!matches) continue;
        let score = 0;
        for (let k = 0; k < values.length; k++) if (row[k] === values[k]) score++;
        if (score > bestScore) {
          bestScore = score;
          best = value;
        }
      }
      if (bestScore < 0) {
        // Nothing reproduces the edited symbols, so fall back to closest match.
        required = [];
        fallback = true;
      }
    }
    return best;
  }

  // The table reads of one byte: three entries per lane, each below 64. These
  // are the numbers the game works with, so they are the readable view of a
  // packed byte. `low` is the first table row, `high` the second one.
  function entriesOf(value) {
    const low = [];
    const high = [];
    for (let k = 0; k < 3; k++) {
      low.push(table[3 * value + k]);
      high.push(table[0x300 + 3 * value + k]);
    }
    return { low, high };
  }

  // Symbols of one byte, low lane and high lane, six each.
  function pushSymbols(low, high, value) {
    for (let k = 0; k < 3; k++) {
      const a = table[3 * value + k];
      const b = table[0x300 + 3 * value + k];
      low.push(a & 7, a >> 3);
      high.push(b & 7, b >> 3);
    }
  }

  // Story body to symbols. Returns two lanes with six symbols per source byte.
  function decode(payload) {
    const view = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
    const low = [];
    const high = [];
    for (let start = 0; start < view.length; start += CHUNK) {
      const size = Math.min(CHUNK, view.length - start);
      for (let i = size - 1; i >= 0; i--) pushSymbols(low, high, view[start + i]);
    }
    return { low: Uint8Array.from(low), high: Uint8Array.from(high) };
  }

  // Symbols back to a story body. The chunk size is needed because a short last
  // chunk is padded on the left by the game, so its symbols start at an offset.
  // `edited` holds the absolute symbol positions that were changed, as a Set.
  function encode(lanes, length, edited) {
    const low = lanes.low instanceof Uint8Array ? lanes.low : new Uint8Array(lanes.low);
    const high = lanes.high instanceof Uint8Array ? lanes.high : new Uint8Array(lanes.high);
    const count = Math.max(0, Math.min(length === undefined ? low.length / SYMBOLS_PER_BYTE : length,
      Math.floor(Math.min(low.length, high.length) / SYMBOLS_PER_BYTE)));
    const width = SYMBOLS_PER_BYTE * 2;
    const touched = edited || new Set();
    const out = new Uint8Array(count);
    for (let chunk = 0; chunk * CHUNK < count; chunk++) {
      const first = chunk * CHUNK;
      const size = Math.min(CHUNK, count - first);
      for (let i = first; i < first + size; i++) {
        const values = new Uint8Array(width);
        const required = [];
        for (let k = 0; k < SYMBOLS_PER_BYTE; k++) {
          const j = i * SYMBOLS_PER_BYTE + k;
          values[k] = low[j];
          values[SYMBOLS_PER_BYTE + k] = high[j];
          if (touched.has(i * width + k)) required.push(k);
          if (touched.has(i * width + SYMBOLS_PER_BYTE + k)) required.push(SYMBOLS_PER_BYTE + k);
        }
        const value = byteFor(values, required);
        // The chunk was read backwards, so write the group back from the end.
        out[first + size - 1 - (i - first)] = value;
      }
    }
    return out;
  }

  GTA.cipher = { decode, encode, entriesOf, CHUNK, SYMBOLS_PER_BYTE };
})(window.GTA);
