'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const expected = 'e95020b2fa4a721db3df59fdecf75621730ac559d8835252f6c3b658d5a08993';

// The public codec describes one exact title image. Never execute its code.
function openImage(file) {
  if (!file || fs.statSync(file).size > 256 * 1024 * 1024) throw Error('Select the supported Xbox title image.');
  const binary = fs.readFileSync(file);
  if (crypto.createHash('sha256').update(binary).digest('hex') !== expected) throw Error('Unsupported title image fingerprint.');
  const nt = binary.readUInt32LE(60), optional = nt + 24;
  const first = optional + binary.readUInt16LE(nt + 20), sections = [];
  for (let i = 0; i < binary.readUInt16LE(nt + 6); i++) {
    const at = first + i * 40;
    sections.push({base:binary.readUInt32LE(at+12), size:binary.readUInt32LE(at+16), raw:binary.readUInt32LE(at+20)});
  }
  function offset(rva, size = 1) {
    const s = sections.find(x => rva >= x.base && rva + size <= x.base + x.size);
    if (!s) throw Error('Codec data range outside title image.');
    return s.raw + rva - s.base;
  }
  const table = offset(binary.readUInt32LE(optional + 112 + 3*8));
  const end = table + binary.readUInt32LE(optional + 116 + 3*8);
  function procedure(rva) {
    for (let p = table; p < end; p += 12) {
      if (binary.readUInt32LE(p) === rva) {
        const length = binary.readUInt32LE(p+4) - rva, start = offset(rva,length);
        return binary.subarray(start,start+length);
      }
    }
    throw Error('Codec procedure is missing.');
  }
  return {binary,pe:{offset,procedure}};
}

function readModel(pe) {
  const iced = require('../vendor/iced/iced_x86.js');
  const fmt = new iced.Formatter(iced.FormatterSyntax.Intel);
  Object.assign(fmt,{hexPrefix:'0x',hexSuffix:'',uppercaseHex:false,uppercaseKeywords:true,
    memorySizeOptions:iced.MemorySizeOptions.Always,showBranchSize:false,ripRelativeAddresses:true,
    smallHexNumbersInDecimal:false,branchLeadingZeros:false});
  const rows = [];
  try {
    for (const rva of [0x560ddf0,0x560db40,0x560df50,0x560e140,0x560e6c0,0x560ec40,0x560eef0,0x560f1a0,0x560f320,0x5613250]) {
      const decoder = new iced.Decoder(64,pe.procedure(rva),0);
      decoder.ip = 0x140000000n + BigInt(rva);
      try {
        while (decoder.canDecode) {
          const ins = decoder.decode();
          try {
            const args = Array.from({length:fmt.operandCount(ins)},(_,i)=>fmt.formatOperand(ins,i));
            rows.push({at:ins.ip,op:fmt.formatMnemonic(ins).toLowerCase(),args,ripTarget:ins.ipRelMemoryAddress});
          } finally { ins.free(); }
        }
      } finally { decoder.free(); }
    }
  } finally { fmt.free(); }
  return rows;
}
module.exports={openImage,readModel};
