'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {openImage} = require('./image.cjs');
const {createBodyCodec} = require('../vendor/story-body-codec.cjs');
const {createTrailerGenerator} = require('../vendor/trailer-generator.cjs');
const {parseDocument,patchNumbers} = require('../vendor/jsav-document.cjs');
const {encodeBlock} = require('../vendor/lz4-encode.cjs');
const stash = require('../vendor/decoded-editor/stash-profile.cjs');
const {readInventories}=require('../vendor/checker/inventory-model.cjs');
const H=0x170;
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function check(ok,message){if(!ok)throw Error(message);}
function jenkins(bytes,seed=0){
  let h=seed;
  for(const v of bytes){h=(h+(v<128?v:v-256))>>>0;h=(h+(h<<10))>>>0;h^=h>>>6;}
  h=(h+(h<<3))>>>0;h^=h>>>11;return (h+(h<<15))>>>0;
}
function headerHash(data){const h=Buffer.from(data.subarray(0,H));h.fill(0,352,356);return jenkins(h,0x4bf672ed);}
function slotOK(s){return /^SARC00(?:0[0-9]|1[0-5])$/.test(s);}
function metadata(a){
  check(a.length>=H+48 && a.toString('ascii',0,4)==='ASAV','Expected a packed ASAV story file.');
  check(a.readUInt32LE(4)===2 && a.readUInt32LE(8)===1 && a.readUInt32LE(12)===3,'Unsupported ASAV version, kind or storage mode.');
  check(a.readUInt32LE(16)===384 && a.readUInt32LE(20)===H,'Unsupported ASAV header layout.');
  const stored=a.readUInt32LE(24)-H, plainSize=a.readUInt32LE(28)-H;
  check(stored>0 && plainSize>=16 && plainSize<=16*1024*1024 && a.readBigUInt64LE(360)===BigInt(a.length) && H+stored+16-stored%16+32===a.length,'Invalid story sizes or padding span.');
  check(headerHash(a)===a.readUInt32LE(352),'ASAV header checksum mismatch.');
  const slot=a.toString('latin1',296,304);check(slotOK(slot) && a[304]===0,'Unsupported story slot name.');
  const raw=a.toString('utf16le',40,296), stop=raw.indexOf('\0');
  check(stop>=0 && raw.slice(0,stop).isWellFormed(),'Invalid story title.');
  const percent=a.readFloatLE(344);
  return {slot,title:raw.slice(0,stop),savedUnixSeconds:a.readBigUInt64LE(32).toString(),
    completionPercent:Number.isFinite(percent)&&percent>=0&&percent<=100?percent:null,
    storedBytes:stored,decodedBytes:plainSize,bytes:a.length,sha256:sha(a)};
}
function sideHeader(a,original){
  const b=original?Buffer.from(original):Buffer.alloc(296);
  check(b.length===296,'Expected a 296-byte Save Game Header.');
  b.writeUInt32LE(6);b.writeUInt32LE(a.length,4);b.writeUInt32LE(jenkins(a),8);
  a.copy(b,16,32,40);a.copy(b,24,340,344);a.copy(b,28,24,32);a.copy(b,36,40,296);
  let h=0;for(const [start,end] of [[16,24],[36,292],[24,28],[28,32],[32,36],[8,12]])h=jenkins(b.subarray(start,end),h);
  b.writeUInt32LE(h,12);return b;
}
function codec(file){const im=openImage(file);return {body:createBodyCodec(im),sign:createTrailerGenerator(im)};}
function key(name){return '$0x'+jenkins(Buffer.from(name)).toString(16).padStart(8,'0');}
function schema(doc){
  const numbers={},fields={},bindings={},states={};
  function block(group,id){
    const arr=doc.root[group+'SaveBlocks'],wrapper=key(group+'SaveBlock');
    const offsets=arr.map((v,i)=>v[wrapper] && Object.hasOwn(v[wrapper],id)?i:-1).filter(i=>i>=0);
    if(offsets.length!==1)return null;
    const path=[group+'SaveBlocks',offsets[0],wrapper,id];
    return {value:arr[offsets[0]][wrapper][id],path};
  }
  function number(name,paths,max){
    if(paths.some(p=>!p))return;
    const hits=paths.map(p=>doc.numbers.get(JSON.stringify(p)));
    if(hits.some(h=>!h||!/^(0|[1-9]\d*)$/.test(h.token)||h.value>max||h.value!==hits[0].value))return;
    numbers[name]=hits[0].value;fields[name]={value:hits[0].value,min:0,max};bindings[name]=paths;
  }
  const clocks=['$0x765fb4e3','$0x5399d3f4'].map(id=>block('Code',id));
  for(const [name,max] of [['Hour',23],['Minute',59],['Second',59]]){
    number('clock'+name,clocks.map(c=>c && [...c.path,key('GameClock'+name)]),max);
  }
  const checkpoint=block('Script',key('ScriptTimeOfDayCheckpoint'));
  for(const [name,max] of [['Hour',23],['Minute',59]]){
    number('checkpoint'+name,[checkpoint && [...checkpoint.path,'$0x45a134ec',key('TimeOfDayCheckpointData'),key(name+'s')]],max);
  }
  const completed=block('Script',key('ScriptGameCompletion'))?.value?.['$0x45a134ec']?.['$0x7ed0c5af'];
  if(Array.isArray(completed))states.completionRecords=completed.length;
  const pos=block('Code',key('PlayerPed'))?.value?.[key('Position')];
  if(pos && ['$x','$y','$z'].every(k=>Number.isFinite(pos[k])))states.playerPosition=[pos.$x,pos.$y,pos.$z];
  const flag=block('Code','$0x940e954d')?.value?.[key('IsCheckPointSave')];
  if(typeof flag==='boolean')states.isCheckpointSave=flag;
  let wallet;
  try{wallet=stash.resolve(doc);const r=stash.report(wallet);for(const n of ['stash','cash'])if(r.editable[n])fields[n]={value:r.balances[n],min:0,max:r.limits[n]};}catch{/* The real Prologue samples lack a unique corroborated mapping. */}
  // Restrict edits to a single, registered loose stack in the observed item slot.
  // The maxima are observed quantities, not an assertion about engine-wide caps.
  const catalog={ammo_pistol:100,ammo_rifle:300,ammo_smg:300,ammo_shotgun:100,ammo_sniper:80,ammo_revolver:100};
  let inventories=[];
  try{inventories=readInventories(doc);}catch{/* Unknown inventory variants keep their original bytes. */}
  for(const inv of inventories){
    for(const [item,limit] of Object.entries(catalog)){
      const hash=jenkins(Buffer.from(item)),rows=inv.rows.filter(r=>r.itemHash===hash);
      if(rows.length!==1)continue;
      const row=rows[0];
      if(!row.registered||row.equipped||row.parentKind!=='external'||row.slotHash!==2953934914||row.quantity<1||row.quantity>limit)continue;
      const id='item.'+inv.inventoryIndex+'.'+item;
      bindings[id]=[row.quantityPath];fields[id]={value:row.quantity,min:1,max:limit,label:'Inventory '+inv.inventoryIndex+' · '+item.replaceAll('_',' ')};
    }
  }
  return {fields,bindings,states,wallet};
}
function indexed(plain){
  const doc=parseDocument(plain);
  const tableEnd=16+20*doc.entries.length;
  check(plain.length%16===0 && plain.length-doc.end<16 && plain.subarray(tableEnd,doc.start).every(b=>b===0),'Unsupported JSAV alignment or index padding.');
  let end=doc.start;
  for(const [i,e] of doc.entries.entries()){
    const label='$0x'+plain.readUInt32LE(e.at).toString(16).padStart(8,'0');
    const fields=e.value?.[key(i<doc.codes?'CodeSaveBlock':'ScriptSaveBlock')];
    check(e.start>=end && fields && Object.keys(fields).length===1 && Object.hasOwn(fields,label),'Invalid JSAV indexed block identity or ordering.');
    end=e.start+e.size;
  }
  return doc;
}
function openStory(a,c){
  const meta=metadata(a);
  if(!c)return {meta};
  check(c.sign(a.subarray(0,-32)).digest.equals(a.subarray(-32)),'Story integrity trailer mismatch.');
  const {plain,padded}=c.body.decode(a),doc=indexed(plain);
  check(c.body.crypt(padded).equals(a.subarray(H,-32)),'Protected payload roundtrip mismatch.');
  return {meta,plain,doc,mapping:schema(doc)};
}
function seal(header,plain,c){
  const packed=encodeBlock(plain),pad=16-packed.length%16;
  const encrypted=c.body.crypt(Buffer.concat([packed,Buffer.alloc(pad,pad)]));
  header.writeUInt32LE(H+packed.length,24);header.writeUInt32LE(H+plain.length,28);
  return sealEncrypted(header,encrypted,c);
}
function sealEncrypted(header,encrypted,c){
  header.writeBigUInt64LE(BigInt(H+encrypted.length+32),360);header.writeUInt32LE(headerHash(header),352);
  const covered=Buffer.concat([header,encrypted]);return Buffer.concat([covered,c.sign(covered).digest]);
}
function fromDecoded(template,opened,raw,donorHeader,c){
  check(donorHeader.length===H && donorHeader.toString('ascii',0,4)==='ASAV' && [1,2].includes(donorHeader.readUInt32LE(4)) && donorHeader.readUInt32LE(8)===1 && donorHeader.readUInt32LE(12)===3 && donorHeader.readUInt32LE(20)===H && headerHash(donorHeader)===donorHeader.readUInt32LE(352),'Invalid donor ASAV story header.');
  const donorSlot=donorHeader.toString('latin1',296,304);
  check(slotOK(donorSlot) && donorHeader[304]===0 && (donorSlot==='SARC0015')===(opened.meta.slot==='SARC0015'),'Donor header and Xbox template must have the same slot class.');
  // Community decoded exports may have short NUL padding after a JSON edit.
  const source=parseDocument(raw);check(raw.length-source.end<=15,'Unexpected trailing JSAV storage.');
  const plain=Buffer.alloc(Math.ceil(source.end/16)*16);raw.copy(plain,0,0,source.end);
  const doc=indexed(plain);
  check(doc.codes===opened.doc.codes && doc.scripts===opened.doc.scripts && doc.entries.every((e,i)=>plain.subarray(e.at,e.at+12).equals(opened.plain.subarray(opened.doc.entries[i].at,opened.doc.entries[i].at+12))),'Decoded donor has different indexed block identities or flags.');
  const header=Buffer.from(template.subarray(0,H));
  donorHeader.copy(header,32,32,296); // timestamp and UTF-16 slot title
  donorHeader.copy(header,340,340,352); // donor slot summary, including the completion float
  const percent=header.readFloatLE(344);check(Number.isFinite(percent)&&percent>=0&&percent<=100,'Invalid donor completion summary.');
  const data=seal(header,plain,c),checked=openStory(data,c);
  check(checked.plain.equals(plain),'Converted donor failed exact plaintext verification.');
  return {data,opened:checked,completionPercent:percent};
}
function rebuild(original,c,opened,opts){
  const {meta,plain,doc,mapping}=opened;
  const header=Buffer.from(original.subarray(0,H)),changes=[],edits=[];
  function change(name,before,after){if(before!==after)changes.push({field:name,before,after});}
  for(const name of ['title','slot']){
    if(opts[name]===undefined || opts[name]===meta[name])continue;
    const v=opts[name];
    if(name==='title'){
      check(v && v.isWellFormed() && !/[\x00-\x1f]/.test(v) && v.length<=127,'Title must contain 1–127 UTF-16 units with no controls.');
      // Preserve bytes beyond the part occupied by the old or new title.
      header.fill(0,40,40+2*(Math.max(v.length,meta.title.length)+1));header.write(v,40,'utf16le');
    }else{
      check(slotOK(v),'Use SARC0000 through SARC0015.');header.write(v,296,'ascii');
    }
    change(name,meta[name],v);
  }
  if(opts['saved-at']!==undefined){
    const raw=opts['saved-at'];
    check(/^(0|[1-9]\d{0,11})$/.test(raw)&&BigInt(raw)<=253402300799n,'Save timestamp must be unsigned Unix seconds through year 9999.');
    header.writeBigUInt64LE(BigInt(raw),32);
    change('savedUnixSeconds',meta.savedUnixSeconds,raw);
  }
  const funds={};
  for(const [name,v] of Object.entries(opts.fields||{})){
    const f=mapping.fields[name];check(f,'Field unavailable for this save: '+name);
    check(Number.isSafeInteger(v)&&v>=f.min&&v<=f.max,'Value outside field range: '+name);
    if(v===f.value)continue;
    change(name,f.value,v);
    if(mapping.bindings[name])for(const path of mapping.bindings[name])edits.push({path,value:v});
    else funds[name]=v;
  }
  if(Object.keys(funds).length)edits.push(...stash.plan(mapping.wallet,{...stash.report(mapping.wallet).balances,...funds}).changes);
  if(!changes.length)return {data:original,changes,opened};
  const wanted=edits.length?patchNumbers(doc,edits):plain;
  const data=edits.length?seal(header,wanted,c):sealEncrypted(header,original.subarray(H,-32),c);
  const after=openStory(data,c);check(after.plain.equals(wanted),'Decoded output differs from planned bytes.');
  for(const x of changes)assert.equal(after.meta[x.field]??after.mapping.fields[x.field]?.value,x.after);
  return {data,changes,opened:after};
}
module.exports={check,sha,slotOK,metadata,sideHeader,codec,openStory,rebuild,fromDecoded};

