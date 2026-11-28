// The eight state slots that seed the trailer pipeline and the tokens that
// encode a fresh state back into the 144-byte word block. Values here are
// operation selectors, not secret parameters — the state itself comes from
// the image's setup payload via decodeState.

export const ENCODE = [
  0x1200000311bn, 0x12000005adan, 0x1200000165en, 0x12000001c25n,
  0x12000006781n, 0x120000045d1n, 0x1200000203an, 0x1200000650dn
];

export const NORMALIZE = [
  0x40012000000c39n, 0x40012000001215n, 0x400120000043dan, 0x40012000004b94n,
  0x40012000003ec6n, 0x40012000005f00n, 0x40012000002385n, 0x400120000023e8n
];

export function decodeSlot(tables, input, slot) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= 8 || input.length < 18) {
    throw new RangeError('Invalid state slot.');
  }
  const work = new Uint8Array(40);
  tables.ops.shifted(NORMALIZE[slot], input, input, work);
  return tables.decodeWord(work);
}

/** Decode the eight 18-byte slots of the setup state into eight words. */
export function decodeState(tables, state) {
  if (state.length < 0x1a8) throw new RangeError('Truncated state.');
  return NORMALIZE.map((_, i) => decodeSlot(tables, state.subarray(0x118 + i * 18, 0x118 + (i + 1) * 18), i));
}
