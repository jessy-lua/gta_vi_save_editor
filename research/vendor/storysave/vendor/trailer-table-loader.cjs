'use strict';
const {makeEncodedOps,makeWordDecoder}=require('./encoded-trailer-ops.cjs');
function loadTrailerTables(binary,pe){
  const byteTable=Buffer.from(binary.subarray(pe.offset(0x5f459b0,0x20000),pe.offset(0x5f459b0,0x20000)+0x20000));
  let byteMask=0;for(const b of byteTable)byteMask^=b;for(let i=0;i<byteTable.length;i++)byteTable[i]^=byteMask;
  const offset=pe.offset(0x5f659b0,0x4f4c5),raw=binary.subarray(offset,offset+0x4f4c5);
  const length=Buffer.alloc(8);length.writeUInt32LE(0x90000);
  const expanded=require('./lzma/lzma_worker.js').LZMA_WORKER.decompress(Buffer.concat([raw.subarray(0,5),length,raw.subarray(5)]));
  const wordTable=Buffer.from(expanded);
  if(wordTable.length!==0x90000)throw new Error('Unexpected word table length');
  let wordMask=0;for(let i=0;i<wordTable.length;i+=2)wordMask^=wordTable.readUInt16LE(i);
  for(let i=0;i<wordTable.length;i+=2)wordTable.writeUInt16LE(wordTable.readUInt16LE(i)^wordMask,i);
  const byte=r=>binary[pe.offset(r)],check=(i,n)=>{if(!Number.isSafeInteger(i)||i<0||i>=n)throw new RangeError('Lookup outside reconstructed table');return i;};
  const ops=makeEncodedOps({mapByte:i=>byte(0x5fb4e80+i),lookupByte:i=>byteTable[check(i,byteTable.length)],lookupWord:i=>wordTable.readUInt16LE(check(i,wordTable.length/2)*2)});
  return {ops,decodeWord:makeWordDecoder(ops,i=>byte(0x5fbddd0+i)),metadata:{byteTableBytes:byteTable.length,wordTableBytes:wordTable.length,tablesWrittenToDisk:false}};
}
module.exports={loadTrailerTables};
